-- UAT Bug Fixes Migration (2027-01-01)
-- Fix 1: Include annual_stock_closings in item history status & delete/archive guard
-- Fix 3: Deferrable unique constraint on request_items(request_id, item_id, model_label)
--        + explicit Bahasa Melayu collision validation in approve_request_lines
--        and admin_override_approve_request

-- ============================================================================
-- FIX 1: get_item_history_status & delete_or_archive_item
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_item_history_status(p_item_id integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tx_count integer;
  v_req_count integer;
  v_closing_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Admin dibenarkan.' USING ERRCODE = '42501';
  END IF;

  SELECT count(*)::integer INTO v_tx_count
  FROM public.inventory_transactions
  WHERE item_id = p_item_id;

  SELECT count(*)::integer INTO v_req_count
  FROM public.request_items
  WHERE item_id = p_item_id;

  SELECT count(*)::integer INTO v_closing_count
  FROM public.annual_stock_closings
  WHERE item_id = p_item_id;

  RETURN jsonb_build_object(
    'has_history', (v_tx_count > 0 OR v_req_count > 0 OR v_closing_count > 0),
    'tx_count', v_tx_count,
    'request_count', v_req_count,
    'closing_count', v_closing_count
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_or_archive_item(p_item_id integer, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_item public.items%ROWTYPE;
  v_has_history boolean;
  v_clean_reason text := BTRIM(COALESCE(p_reason, ''));
  v_before jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Admin aktif boleh memadam atau mengarkibkan item.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_item FROM public.items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item #% tidak dijumpai.', p_item_id; END IF;

  v_has_history := EXISTS (
    SELECT 1 FROM public.inventory_transactions WHERE item_id = p_item_id
  ) OR EXISTS (
    SELECT 1 FROM public.request_items WHERE item_id = p_item_id
  ) OR EXISTS (
    SELECT 1 FROM public.annual_stock_closings WHERE item_id = p_item_id
  );

  v_before := jsonb_build_object(
    'id', v_item.id, 'item_code', v_item.item_code, 'name', v_item.name,
    'unit', v_item.unit, 'current_stock', v_item.current_stock, 'is_active', v_item.is_active
  );

  IF NOT v_has_history THEN
    DELETE FROM public.stock_batches WHERE item_id = p_item_id;
    DELETE FROM public.items WHERE id = p_item_id;

    INSERT INTO public.audit_logs (
      table_name, record_id, action, reason, before_data, after_data, performed_by
    ) VALUES (
      'items', p_item_id::text, 'HARD_DELETE_ITEM',
      COALESCE(NULLIF(v_clean_reason, ''), 'Item tanpa sejarah transaksi dipadam kekal'),
      v_before, NULL, auth.uid()
    );

    RETURN jsonb_build_object('ok', true, 'mode', 'HARD_DELETED', 'item_id', p_item_id);
  END IF;

  IF v_clean_reason = '' THEN
    RAISE EXCEPTION 'Sebab pengarkiban wajib diisi kerana item ini mempunyai sejarah transaksi, permohonan, atau rekod penutupan tahunan.';
  END IF;

  IF COALESCE(v_item.current_stock, 0) > 0 THEN
    RAISE EXCEPTION 'Baki stok mesti 0 sebelum item boleh diarkibkan (baki semasa: % unit).', v_item.current_stock;
  END IF;

  UPDATE public.items
     SET is_active = false, archived_at = now(), archived_by = auth.uid(),
         archived_reason = v_clean_reason, updated_at = now()
   WHERE id = p_item_id;

  INSERT INTO public.audit_logs (
    table_name, record_id, action, reason, before_data, after_data, performed_by
  ) VALUES (
    'items', p_item_id::text, 'ARCHIVE_ITEM', v_clean_reason, v_before,
    jsonb_build_object('id', v_item.id, 'item_code', v_item.item_code, 'name', v_item.name, 'is_active', false, 'archived_reason', v_clean_reason),
    auth.uid()
  );

  RETURN jsonb_build_object('ok', true, 'mode', 'ARCHIVED', 'item_id', p_item_id);
END;
$function$;

-- ============================================================================
-- FIX 3: Deferrable unique constraint + safe collision validation
-- ============================================================================

ALTER TABLE public.request_items
  DROP CONSTRAINT IF EXISTS request_items_req_item_model_key;

ALTER TABLE public.request_items
  ADD CONSTRAINT request_items_req_item_model_key
  UNIQUE (request_id, item_id, model_label)
  DEFERRABLE INITIALLY DEFERRED;

CREATE OR REPLACE FUNCTION public.approve_request_lines(p_request_id integer, p_lines jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me public.users%ROWTYPE;
  v_req public.requests%ROWTYPE;
  l record;
  r record;
  v_old_model text;
  v_new_model text;
  v_override_reason text;
  v_dup_label text;
  n integer;
BEGIN
  SELECT * INTO v_me FROM public.users WHERE id = auth.uid() AND is_active;
  IF NOT FOUND OR v_me.role NOT IN ('Officer','Admin') THEN
    RAISE EXCEPTION 'Anda tidak dibenarkan meluluskan permohonan';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' THEN
    RAISE EXCEPTION 'Data kuantiti tidak sah';
  END IF;

  SELECT * INTO v_req FROM public.requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Permohonan tidak dijumpai'; END IF;
  IF v_req.status <> 'Pending' THEN
    RAISE EXCEPTION 'Permohonan ini telah diproses (status: %)', v_req.status;
  END IF;
  IF v_req.user_id = auth.uid() THEN
    RAISE EXCEPTION 'Anda tidak boleh meluluskan permohonan sendiri';
  END IF;
  IF COALESCE(BTRIM(v_me.signature_data), '') = '' THEN
    RAISE EXCEPTION 'Tandatangan digital belum ditetapkan. Sila tetapkan di Tetapan Sistem > Profil.';
  END IF;

  -- Pre-validate final (item_id, model_label) uniqueness before updating lines
  SELECT
    COALESCE(i.item_code || ' — ' || i.name, 'Item #' || merged.item_id) || ' (' || merged.final_model || ')'
  INTO v_dup_label
  FROM (
    SELECT
      ri.item_id,
      COALESCE(NULLIF(BTRIM(inc.model_label), ''), ri.model_label, 'Model Lama') AS final_model
    FROM public.request_items ri
    LEFT JOIN (
      SELECT
        (e->>'id')::integer AS line_id,
        e->>'model_label' AS model_label
      FROM jsonb_array_elements(p_lines) e
    ) inc ON inc.line_id = ri.id
    WHERE ri.request_id = p_request_id
  ) merged
  LEFT JOIN public.items i ON i.id = merged.item_id
  GROUP BY merged.item_id, merged.final_model, i.item_code, i.name
  HAVING COUNT(*) > 1
  LIMIT 1;

  IF v_dup_label IS NOT NULL THEN
    RAISE EXCEPTION 'Terdapat dua baris dengan item dan model yang sama (%) dalam permohonan ini. Sila pilih model yang berbeza.', v_dup_label;
  END IF;

  UPDATE public.request_items ri
     SET stock_before = i.current_stock
    FROM public.items i
   WHERE ri.request_id = p_request_id AND i.id = ri.item_id;

  FOR l IN
    SELECT
      (e->>'id')::integer AS line_id,
      (e->>'qty')::integer AS qty,
      NULLIF(BTRIM(e->>'note'), '') AS note,
      NULLIF(BTRIM(e->>'model_label'), '') AS model_label,
      NULLIF(BTRIM(e->>'model_override_reason'), '') AS model_override_reason
    FROM jsonb_array_elements(p_lines) e
  LOOP
    IF l.qty IS NULL OR l.qty < 0 THEN RAISE EXCEPTION 'Kuantiti tidak sah'; END IF;

    SELECT model_label INTO v_old_model
    FROM public.request_items
    WHERE id = l.line_id AND request_id = p_request_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Item % tidak sah', l.line_id; END IF;

    v_new_model := COALESCE(l.model_label, v_old_model, 'Model Lama');
    IF v_new_model NOT IN ('Model Lama', 'Model Baru') THEN
      RAISE EXCEPTION 'Label model tidak sah: %', v_new_model;
    END IF;

    IF v_new_model <> COALESCE(v_old_model, 'Model Lama') THEN
      v_override_reason := COALESCE(l.model_override_reason, l.note, '');
      IF BTRIM(v_override_reason) = '' THEN
        RAISE EXCEPTION 'Sila nyatakan sebab pertukaran model bagi baris item #%.', l.line_id;
      END IF;

      INSERT INTO public.audit_logs (
        table_name, record_id, action, reason, before_data, after_data, performed_by
      ) VALUES (
        'request_items', l.line_id::text, 'MODEL_OVERRIDE', v_override_reason,
        jsonb_build_object('request_id', p_request_id, 'model_label', v_old_model),
        jsonb_build_object('request_id', p_request_id, 'model_label', v_new_model),
        auth.uid()
      );
    END IF;

    UPDATE public.request_items
       SET qty_approved = l.qty, note_officer = l.note, model_label = v_new_model
     WHERE id = l.line_id AND request_id = p_request_id AND l.qty <= qty_requested;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN
      RAISE EXCEPTION 'Item % tidak sah atau melebihi kuantiti dimohon', l.line_id;
    END IF;
  END LOOP;

  -- Verify constraint immediately after all line updates (allows safe A<->B swaps inside loop)
  SET CONSTRAINTS request_items_req_item_model_key IMMEDIATE;

  IF EXISTS (
    SELECT 1 FROM public.request_items
    WHERE request_id = p_request_id
      AND qty_approved < qty_requested
      AND COALESCE(BTRIM(note_officer), '') = ''
  ) THEN
    RAISE EXCEPTION 'Sila isi catatan bagi item yang kuantitinya dikurangkan';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.request_items
    WHERE request_id = p_request_id AND qty_approved > 0
  ) THEN
    RAISE EXCEPTION 'Tiada kuantiti diluluskan. Gunakan Tolak jika tiada item diluluskan';
  END IF;

  FOR r IN
    SELECT item_id, qty_approved, model_label
    FROM public.request_items
    WHERE request_id = p_request_id AND qty_approved > 0
    ORDER BY id ASC
  LOOP
    PERFORM public._issue_stock_for_model(
      r.item_id, r.model_label, r.qty_approved, p_request_id,
      v_req.department_id, v_req.reference_no, auth.uid(), 'Kelulusan Pengeluaran KEW.PS-8'
    );
  END LOOP;

  UPDATE public.requests
     SET status = 'Approved', officer_id = auth.uid(), approved_at = now(),
         approver_name = v_me.full_name, approver_jawatan = v_me.jawatan,
         approver_signature = v_me.signature_data
   WHERE id = p_request_id;

  INSERT INTO public.notifications (request_id, recipient_role, recipient_user_id, type, title, message)
  VALUES (
    p_request_id, 'User', v_req.user_id, 'approved',
    'Permohonan #' || p_request_id || ' diluluskan',
    'Permohonan anda telah diluluskan. Sila ambil barangan di Stor Pusat dan sahkan penerimaan.'
  );

  INSERT INTO public.officer_activity_logs (user_id, actor_name, action_type, description)
  VALUES (
    auth.uid(), v_me.full_name, 'APPROVE_REQUEST',
    'Meluluskan Permohonan #' || p_request_id || ' (' || COALESCE(v_req.reference_no, '-') || ').'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_override_approve_request(p_request_id integer, p_lines jsonb, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admin public.users%ROWTYPE;
  v_req public.requests%ROWTYPE;
  v_clean_reason text;
  v_is_partial boolean;
  l record;
  r record;
  v_old_model text;
  v_new_model text;
  v_override_reason text;
  v_dup_label text;
  n integer;
BEGIN
  SELECT * INTO v_admin FROM public.users WHERE id = auth.uid() AND is_active = true;
  IF NOT FOUND OR LOWER(BTRIM(COALESCE(v_admin.role, ''))) <> 'admin' THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Admin aktif boleh melakukan Override Tindakan Pegawai.';
  END IF;

  IF COALESCE(BTRIM(v_admin.signature_data), '') = '' THEN
    RAISE EXCEPTION 'Tandatangan digital Admin belum ditetapkan. Sila tetapkan di Tetapan Sistem > Profil terlebih dahulu.';
  END IF;

  v_clean_reason := BTRIM(COALESCE(p_reason, ''));
  IF v_clean_reason = '' THEN RAISE EXCEPTION 'Sebab override wajib diisi.'; END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' THEN RAISE EXCEPTION 'Data kuantiti tidak sah.'; END IF;

  SELECT * INTO v_req FROM public.requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Permohonan #% tidak dijumpai.', p_request_id; END IF;
  IF v_req.status <> 'Pending' THEN
    RAISE EXCEPTION 'Permohonan ini telah diproses (status semasa: %).', v_req.status;
  END IF;
  IF v_req.user_id = auth.uid() THEN
    RAISE EXCEPTION 'Anda tidak boleh meluluskan permohonan sendiri.';
  END IF;

  -- Pre-validate final (item_id, model_label) uniqueness before updating lines
  SELECT
    COALESCE(i.item_code || ' — ' || i.name, 'Item #' || merged.item_id) || ' (' || merged.final_model || ')'
  INTO v_dup_label
  FROM (
    SELECT
      ri.item_id,
      COALESCE(NULLIF(BTRIM(inc.model_label), ''), ri.model_label, 'Model Lama') AS final_model
    FROM public.request_items ri
    LEFT JOIN (
      SELECT
        (e->>'id')::integer AS line_id,
        e->>'model_label' AS model_label
      FROM jsonb_array_elements(p_lines) e
    ) inc ON inc.line_id = ri.id
    WHERE ri.request_id = p_request_id
  ) merged
  LEFT JOIN public.items i ON i.id = merged.item_id
  GROUP BY merged.item_id, merged.final_model, i.item_code, i.name
  HAVING COUNT(*) > 1
  LIMIT 1;

  IF v_dup_label IS NOT NULL THEN
    RAISE EXCEPTION 'Terdapat dua baris dengan item dan model yang sama (%) dalam permohonan ini. Sila pilih model yang berbeza.', v_dup_label;
  END IF;

  UPDATE public.request_items ri
     SET stock_before = i.current_stock
    FROM public.items i
   WHERE ri.request_id = p_request_id AND i.id = ri.item_id;

  FOR l IN
    SELECT
      (e->>'id')::integer AS line_id,
      (e->>'qty')::integer AS qty,
      NULLIF(BTRIM(e->>'note'), '') AS note,
      NULLIF(BTRIM(e->>'model_label'), '') AS model_label,
      NULLIF(BTRIM(e->>'model_override_reason'), '') AS model_override_reason
    FROM jsonb_array_elements(p_lines) e
  LOOP
    IF l.qty IS NULL OR l.qty < 0 THEN RAISE EXCEPTION 'Kuantiti diluluskan tidak sah.'; END IF;

    SELECT model_label INTO v_old_model
    FROM public.request_items WHERE id = l.line_id AND request_id = p_request_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Item #% tidak dijumpai.', l.line_id; END IF;

    v_new_model := COALESCE(l.model_label, v_old_model, 'Model Lama');
    IF v_new_model NOT IN ('Model Lama', 'Model Baru') THEN
      RAISE EXCEPTION 'Label model tidak sah: %', v_new_model;
    END IF;

    IF v_new_model <> COALESCE(v_old_model, 'Model Lama') THEN
      v_override_reason := COALESCE(l.model_override_reason, v_clean_reason);
      INSERT INTO public.audit_logs (
        table_name, record_id, action, reason, before_data, after_data, performed_by
      ) VALUES (
        'request_items', l.line_id::text, 'MODEL_OVERRIDE', v_override_reason,
        jsonb_build_object('request_id', p_request_id, 'model_label', v_old_model),
        jsonb_build_object('request_id', p_request_id, 'model_label', v_new_model),
        auth.uid()
      );
    END IF;

    UPDATE public.request_items ri
       SET qty_approved = l.qty,
           model_label = v_new_model,
           note_officer = COALESCE(
             l.note,
             CASE WHEN l.qty < ri.qty_requested THEN 'Override Admin: ' || v_clean_reason ELSE NULL END
           )
      FROM public.items i
     WHERE ri.id = l.line_id AND ri.request_id = p_request_id AND i.id = ri.item_id
       AND l.qty <= ri.qty_requested AND l.qty <= i.current_stock;

    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN
      RAISE EXCEPTION 'Kuantiti item #% melebihi kuantiti dimohon atau baki stok semasa.', l.line_id;
    END IF;
  END LOOP;

  -- Verify constraint immediately after all line updates (allows safe A<->B swaps inside loop)
  SET CONSTRAINTS request_items_req_item_model_key IMMEDIATE;

  IF NOT EXISTS (
    SELECT 1 FROM public.request_items
     WHERE request_id = p_request_id AND COALESCE(qty_approved, 0) > 0
  ) THEN
    RAISE EXCEPTION 'Tiada kuantiti diluluskan. Sila gunakan Tolak Permohonan jika semua kuantiti ialah 0.';
  END IF;

  FOR r IN
    SELECT item_id, qty_approved, model_label
      FROM public.request_items
     WHERE request_id = p_request_id AND COALESCE(qty_approved, 0) > 0
     ORDER BY id ASC
  LOOP
    PERFORM public._issue_stock_for_model(
      r.item_id, r.model_label, r.qty_approved, p_request_id,
      v_req.department_id, v_req.reference_no, auth.uid(),
      'Override Kelulusan Admin KEW.PS-8: ' || v_clean_reason
    );
  END LOOP;

  v_is_partial := EXISTS (
    SELECT 1 FROM public.request_items
     WHERE request_id = p_request_id AND COALESCE(qty_approved, 0) < qty_requested
  );

  UPDATE public.requests
     SET status = 'Approved', officer_id = auth.uid(), approved_at = now(),
         approver_name = COALESCE(NULLIF(BTRIM(v_admin.full_name), ''), 'Admin Sistem'),
         approver_jawatan = COALESCE(NULLIF(BTRIM(v_admin.jawatan), ''), 'Pentadbir Sistem'),
         approver_signature = v_admin.signature_data
   WHERE id = p_request_id;

  IF v_req.user_id IS NOT NULL THEN
    INSERT INTO public.notifications (request_id, recipient_role, recipient_user_id, type, title, message)
    VALUES (
      p_request_id, 'User', v_req.user_id, 'approved',
      'Permohonan #' || p_request_id::text || ' diluluskan',
      'Permohonan anda telah diluluskan (Override Admin). Sila ambil barangan di Stor Pusat dan sahkan penerimaan.'
    );
  END IF;

  INSERT INTO public.officer_activity_logs (user_id, actor_name, action_type, description)
  VALUES (
    v_admin.id,
    COALESCE(NULLIF(BTRIM(v_admin.full_name), ''), 'Admin Sistem'),
    'ADMIN_OVERRIDE_APPROVE',
    'OVERRIDE ADMIN (' || CASE WHEN v_is_partial THEN 'Lulus Sebahagian' ELSE 'Lulus Penuh' END || ') untuk Permohonan #' || p_request_id::text || ': ' || v_clean_reason
  );
END;
$function$;
