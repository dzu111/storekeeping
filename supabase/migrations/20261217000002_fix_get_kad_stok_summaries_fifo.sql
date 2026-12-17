-- ============================================================================
-- Migration: Upgrade public.get_kad_stok_summaries(p_year) to True FIFO Value
-- Purpose:   Replace flat (baki_semasa * items.unit_price) valuation with exact
--            FIFO layer valuation matching KadStokItemDetail.tsx,
--            public.v_kewps3_ledger, and public.v_analytics_stock_health.
-- ============================================================================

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
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH current_yr AS (
    SELECT EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur'))::int AS yr
  ),
  tx_myt AS (
    SELECT
      t.item_id::text AS item_id,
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
      SUM(CASE WHEN quantity < 0 THEN ABS(quantity) ELSE 0 END)::int AS total_out_to_year,
      COUNT(*)::int AS tx_count
    FROM tx_myt
    GROUP BY item_id
  ),
  in_layers AS (
    SELECT
      item_id,
      quantity,
      eff_price,
      COALESCE(
        SUM(quantity) OVER (
          PARTITION BY item_id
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
            LEAST(il.quantity, (il.cum_in_before + il.quantity) - COALESCE(agg.total_out_to_year, 0))
          ) * il.eff_price
        ),
        2
      ) AS nilai_fifo
    FROM in_layers il
    LEFT JOIN item_year_agg agg ON agg.item_id = il.item_id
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
$function$;
