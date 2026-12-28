-- ============================================================================
-- Migration: 20261228000001_qa_security_integrity_2027_fixes.sql
-- Purpose: Consolidated P0/P1/P2 QA Audit fixes (28 Disember 2026):
--   P0-01: Lockdown SECURITY DEFINER RPC EXECUTE grants & auth.uid() IS NULL gaps
--   P0-02: Allow dual-model (Model Lama + Model Baru) lines per item in one request
--   P0-03: Tighten direct INSERT/UPDATE RLS & sync stock_batches on ADJUSTMENT
--   P0-04: Block ongoing/future year closing & closed-year mutations (all 5 paths)
--   P0-05: Hide items.unit_price & annual_stock_closings from Staff (User);
--          expose Officer/Admin reads via v_items_officer & _officer_item_unit_price
--   P1-01: Grant v_kewps3_ledger SELECT to authenticated; add v_analytics_kps_opening
--          for bi_reader / Metabase KPS gauge
--   P1-02: Scope _recalc_item_ledger_and_stock intermediate neg-balance check to >= 2026-11-01
--   P1-03: Recalculate ledger balance_after on backdated receipts/openings
--   P1-04: Allow first-time NULL -> department_id self-assignment in guard_users_privileged
--   P1-05: Add is_disposal to v_analytics_top_items & align v_analytics_dept_consumption
--          with FIFO v_kewps3_ledger (RM 46,943.06 ops)
--   P1-08: Include model_label in get_kewps8(integer)
--   P2-01: Block archiving items with current_stock > 0
--   P2-02: Block self-approval & require signature_data in admin_override_approve_request
--   P2-03: Case/trim-insensitive unique index on items.item_code + BM error
--   P2-07: Fix mojibake in confirm_receipt & drop unused confirm_request_receipt
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. P0-05: Officer/Admin price helper & v_items_officer view
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._officer_item_unit_price(p_item_id integer)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN current_setting('role', true) = 'service_role'
      OR (
        current_setting('role', true) IN ('none', 'postgres')
        AND session_user IN ('postgres', 'supabase_admin', 'bi_reader')
      )
      OR (auth.uid() IS NOT NULL AND public.is_officer())
    THEN (SELECT i.unit_price FROM public.items i WHERE i.id = p_item_id)
    ELSE NULL::numeric
  END;
$$;

REVOKE ALL ON FUNCTION public._officer_item_unit_price(integer) FROM PUBLIC, anon, bi_reader;
GRANT EXECUTE ON FUNCTION public._officer_item_unit_price(integer) TO authenticated, service_role;

CREATE OR REPLACE VIEW public.v_items_officer AS
SELECT
  i.id,
  i.item_code,
  i.name,
  i.cabinet_id,
  i.category_id,
  i.current_stock,
  i.minimum_stock,
  i.image_url,
  i.subcategory_id,
  i.unit,
  i.unit_price,
  i.search_keywords,
  i.is_active,
  i.created_at,
  i.updated_at,
  i.archived_at,
  i.archived_by,
  i.archived_reason,
  cab.name AS cabinet_name,
  cat.name AS category_name
FROM public.items i
LEFT JOIN public.cabinets cab ON cab.id = i.cabinet_id
LEFT JOIN public.categories cat ON cat.id = i.category_id
WHERE current_setting('role', true) = 'service_role'
   OR (
     current_setting('role', true) IN ('none', 'postgres')
     AND session_user IN ('postgres', 'supabase_admin')
   )
   OR (auth.uid() IS NOT NULL AND public.is_officer());

REVOKE ALL ON public.v_items_officer FROM PUBLIC, anon, bi_reader;
GRANT SELECT ON public.v_items_officer TO authenticated, service_role;

-- Revoke unit_price column read from authenticated & anon on public.items
REVOKE SELECT ON public.items FROM anon, authenticated;
GRANT SELECT (
  id,
  item_code,
  name,
  cabinet_id,
  category_id,
  current_stock,
  minimum_stock,
  image_url,
  subcategory_id,
  unit,
  search_keywords,
  is_active,
  created_at,
  updated_at,
  archived_at,
  archived_by,
  archived_reason
) ON public.items TO authenticated;

-- Update v_kewps3_ledger (keep security_invoker = true and exact 23 columns)
CREATE OR REPLACE VIEW public.v_kewps3_ledger
WITH (security_invoker = true) AS
WITH base AS (
  SELECT
    t.id AS transaction_id,
    t.item_id,
    COALESCE(t.model_label, 'Model Lama'::text) AS model_label,
    t.transaction_date,
    ((t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'::text))::date AS tarikh,
    (EXTRACT(year FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'::text)))::integer AS tahun,
    (EXTRACT(month FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'::text)))::integer AS bulan,
    (t.transaction_type = 'OPENING'::text) AS is_opening,
    CASE
      WHEN (t.transaction_type = 'OPENING'::text) THEN 'Baki Awal'::text
      ELSE ('Suku '::text || ((EXTRACT(quarter FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'::text)))::integer)::text)
    END AS suku,
    upper(COALESCE(NULLIF(TRIM(BOTH FROM cab.name), ''::text), 'TIADA ALMARI'::text)) AS almari,
    TRIM(BOTH FROM i.item_code) AS no_kod,
    TRIM(BOTH FROM i.name) AS nama_item,
    COALESCE(NULLIF(TRIM(BOTH FROM cat.name), ''::text), 'Umum'::text) AS kategori,
    upper(COALESCE(NULLIF(TRIM(BOTH FROM i.unit), ''::text), 'UNIT'::text)) AS unit,
    CASE
      WHEN (t.transaction_type = 'ISSUE'::text) THEN COALESCE(
        NULLIF(TRIM(BOTH FROM r.bpsi_no), ''::text),
        NULLIF(TRIM(BOTH FROM t.reference_no), ''::text),
        CASE
          WHEN (t.request_id IS NOT NULL) THEN ('KEW.PS-8 #'::text || (t.request_id)::text)
          ELSE '-'::text
        END
      )
      ELSE COALESCE(NULLIF(TRIM(BOTH FROM t.reference_no), ''::text), '-'::text)
    END AS no_dokumen,
    t.transaction_type AS jenis_transaksi,
    CASE
      WHEN (t.transaction_type = 'OPENING'::text) THEN 'Baki Bawa Hadapan'::text
      WHEN (t.transaction_type = 'RESTOCK'::text) THEN COALESCE(
        NULLIF(TRIM(BOTH FROM t.supplier_name), ''::text),
        NULLIF(TRIM(BOTH FROM t.supplier), ''::text),
        NULLIF(TRIM(BOTH FROM t.remarks), ''::text),
        'TERIMAAN STOK'::text
      )
      WHEN (t.transaction_type = 'ISSUE'::text) THEN COALESCE(
        NULLIF(TRIM(BOTH FROM d.department_code), ''::text),
        NULLIF(TRIM(BOTH FROM rd.department_code), ''::text),
        NULLIF(TRIM(BOTH FROM d.name), ''::text),
        NULLIF(TRIM(BOTH FROM rd.name), ''::text),
        NULLIF(TRIM(BOTH FROM t.remarks), ''::text),
        'LAIN-LAIN'::text
      )
      ELSE COALESCE(NULLIF(TRIM(BOTH FROM t.remarks), ''::text), 'PELARASAN STOK'::text)
    END AS daripada_kepada,
    CASE
      WHEN (t.transaction_type = 'ISSUE'::text) THEN COALESCE(
        NULLIF(TRIM(BOTH FROM d.department_code), ''::text),
        NULLIF(TRIM(BOTH FROM rd.department_code), ''::text),
        'LAIN-LAIN'::text
      )
      ELSE NULL::text
    END AS jabatan_kod,
    t.quantity,
    (COALESCE(NULLIF(t.unit_price, (0)::numeric), public._officer_item_unit_price(i.id), (0)::numeric))::numeric(12, 4) AS eff_price,
    row_number() OVER (PARTITION BY t.item_id ORDER BY t.transaction_date, t.id) AS seq_no
  FROM ((((((public.inventory_transactions t
    JOIN public.items i ON ((i.id = t.item_id)))
    LEFT JOIN public.cabinets cab ON ((cab.id = i.cabinet_id)))
    LEFT JOIN public.categories cat ON ((cat.id = i.category_id)))
    LEFT JOIN public.requests r ON ((r.id = t.request_id)))
    LEFT JOIN public.departments d ON ((d.id = t.department_id)))
    LEFT JOIN public.departments rd ON ((rd.id = r.department_id)))
),
cum AS (
  SELECT
    b.transaction_id, b.item_id, b.model_label, b.transaction_date, b.tarikh, b.tahun, b.bulan,
    b.is_opening, b.suku, b.almari, b.no_kod, b.nama_item, b.kategori, b.unit, b.no_dokumen,
    b.jenis_transaksi, b.daripada_kepada, b.jabatan_kod, b.quantity, b.eff_price, b.seq_no,
    (sum(b.quantity) OVER (PARTITION BY b.item_id ORDER BY b.seq_no ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW))::integer AS baki_kuantiti,
    (COALESCE(sum(CASE WHEN ((b.quantity < 0) AND (b.model_label = 'Model Lama'::text)) THEN abs(b.quantity) ELSE 0 END)
      OVER (PARTITION BY b.item_id ORDER BY b.seq_no ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW), (0)::bigint))::integer AS cum_out_lama,
    (COALESCE(sum(CASE WHEN ((b.quantity < 0) AND (b.model_label = 'Model Baru'::text)) THEN abs(b.quantity) ELSE 0 END)
      OVER (PARTITION BY b.item_id ORDER BY b.seq_no ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW), (0)::bigint))::integer AS cum_out_baru,
    (COALESCE(sum(CASE WHEN (b.quantity > 0) THEN b.quantity ELSE 0 END)
      OVER (PARTITION BY b.item_id, b.model_label ORDER BY b.seq_no ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), (0)::bigint))::integer AS cum_in_before_model
  FROM base b
),
fifo_bal AS (
  SELECT
    c.transaction_id, c.item_id, c.model_label, c.transaction_date, c.tarikh, c.tahun, c.bulan,
    c.is_opening, c.suku, c.almari, c.no_kod, c.nama_item, c.kategori, c.unit, c.no_dokumen,
    c.jenis_transaksi, c.daripada_kepada, c.jabatan_kod, c.quantity, c.eff_price, c.seq_no,
    c.baki_kuantiti, c.cum_out_lama, c.cum_out_baru, c.cum_in_before_model,
    COALESCE((
      SELECT round(sum(((GREATEST(0, LEAST(inb.quantity, ((inb.cum_in_before_model + inb.quantity) -
        CASE WHEN (inb.model_label = 'Model Baru'::text) THEN c.cum_out_baru ELSE c.cum_out_lama END))))::numeric * inb.eff_price)), 2)
      FROM cum inb
      WHERE ((inb.item_id = c.item_id) AND (inb.quantity > 0) AND (inb.seq_no <= c.seq_no))
    ), (0)::numeric) AS baki_jumlah
  FROM cum c
),
fifo_final AS (
  SELECT
    f_1.*,
    COALESCE(lag(f_1.baki_jumlah) OVER (PARTITION BY f_1.item_id ORDER BY f_1.seq_no), (0)::numeric) AS prev_baki_jumlah
  FROM fifo_bal f_1
)
SELECT
  transaction_id,
  tahun,
  bulan,
  suku,
  is_opening,
  tarikh,
  to_char((tarikh)::timestamp with time zone, 'DD.MM.YYYY'::text) AS tarikh_papar,
  almari,
  no_kod,
  nama_item,
  kategori,
  unit,
  no_dokumen,
  jenis_transaksi,
  daripada_kepada,
  jabatan_kod,
  CASE WHEN (quantity > 0) THEN quantity ELSE 0 END AS terimaan_kuantiti,
  CASE WHEN (quantity > 0) THEN round(eff_price, 4) ELSE (0)::numeric END AS terimaan_seunit,
  CASE WHEN (quantity > 0) THEN round(((quantity)::numeric * eff_price), 2) ELSE (0)::numeric END AS terimaan_jumlah,
  CASE WHEN (quantity < 0) THEN abs(quantity) ELSE 0 END AS keluaran_kuantiti,
  CASE WHEN (quantity < 0) THEN GREATEST((0)::numeric, round((prev_baki_jumlah - baki_jumlah), 2)) ELSE (0)::numeric END AS keluaran_jumlah,
  baki_kuantiti,
  baki_jumlah
FROM fifo_final f;

REVOKE ALL ON public.v_kewps3_ledger FROM PUBLIC, anon;
GRANT SELECT ON public.v_kewps3_ledger TO authenticated, service_role, bi_reader;

-- ----------------------------------------------------------------------------
-- 2. P0-02 & P2-03: Schema constraints & case-insensitive unique item_code
-- ----------------------------------------------------------------------------
ALTER TABLE public.request_items DROP CONSTRAINT IF EXISTS request_items_req_item_key;
ALTER TABLE public.request_items DROP CONSTRAINT IF EXISTS ri_unique;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.request_items'::regclass
      AND conname = 'request_items_req_item_model_key'
  ) THEN
    ALTER TABLE public.request_items
      ADD CONSTRAINT request_items_req_item_model_key
      UNIQUE (request_id, item_id, model_label);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_items_unique_code_ci
  ON public.items (LOWER(BTRIM(item_code)));

-- ----------------------------------------------------------------------------
-- 3. P0-03 & P0-05: RLS Policy Tightening
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Allow authenticated read on annual closings" ON public.annual_stock_closings;
DROP POLICY IF EXISTS "Officer and Admin read annual closings" ON public.annual_stock_closings;
CREATE POLICY "Officer and Admin read annual closings"
  ON public.annual_stock_closings
  FOR SELECT
  TO authenticated
  USING (public.is_officer());

DROP POLICY IF EXISTS "Admin and Officer can insert inventory_transactions" ON public.inventory_transactions;
DROP POLICY IF EXISTS "Officer insert ledger" ON public.inventory_transactions;
DROP POLICY IF EXISTS "Admin insert manual adjustments only" ON public.inventory_transactions;
CREATE POLICY "Admin insert manual adjustments only"
  ON public.inventory_transactions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin()
    AND created_by = auth.uid()
    AND transaction_type = 'ADJUSTMENT'
  );

DROP POLICY IF EXISTS "Pegawai bebas urus items" ON public.items;
DROP POLICY IF EXISTS "Admin and Officer can update items" ON public.items;
DROP POLICY IF EXISTS "Admin manage items" ON public.items;
CREATE POLICY "Admin manage items"
  ON public.items
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 4. P0-03, P0-04, P1-04: Triggers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_users_privileged()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
    IF TG_OP = 'INSERT' THEN
      NEW.role := 'User';
    ELSE
      IF NEW.role IS DISTINCT FROM OLD.role
         OR NEW.is_active IS DISTINCT FROM OLD.is_active
         OR NEW.id IS DISTINCT FROM OLD.id THEN
        RAISE EXCEPTION 'Hanya Admin boleh menukar peranan atau status akaun.';
      END IF;
      -- P1-04: Allow first-time self-selection when OLD.department_id IS NULL
      IF OLD.department_id IS NOT NULL
         AND NEW.department_id IS DISTINCT FROM OLD.department_id THEN
        RAISE EXCEPTION 'Hanya Admin boleh menukar jabatan selepas ditetapkan.';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_inventory_transaction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_stock integer;
  v_price numeric;
  v_new integer;
  v_needed integer;
  v_take integer;
  v_batch record;
  v_first_split boolean := true;
  v_extra_row record;
  v_next_price numeric;
  v_model text;
  v_tx_yr integer;
  v_new_batch_id bigint;
BEGIN
  -- P0-04: Block INSERT into any closed financial year (MYT boundary)
  v_tx_yr := EXTRACT(YEAR FROM (COALESCE(NEW.transaction_date, now()) AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer;
  IF EXISTS (SELECT 1 FROM public.annual_stock_closings WHERE closing_year = v_tx_yr) THEN
    RAISE EXCEPTION 'Tahun kewangan % telah ditutup dan dikunci. Transaksi tidak boleh direkodkan.', v_tx_yr;
  END IF;

  v_model := COALESCE(NULLIF(BTRIM(NEW.model_label), ''), 'Model Lama');
  NEW.model_label := v_model;

  SELECT current_stock, unit_price
    INTO v_stock, v_price
  FROM public.items
  WHERE id = NEW.item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item #% tidak dijumpai.', NEW.item_id;
  END IF;

  v_new := v_stock + NEW.quantity;
  IF v_new < 0 THEN
    RAISE EXCEPTION 'Stok tidak mencukupi untuk item % (baki %, diminta %)',
      NEW.item_id, v_stock, -NEW.quantity;
  END IF;

  -- Positive transaction (OPENING / RESTOCK / +ADJUSTMENT)
  IF NEW.quantity > 0 THEN
    IF NEW.unit_price IS NULL THEN
      NEW.unit_price := COALESCE(v_price, 0);
    END IF;
    NEW.balance_after := v_new;

    -- P0-03: Sync stock_batches if inserted without batch_id (e.g. +ADJUSTMENT or direct SQL)
    IF NEW.batch_id IS NULL THEN
      INSERT INTO public.stock_batches (
        item_id, model_label, unit_price, qty_received, qty_remaining, received_date
      ) VALUES (
        NEW.item_id,
        v_model,
        GREATEST(0, COALESCE(NEW.unit_price, v_price, 0)),
        NEW.quantity,
        NEW.quantity,
        COALESCE(NEW.transaction_date, now())
      )
      RETURNING id INTO v_new_batch_id;
      NEW.batch_id := v_new_batch_id;
    END IF;

    UPDATE public.items
       SET current_stock = v_new,
           unit_price = CASE
             WHEN v_stock = 0 AND NEW.unit_price > 0 THEN NEW.unit_price
             ELSE COALESCE(unit_price, NEW.unit_price)
           END,
           updated_at = now()
     WHERE id = NEW.item_id;

    RETURN NEW;
  END IF;

  -- Negative transaction already bound to a stock_batch (normal _issue_stock_for_model path)
  IF NEW.quantity < 0 AND NEW.batch_id IS NOT NULL THEN
    NEW.balance_after := v_new;

    SELECT sb.unit_price
      INTO v_next_price
    FROM public.stock_batches sb
    WHERE sb.item_id = NEW.item_id
      AND sb.qty_remaining > 0
    ORDER BY sb.received_date ASC, sb.id ASC
    LIMIT 1;

    UPDATE public.items
       SET current_stock = v_new,
           unit_price = COALESCE(v_next_price, unit_price),
           updated_at = now()
     WHERE id = NEW.item_id;

    RETURN NEW;
  END IF;

  -- P0-03: Negative transaction without batch_id (e.g. manual -ADJUSTMENT): deduct stock_batches FIFO
  IF NEW.quantity < 0 THEN
    v_needed := ABS(NEW.quantity);

    -- Pass 1: matching model_label batches FIFO
    FOR v_batch IN
      SELECT id, model_label, unit_price, qty_remaining
      FROM public.stock_batches
      WHERE item_id = NEW.item_id
        AND model_label = v_model
        AND qty_remaining > 0
      ORDER BY received_date ASC, id ASC
      FOR UPDATE
    LOOP
      EXIT WHEN v_needed <= 0;
      v_take := LEAST(v_needed, v_batch.qty_remaining);

      UPDATE public.stock_batches
         SET qty_remaining = qty_remaining - v_take
       WHERE id = v_batch.id;

      IF v_first_split THEN
        NEW.quantity := -v_take;
        NEW.unit_price := v_batch.unit_price;
        NEW.balance_after := v_stock - v_take;
        NEW.batch_id := v_batch.id;
        NEW.model_label := v_batch.model_label;
        v_stock := v_stock - v_take;
        v_first_split := false;
      ELSE
        v_extra_row := NEW;
        v_extra_row.id := nextval('inventory_transactions_id_seq'::regclass);
        v_extra_row.quantity := -v_take;
        v_extra_row.unit_price := v_batch.unit_price;
        v_extra_row.balance_after := v_stock - v_take;
        v_extra_row.batch_id := v_batch.id;
        v_extra_row.model_label := v_batch.model_label;
        v_stock := v_stock - v_take;
        INSERT INTO public.inventory_transactions VALUES (v_extra_row.*);
      END IF;

      v_needed := v_needed - v_take;
    END LOOP;

    -- Pass 2: fallback to any remaining batches of this item if v_model alone was insufficient
    IF v_needed > 0 THEN
      FOR v_batch IN
        SELECT id, model_label, unit_price, qty_remaining
        FROM public.stock_batches
        WHERE item_id = NEW.item_id
          AND qty_remaining > 0
        ORDER BY received_date ASC, id ASC
        FOR UPDATE
      LOOP
        EXIT WHEN v_needed <= 0;
        v_take := LEAST(v_needed, v_batch.qty_remaining);

        UPDATE public.stock_batches
           SET qty_remaining = qty_remaining - v_take
         WHERE id = v_batch.id;

        IF v_first_split THEN
          NEW.quantity := -v_take;
          NEW.unit_price := v_batch.unit_price;
          NEW.balance_after := v_stock - v_take;
          NEW.batch_id := v_batch.id;
          NEW.model_label := v_batch.model_label;
          v_stock := v_stock - v_take;
          v_first_split := false;
        ELSE
          v_extra_row := NEW;
          v_extra_row.id := nextval('inventory_transactions_id_seq'::regclass);
          v_extra_row.quantity := -v_take;
          v_extra_row.unit_price := v_batch.unit_price;
          v_extra_row.balance_after := v_stock - v_take;
          v_extra_row.batch_id := v_batch.id;
          v_extra_row.model_label := v_batch.model_label;
          v_stock := v_stock - v_take;
          INSERT INTO public.inventory_transactions VALUES (v_extra_row.*);
        END IF;

        v_needed := v_needed - v_take;
      END LOOP;
    END IF;

    IF v_needed > 0 THEN
      RAISE EXCEPTION 'Baki batch stok tidak mencukupi untuk pelarasan item #% (kekurangan % unit).',
        NEW.item_id, v_needed;
    END IF;

    SELECT sb.unit_price
      INTO v_next_price
    FROM public.stock_batches sb
    WHERE sb.item_id = NEW.item_id
      AND sb.qty_remaining > 0
    ORDER BY sb.received_date ASC, sb.id ASC
    LIMIT 1;

    UPDATE public.items
       SET current_stock = v_new,
           unit_price = COALESCE(v_next_price, unit_price),
           updated_at = now()
     WHERE id = NEW.item_id;

    RETURN NEW;
  END IF;

  NEW.balance_after := v_new;
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Core RPC & Helper Fixes
-- ----------------------------------------------------------------------------

-- P1-02: _recalc_item_ledger_and_stock enforces intermediate >= 0 only post-cutover (>= 2026-11-01 MYT)
CREATE OR REPLACE FUNCTION public._recalc_item_ledger_and_stock(p_item_id integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_running integer := 0;
  v_tx record;
  v_next_price numeric;
BEGIN
  PERFORM set_config('app.allow_terimaan_mutation', 'true', true);

  FOR v_tx IN
    SELECT id, quantity, transaction_date
    FROM public.inventory_transactions
    WHERE item_id = p_item_id
    ORDER BY transaction_date ASC, id ASC
    FOR UPDATE
  LOOP
    v_running := v_running + v_tx.quantity;
    IF v_running < 0 AND v_tx.transaction_date >= '2026-11-01 00:00:00+08'::timestamptz THEN
      RAISE EXCEPTION 'Pindaan ditolak: baki stok item #% akan menjadi negatif (%).', p_item_id, v_running;
    END IF;

    UPDATE public.inventory_transactions
       SET balance_after = v_running
     WHERE id = v_tx.id;
  END LOOP;

  IF v_running < 0 THEN
    RAISE EXCEPTION 'Pindaan ditolak: baki akhir stok item #% akan menjadi negatif (%).', p_item_id, v_running;
  END IF;

  SELECT sb.unit_price
    INTO v_next_price
  FROM public.stock_batches sb
  WHERE sb.item_id = p_item_id
    AND sb.qty_remaining > 0
  ORDER BY sb.received_date ASC, sb.id ASC
  LIMIT 1;

  UPDATE public.items
     SET current_stock = v_running,
         unit_price = COALESCE(v_next_price, unit_price),
         updated_at = now()
   WHERE id = p_item_id;
END;
$$;

-- P0-01 & P0-04: run_annual_stock_closing
CREATE OR REPLACE FUNCTION public.run_annual_stock_closing(p_target_year integer DEFAULT NULL::integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_year integer := COALESCE(
    p_target_year,
    (EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer - 1)
  );
  v_current_yr integer := EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer;
BEGIN
  IF current_setting('role', true) = 'service_role'
     OR (
       current_setting('role', true) IN ('none', 'postgres')
       AND session_user IN ('postgres', 'supabase_admin')
     ) THEN
    NULL;
  ELSIF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Admin aktif boleh menjalankan penutupan stok tahunan.'
      USING ERRCODE = '42501';
  END IF;

  IF v_year >= v_current_yr THEN
    RAISE EXCEPTION 'Tahun kewangan % belum tamat dan belum boleh dikunci. Penutupan hanya dibenarkan untuk tahun lepas.',
      v_year;
  END IF;

  WITH tx_up_to_year AS (
    SELECT
      t.item_id,
      COALESCE(t.model_label, 'Model Lama') AS model_label,
      t.quantity,
      t.balance_after,
      COALESCE(NULLIF(t.unit_price, 0), i.unit_price, 0)::numeric(12, 4) AS eff_price,
      t.transaction_date,
      t.id AS tx_id,
      EXTRACT(YEAR FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer AS yr
    FROM public.inventory_transactions t
    JOIN public.items i ON i.id = t.item_id
    WHERE EXTRACT(YEAR FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer <= v_year
  ),
  year_flow AS (
    SELECT
      item_id,
      SUM(CASE WHEN yr = v_year AND quantity > 0 THEN quantity ELSE 0 END)::integer AS qty_in,
      SUM(CASE WHEN yr = v_year AND quantity < 0 THEN ABS(quantity) ELSE 0 END)::integer AS qty_out,
      COUNT(*)::integer AS total_tx_up_to_year
    FROM tx_up_to_year
    GROUP BY item_id
  ),
  model_out AS (
    SELECT
      item_id,
      model_label,
      SUM(CASE WHEN quantity < 0 THEN ABS(quantity) ELSE 0 END)::integer AS total_out_to_year
    FROM tx_up_to_year
    GROUP BY item_id, model_label
  ),
  in_layers AS (
    SELECT
      item_id,
      model_label,
      quantity,
      eff_price,
      COALESCE(
        SUM(quantity) OVER (
          PARTITION BY item_id, model_label
          ORDER BY transaction_date ASC, tx_id ASC
          ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ),
        0
      )::integer AS cum_in_before
    FROM tx_up_to_year
    WHERE quantity > 0
  ),
  fifo_val AS (
    SELECT
      il.item_id,
      ROUND(
        SUM(
          GREATEST(
            0,
            LEAST(il.quantity, (il.cum_in_before + il.quantity) - COALESCE(mo.total_out_to_year, 0))
          ) * il.eff_price
        ),
        2
      ) AS nilai_fifo
    FROM in_layers il
    LEFT JOIN model_out mo
      ON mo.item_id = il.item_id AND mo.model_label = il.model_label
    GROUP BY il.item_id
  ),
  latest_tx AS (
    SELECT DISTINCT ON (item_id) item_id, balance_after
    FROM tx_up_to_year
    ORDER BY item_id, transaction_date DESC, tx_id DESC
  ),
  prior_tx AS (
    SELECT DISTINCT ON (item_id) item_id, balance_after
    FROM tx_up_to_year
    WHERE yr < v_year
    ORDER BY item_id, transaction_date DESC, tx_id DESC
  ),
  first_year_tx AS (
    SELECT DISTINCT ON (item_id) item_id, (balance_after - quantity)::integer AS opening_before_first
    FROM tx_up_to_year
    WHERE yr = v_year
    ORDER BY item_id, transaction_date ASC, tx_id ASC
  ),
  later_tx AS (
    SELECT item_id, SUM(quantity)::integer AS net_after
    FROM public.inventory_transactions
    WHERE EXTRACT(YEAR FROM (transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer > v_year
    GROUP BY item_id
  )
  INSERT INTO public.annual_stock_closings (
    closing_year, item_id, kod, opening_qty, total_in, total_out,
    closing_qty, closing_fifo_value, closed_at
  )
  SELECT
    v_year,
    i.id,
    i.item_code,
    COALESCE(
      prev.closing_qty,
      pt.balance_after,
      fyt.opening_before_first,
      CASE WHEN v_year = v_current_yr THEN i.current_stock - COALESCE(lt_after.net_after, 0) ELSE 0 END,
      0
    )::integer AS opening_qty,
    COALESCE(yf.qty_in, 0)::integer AS total_in,
    COALESCE(yf.qty_out, 0)::integer AS total_out,
    COALESCE(
      lt.balance_after,
      CASE WHEN v_year = v_current_yr THEN i.current_stock ELSE 0 END,
      0
    )::integer AS closing_qty,
    COALESCE(
      fv.nilai_fifo,
      CASE
        WHEN v_year = v_current_yr AND COALESCE(yf.total_tx_up_to_year, 0) = 0
          THEN ROUND(COALESCE(i.current_stock, 0)::numeric * COALESCE(i.unit_price, 0)::numeric, 2)
        ELSE 0::numeric
      END,
      0::numeric
    ) AS closing_fifo_value,
    now()
  FROM public.items i
  LEFT JOIN public.annual_stock_closings prev
    ON prev.item_id = i.id AND prev.closing_year = v_year - 1
  LEFT JOIN year_flow yf ON yf.item_id = i.id
  LEFT JOIN fifo_val fv ON fv.item_id = i.id
  LEFT JOIN latest_tx lt ON lt.item_id = i.id
  LEFT JOIN prior_tx pt ON pt.item_id = i.id
  LEFT JOIN first_year_tx fyt ON fyt.item_id = i.id
  LEFT JOIN later_tx lt_after ON lt_after.item_id = i.id
  ORDER BY i.item_code ASC
  ON CONFLICT (closing_year, item_id) DO NOTHING;
END;
$$;

-- P0-01 & P1-08: get_kewps8
CREATE OR REPLACE FUNCTION public.get_kewps8(p_request_id integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_req public.requests%rowtype;
  v_dept text;
  v_user_name text;
  v_user_jawatan text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Tidak dibenarkan' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_req FROM public.requests WHERE id = p_request_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Permohonan tidak dijumpai';
  END IF;

  IF v_req.user_id IS DISTINCT FROM auth.uid()
     AND NOT public.is_officer()
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Tidak dibenarkan' USING ERRCODE = '42501';
  END IF;

  SELECT name INTO v_dept FROM public.departments WHERE id = v_req.department_id;
  SELECT full_name, jawatan INTO v_user_name, v_user_jawatan
  FROM public.users WHERE id = v_req.user_id;

  RETURN jsonb_build_object(
    'id', v_req.id,
    'bpsi_no', v_req.bpsi_no,
    'status', v_req.status,
    'department', v_dept,
    'request_date', v_req.request_date,
    'approved_at', v_req.approved_at,
    'received_at', v_req.received_at,
    'has_discrepancy', coalesce(v_req.has_discrepancy, false),
    'requester', jsonb_build_object(
        'name', coalesce(nullif(trim(v_req.requester_name), ''), v_user_name),
        'jawatan', coalesce(nullif(trim(v_req.requester_jawatan), ''), v_user_jawatan),
        'signature', v_req.requester_signature),
    'approver', jsonb_build_object(
        'name', v_req.approver_name, 'jawatan', v_req.approver_jawatan,
        'signature', v_req.approver_signature),
    'lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'name', i.name,
               'code', i.item_code,
               'unit', i.unit,
               'model_label', coalesce(ri.model_label, 'Model Lama'),
               'qty_requested', ri.qty_requested,
               'note_requester', ri.note_requester,
               'stock_before', ri.stock_before,
               'qty_approved', case when v_req.status in ('Approved','Received') then ri.qty_approved end,
               'note_officer', ri.note_officer,
               'qty_received', case when v_req.status = 'Received' then ri.qty_received end,
               'note_receipt', ri.note_receipt
             ) ORDER BY ri.id)
        FROM public.request_items ri JOIN public.items i ON i.id = ri.item_id
       WHERE ri.request_id = p_request_id), '[]'::jsonb)
  );
END;
$$;

-- P0-01 & P0-05: get_kad_stok_summaries
CREATE OR REPLACE FUNCTION public.get_kad_stok_summaries(p_year integer)
RETURNS TABLE(
  id text,
  no_kod text,
  perihal_stok text,
  almari text,
  kategori text,
  unit text,
  harga_seunit numeric,
  baki_semasa integer,
  nilai_stok numeric,
  paras_min integer,
  paras_menokok integer,
  paras_maks integer,
  quarter_closes integer[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF current_setting('role', true) = 'service_role'
     OR (
       current_setting('role', true) IN ('none', 'postgres')
       AND session_user IN ('postgres', 'supabase_admin')
     ) THEN
    NULL;
  ELSIF auth.uid() IS NULL OR NOT public.is_officer() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Pegawai atau Admin dibenarkan.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH current_yr AS (
    SELECT EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur'))::int AS yr
  ),
  tx_myt AS (
    SELECT
      t.item_id::text AS item_id,
      COALESCE(t.model_label, 'Model Lama') AS model_label,
      t.quantity,
      t.balance_after,
      COALESCE(NULLIF(t.unit_price, 0), i.unit_price, 0)::numeric(12, 4) AS eff_price,
      t.transaction_date,
      t.id AS tx_id,
      EXTRACT(YEAR FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::int AS yr,
      EXTRACT(QUARTER FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::int AS qtr
    FROM public.inventory_transactions t
    JOIN public.items i ON i.id = t.item_id
    WHERE EXTRACT(YEAR FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::int <= p_year
  ),
  item_year_agg AS (
    SELECT
      item_id,
      SUM(CASE WHEN yr = p_year AND quantity < 0 THEN ABS(quantity) ELSE 0 END)::int AS annual_out,
      COUNT(*)::int AS tx_count
    FROM tx_myt
    GROUP BY item_id
  ),
  model_out_agg AS (
    SELECT
      item_id,
      model_label,
      SUM(CASE WHEN quantity < 0 THEN ABS(quantity) ELSE 0 END)::int AS total_out_to_year
    FROM tx_myt
    GROUP BY item_id, model_label
  ),
  in_layers AS (
    SELECT
      item_id,
      model_label,
      quantity,
      eff_price,
      COALESCE(
        SUM(quantity) OVER (
          PARTITION BY item_id, model_label
          ORDER BY transaction_date ASC, tx_id ASC
          ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ),
        0
      )::int AS cum_in_before
    FROM tx_myt
    WHERE quantity > 0
  ),
  fifo_val AS (
    SELECT
      il.item_id,
      ROUND(
        SUM(
          GREATEST(
            0,
            LEAST(il.quantity, (il.cum_in_before + il.quantity) - COALESCE(moa.total_out_to_year, 0))
          ) * il.eff_price
        ),
        2
      ) AS nilai_fifo
    FROM in_layers il
    LEFT JOIN model_out_agg moa
      ON moa.item_id = il.item_id AND moa.model_label = il.model_label
    GROUP BY il.item_id
  ),
  latest_tx AS (
    SELECT DISTINCT ON (item_id)
      item_id,
      balance_after
    FROM tx_myt
    ORDER BY item_id, transaction_date DESC, tx_id DESC
  ),
  q_last_tx AS (
    SELECT DISTINCT ON (item_id, yr, qtr)
      item_id,
      yr,
      qtr,
      balance_after
    FROM tx_myt
    WHERE yr IN (p_year - 1, p_year)
    ORDER BY item_id, yr, qtr, transaction_date DESC, tx_id DESC
  ),
  pre_window_bal AS (
    SELECT DISTINCT ON (item_id)
      item_id,
      balance_after
    FROM tx_myt
    WHERE yr < p_year - 1
    ORDER BY item_id, transaction_date DESC, tx_id DESC
  ),
  q_grid AS (
    SELECT y AS yr, q AS qtr, ((y - (p_year - 1)) * 4 + q) AS slot
    FROM generate_series(p_year - 1, p_year) AS y
    CROSS JOIN generate_series(1, 4) AS q
  ),
  q_grouped AS (
    SELECT
      i.id::text AS item_id,
      g.slot,
      qlt.balance_after AS raw_bal,
      pwb.balance_after AS pre_bal,
      COUNT(qlt.balance_after) OVER (PARTITION BY i.id ORDER BY g.slot) AS grp
    FROM public.items i
    CROSS JOIN q_grid g
    LEFT JOIN q_last_tx qlt
      ON qlt.item_id = i.id::text AND qlt.yr = g.yr AND qlt.qtr = g.qtr
    LEFT JOIN pre_window_bal pwb
      ON pwb.item_id = i.id::text
    WHERE i.is_active IS NOT FALSE
  ),
  q_filled AS (
    SELECT
      item_id,
      slot,
      GREATEST(
        0,
        COALESCE(
          FIRST_VALUE(raw_bal) OVER (PARTITION BY item_id, grp ORDER BY slot),
          pre_bal,
          0
        )
      )::int AS slot_bal
    FROM q_grouped
  ),
  q_series AS (
    SELECT
      item_id,
      ARRAY_AGG(slot_bal ORDER BY slot ASC) AS closes
    FROM q_filled
    GROUP BY item_id
  )
  SELECT
    i.id::text AS id,
    i.item_code AS no_kod,
    i.name AS perihal_stok,
    UPPER(COALESCE(NULLIF(TRIM(cab.name), ''), 'TIADA ALMARI')) AS almari,
    COALESCE(NULLIF(TRIM(cat.name), ''), 'Umum') AS kategori,
    UPPER(COALESCE(NULLIF(TRIM(i.unit), ''), 'UNIT')) AS unit,
    COALESCE(i.unit_price, 0) AS harga_seunit,
    COALESCE(
      asc_row.closing_qty,
      lt.balance_after,
      CASE WHEN p_year = cy.yr THEN i.current_stock ELSE 0 END,
      0
    )::int AS baki_semasa,
    COALESCE(
      asc_row.closing_fifo_value,
      fv.nilai_fifo,
      CASE
        WHEN p_year = cy.yr AND COALESCE(agg.tx_count, 0) = 0
          THEN ROUND(COALESCE(i.current_stock, 0) * COALESCE(i.unit_price, 0), 2)
        ELSE 0::numeric
      END,
      0::numeric
    ) AS nilai_stok,
    GREATEST(1, COALESCE(NULLIF(i.minimum_stock, 0), ROUND(COALESCE(agg.annual_out, 0) / 12.0)::int)) AS paras_min,
    GREATEST(
      GREATEST(1, COALESCE(NULLIF(i.minimum_stock, 0), ROUND(COALESCE(agg.annual_out, 0) / 12.0)::int)) + 1,
      ROUND((COALESCE(agg.annual_out, 0) / 12.0) * 2)::int
    ) AS paras_menokok,
    GREATEST(
      GREATEST(1, COALESCE(NULLIF(i.minimum_stock, 0), ROUND(COALESCE(agg.annual_out, 0) / 12.0)::int)) + 2,
      ROUND((COALESCE(agg.annual_out, 0) / 12.0) * 3)::int
    ) AS paras_maks,
    COALESCE(qs.closes, ARRAY[]::int[]) AS quarter_closes
  FROM public.items i
  CROSS JOIN current_yr cy
  LEFT JOIN public.categories cat ON cat.id = i.category_id
  LEFT JOIN public.cabinets cab ON cab.id = i.cabinet_id
  LEFT JOIN public.annual_stock_closings asc_row
    ON asc_row.item_id = i.id AND asc_row.closing_year = p_year
  LEFT JOIN item_year_agg agg ON agg.item_id = i.id::text
  LEFT JOIN fifo_val fv ON fv.item_id = i.id::text
  LEFT JOIN latest_tx lt ON lt.item_id = i.id::text
  LEFT JOIN q_series qs ON qs.item_id = i.id::text
  WHERE i.is_active IS NOT FALSE
    AND (
      asc_row.item_id IS NOT NULL
      OR COALESCE(agg.tx_count, 0) > 0
      OR p_year = cy.yr
    )
  ORDER BY i.item_code ASC;
END;
$$;

-- P0-01: generate_kew_ps_number (require officer/admin + whitelist prefix)
CREATE OR REPLACE FUNCTION public.generate_kew_ps_number(p_prefix text DEFAULT 'BPSI'::text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_year INT := EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur'))::INT;
  v_next INT;
  v_clean_prefix TEXT := UPPER(BTRIM(COALESCE(p_prefix, '')));
BEGIN
  IF current_setting('role', true) = 'service_role'
     OR (
       current_setting('role', true) IN ('none', 'postgres')
       AND session_user IN ('postgres', 'supabase_admin')
     ) THEN
    NULL;
  ELSIF auth.uid() IS NULL OR NOT public.is_officer() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Pegawai atau Admin dibenarkan menjana nombor dokumen.'
      USING ERRCODE = '42501';
  END IF;

  IF v_clean_prefix NOT IN ('BPSI', 'KEW.PS-8') THEN
    RAISE EXCEPTION 'Awalan dokumen tidak sah: % (hanya BPSI atau KEW.PS-8 dibenarkan).', p_prefix;
  END IF;

  INSERT INTO yearly_sequences (prefix, seq_year, last_number)
  VALUES (v_clean_prefix, v_year, 1)
  ON CONFLICT (prefix, seq_year)
  DO UPDATE SET last_number = yearly_sequences.last_number + 1
  RETURNING last_number INTO v_next;

  RETURN v_clean_prefix || '/' || v_year::TEXT || '/' || LPAD(v_next::TEXT, 5, '0');
END;
$$;

-- P2-02: admin_override_approve_request (block self-approval + require signature_data)
CREATE OR REPLACE FUNCTION public.admin_override_approve_request(p_request_id integer, p_lines jsonb, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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
$$;

-- P0-04, P1-03, P2-03: add_item_with_opening_stock
CREATE OR REPLACE FUNCTION public.add_item_with_opening_stock(
  p_item_code text,
  p_name text,
  p_category_id integer DEFAULT NULL::integer,
  p_subcategory_id integer DEFAULT NULL::integer,
  p_cabinet_id integer DEFAULT NULL::integer,
  p_unit text DEFAULT 'Unit'::text,
  p_unit_price numeric DEFAULT 0,
  p_minimum_stock integer DEFAULT 5,
  p_search_keywords text DEFAULT NULL::text,
  p_opening_qty integer DEFAULT 0,
  p_opening_unit_price numeric DEFAULT NULL::numeric,
  p_opening_model_label text DEFAULT 'Model Lama'::text,
  p_opening_date timestamp with time zone DEFAULT NULL::timestamp with time zone
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_code text := BTRIM(COALESCE(p_item_code, ''));
  v_name text := BTRIM(COALESCE(p_name, ''));
  v_unit text := COALESCE(NULLIF(BTRIM(p_unit), ''), 'Unit');
  v_base_price numeric(12, 4) := GREATEST(0, COALESCE(p_unit_price, 0));
  v_open_qty integer := COALESCE(p_opening_qty, 0);
  v_open_price numeric(12, 4) := GREATEST(0, COALESCE(p_opening_unit_price, v_base_price, 0));
  v_model text := COALESCE(NULLIF(BTRIM(p_opening_model_label), ''), 'Model Lama');
  v_open_date timestamptz := COALESCE(p_opening_date, now());
  v_open_yr integer;
  v_item_id integer;
  v_batch_id bigint;
  v_tx_id integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Admin aktif boleh menambah item baharu.' USING ERRCODE = '42501';
  END IF;

  IF v_code = '' OR v_name = '' THEN
    RAISE EXCEPTION 'Kod stok dan nama item wajib diisi.';
  END IF;

  IF v_open_qty < 0 THEN
    RAISE EXCEPTION 'Kuantiti stok awal tidak boleh negatif.';
  END IF;

  IF v_model NOT IN ('Model Lama', 'Model Baru') THEN
    RAISE EXCEPTION 'Label model tidak sah. Pilih Model Lama atau Model Baru.';
  END IF;

  IF v_open_qty > 0 THEN
    v_open_yr := EXTRACT(YEAR FROM (v_open_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer;
    IF EXISTS (SELECT 1 FROM public.annual_stock_closings WHERE closing_year = v_open_yr) THEN
      RAISE EXCEPTION 'Tahun kewangan % telah ditutup dan dikunci. Stok awal tidak boleh direkodkan dalam tahun ini.', v_open_yr;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.items WHERE LOWER(BTRIM(item_code)) = LOWER(v_code)) THEN
    RAISE EXCEPTION 'Kod stok "%" sudah wujud dalam sistem. Sila gunakan kod lain.', v_code;
  END IF;

  BEGIN
    INSERT INTO public.items (
      item_code, name, category_id, subcategory_id, cabinet_id,
      unit, unit_price, minimum_stock, current_stock, search_keywords, is_active
    ) VALUES (
      v_code, v_name, p_category_id, p_subcategory_id, p_cabinet_id,
      v_unit,
      CASE WHEN v_open_qty > 0 AND v_open_price > 0 THEN v_open_price ELSE v_base_price END,
      GREATEST(0, COALESCE(p_minimum_stock, 0)),
      0,
      NULLIF(BTRIM(COALESCE(p_search_keywords, '')), ''),
      true
    )
    RETURNING id INTO v_item_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'Kod stok "%" sudah wujud dalam sistem. Sila gunakan kod lain.', v_code;
  END;

  IF v_open_qty > 0 THEN
    INSERT INTO public.stock_batches (
      item_id, model_label, unit_price, qty_received, qty_remaining, received_date
    ) VALUES (
      v_item_id, v_model, v_open_price, v_open_qty, v_open_qty, v_open_date
    )
    RETURNING id INTO v_batch_id;

    INSERT INTO public.inventory_transactions (
      item_id, transaction_type, quantity, transaction_date, unit_price,
      reference_no, remarks, created_by, batch_id, model_label
    ) VALUES (
      v_item_id, 'OPENING', v_open_qty, v_open_date, v_open_price,
      'BAKI-AWAL', 'Baki awal pendaftaran item baharu', auth.uid(), v_batch_id, v_model
    )
    RETURNING id INTO v_tx_id;

    UPDATE public.stock_batches
       SET source_transaction_id = v_tx_id
     WHERE id = v_batch_id;
  END IF;

  INSERT INTO public.audit_logs (
    table_name, record_id, action, reason, before_data, after_data, performed_by
  ) VALUES (
    'items',
    v_item_id::text,
    'CREATE_ITEM',
    CASE
      WHEN v_open_qty > 0 THEN 'Pendaftaran item baharu berserta stok awal (' || v_open_qty || ' ' || v_unit || ', ' || v_model || ')'
      ELSE 'Pendaftaran item baharu (stok awal 0)'
    END,
    NULL,
    jsonb_build_object(
      'id', v_item_id, 'item_code', v_code, 'name', v_name, 'unit', v_unit,
      'opening_qty', v_open_qty, 'opening_unit_price', v_open_price,
      'model_label', v_model, 'batch_id', v_batch_id, 'transaction_id', v_tx_id
    ),
    auth.uid()
  );

  RETURN jsonb_build_object(
    'ok', true, 'item_id', v_item_id, 'batch_id', v_batch_id, 'transaction_id', v_tx_id
  );
END;
$$;

-- P0-04 & P1-03: record_stock_receipt_batch
CREATE OR REPLACE FUNCTION public.record_stock_receipt_batch(p_rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_row jsonb;
  v_item_id integer;
  v_supplier text;
  v_ref_no text;
  v_tx_date timestamptz;
  v_tx_yr integer;
  v_max_date timestamptz;
  v_qty integer;
  v_in_price numeric(12, 4);
  v_old_price numeric(12, 4);
  v_final_price numeric(12, 4);
  v_model text;
  v_batch_id bigint;
  v_tx_id integer;
  v_inserted integer := 0;
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL OR NOT public.is_officer() THEN
    RAISE EXCEPTION 'Hanya Pegawai atau Admin dibenarkan merekod terimaan stok.'
      USING ERRCODE = '42501';
  END IF;

  IF p_rows IS NULL OR jsonb_array_length(p_rows) = 0 THEN
    RAISE EXCEPTION 'Tiada rekod penerimaan stok untuk disimpan.';
  END IF;

  FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    v_item_id := (v_row->>'item_id')::integer;
    v_supplier := COALESCE(NULLIF(TRIM(v_row->>'supplier'), ''), 'TERIMAAN STOK');
    v_ref_no := COALESCE(NULLIF(TRIM(v_row->>'reference_no'), ''), 'RESTOCK');
    v_tx_date := COALESCE(NULLIF(TRIM(v_row->>'receipt_date'), '')::timestamptz, NOW());
    v_qty := (v_row->>'quantity')::integer;
    v_in_price := ROUND(COALESCE((v_row->>'unit_price')::numeric, 0), 4);
    v_model := COALESCE(NULLIF(TRIM(v_row->>'model_label'), ''), 'Model Lama');

    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Kuantiti penerimaan mesti lebih daripada 0.';
    END IF;
    IF v_model NOT IN ('Model Lama', 'Model Baru') THEN
      RAISE EXCEPTION 'Label model tidak sah: %. Pilih Model Lama atau Model Baru.', v_model;
    END IF;

    v_tx_yr := EXTRACT(YEAR FROM (v_tx_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer;
    IF EXISTS (SELECT 1 FROM public.annual_stock_closings WHERE closing_year = v_tx_yr) THEN
      RAISE EXCEPTION 'Tahun kewangan % telah ditutup dan dikunci. Rekod terimaan tidak boleh disimpan dalam tahun ini.', v_tx_yr;
    END IF;

    SELECT COALESCE(unit_price, 0) INTO v_old_price FROM public.items WHERE id = v_item_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Item ID % tidak dijumpai.', v_item_id;
    END IF;

    SELECT MAX(transaction_date) INTO v_max_date
    FROM public.inventory_transactions
    WHERE item_id = v_item_id;

    v_final_price := CASE WHEN v_in_price > 0 THEN v_in_price ELSE v_old_price END;

    INSERT INTO public.stock_batches (
      item_id, model_label, unit_price, qty_received, qty_remaining, received_date
    ) VALUES (
      v_item_id, v_model, v_final_price, v_qty, v_qty, v_tx_date
    )
    RETURNING id INTO v_batch_id;

    INSERT INTO public.inventory_transactions (
      item_id, transaction_type, quantity, unit_price, reference_no,
      supplier_name, remarks, transaction_date, created_by, batch_id, model_label
    ) VALUES (
      v_item_id, 'RESTOCK', v_qty, v_final_price, v_ref_no,
      v_supplier, v_supplier, v_tx_date, v_user_id, v_batch_id, v_model
    )
    RETURNING id INTO v_tx_id;

    UPDATE public.stock_batches SET source_transaction_id = v_tx_id WHERE id = v_batch_id;

    -- P1-03: Recalculate ledger balance_after when inserting a backdated receipt
    IF v_max_date IS NOT NULL AND v_tx_date < v_max_date THEN
      PERFORM public._recalc_item_ledger_and_stock(v_item_id);
    END IF;

    v_inserted := v_inserted + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'inserted', v_inserted);
END;
$$;

-- P0-04: edit_terimaan_entry (check BOTH old and new MYT years against annual_stock_closings)
CREATE OR REPLACE FUNCTION public.edit_terimaan_entry(
  p_transaction_id integer,
  p_quantity integer,
  p_unit_price numeric,
  p_received_date timestamp with time zone,
  p_model_label text,
  p_reason text,
  p_item_id integer DEFAULT NULL::integer,
  p_supplier text DEFAULT NULL::text,
  p_reference_no text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_reason text := BTRIM(COALESCE(p_reason, ''));
  v_model text := COALESCE(NULLIF(BTRIM(p_model_label), ''), 'Model Lama');
  v_tx public.inventory_transactions%ROWTYPE;
  v_batch public.stock_batches%ROWTYPE;
  v_has_batch boolean := false;
  v_qty_issued integer := 0;
  v_target_item_id integer;
  v_new_price numeric(12, 4) := GREATEST(0, COALESCE(p_unit_price, 0));
  v_new_date timestamptz;
  v_old_yr integer;
  v_new_yr integer;
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Admin aktif boleh menyunting rekod terimaan.' USING ERRCODE = '42501';
  END IF;

  IF v_reason = '' THEN RAISE EXCEPTION 'Sebab pindaan wajib diisi.'; END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 THEN RAISE EXCEPTION 'Kuantiti terimaan mesti lebih daripada 0.'; END IF;
  IF v_model NOT IN ('Model Lama', 'Model Baru') THEN RAISE EXCEPTION 'Label model tidak sah. Pilih Model Lama atau Model Baru.'; END IF;

  SELECT * INTO v_tx FROM public.inventory_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rekod transaksi #% tidak dijumpai.', p_transaction_id; END IF;

  IF v_tx.transaction_type NOT IN ('OPENING', 'RESTOCK') OR v_tx.quantity <= 0 THEN
    RAISE EXCEPTION 'Rekod KELUARAN / JUALAN SISA yang terikat pada KEW.PS-8 / No. BPSI tidak boleh dipinda secara terus. Sila gunakan catatan Pelarasan.';
  END IF;

  v_target_item_id := COALESCE(p_item_id, v_tx.item_id);
  v_new_date := COALESCE(p_received_date, v_tx.transaction_date);

  v_old_yr := EXTRACT(YEAR FROM (v_tx.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer;
  v_new_yr := EXTRACT(YEAR FROM (v_new_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer;

  IF EXISTS (SELECT 1 FROM public.annual_stock_closings WHERE closing_year = v_old_yr) THEN
    RAISE EXCEPTION 'Rekod terimaan dalam tahun kewangan % yang telah ditutup tidak boleh dipinda.', v_old_yr;
  END IF;
  IF EXISTS (SELECT 1 FROM public.annual_stock_closings WHERE closing_year = v_new_yr) THEN
    RAISE EXCEPTION 'Tarikh baharu berada dalam tahun kewangan % yang telah ditutup dan dikunci.', v_new_yr;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.items WHERE id = v_target_item_id) THEN
    RAISE EXCEPTION 'Item sasaran #% tidak dijumpai.', v_target_item_id;
  END IF;

  SELECT * INTO v_batch
  FROM public.stock_batches
  WHERE id = v_tx.batch_id OR source_transaction_id = v_tx.id
  ORDER BY id ASC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    v_has_batch := true;
    v_qty_issued := GREATEST(0, v_batch.qty_received - v_batch.qty_remaining);
  ELSE
    v_qty_issued := 0;
  END IF;

  IF p_quantity < v_qty_issued THEN
    RAISE EXCEPTION 'Kuantiti baharu (%) tidak boleh kurang daripada % unit yang telah dikeluarkan daripada batch ini.',
      p_quantity, v_qty_issued;
  END IF;

  IF v_target_item_id <> v_tx.item_id AND v_qty_issued > 0 THEN
    RAISE EXCEPTION 'Item tidak boleh ditukar kerana % unit daripada rekod terimaan ini telah dikeluarkan.', v_qty_issued;
  END IF;

  IF v_has_batch AND v_model <> v_batch.model_label AND v_qty_issued > 0 THEN
    RAISE EXCEPTION 'Model tidak boleh ditukar kerana % unit daripada rekod terimaan ini telah dikeluarkan.', v_qty_issued;
  END IF;

  v_before := jsonb_build_object(
    'transaction_id', v_tx.id, 'item_id', v_tx.item_id, 'transaction_type', v_tx.transaction_type,
    'quantity', v_tx.quantity, 'unit_price', v_tx.unit_price, 'transaction_date', v_tx.transaction_date,
    'model_label', v_tx.model_label, 'supplier_name', v_tx.supplier_name, 'remarks', v_tx.remarks,
    'reference_no', v_tx.reference_no, 'batch_id', CASE WHEN v_has_batch THEN v_batch.id ELSE NULL END,
    'qty_issued', v_qty_issued
  );

  PERFORM set_config('app.allow_terimaan_mutation', 'true', true);

  IF v_has_batch THEN
    UPDATE public.stock_batches
       SET item_id = v_target_item_id, model_label = v_model, unit_price = v_new_price,
           qty_received = p_quantity, qty_remaining = p_quantity - v_qty_issued, received_date = v_new_date
     WHERE id = v_batch.id;
  ELSE
    INSERT INTO public.stock_batches (
      item_id, model_label, unit_price, qty_received, qty_remaining, received_date, source_transaction_id
    ) VALUES (
      v_target_item_id, v_model, v_new_price, p_quantity, p_quantity, v_new_date, v_tx.id
    )
    RETURNING * INTO v_batch;
    v_has_batch := true;
  END IF;

  UPDATE public.inventory_transactions
     SET item_id = v_target_item_id, quantity = p_quantity, unit_price = v_new_price,
         transaction_date = v_new_date, model_label = v_model, batch_id = v_batch.id,
         supplier_name = CASE WHEN p_supplier IS NOT NULL THEN NULLIF(BTRIM(p_supplier), '') ELSE supplier_name END,
         remarks = CASE WHEN p_supplier IS NOT NULL THEN COALESCE(NULLIF(BTRIM(p_supplier), ''), remarks) ELSE remarks END,
         reference_no = CASE WHEN p_reference_no IS NOT NULL THEN COALESCE(NULLIF(BTRIM(p_reference_no), ''), reference_no) ELSE reference_no END
   WHERE id = v_tx.id;

  PERFORM public._recalc_item_ledger_and_stock(v_tx.item_id);
  IF v_target_item_id <> v_tx.item_id THEN
    PERFORM public._recalc_item_ledger_and_stock(v_target_item_id);
  END IF;

  v_after := jsonb_build_object(
    'transaction_id', v_tx.id, 'item_id', v_target_item_id, 'transaction_type', v_tx.transaction_type,
    'quantity', p_quantity, 'unit_price', v_new_price, 'transaction_date', v_new_date,
    'model_label', v_model,
    'supplier_name', CASE WHEN p_supplier IS NOT NULL THEN NULLIF(BTRIM(p_supplier), '') ELSE v_tx.supplier_name END,
    'reference_no', CASE WHEN p_reference_no IS NOT NULL THEN COALESCE(NULLIF(BTRIM(p_reference_no), ''), v_tx.reference_no) ELSE v_tx.reference_no END,
    'batch_id', v_batch.id, 'qty_remaining', p_quantity - v_qty_issued
  );

  INSERT INTO public.audit_logs (
    table_name, record_id, action, reason, before_data, after_data, performed_by
  ) VALUES (
    'inventory_transactions', v_tx.id::text, 'EDIT_TERIMAAN', v_reason, v_before, v_after, auth.uid()
  );

  RETURN jsonb_build_object('ok', true, 'transaction_id', v_tx.id, 'after', v_after);
END;
$$;

-- P0-04: delete_terimaan_entry (closed-year guard)
CREATE OR REPLACE FUNCTION public.delete_terimaan_entry(p_transaction_id integer, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_reason text := BTRIM(COALESCE(p_reason, ''));
  v_tx public.inventory_transactions%ROWTYPE;
  v_batch public.stock_batches%ROWTYPE;
  v_has_batch boolean := false;
  v_qty_issued integer := 0;
  v_curr_stock integer := 0;
  v_tx_yr integer;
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

  v_tx_yr := EXTRACT(YEAR FROM (v_tx.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer;
  IF EXISTS (SELECT 1 FROM public.annual_stock_closings WHERE closing_year = v_tx_yr) THEN
    RAISE EXCEPTION 'Rekod terimaan dalam tahun kewangan % yang telah ditutup tidak boleh dipadam.', v_tx_yr;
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

-- P2-01: delete_or_archive_item (block archiving while current_stock > 0)
CREATE OR REPLACE FUNCTION public.delete_or_archive_item(p_item_id integer, p_reason text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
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
$$;

-- P2-07: Fix mojibake in confirm_receipt & drop unused confirm_request_receipt
CREATE OR REPLACE FUNCTION public.confirm_receipt(p_request_id integer, p_lines jsonb, p_note text DEFAULT NULL::text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_me   public.users%rowtype;
  v_req  public.requests%rowtype;
  l      record;
  v_disc boolean;
  v_note text;
BEGIN
  SELECT * INTO v_me FROM public.users WHERE id = auth.uid() AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Akaun tidak aktif atau sesi telah tamat. Sila log masuk semula.';
  END IF;

  SELECT * INTO v_req FROM public.requests
   WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Permohonan #% tidak dijumpai.', p_request_id;
  END IF;

  IF v_req.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'Akaun yang sedang log masuk bukan pemilik permohonan ini. Sila log masuk semula menggunakan akaun pemohon.';
  END IF;

  IF lower(btrim(coalesce(v_req.status, ''))) NOT IN ('approved', 'approved (modified)') THEN
    RAISE EXCEPTION 'Permohonan ini tidak lagi berstatus Diluluskan (status semasa: %).', coalesce(v_req.status, '-');
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' THEN
    RAISE EXCEPTION 'Data penerimaan tidak sah';
  END IF;

  FOR l IN SELECT (e->>'id')::integer AS id,
                  (e->>'qty_received')::integer AS qty,
                  nullif(btrim(e->>'note'), '') AS note
           FROM jsonb_array_elements(p_lines) e
  LOOP
    UPDATE public.request_items
       SET qty_received = l.qty, note_receipt = l.note
     WHERE id = l.id AND request_id = p_request_id
       AND l.qty IS NOT NULL AND l.qty BETWEEN 0 AND coalesce(qty_approved, 0);
    IF NOT FOUND THEN RAISE EXCEPTION 'Kuantiti diterima tidak sah'; END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM public.request_items ri
     WHERE ri.request_id = p_request_id AND coalesce(ri.qty_approved, 0) > 0
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_lines) e WHERE (e->>'id')::integer = ri.id)
  ) THEN
    RAISE EXCEPTION 'Semua item yang diluluskan perlu disahkan';
  END IF;

  v_disc := EXISTS (SELECT 1 FROM public.request_items
                     WHERE request_id = p_request_id AND coalesce(qty_received, 0) < coalesce(qty_approved, 0));

  IF v_disc AND coalesce(btrim(p_note), '') <> '' THEN
    UPDATE public.request_items
       SET note_receipt = btrim(p_note)
     WHERE request_id = p_request_id AND coalesce(qty_received, 0) < coalesce(qty_approved, 0)
       AND coalesce(btrim(note_receipt), '') = '';
  END IF;

  IF v_disc THEN
    IF EXISTS (SELECT 1 FROM public.request_items
                WHERE request_id = p_request_id AND coalesce(qty_received, 0) < coalesce(qty_approved, 0)
                  AND coalesce(btrim(note_receipt), '') = '')
       AND coalesce(btrim(p_note), '') = '' THEN
      RAISE EXCEPTION 'Catatan diperlukan bagi item yang diterima kurang';
    END IF;

    v_note := coalesce(
      nullif(btrim(p_note), ''),
      (SELECT string_agg(i.name || ': ' || ri.qty_received || '/' || ri.qty_approved
                         || coalesce(' (' || ri.note_receipt || ')', ''), '; ' ORDER BY ri.id)
         FROM public.request_items ri JOIN public.items i ON i.id = ri.item_id
        WHERE ri.request_id = p_request_id AND coalesce(ri.qty_received, 0) < coalesce(ri.qty_approved, 0)));
  END IF;

  UPDATE public.requests
     SET status = 'Received', received_at = now(), has_discrepancy = v_disc,
         discrepancy_note = CASE WHEN v_disc THEN v_note END
   WHERE id = p_request_id;

  INSERT INTO public.notifications (request_id, recipient_role, type, title, message)
  VALUES (
    p_request_id,
    'Officer',
    CASE WHEN v_disc THEN 'discrepancy' ELSE 'receipt_verified' END,
    CASE WHEN v_disc THEN 'Perbezaan Penerimaan #' ELSE 'Penerimaan Disahkan #' END || p_request_id::text,
    v_me.full_name || CASE WHEN v_disc
         THEN ' melaporkan perbezaan kuantiti: ' || v_note
         ELSE ' telah mengesahkan penerimaan lengkap.' END
  );

  INSERT INTO public.notifications (request_id, recipient_role, type, title, message)
  VALUES (
    p_request_id,
    'Admin',
    CASE WHEN v_disc THEN 'discrepancy' ELSE 'receipt_verified' END,
    'Peringatan No. BPSI — Permohonan #' || p_request_id::text,
    v_me.full_name || CASE WHEN v_disc
         THEN ' mengesahkan penerimaan (dengan perbezaan: ' || v_note || '). Sila masukkan No. BPSI untuk Permohonan #' || p_request_id::text || '.'
         ELSE ' telah mengesahkan penerimaan lengkap. Sila masukkan No. BPSI untuk Permohonan #' || p_request_id::text || '.' END
  );
END;
$$;

DROP FUNCTION IF EXISTS public.confirm_request_receipt(bigint, jsonb, text);

-- ----------------------------------------------------------------------------
-- 6. P1-01 & P1-05: Analytics & Metabase bi_reader Alignment
-- ----------------------------------------------------------------------------

-- P1-05: Add is_disposal boolean as 11th column on v_analytics_top_items
CREATE OR REPLACE VIEW public.v_analytics_top_items AS
SELECT
  l.tahun,
  l.suku,
  l.almari,
  l.kategori,
  l.no_kod,
  l.nama_item,
  l.unit,
  (count(*))::integer AS bil_pengeluaran,
  (sum(l.keluaran_kuantiti))::integer AS jumlah_keluaran_qty,
  round(sum(l.keluaran_jumlah), 2) AS jumlah_keluaran_rm,
  (upper(TRIM(BOTH FROM COALESCE(l.no_dokumen, ''::text))) ~~ '%JUALAN SISA%'::text) AS is_disposal
FROM public.v_kewps3_ledger l
WHERE l.jenis_transaksi = 'ISSUE'::text
GROUP BY
  l.tahun,
  l.suku,
  l.almari,
  l.kategori,
  l.no_kod,
  l.nama_item,
  l.unit,
  (upper(TRIM(BOTH FROM COALESCE(l.no_dokumen, ''::text))) ~~ '%JUALAN SISA%'::text);

-- P1-05: Align v_analytics_dept_consumption with FIFO v_kewps3_ledger (exact RM 46,943.06 ops)
CREATE OR REPLACE VIEW public.v_analytics_dept_consumption AS
SELECT
  l.tahun,
  l.suku,
  l.almari,
  l.kategori,
  COALESCE(l.jabatan_kod, 'LAIN-LAIN'::text) AS jabatan_kod,
  COALESCE(
    NULLIF(TRIM(BOTH FROM d.name), ''::text),
    NULLIF(TRIM(BOTH FROM rd.name), ''::text),
    NULLIF(TRIM(BOTH FROM t.remarks), ''::text),
    'LAIN-LAIN'::text
  ) AS jabatan_nama,
  (count(*))::integer AS bil_transaksi,
  (sum(l.keluaran_kuantiti))::integer AS jumlah_kuantiti,
  round(sum(l.keluaran_jumlah), 2) AS jumlah_rm,
  (upper(TRIM(BOTH FROM COALESCE(l.no_dokumen, ''::text))) ~~ '%JUALAN SISA%'::text) AS is_disposal
FROM public.v_kewps3_ledger l
JOIN public.inventory_transactions t ON t.id = l.transaction_id
LEFT JOIN public.requests r ON r.id = t.request_id
LEFT JOIN public.departments d ON d.id = t.department_id
LEFT JOIN public.departments rd ON rd.id = r.department_id
WHERE l.jenis_transaksi = 'ISSUE'::text
GROUP BY
  l.tahun,
  l.suku,
  l.almari,
  l.kategori,
  COALESCE(l.jabatan_kod, 'LAIN-LAIN'::text),
  COALESCE(
    NULLIF(TRIM(BOTH FROM d.name), ''::text),
    NULLIF(TRIM(BOTH FROM rd.name), ''::text),
    NULLIF(TRIM(BOTH FROM t.remarks), ''::text),
    'LAIN-LAIN'::text
  ),
  (upper(TRIM(BOTH FROM COALESCE(l.no_dokumen, ''::text))) ~~ '%JUALAN SISA%'::text);

-- Filter top_items by p_include_disposal in get_admin_analytics_bundle
CREATE OR REPLACE FUNCTION public.get_admin_analytics_bundle(p_include_disposal boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: Admin access required'
      USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'generated_at', NOW(),
    'include_disposal', COALESCE(p_include_disposal, false),
    'monthly_flow', COALESCE(
      (SELECT jsonb_agg(
         jsonb_build_object(
           'tahun', m.tahun,
           'bulan', m.bulan,
           'bulan_nama', m.bulan_nama,
           'suku', m.suku,
           'almari', m.almari,
           'jenis_transaksi', m.jenis_transaksi,
           'bil_transaksi', m.bil_transaksi,
           'jumlah_kuantiti', CASE WHEN p_include_disposal THEN m.jumlah_kuantiti + m.pelupusan_qty ELSE m.jumlah_kuantiti END,
           'jumlah_rm', CASE WHEN p_include_disposal THEN ROUND(m.jumlah_rm + m.pelupusan_rm, 2) ELSE m.jumlah_rm END,
           'terimaan_qty', m.terimaan_qty,
           'terimaan_rm', m.terimaan_rm,
           'keluaran_qty', CASE WHEN p_include_disposal THEN m.keluaran_qty + m.pelupusan_qty ELSE m.keluaran_qty END,
           'keluaran_rm', CASE WHEN p_include_disposal THEN ROUND(m.keluaran_rm + m.pelupusan_rm, 2) ELSE m.keluaran_rm END,
           'pelupusan_qty', m.pelupusan_qty,
           'pelupusan_rm', m.pelupusan_rm
         )
         ORDER BY m.tahun ASC, m.bulan ASC, m.almari ASC, m.jenis_transaksi ASC
       )
       FROM public.v_analytics_monthly_flow m),
      '[]'::jsonb
    ),
    'dept_consumption', COALESCE(
      (SELECT jsonb_agg(row_to_json(d) ORDER BY d.tahun DESC, d.suku ASC, d.jumlah_rm DESC)
       FROM public.v_analytics_dept_consumption d
       WHERE p_include_disposal OR d.is_disposal = false),
      '[]'::jsonb
    ),
    'stock_health', COALESCE(
      (SELECT jsonb_agg(row_to_json(s) ORDER BY s.almari ASC, s.no_kod ASC)
       FROM public.v_analytics_stock_health s),
      '[]'::jsonb
    ),
    'top_items', COALESCE(
      (SELECT jsonb_agg(row_to_json(t) ORDER BY t.tahun DESC, t.jumlah_keluaran_qty DESC)
       FROM public.v_analytics_top_items t
       WHERE p_include_disposal OR t.is_disposal = false),
      '[]'::jsonb
    ),
    'disposal_summary', COALESCE(
      (SELECT jsonb_agg(
         jsonb_build_object(
           'tahun', agg.tahun,
           'total_rm', agg.total_rm,
           'total_qty', agg.total_qty,
           'tx_count', agg.tx_count
         )
         ORDER BY agg.tahun DESC
       )
       FROM (
         SELECT
           ds.tahun,
           ROUND(SUM(ds.nilai_rm), 2) AS total_rm,
           SUM(ds.unit_qty)::integer AS total_qty,
           SUM(ds.bil_transaksi)::integer AS tx_count
         FROM public.v_analytics_disposal_summary ds
         GROUP BY ds.tahun
       ) agg),
      '[]'::jsonb
    )
  );
END;
$$;

-- P1-01: Dedicated non-PII aggregated view for Metabase KPS Card 2 (no base-table access for bi_reader)
CREATE OR REPLACE VIEW public.v_analytics_kps_opening AS
WITH years AS (
  SELECT generate_series(
    2026,
    GREATEST(
      EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer,
      COALESCE((SELECT MAX(EXTRACT(YEAR FROM (transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer) FROM public.inventory_transactions), 2026)
    )
  ) AS tahun
),
tx_base AS (
  SELECT
    t.item_id,
    upper(COALESCE(NULLIF(TRIM(BOTH FROM cab.name), ''::text), 'TIADA ALMARI'::text)) AS almari,
    COALESCE(t.model_label, 'Model Lama'::text) AS model_label,
    t.quantity,
    COALESCE(NULLIF(t.unit_price, 0), i.unit_price, 0)::numeric(12, 4) AS eff_price,
    t.transaction_date,
    t.id AS tx_id,
    EXTRACT(YEAR FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer AS tx_yr
  FROM public.inventory_transactions t
  JOIN public.items i ON i.id = t.item_id
  LEFT JOIN public.cabinets cab ON cab.id = i.cabinet_id
  WHERE i.is_active IS NOT FALSE
),
open_out AS (
  SELECT y.tahun, tb.item_id, tb.model_label,
         SUM(CASE WHEN tb.quantity < 0 THEN ABS(tb.quantity) ELSE 0 END)::integer AS out_qty
  FROM years y
  JOIN tx_base tb ON tb.tx_yr < y.tahun
  GROUP BY y.tahun, tb.item_id, tb.model_label
),
open_in AS (
  SELECT y.tahun, tb.item_id, tb.almari, tb.model_label, tb.quantity, tb.eff_price,
         COALESCE(SUM(tb.quantity) OVER (
           PARTITION BY y.tahun, tb.item_id, tb.model_label
           ORDER BY tb.transaction_date ASC, tb.tx_id ASC
           ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
         ), 0)::integer AS cum_in_before
  FROM years y
  JOIN tx_base tb ON tb.tx_yr < y.tahun
  WHERE tb.quantity > 0
),
open_item AS (
  SELECT oi.tahun, oi.almari, oi.item_id,
         ROUND(SUM(GREATEST(0, LEAST(oi.quantity, (oi.cum_in_before + oi.quantity) - COALESCE(oo.out_qty, 0))) * oi.eff_price), 2) AS val_rm
  FROM open_in oi
  LEFT JOIN open_out oo
    ON oo.tahun = oi.tahun AND oo.item_id = oi.item_id AND oo.model_label = oi.model_label
  GROUP BY oi.tahun, oi.almari, oi.item_id
),
open_agg AS (
  SELECT tahun, almari, ROUND(SUM(val_rm), 2) AS opening_rm
  FROM open_item
  GROUP BY tahun, almari
),
close_out AS (
  SELECT y.tahun, tb.item_id, tb.model_label,
         SUM(CASE WHEN tb.quantity < 0 THEN ABS(tb.quantity) ELSE 0 END)::integer AS out_qty
  FROM years y
  JOIN tx_base tb ON tb.tx_yr <= y.tahun
  GROUP BY y.tahun, tb.item_id, tb.model_label
),
close_in AS (
  SELECT y.tahun, tb.item_id, tb.almari, tb.model_label, tb.quantity, tb.eff_price,
         COALESCE(SUM(tb.quantity) OVER (
           PARTITION BY y.tahun, tb.item_id, tb.model_label
           ORDER BY tb.transaction_date ASC, tb.tx_id ASC
           ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
         ), 0)::integer AS cum_in_before
  FROM years y
  JOIN tx_base tb ON tb.tx_yr <= y.tahun
  WHERE tb.quantity > 0
),
close_item AS (
  SELECT ci.tahun, ci.almari, ci.item_id,
         ROUND(SUM(GREATEST(0, LEAST(ci.quantity, (ci.cum_in_before + ci.quantity) - COALESCE(co.out_qty, 0))) * ci.eff_price), 2) AS val_rm
  FROM close_in ci
  LEFT JOIN close_out co
    ON co.tahun = ci.tahun AND co.item_id = ci.item_id AND co.model_label = ci.model_label
  GROUP BY ci.tahun, ci.almari, ci.item_id
),
close_agg AS (
  SELECT tahun, almari, ROUND(SUM(val_rm), 2) AS closing_rm
  FROM close_item
  GROUP BY tahun, almari
),
almari_list AS (
  SELECT DISTINCT upper(COALESCE(NULLIF(TRIM(BOTH FROM cab.name), ''::text), 'TIADA ALMARI'::text)) AS almari
  FROM public.items i
  LEFT JOIN public.cabinets cab ON cab.id = i.cabinet_id
  WHERE i.is_active IS NOT FALSE
)
SELECT
  y.tahun,
  a.almari,
  COALESCE(oa.opening_rm, 0)::numeric(14, 2) AS opening_rm,
  COALESCE(ca.closing_rm, 0)::numeric(14, 2) AS closing_rm
FROM years y
CROSS JOIN almari_list a
LEFT JOIN open_agg oa ON oa.tahun = y.tahun AND oa.almari = a.almari
LEFT JOIN close_agg ca ON ca.tahun = y.tahun AND ca.almari = a.almari
ORDER BY y.tahun ASC, a.almari ASC;

REVOKE ALL ON public.v_analytics_kps_opening FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_analytics_kps_opening TO bi_reader, service_role;
GRANT SELECT ON public.v_analytics_dept_consumption,
                public.v_analytics_top_items,
                public.v_analytics_monthly_flow,
                public.v_analytics_stock_health,
                public.v_analytics_disposal_summary
  TO bi_reader;

-- ----------------------------------------------------------------------------
-- 7. P0-01: Strict Function EXECUTE Privilege Revokes
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._issue_stock_for_model(integer, text, integer, integer, integer, text, uuid, text) FROM PUBLIC, anon, authenticated, bi_reader;
REVOKE ALL ON FUNCTION public._recalc_item_ledger_and_stock(integer) FROM PUBLIC, anon, authenticated, bi_reader;

REVOKE EXECUTE ON FUNCTION public.add_item_with_opening_stock(text, text, integer, integer, integer, text, numeric, integer, text, integer, numeric, text, timestamp with time zone) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.admin_override_approve_request(integer, jsonb, text) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.admin_override_confirm_receipt(integer, text) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.admin_override_reject_request(integer, text) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.approve_request_lines(integer, jsonb) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.cancel_request(integer) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.confirm_receipt(integer, jsonb, text) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.dashboard_stats(integer) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.delete_or_archive_item(integer, text) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.delete_terimaan_entry(integer, text) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.edit_terimaan_entry(integer, integer, numeric, timestamp with time zone, text, text, integer, text, text) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.generate_kew_ps_number(text) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.get_admin_analytics_bundle(boolean) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.get_item_history_status(integer) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.get_item_model_availability(integer[]) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.get_item_model_batches_for_officer(integer[]) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.get_kad_stok_summaries(integer) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.get_kewps8(integer) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.get_notification_recipients(text, integer) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.record_stock_receipt_batch(jsonb) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.reject_request(integer, text) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.resolve_discrepancy(integer, text, text) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.restore_archived_item(integer, text) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.run_annual_stock_closing(integer) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.set_request_bpsi(bigint, text) FROM PUBLIC, anon, bi_reader;
REVOKE EXECUTE ON FUNCTION public.submit_request(jsonb, text) FROM PUBLIC, anon, bi_reader;

GRANT EXECUTE ON FUNCTION public.add_item_with_opening_stock(text, text, integer, integer, integer, text, numeric, integer, text, integer, numeric, text, timestamp with time zone) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_override_approve_request(integer, jsonb, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_override_confirm_receipt(integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_override_reject_request(integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.approve_request_lines(integer, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_request(integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_receipt(integer, jsonb, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.dashboard_stats(integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_or_archive_item(integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_terimaan_entry(integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.edit_terimaan_entry(integer, integer, numeric, timestamp with time zone, text, text, integer, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.generate_kew_ps_number(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_analytics_bundle(boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_item_history_status(integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_item_model_availability(integer[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_item_model_batches_for_officer(integer[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_kad_stok_summaries(integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_kewps8(integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_notification_recipients(text, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_stock_receipt_batch(jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reject_request(integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.resolve_discrepancy(integer, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.restore_archived_item(integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.run_annual_stock_closing(integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_request_bpsi(bigint, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_request(jsonb, text) TO authenticated, service_role;
