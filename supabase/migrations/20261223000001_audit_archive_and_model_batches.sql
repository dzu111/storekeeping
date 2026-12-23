-- ============================================================================
-- Migration: 20261223000001_audit_archive_and_model_batches.sql
-- Purpose:
--   1. Guarded Edit & Delete for TERIMAAN entries + append-only audit_logs
--   2. Add New Item with optional opening stock + Hybrid Delete / Archive & Restore
--   3. Single-item model tracking ('Model Lama' | 'Model Baru') via stock_batches
--      with per-model FIFO deduction and model-aware v_kewps3_ledger / summaries.
-- Strictly additive & idempotent. Preserves all historical transactions & bi_reader grants.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Archive metadata columns on public.items (is_active already exists)
-- ----------------------------------------------------------------------------
ALTER TABLE public.items
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS archived_by uuid NULL,
  ADD COLUMN IF NOT EXISTS archived_reason text NULL;

-- ----------------------------------------------------------------------------
-- 2. Append-only public.audit_logs table (Admin-only SELECT; writes via RPCs)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id bigserial PRIMARY KEY,
  table_name text NOT NULL,
  record_id text NOT NULL,
  action text NOT NULL,
  reason text NOT NULL,
  before_data jsonb NULL,
  after_data jsonb NULL,
  performed_by uuid NULL,
  performed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_performed_at
  ON public.audit_logs (performed_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_table_record
  ON public.audit_logs (table_name, record_id);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'audit_logs' AND policyname = 'Admin read audit_logs'
  ) THEN
    CREATE POLICY "Admin read audit_logs"
      ON public.audit_logs
      FOR SELECT
      TO authenticated
      USING (public.is_admin());
  END IF;
END $$;

-- Ensure bi_reader has zero access to audit_logs
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bi_reader') THEN
    REVOKE ALL ON public.audit_logs FROM bi_reader;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Model/Batch Layer: public.stock_batches + nullable columns on ledger & request_items
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_batches (
  id bigserial PRIMARY KEY,
  item_id integer NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  model_label text NOT NULL DEFAULT 'Model Lama'
    CHECK (model_label IN ('Model Lama', 'Model Baru')),
  unit_price numeric(12, 4) NOT NULL DEFAULT 0
    CHECK (unit_price >= 0),
  qty_received integer NOT NULL
    CHECK (qty_received > 0),
  qty_remaining integer NOT NULL
    CHECK (qty_remaining >= 0 AND qty_remaining <= qty_received),
  received_date timestamptz NOT NULL DEFAULT now(),
  source_transaction_id integer NULL REFERENCES public.inventory_transactions(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_batches_fifo
  ON public.stock_batches (item_id, model_label, received_date ASC, id ASC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_batches_source_tx
  ON public.stock_batches (source_transaction_id)
  WHERE source_transaction_id IS NOT NULL;

ALTER TABLE public.stock_batches ENABLE ROW LEVEL SECURITY;

-- Only Officer/Admin can read stock_batches (contains unit_price). Staff NEVER reads unit_price.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'stock_batches' AND policyname = 'Officer and Admin read stock_batches'
  ) THEN
    CREATE POLICY "Officer and Admin read stock_batches"
      ON public.stock_batches
      FOR SELECT
      TO authenticated
      USING (public.is_officer());
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bi_reader') THEN
    REVOKE ALL ON public.stock_batches FROM bi_reader;
  END IF;
END $$;

-- Add nullable batch_id and model_label to inventory_transactions (historical rows untouched)
ALTER TABLE public.inventory_transactions
  ADD COLUMN IF NOT EXISTS batch_id bigint NULL REFERENCES public.stock_batches(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS model_label text NOT NULL DEFAULT 'Model Lama';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'inventory_transactions_model_label_check'
  ) THEN
    ALTER TABLE public.inventory_transactions
      ADD CONSTRAINT inventory_transactions_model_label_check
      CHECK (model_label IN ('Model Lama', 'Model Baru'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_inventory_transactions_batch_id
  ON public.inventory_transactions (batch_id)
  WHERE batch_id IS NOT NULL;

-- Add model_label to request_items
ALTER TABLE public.request_items
  ADD COLUMN IF NOT EXISTS model_label text NOT NULL DEFAULT 'Model Lama';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'request_items_model_label_check'
  ) THEN
    ALTER TABLE public.request_items
      ADD CONSTRAINT request_items_model_label_check
      CHECK (model_label IN ('Model Lama', 'Model Baru'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. Idempotent Seeding of public.stock_batches from existing FIFO layers
--    Seeds every existing OPENING/RESTOCK row under 'Model Lama' with exact
--    FIFO qty_remaining so SUM(qty_remaining) per item == items.current_stock.
-- ----------------------------------------------------------------------------
WITH in_batches AS (
  SELECT
    t.id AS tx_id,
    t.item_id,
    t.quantity AS qty_received,
    COALESCE(NULLIF(t.unit_price, 0), i.unit_price, 0)::numeric(12, 4) AS unit_price,
    t.transaction_date AS received_date,
    COALESCE(
      SUM(t.quantity) OVER (
        PARTITION BY t.item_id
        ORDER BY t.transaction_date ASC, t.id ASC
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ),
      0
    )::integer AS cum_in_before
  FROM public.inventory_transactions t
  JOIN public.items i ON i.id = t.item_id
  WHERE t.quantity > 0
),
total_out AS (
  SELECT
    item_id,
    COALESCE(SUM(ABS(quantity)), 0)::integer AS out_qty
  FROM public.inventory_transactions
  WHERE quantity < 0
  GROUP BY item_id
)
INSERT INTO public.stock_batches (
  item_id,
  model_label,
  unit_price,
  qty_received,
  qty_remaining,
  received_date,
  source_transaction_id
)
SELECT
  b.item_id,
  'Model Lama',
  GREATEST(0::numeric(12,4), b.unit_price),
  b.qty_received,
  GREATEST(0, LEAST(b.qty_received, (b.cum_in_before + b.qty_received) - COALESCE(o.out_qty, 0)))::integer AS qty_remaining,
  b.received_date,
  b.tx_id
FROM in_batches b
LEFT JOIN total_out o ON o.item_id = b.item_id
ON CONFLICT (source_transaction_id) WHERE source_transaction_id IS NOT NULL DO NOTHING;

-- ----------------------------------------------------------------------------
-- 5. Safe non-price availability RPC for Staff (Web & Mobile) + Officer batch summary
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_item_model_availability(p_item_ids integer[] DEFAULT NULL)
RETURNS TABLE (
  item_id integer,
  model_label text,
  qty_remaining integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    sb.item_id,
    sb.model_label,
    COALESCE(SUM(sb.qty_remaining), 0)::integer AS qty_remaining
  FROM public.stock_batches sb
  JOIN public.items i ON i.id = sb.item_id
  WHERE i.is_active IS TRUE
    AND (p_item_ids IS NULL OR sb.item_id = ANY(p_item_ids))
  GROUP BY sb.item_id, sb.model_label
  HAVING COALESCE(SUM(sb.qty_remaining), 0) > 0
  ORDER BY sb.item_id ASC,
           CASE WHEN sb.model_label = 'Model Lama' THEN 0 ELSE 1 END ASC;
$$;

GRANT EXECUTE ON FUNCTION public.get_item_model_availability(integer[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_item_model_batches_for_officer(p_item_ids integer[] DEFAULT NULL)
RETURNS TABLE (
  item_id integer,
  model_label text,
  qty_remaining integer,
  next_unit_price numeric,
  batch_count integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_officer() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Pegawai atau Admin dibenarkan melihat harga batch.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH ranked AS (
    SELECT
      sb.item_id,
      sb.model_label,
      sb.qty_remaining,
      sb.unit_price,
      ROW_NUMBER() OVER (
        PARTITION BY sb.item_id, sb.model_label
        ORDER BY sb.received_date ASC, sb.id ASC
      ) AS rn
    FROM public.stock_batches sb
    WHERE sb.qty_remaining > 0
      AND (p_item_ids IS NULL OR sb.item_id = ANY(p_item_ids))
  )
  SELECT
    r.item_id,
    r.model_label,
    SUM(r.qty_remaining)::integer AS qty_remaining,
    MAX(CASE WHEN r.rn = 1 THEN r.unit_price END)::numeric(12, 4) AS next_unit_price,
    COUNT(*)::integer AS batch_count
  FROM ranked r
  GROUP BY r.item_id, r.model_label
  ORDER BY r.item_id ASC,
           CASE WHEN r.model_label = 'Model Lama' THEN 0 ELSE 1 END ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_item_model_batches_for_officer(integer[]) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Guarded Trigger Updates (allow audited TERIMAAN RPCs via transaction-local GUC)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.block_ledger_changes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('app.allow_terimaan_mutation', true) = 'true' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'inventory_transactions is append-only; insert an ADJUSTMENT instead';
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_items_stock()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.current_stock IS DISTINCT FROM OLD.current_stock
     AND pg_trigger_depth() = 1
     AND current_setting('app.allow_terimaan_mutation', true) <> 'true' THEN
    RAISE EXCEPTION 'Stok hanya boleh diubah melalui lejar transaksi';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_inventory_transaction()
RETURNS trigger
LANGUAGE plpgsql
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
BEGIN
  v_model := COALESCE(NULLIF(BTRIM(NEW.model_label), ''), 'Model Lama');
  NEW.model_label := v_model;

  SELECT current_stock, unit_price
    INTO v_stock, v_price
  FROM public.items
  WHERE id = NEW.item_id
  FOR UPDATE;

  v_new := v_stock + NEW.quantity;
  IF v_new < 0 THEN
    RAISE EXCEPTION 'Stok tidak mencukupi untuk item % (baki %, diminta %)',
      NEW.item_id, v_stock, -NEW.quantity;
  END IF;

  -- Stock IN (OPENING / RESTOCK / positive ADJUSTMENT)
  IF NEW.quantity > 0 THEN
    IF NEW.unit_price IS NULL THEN
      NEW.unit_price := COALESCE(v_price, 0);
    END IF;
    NEW.balance_after := v_new;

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

  -- Stock OUT with explicit batch_id (pre-allocated by model-aware FIFO RPC)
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

  -- Legacy / non-batch Stock OUT fallback: FIFO within model_label
  IF NEW.quantity < 0 THEN
    v_needed := ABS(NEW.quantity);

    FOR v_batch IN
      WITH in_batches AS (
        SELECT
          id,
          quantity,
          COALESCE(unit_price, v_price, 0) AS batch_price,
          COALESCE(SUM(quantity) OVER (
            ORDER BY transaction_date ASC, id ASC
            ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
          ), 0) AS cum_in_before
        FROM public.inventory_transactions
        WHERE item_id = NEW.item_id
          AND COALESCE(model_label, 'Model Lama') = v_model
          AND quantity > 0
      ),
      total_out AS (
        SELECT COALESCE(SUM(ABS(quantity)), 0) AS out_qty
        FROM public.inventory_transactions
        WHERE item_id = NEW.item_id
          AND COALESCE(model_label, 'Model Lama') = v_model
          AND quantity < 0
      )
      SELECT
        b.id,
        b.batch_price,
        GREATEST(0, LEAST(b.quantity, (b.cum_in_before + b.quantity) - o.out_qty)) AS rem_qty
      FROM in_batches b
      CROSS JOIN total_out o
      WHERE GREATEST(0, LEAST(b.quantity, (b.cum_in_before + b.quantity) - o.out_qty)) > 0
      ORDER BY b.id ASC
    LOOP
      EXIT WHEN v_needed <= 0;

      v_take := LEAST(v_needed, v_batch.rem_qty);

      IF v_first_split THEN
        NEW.quantity := -v_take;
        NEW.unit_price := v_batch.batch_price;
        NEW.balance_after := v_stock - v_take;
        v_stock := v_stock - v_take;
        v_first_split := false;
      ELSE
        v_extra_row := NEW;
        v_extra_row.id := nextval('inventory_transactions_id_seq'::regclass);
        v_extra_row.quantity := -v_take;
        v_extra_row.unit_price := v_batch.batch_price;
        v_extra_row.balance_after := v_stock - v_take;
        v_stock := v_stock - v_take;

        INSERT INTO public.inventory_transactions VALUES (v_extra_row.*);
      END IF;

      v_needed := v_needed - v_take;
    END LOOP;

    IF v_needed > 0 THEN
      IF v_first_split THEN
        NEW.quantity := -v_needed;
        NEW.unit_price := COALESCE(NEW.unit_price, v_price, 0);
        NEW.balance_after := v_stock - v_needed;
      ELSE
        v_extra_row := NEW;
        v_extra_row.id := nextval('inventory_transactions_id_seq'::regclass);
        v_extra_row.quantity := -v_needed;
        v_extra_row.unit_price := COALESCE(NEW.unit_price, v_price, 0);
        v_extra_row.balance_after := v_stock - v_needed;

        INSERT INTO public.inventory_transactions VALUES (v_extra_row.*);
      END IF;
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
-- 7. Internal helper: Recompute running balance_after & items.current_stock
--    Called ONLY inside guarded Admin TERIMAAN edit/delete RPCs.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._recalc_item_ledger_and_stock(p_item_id integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_running integer := 0;
  v_tx record;
  v_next_price numeric;
BEGIN
  PERFORM set_config('app.allow_terimaan_mutation', 'true', true);

  FOR v_tx IN
    SELECT id, quantity
    FROM public.inventory_transactions
    WHERE item_id = p_item_id
    ORDER BY transaction_date ASC, id ASC
    FOR UPDATE
  LOOP
    v_running := v_running + v_tx.quantity;
    IF v_running < 0 THEN
      RAISE EXCEPTION 'Pindaan ditolak: baki stok item #% akan menjadi negatif (%).', p_item_id, v_running;
    END IF;

    UPDATE public.inventory_transactions
       SET balance_after = v_running
     WHERE id = v_tx.id;
  END LOOP;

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

REVOKE ALL ON FUNCTION public._recalc_item_ledger_and_stock(integer) FROM PUBLIC;

-- ----------------------------------------------------------------------------
-- 8. Guarded Admin RPCs: Add Item + Opening Stock, Edit/Delete TERIMAAN,
--    Hybrid Delete/Archive Item, Restore Archived Item, History Check
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_item_history_status(p_item_id integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx_count integer;
  v_req_count integer;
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

  RETURN jsonb_build_object(
    'has_history', (v_tx_count > 0 OR v_req_count > 0),
    'tx_count', v_tx_count,
    'request_count', v_req_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_item_history_status(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.add_item_with_opening_stock(
  p_item_code text,
  p_name text,
  p_category_id integer DEFAULT NULL,
  p_subcategory_id integer DEFAULT NULL,
  p_cabinet_id integer DEFAULT NULL,
  p_unit text DEFAULT 'Unit',
  p_unit_price numeric DEFAULT 0,
  p_minimum_stock integer DEFAULT 5,
  p_search_keywords text DEFAULT NULL,
  p_opening_qty integer DEFAULT 0,
  p_opening_unit_price numeric DEFAULT NULL,
  p_opening_model_label text DEFAULT 'Model Lama',
  p_opening_date timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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

  INSERT INTO public.items (
    item_code,
    name,
    category_id,
    subcategory_id,
    cabinet_id,
    unit,
    unit_price,
    minimum_stock,
    current_stock,
    search_keywords,
    is_active
  ) VALUES (
    v_code,
    v_name,
    p_category_id,
    p_subcategory_id,
    p_cabinet_id,
    v_unit,
    CASE WHEN v_open_qty > 0 AND v_open_price > 0 THEN v_open_price ELSE v_base_price END,
    GREATEST(0, COALESCE(p_minimum_stock, 0)),
    0,
    NULLIF(BTRIM(COALESCE(p_search_keywords, '')), ''),
    true
  )
  RETURNING id INTO v_item_id;

  IF v_open_qty > 0 THEN
    INSERT INTO public.stock_batches (
      item_id,
      model_label,
      unit_price,
      qty_received,
      qty_remaining,
      received_date
    ) VALUES (
      v_item_id,
      v_model,
      v_open_price,
      v_open_qty,
      v_open_qty,
      v_open_date
    )
    RETURNING id INTO v_batch_id;

    INSERT INTO public.inventory_transactions (
      item_id,
      transaction_type,
      quantity,
      transaction_date,
      unit_price,
      reference_no,
      remarks,
      created_by,
      batch_id,
      model_label
    ) VALUES (
      v_item_id,
      'OPENING',
      v_open_qty,
      v_open_date,
      v_open_price,
      'BAKI-AWAL',
      'Baki awal pendaftaran item baharu',
      auth.uid(),
      v_batch_id,
      v_model
    )
    RETURNING id INTO v_tx_id;

    UPDATE public.stock_batches
       SET source_transaction_id = v_tx_id
     WHERE id = v_batch_id;
  END IF;

  INSERT INTO public.audit_logs (
    table_name,
    record_id,
    action,
    reason,
    before_data,
    after_data,
    performed_by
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
      'id', v_item_id,
      'item_code', v_code,
      'name', v_name,
      'unit', v_unit,
      'opening_qty', v_open_qty,
      'opening_unit_price', v_open_price,
      'model_label', v_model,
      'batch_id', v_batch_id,
      'transaction_id', v_tx_id
    ),
    auth.uid()
  );

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', v_item_id,
    'batch_id', v_batch_id,
    'transaction_id', v_tx_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.add_item_with_opening_stock(
  text, text, integer, integer, integer, text, numeric, integer, text, integer, numeric, text, timestamptz
) TO authenticated;

CREATE OR REPLACE FUNCTION public.edit_terimaan_entry(
  p_transaction_id integer,
  p_quantity integer,
  p_unit_price numeric,
  p_received_date timestamptz,
  p_model_label text,
  p_reason text,
  p_item_id integer DEFAULT NULL,
  p_supplier text DEFAULT NULL,
  p_reference_no text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Admin aktif boleh menyunting rekod terimaan.' USING ERRCODE = '42501';
  END IF;

  IF v_reason = '' THEN
    RAISE EXCEPTION 'Sebab pindaan wajib diisi.';
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Kuantiti terimaan mesti lebih daripada 0.';
  END IF;

  IF v_model NOT IN ('Model Lama', 'Model Baru') THEN
    RAISE EXCEPTION 'Label model tidak sah. Pilih Model Lama atau Model Baru.';
  END IF;

  SELECT * INTO v_tx
  FROM public.inventory_transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Rekod transaksi #% tidak dijumpai.', p_transaction_id;
  END IF;

  IF v_tx.transaction_type NOT IN ('OPENING', 'RESTOCK') OR v_tx.quantity <= 0 THEN
    RAISE EXCEPTION 'Rekod KELUARAN / JUALAN SISA yang terikat pada KEW.PS-8 / No. BPSI tidak boleh dipinda secara terus. Sila gunakan catatan Pelarasan.';
  END IF;

  v_target_item_id := COALESCE(p_item_id, v_tx.item_id);
  v_new_date := COALESCE(p_received_date, v_tx.transaction_date);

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
    'batch_id', CASE WHEN v_has_batch THEN v_batch.id ELSE NULL END,
    'qty_issued', v_qty_issued
  );

  PERFORM set_config('app.allow_terimaan_mutation', 'true', true);

  IF v_has_batch THEN
    UPDATE public.stock_batches
       SET item_id = v_target_item_id,
           model_label = v_model,
           unit_price = v_new_price,
           qty_received = p_quantity,
           qty_remaining = p_quantity - v_qty_issued,
           received_date = v_new_date
     WHERE id = v_batch.id;
  ELSE
    INSERT INTO public.stock_batches (
      item_id,
      model_label,
      unit_price,
      qty_received,
      qty_remaining,
      received_date,
      source_transaction_id
    ) VALUES (
      v_target_item_id,
      v_model,
      v_new_price,
      p_quantity,
      p_quantity,
      v_new_date,
      v_tx.id
    )
    RETURNING * INTO v_batch;
    v_has_batch := true;
  END IF;

  UPDATE public.inventory_transactions
     SET item_id = v_target_item_id,
         quantity = p_quantity,
         unit_price = v_new_price,
         transaction_date = v_new_date,
         model_label = v_model,
         batch_id = v_batch.id,
         supplier_name = CASE WHEN p_supplier IS NOT NULL THEN NULLIF(BTRIM(p_supplier), '') ELSE supplier_name END,
         remarks = CASE WHEN p_supplier IS NOT NULL THEN COALESCE(NULLIF(BTRIM(p_supplier), ''), remarks) ELSE remarks END,
         reference_no = CASE WHEN p_reference_no IS NOT NULL THEN COALESCE(NULLIF(BTRIM(p_reference_no), ''), reference_no) ELSE reference_no END
   WHERE id = v_tx.id;

  PERFORM public._recalc_item_ledger_and_stock(v_tx.item_id);
  IF v_target_item_id <> v_tx.item_id THEN
    PERFORM public._recalc_item_ledger_and_stock(v_target_item_id);
  END IF;

  v_after := jsonb_build_object(
    'transaction_id', v_tx.id,
    'item_id', v_target_item_id,
    'transaction_type', v_tx.transaction_type,
    'quantity', p_quantity,
    'unit_price', v_new_price,
    'transaction_date', v_new_date,
    'model_label', v_model,
    'supplier_name', CASE WHEN p_supplier IS NOT NULL THEN NULLIF(BTRIM(p_supplier), '') ELSE v_tx.supplier_name END,
    'reference_no', CASE WHEN p_reference_no IS NOT NULL THEN COALESCE(NULLIF(BTRIM(p_reference_no), ''), v_tx.reference_no) ELSE v_tx.reference_no END,
    'batch_id', v_batch.id,
    'qty_remaining', p_quantity - v_qty_issued
  );

  INSERT INTO public.audit_logs (
    table_name,
    record_id,
    action,
    reason,
    before_data,
    after_data,
    performed_by
  ) VALUES (
    'inventory_transactions',
    v_tx.id::text,
    'EDIT_TERIMAAN',
    v_reason,
    v_before,
    v_after,
    auth.uid()
  );

  RETURN jsonb_build_object('ok', true, 'transaction_id', v_tx.id, 'after', v_after);
END;
$$;

GRANT EXECUTE ON FUNCTION public.edit_terimaan_entry(
  integer, integer, numeric, timestamptz, text, text, integer, text, text
) TO authenticated;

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
    table_name,
    record_id,
    action,
    reason,
    before_data,
    after_data,
    performed_by
  ) VALUES (
    'inventory_transactions',
    v_tx.id::text,
    'DELETE_TERIMAAN',
    v_reason,
    v_before,
    NULL,
    auth.uid()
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

  SELECT * INTO v_item
  FROM public.items
  WHERE id = p_item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item #% tidak dijumpai.', p_item_id;
  END IF;

  v_has_history := EXISTS (
    SELECT 1 FROM public.inventory_transactions WHERE item_id = p_item_id
  ) OR EXISTS (
    SELECT 1 FROM public.request_items WHERE item_id = p_item_id
  );

  v_before := jsonb_build_object(
    'id', v_item.id,
    'item_code', v_item.item_code,
    'name', v_item.name,
    'unit', v_item.unit,
    'current_stock', v_item.current_stock,
    'is_active', v_item.is_active
  );

  IF NOT v_has_history THEN
    DELETE FROM public.stock_batches WHERE item_id = p_item_id;
    DELETE FROM public.items WHERE id = p_item_id;

    INSERT INTO public.audit_logs (
      table_name,
      record_id,
      action,
      reason,
      before_data,
      after_data,
      performed_by
    ) VALUES (
      'items',
      p_item_id::text,
      'HARD_DELETE_ITEM',
      COALESCE(NULLIF(v_clean_reason, ''), 'Item tanpa sejarah transaksi dipadam kekal'),
      v_before,
      NULL,
      auth.uid()
    );

    RETURN jsonb_build_object('ok', true, 'mode', 'HARD_DELETED', 'item_id', p_item_id);
  END IF;

  IF v_clean_reason = '' THEN
    RAISE EXCEPTION 'Sebab pengarkiban wajib diisi kerana item ini mempunyai sejarah transaksi atau permohonan.';
  END IF;

  UPDATE public.items
     SET is_active = false,
         archived_at = now(),
         archived_by = auth.uid(),
         archived_reason = v_clean_reason,
         updated_at = now()
   WHERE id = p_item_id;

  INSERT INTO public.audit_logs (
    table_name,
    record_id,
    action,
    reason,
    before_data,
    after_data,
    performed_by
  ) VALUES (
    'items',
    p_item_id::text,
    'ARCHIVE_ITEM',
    v_clean_reason,
    v_before,
    jsonb_build_object(
      'id', v_item.id,
      'item_code', v_item.item_code,
      'name', v_item.name,
      'is_active', false,
      'archived_reason', v_clean_reason
    ),
    auth.uid()
  );

  RETURN jsonb_build_object('ok', true, 'mode', 'ARCHIVED', 'item_id', p_item_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_or_archive_item(integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.restore_archived_item(
  p_item_id integer,
  p_reason text DEFAULT 'Dipulihkan oleh Admin'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.items%ROWTYPE;
  v_clean_reason text := COALESCE(NULLIF(BTRIM(p_reason), ''), 'Dipulihkan oleh Admin');
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Admin aktif boleh memulihkan item arkib.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_item
  FROM public.items
  WHERE id = p_item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item #% tidak dijumpai.', p_item_id;
  END IF;

  UPDATE public.items
     SET is_active = true,
         archived_at = NULL,
         archived_by = NULL,
         archived_reason = NULL,
         updated_at = now()
   WHERE id = p_item_id;

  INSERT INTO public.audit_logs (
    table_name,
    record_id,
    action,
    reason,
    before_data,
    after_data,
    performed_by
  ) VALUES (
    'items',
    p_item_id::text,
    'RESTORE_ITEM',
    v_clean_reason,
    jsonb_build_object('id', v_item.id, 'item_code', v_item.item_code, 'is_active', v_item.is_active, 'archived_reason', v_item.archived_reason),
    jsonb_build_object('id', v_item.id, 'item_code', v_item.item_code, 'is_active', true),
    auth.uid()
  );

  RETURN jsonb_build_object('ok', true, 'item_id', p_item_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.restore_archived_item(integer, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. Model-aware Stock-In (record_stock_receipt_batch), Submit Request,
--    and Approval / Issuing RPCs (approve_request_lines, admin_override_approve_request)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_stock_receipt_batch(p_rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row jsonb;
  v_item_id integer;
  v_supplier text;
  v_ref_no text;
  v_tx_date timestamptz;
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
  IF v_user_id IS NOT NULL AND NOT public.is_officer() THEN
    RAISE EXCEPTION 'Hanya Pegawai atau Admin dibenarkan merekod terimaan stok.';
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

    SELECT COALESCE(unit_price, 0)
      INTO v_old_price
      FROM public.items
     WHERE id = v_item_id
       FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Item ID % tidak dijumpai.', v_item_id;
    END IF;

    v_final_price := CASE WHEN v_in_price > 0 THEN v_in_price ELSE v_old_price END;

    INSERT INTO public.stock_batches (
      item_id,
      model_label,
      unit_price,
      qty_received,
      qty_remaining,
      received_date
    ) VALUES (
      v_item_id,
      v_model,
      v_final_price,
      v_qty,
      v_qty,
      v_tx_date
    )
    RETURNING id INTO v_batch_id;

    INSERT INTO public.inventory_transactions (
      item_id,
      transaction_type,
      quantity,
      unit_price,
      reference_no,
      supplier_name,
      remarks,
      transaction_date,
      created_by,
      batch_id,
      model_label
    ) VALUES (
      v_item_id,
      'RESTOCK',
      v_qty,
      v_final_price,
      v_ref_no,
      v_supplier,
      v_supplier,
      v_tx_date,
      v_user_id,
      v_batch_id,
      v_model
    )
    RETURNING id INTO v_tx_id;

    UPDATE public.stock_batches
       SET source_transaction_id = v_tx_id
     WHERE id = v_batch_id;

    v_inserted := v_inserted + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'inserted', v_inserted);
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_request(
  p_lines jsonb,
  p_remarks text DEFAULT NULL::text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me public.users%ROWTYPE;
  v_id integer;
  l record;
  v_model text;
BEGIN
  SELECT * INTO v_me FROM public.users WHERE id = auth.uid() AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akaun tidak aktif'; END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Senarai item kosong';
  END IF;

  INSERT INTO public.requests
    (user_id, department_id, status, remarks, requester_name, requester_jawatan, requester_signature)
  VALUES
    (v_me.id, v_me.department_id, 'Pending', NULLIF(BTRIM(p_remarks), ''),
     v_me.full_name, v_me.jawatan, v_me.signature_data)
  RETURNING id INTO v_id;

  FOR l IN
    SELECT
      (e->>'item_id')::integer AS item_id,
      (e->>'qty')::integer AS qty,
      NULLIF(BTRIM(e->>'note'), '') AS note,
      COALESCE(NULLIF(BTRIM(e->>'model_label'), ''), 'Model Lama') AS model_label
    FROM jsonb_array_elements(p_lines) e
  LOOP
    IF l.qty IS NULL OR l.qty <= 0 THEN RAISE EXCEPTION 'Kuantiti tidak sah'; END IF;
    v_model := l.model_label;
    IF v_model NOT IN ('Model Lama', 'Model Baru') THEN
      RAISE EXCEPTION 'Model item tidak sah: %', v_model;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.items WHERE id = l.item_id AND is_active) THEN
      RAISE EXCEPTION 'Item tidak sah atau telah diarkibkan';
    END IF;

    INSERT INTO public.request_items (request_id, item_id, qty_requested, note_requester, model_label)
    VALUES (v_id, l.item_id, l.qty, l.note, v_model);
  END LOOP;

  INSERT INTO public.notifications (request_id, recipient_role, type, title, message)
  SELECT v_id, r, 'new_request',
         'Permohonan Baru #' || v_id,
         v_me.full_name || ' menghantar permohonan stok (' || jsonb_array_length(p_lines) || ' item).'
    FROM unnest(ARRAY['Officer','Admin']) AS r;

  RETURN v_id;
END;
$$;

-- Shared internal helper to issue stock via FIFO strictly inside chosen model_label
CREATE OR REPLACE FUNCTION public._issue_stock_for_model(
  p_item_id integer,
  p_model_label text,
  p_qty integer,
  p_request_id integer,
  p_department_id integer,
  p_reference_no text,
  p_created_by uuid,
  p_remarks text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_model text := COALESCE(NULLIF(BTRIM(p_model_label), ''), 'Model Lama');
  v_avail integer;
  v_needed integer := p_qty;
  v_take integer;
  v_batch record;
BEGIN
  IF p_qty <= 0 THEN
    RETURN;
  END IF;

  IF v_model NOT IN ('Model Lama', 'Model Baru') THEN
    RAISE EXCEPTION 'Label model tidak sah: %.', v_model;
  END IF;

  -- Lock candidate batches in FIFO order inside the selected model
  SELECT COALESCE(SUM(sb.qty_remaining), 0)::integer
    INTO v_avail
  FROM (
    SELECT qty_remaining
    FROM public.stock_batches
    WHERE item_id = p_item_id
      AND model_label = v_model
      AND qty_remaining > 0
    ORDER BY received_date ASC, id ASC
    FOR UPDATE
  ) sb;

  IF v_avail < p_qty THEN
    RAISE EXCEPTION 'Baki stok % tidak mencukupi untuk item #% (baki %, diluluskan %).',
      v_model, p_item_id, v_avail, p_qty;
  END IF;

  FOR v_batch IN
    SELECT id, unit_price, qty_remaining
    FROM public.stock_batches
    WHERE item_id = p_item_id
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

    INSERT INTO public.inventory_transactions (
      item_id,
      transaction_type,
      quantity,
      unit_price,
      request_id,
      department_id,
      reference_no,
      created_by,
      remarks,
      batch_id,
      model_label
    ) VALUES (
      p_item_id,
      'ISSUE',
      -v_take,
      v_batch.unit_price,
      p_request_id,
      p_department_id,
      p_reference_no,
      p_created_by,
      p_remarks,
      v_batch.id,
      v_model
    );

    v_needed := v_needed - v_take;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public._issue_stock_for_model(
  integer, text, integer, integer, integer, text, uuid, text
) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.approve_request_lines(p_request_id integer, p_lines jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me public.users%ROWTYPE;
  v_req public.requests%ROWTYPE;
  l record;
  r record;
  v_old_model text;
  v_new_model text;
  v_override_reason text;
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

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Item % tidak sah', l.line_id;
    END IF;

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
        'request_items',
        l.line_id::text,
        'MODEL_OVERRIDE',
        v_override_reason,
        jsonb_build_object('request_id', p_request_id, 'model_label', v_old_model),
        jsonb_build_object('request_id', p_request_id, 'model_label', v_new_model),
        auth.uid()
      );
    END IF;

    UPDATE public.request_items
       SET qty_approved = l.qty,
           note_officer = l.note,
           model_label = v_new_model
     WHERE id = l.line_id AND request_id = p_request_id AND l.qty <= qty_requested;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN
      RAISE EXCEPTION 'Item % tidak sah atau melebihi kuantiti dimohon', l.line_id;
    END IF;
  END LOOP;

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
      r.item_id,
      r.model_label,
      r.qty_approved,
      p_request_id,
      v_req.department_id,
      v_req.reference_no,
      auth.uid(),
      'Kelulusan Pengeluaran KEW.PS-8'
    );
  END LOOP;

  UPDATE public.requests
     SET status = 'Approved',
         officer_id = auth.uid(),
         approved_at = now(),
         approver_name = v_me.full_name,
         approver_jawatan = v_me.jawatan,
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
$$;

CREATE OR REPLACE FUNCTION public.admin_override_approve_request(
  p_request_id integer,
  p_lines jsonb,
  p_reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
  SELECT * INTO v_admin
    FROM public.users
   WHERE id = auth.uid()
     AND is_active = true;

  IF NOT FOUND OR LOWER(BTRIM(COALESCE(v_admin.role, ''))) <> 'admin' THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Admin aktif boleh melakukan Override Tindakan Pegawai.';
  END IF;

  v_clean_reason := BTRIM(COALESCE(p_reason, ''));
  IF v_clean_reason = '' THEN
    RAISE EXCEPTION 'Sebab override wajib diisi.';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' THEN
    RAISE EXCEPTION 'Data kuantiti tidak sah.';
  END IF;

  SELECT * INTO v_req
    FROM public.requests
   WHERE id = p_request_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Permohonan #% tidak dijumpai.', p_request_id;
  END IF;

  IF v_req.status <> 'Pending' THEN
    RAISE EXCEPTION 'Permohonan ini telah diproses (status semasa: %).', v_req.status;
  END IF;

  UPDATE public.request_items ri
     SET stock_before = i.current_stock
    FROM public.items i
   WHERE ri.request_id = p_request_id
     AND i.id = ri.item_id;

  FOR l IN
    SELECT
      (e->>'id')::integer AS line_id,
      (e->>'qty')::integer AS qty,
      NULLIF(BTRIM(e->>'note'), '') AS note,
      NULLIF(BTRIM(e->>'model_label'), '') AS model_label,
      NULLIF(BTRIM(e->>'model_override_reason'), '') AS model_override_reason
    FROM jsonb_array_elements(p_lines) e
  LOOP
    IF l.qty IS NULL OR l.qty < 0 THEN
      RAISE EXCEPTION 'Kuantiti diluluskan tidak sah.';
    END IF;

    SELECT model_label INTO v_old_model
    FROM public.request_items
    WHERE id = l.line_id AND request_id = p_request_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Item #% tidak dijumpai.', l.line_id;
    END IF;

    v_new_model := COALESCE(l.model_label, v_old_model, 'Model Lama');
    IF v_new_model NOT IN ('Model Lama', 'Model Baru') THEN
      RAISE EXCEPTION 'Label model tidak sah: %', v_new_model;
    END IF;

    IF v_new_model <> COALESCE(v_old_model, 'Model Lama') THEN
      v_override_reason := COALESCE(l.model_override_reason, v_clean_reason);
      INSERT INTO public.audit_logs (
        table_name, record_id, action, reason, before_data, after_data, performed_by
      ) VALUES (
        'request_items',
        l.line_id::text,
        'MODEL_OVERRIDE',
        v_override_reason,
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
     WHERE ri.id = l.line_id
       AND ri.request_id = p_request_id
       AND i.id = ri.item_id
       AND l.qty <= ri.qty_requested
       AND l.qty <= i.current_stock;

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
     WHERE request_id = p_request_id
       AND COALESCE(qty_approved, 0) > 0
     ORDER BY id ASC
  LOOP
    PERFORM public._issue_stock_for_model(
      r.item_id,
      r.model_label,
      r.qty_approved,
      p_request_id,
      v_req.department_id,
      v_req.reference_no,
      auth.uid(),
      'Override Kelulusan Admin KEW.PS-8: ' || v_clean_reason
    );
  END LOOP;

  v_is_partial := EXISTS (
    SELECT 1 FROM public.request_items
     WHERE request_id = p_request_id
       AND COALESCE(qty_approved, 0) < qty_requested
  );

  UPDATE public.requests
     SET status = 'Approved',
         officer_id = auth.uid(),
         approved_at = now(),
         approver_name = COALESCE(NULLIF(BTRIM(v_admin.full_name), ''), 'Admin Sistem'),
         approver_jawatan = COALESCE(NULLIF(BTRIM(v_admin.jawatan), ''), 'Pentadbir Sistem'),
         approver_signature = v_admin.signature_data
   WHERE id = p_request_id;

  IF v_req.user_id IS NOT NULL THEN
    INSERT INTO public.notifications (request_id, recipient_role, recipient_user_id, type, title, message)
    VALUES (
      p_request_id,
      'User',
      v_req.user_id,
      'approved',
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

-- ----------------------------------------------------------------------------
-- 10. Targeted View & Summary Function Update for Per-Model FIFO
--     v_kewps3_ledger: exact same columns & security_invoker=true, now partitioning
--     FIFO layers by (item_id, COALESCE(model_label, 'Model Lama')) so issuing
--     Model Baru deducts Model Baru's FIFO cost (-RM3) while keeping 100% of
--     historical rows (all 'Model Lama') bit-for-bit identical.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_kewps3_ledger
WITH (security_invoker = true)
AS
WITH base AS (
  SELECT
    t.id AS transaction_id,
    t.item_id,
    COALESCE(t.model_label, 'Model Lama') AS model_label,
    t.transaction_date,
    (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'::text)::date AS tarikh,
    EXTRACT(year FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'::text))::integer AS tahun,
    EXTRACT(month FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'::text))::integer AS bulan,
    t.transaction_type = 'OPENING'::text AS is_opening,
    CASE
      WHEN t.transaction_type = 'OPENING'::text THEN 'Baki Awal'::text
      ELSE 'Suku '::text || EXTRACT(quarter FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'::text))::integer::text
    END AS suku,
    upper(COALESCE(NULLIF(TRIM(BOTH FROM cab.name), ''::text), 'TIADA ALMARI'::text)) AS almari,
    TRIM(BOTH FROM i.item_code) AS no_kod,
    TRIM(BOTH FROM i.name) AS nama_item,
    COALESCE(NULLIF(TRIM(BOTH FROM cat.name), ''::text), 'Umum'::text) AS kategori,
    upper(COALESCE(NULLIF(TRIM(BOTH FROM i.unit), ''::text), 'UNIT'::text)) AS unit,
    CASE
      WHEN t.transaction_type = 'ISSUE'::text THEN COALESCE(
        NULLIF(TRIM(BOTH FROM r.bpsi_no), ''::text),
        NULLIF(TRIM(BOTH FROM t.reference_no), ''::text),
        CASE WHEN t.request_id IS NOT NULL THEN 'KEW.PS-8 #'::text || t.request_id::text ELSE '-'::text END
      )
      ELSE COALESCE(NULLIF(TRIM(BOTH FROM t.reference_no), ''::text), '-'::text)
    END AS no_dokumen,
    t.transaction_type AS jenis_transaksi,
    CASE
      WHEN t.transaction_type = 'OPENING'::text THEN 'Baki Bawa Hadapan'::text
      WHEN t.transaction_type = 'RESTOCK'::text THEN COALESCE(
        NULLIF(TRIM(BOTH FROM t.supplier_name), ''::text),
        NULLIF(TRIM(BOTH FROM t.supplier), ''::text),
        NULLIF(TRIM(BOTH FROM t.remarks), ''::text),
        'TERIMAAN STOK'::text
      )
      WHEN t.transaction_type = 'ISSUE'::text THEN COALESCE(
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
      WHEN t.transaction_type = 'ISSUE'::text THEN COALESCE(
        NULLIF(TRIM(BOTH FROM d.department_code), ''::text),
        NULLIF(TRIM(BOTH FROM rd.department_code), ''::text),
        'LAIN-LAIN'::text
      )
      ELSE NULL::text
    END AS jabatan_kod,
    t.quantity,
    COALESCE(NULLIF(t.unit_price, 0::numeric), i.unit_price, 0::numeric)::numeric(12, 4) AS eff_price,
    row_number() OVER (PARTITION BY t.item_id ORDER BY t.transaction_date, t.id) AS seq_no
  FROM public.inventory_transactions t
  JOIN public.items i ON i.id = t.item_id
  LEFT JOIN public.cabinets cab ON cab.id = i.cabinet_id
  LEFT JOIN public.categories cat ON cat.id = i.category_id
  LEFT JOIN public.requests r ON r.id = t.request_id
  LEFT JOIN public.departments d ON d.id = t.department_id
  LEFT JOIN public.departments rd ON rd.id = r.department_id
),
cum AS (
  SELECT
    b.*,
    sum(b.quantity) OVER (
      PARTITION BY b.item_id ORDER BY b.seq_no ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    )::integer AS baki_kuantiti,
    COALESCE(sum(
      CASE WHEN b.quantity < 0 AND b.model_label = 'Model Lama' THEN abs(b.quantity) ELSE 0 END
    ) OVER (PARTITION BY b.item_id ORDER BY b.seq_no ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW), 0::bigint)::integer AS cum_out_lama,
    COALESCE(sum(
      CASE WHEN b.quantity < 0 AND b.model_label = 'Model Baru' THEN abs(b.quantity) ELSE 0 END
    ) OVER (PARTITION BY b.item_id ORDER BY b.seq_no ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW), 0::bigint)::integer AS cum_out_baru,
    COALESCE(sum(
      CASE WHEN b.quantity > 0 THEN b.quantity ELSE 0 END
    ) OVER (
      PARTITION BY b.item_id, b.model_label ORDER BY b.seq_no ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
    ), 0::bigint)::integer AS cum_in_before_model
  FROM base b
),
fifo_bal AS (
  SELECT
    c.*,
    COALESCE((
      SELECT round(sum(
        GREATEST(
          0,
          LEAST(
            inb.quantity,
            inb.cum_in_before_model + inb.quantity - CASE
              WHEN inb.model_label = 'Model Baru' THEN c.cum_out_baru
              ELSE c.cum_out_lama
            END
          )
        )::numeric * inb.eff_price
      ), 2)
      FROM cum inb
      WHERE inb.item_id = c.item_id
        AND inb.quantity > 0
        AND inb.seq_no <= c.seq_no
    ), 0::numeric) AS baki_jumlah
  FROM cum c
),
fifo_final AS (
  SELECT
    f_1.*,
    COALESCE(lag(f_1.baki_jumlah) OVER (PARTITION BY f_1.item_id ORDER BY f_1.seq_no), 0::numeric) AS prev_baki_jumlah
  FROM fifo_bal f_1
)
SELECT
  transaction_id,
  tahun,
  bulan,
  suku,
  is_opening,
  tarikh,
  to_char(tarikh::timestamp with time zone, 'DD.MM.YYYY'::text) AS tarikh_papar,
  almari,
  no_kod,
  nama_item,
  kategori,
  unit,
  no_dokumen,
  jenis_transaksi,
  daripada_kepada,
  jabatan_kod,
  CASE WHEN quantity > 0 THEN quantity ELSE 0 END AS terimaan_kuantiti,
  CASE WHEN quantity > 0 THEN round(eff_price, 4) ELSE 0::numeric END AS terimaan_seunit,
  CASE WHEN quantity > 0 THEN round(quantity::numeric * eff_price, 2) ELSE 0::numeric END AS terimaan_jumlah,
  CASE WHEN quantity < 0 THEN abs(quantity) ELSE 0 END AS keluaran_kuantiti,
  CASE WHEN quantity < 0 THEN GREATEST(0::numeric, round(prev_baki_jumlah - baki_jumlah, 2)) ELSE 0::numeric END AS keluaran_jumlah,
  baki_kuantiti,
  baki_jumlah
FROM fifo_final f;

-- Update get_kad_stok_summaries so FIFO valuation is also per-model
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
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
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
$$;
