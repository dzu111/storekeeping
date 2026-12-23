-- ============================================================================
-- Migration: 20261223000002_guarded_delete_rpcs.sql
-- Purpose: Guarded Admin Delete RPCs (delete_terimaan_entry & delete_or_archive_item)
-- Note: Separated because Supabase MCP requires manual confirmation for DDL
--       containing DELETE statements inside function bodies.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.delete_terimaan_entry(
  p_transaction_id integer,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reason text := BTRIM(COALESCE(p_reason, ''));
  v_tx public.inventory_transactions%ROWTYPE;
  v_batch public.stock_batches%ROWTYPE;
  v_has_batch boolean := false;
  v_qty_issued integer := 0;
  v_curr_stock integer := 0;
  v_before jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Admin aktif boleh memadam rekod terimaan.' USING ERRCODE = '42501';
  END IF;

  IF v_reason = '' THEN
    RAISE EXCEPTION 'Sebab pemadaman wajib diisi.';
  END IF;

  SELECT * INTO v_tx
  FROM public.inventory_transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Rekod transaksi #% tidak dijumpai.', p_transaction_id;
  END IF;

  IF v_tx.transaction_type NOT IN ('OPENING', 'RESTOCK') OR v_tx.quantity <= 0 THEN
    RAISE EXCEPTION 'Rekod KELUARAN / JUALAN SISA yang terikat pada KEW.PS-8 / No. BPSI tidak boleh dipadam. Sila rekod Pelarasan.';
  END IF;

  SELECT current_stock INTO v_curr_stock
  FROM public.items
  WHERE id = v_tx.item_id
  FOR UPDATE;

  SELECT * INTO v_batch
  FROM public.stock_batches
  WHERE id = v_tx.batch_id OR source_transaction_id = v_tx.id
  ORDER BY id ASC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    v_has_batch := true;
    v_qty_issued := GREATEST(0, v_batch.qty_received - v_batch.qty_remaining);
  END IF;

  IF v_qty_issued > 0 THEN
    RAISE EXCEPTION 'Rekod terimaan tidak boleh dipadam kerana % unit telah dikeluarkan. Sila edit kuantiti kepada sekurang-kurangnya % unit atau rekod Pelarasan.',
      v_qty_issued, v_qty_issued;
  END IF;

  IF (v_curr_stock - v_tx.quantity) < 0 THEN
    RAISE EXCEPTION 'Rekod terimaan tidak boleh dipadam kerana baki stok item akan menjadi negatif (%).',
      (v_curr_stock - v_tx.quantity);
  END IF;

  v_before := jsonb_build_object(
    'transaction_id', v_tx.id,
    'item_id', v_tx.item_id,
    'transaction_type', v_tx.transaction_type,
    'quantity', v_tx.quantity,
    'unit_price', v_tx.unit_price,
    'transaction_date', v_tx.transaction_date,
    'model_label', v_tx.model_label,
    'supplier_name', v_tx.supplier_name,
    'remarks', v_tx.remarks,
    'reference_no', v_tx.reference_no,
    'batch_id', CASE WHEN v_has_batch THEN v_batch.id ELSE NULL END
  );

  INSERT INTO public.audit_logs (
    table_name, record_id, action, reason, before_data, after_data, performed_by
  ) VALUES (
    'inventory_transactions', v_tx.id::text, 'DELETE_TERIMAAN', v_reason, v_before, NULL, auth.uid()
  );

  PERFORM set_config('app.allow_terimaan_mutation', 'true', true);

  DELETE FROM public.inventory_transactions WHERE id = v_tx.id;

  IF v_has_batch THEN
    DELETE FROM public.stock_batches WHERE id = v_batch.id;
  END IF;

  PERFORM public._recalc_item_ledger_and_stock(v_tx.item_id);

  RETURN jsonb_build_object('ok', true, 'deleted_transaction_id', v_tx.id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_terimaan_entry(integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_or_archive_item(
  p_item_id integer,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
    RAISE EXCEPTION 'Sebab pengarkiban wajib diisi kerana item ini mempunyai sejarah transaksi atau permohonan.';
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
$$;

GRANT EXECUTE ON FUNCTION public.delete_or_archive_item(integer, text) TO authenticated;
