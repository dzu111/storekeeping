-- ============================================================================
-- Migration: 20261223000004_fix_2027_rollover_rpcs.sql
-- Purpose:
--   1. Fix public.run_annual_stock_closing(integer) to match live
--      public.annual_stock_closings columns (kod, closing_fifo_value) and
--      compute true per-model FIFO (Model Lama / Model Baru) matching
--      get_kad_stok_summaries & v_kewps3_ledger.
--   2. Fix public.set_request_bpsi(bigint, text) to call 1-argument
--      public.generate_kew_ps_number('BPSI') cleanly with no hardcoded 2026.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.run_annual_stock_closing(
  p_target_year integer DEFAULT NULL::integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_year integer := COALESCE(
    p_target_year,
    (EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer - 1)
  );
  v_current_yr integer := EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Admin aktif boleh menjalankan penutupan stok tahunan.'
      USING ERRCODE = '42501';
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
    SELECT DISTINCT ON (item_id)
      item_id,
      balance_after
    FROM tx_up_to_year
    ORDER BY item_id, transaction_date DESC, tx_id DESC
  ),
  prior_tx AS (
    SELECT DISTINCT ON (item_id)
      item_id,
      balance_after
    FROM tx_up_to_year
    WHERE yr < v_year
    ORDER BY item_id, transaction_date DESC, tx_id DESC
  ),
  first_year_tx AS (
    SELECT DISTINCT ON (item_id)
      item_id,
      (balance_after - quantity)::integer AS opening_before_first
    FROM tx_up_to_year
    WHERE yr = v_year
    ORDER BY item_id, transaction_date ASC, tx_id ASC
  ),
  later_tx AS (
    SELECT
      item_id,
      SUM(quantity)::integer AS net_after
    FROM public.inventory_transactions
    WHERE EXTRACT(YEAR FROM (transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer > v_year
    GROUP BY item_id
  )
  INSERT INTO public.annual_stock_closings (
    closing_year,
    item_id,
    kod,
    opening_qty,
    total_in,
    total_out,
    closing_qty,
    closing_fifo_value,
    closed_at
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

CREATE OR REPLACE FUNCTION public.set_request_bpsi(
  p_request_id bigint,
  p_bpsi_no text DEFAULT NULL::text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_active boolean;
  v_final_bpsi text;
BEGIN
  SELECT role, is_active
    INTO v_role, v_active
  FROM public.users
  WHERE id = auth.uid();

  IF v_role IS NULL OR v_active IS FALSE OR LOWER(TRIM(v_role)) <> 'admin' THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Admin boleh mengemaskini No. BPSI.';
  END IF;

  v_final_bpsi := NULLIF(TRIM(p_bpsi_no), '');

  IF v_final_bpsi IS NULL THEN
    v_final_bpsi := public.generate_kew_ps_number('BPSI');
  END IF;

  UPDATE public.requests
     SET bpsi_no = v_final_bpsi
   WHERE id = p_request_id;

  RETURN v_final_bpsi;
END;
$$;
