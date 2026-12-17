-- ============================================================================
-- Migration: Shared Read-Only Analytics & KEW.PS-3 Ledger Views
-- Project:   Sistem Stor Majlis Daerah Raub (MDR)
-- Purpose:   ASCII-only owner-invoker views feeding Google Data Studio and
--            one-way Google Sheets mirror (zero PII, zero client-direct access).
-- ============================================================================

-- 1. public.v_kewps3_ledger
CREATE OR REPLACE VIEW public.v_kewps3_ledger AS
WITH base AS (
  SELECT
    t.id AS transaction_id,
    t.item_id,
    t.transaction_date,
    (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur') AS myt_ts,
    (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS tarikh,
    EXTRACT(YEAR FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer AS tahun,
    EXTRACT(MONTH FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer AS bulan,
    (t.transaction_type = 'OPENING') AS is_opening,
    CASE
      WHEN t.transaction_type = 'OPENING' THEN 'Baki Awal'
      ELSE 'Suku ' || EXTRACT(QUARTER FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer::text
    END AS suku,
    UPPER(COALESCE(NULLIF(TRIM(cab.name), ''), 'TIADA ALMARI')) AS almari,
    TRIM(i.item_code) AS no_kod,
    TRIM(i.name) AS nama_item,
    COALESCE(NULLIF(TRIM(cat.name), ''), 'Umum') AS kategori,
    UPPER(COALESCE(NULLIF(TRIM(i.unit), ''), 'UNIT')) AS unit,
    CASE
      WHEN t.transaction_type = 'ISSUE' THEN
        COALESCE(
          NULLIF(TRIM(r.bpsi_no), ''),
          NULLIF(TRIM(t.reference_no), ''),
          CASE WHEN t.request_id IS NOT NULL THEN 'KEW.PS-8 #' || t.request_id::text ELSE '-' END
        )
      ELSE
        COALESCE(NULLIF(TRIM(t.reference_no), ''), '-')
    END AS no_dokumen,
    t.transaction_type AS jenis_transaksi,
    CASE
      WHEN t.transaction_type = 'OPENING' THEN
        'Baki Bawa Hadapan'
      WHEN t.transaction_type = 'RESTOCK' THEN
        COALESCE(
          NULLIF(TRIM(t.supplier_name), ''),
          NULLIF(TRIM(t.supplier), ''),
          NULLIF(TRIM(t.remarks), ''),
          'TERIMAAN STOK'
        )
      WHEN t.transaction_type = 'ISSUE' THEN
        COALESCE(
          NULLIF(TRIM(d.department_code), ''),
          NULLIF(TRIM(rd.department_code), ''),
          NULLIF(TRIM(d.name), ''),
          NULLIF(TRIM(rd.name), ''),
          NULLIF(TRIM(t.remarks), ''),
          'LAIN-LAIN'
        )
      ELSE
        COALESCE(NULLIF(TRIM(t.remarks), ''), 'PELARASAN STOK')
    END AS daripada_kepada,
    CASE
      WHEN t.transaction_type = 'ISSUE' THEN
        COALESCE(
          NULLIF(TRIM(d.department_code), ''),
          NULLIF(TRIM(rd.department_code), ''),
          'LAIN-LAIN'
        )
      ELSE NULL
    END AS jabatan_kod,
    t.quantity,
    COALESCE(NULLIF(t.unit_price, 0), i.unit_price, 0)::numeric(12, 4) AS eff_price,
    ROW_NUMBER() OVER (PARTITION BY t.item_id ORDER BY t.transaction_date ASC, t.id ASC) AS seq_no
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
    SUM(b.quantity) OVER (
      PARTITION BY b.item_id
      ORDER BY b.seq_no ASC
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    )::integer AS baki_kuantiti,
    COALESCE(SUM(CASE WHEN b.quantity < 0 THEN ABS(b.quantity) ELSE 0 END) OVER (
      PARTITION BY b.item_id
      ORDER BY b.seq_no ASC
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ), 0)::integer AS cum_out,
    COALESCE(SUM(CASE WHEN b.quantity > 0 THEN b.quantity ELSE 0 END) OVER (
      PARTITION BY b.item_id
      ORDER BY b.seq_no ASC
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
    ), 0)::integer AS cum_in_before
  FROM base b
),
fifo_bal AS (
  SELECT
    c.*,
    COALESCE((
      SELECT ROUND(SUM(
        GREATEST(0, LEAST(inb.quantity, (inb.cum_in_before + inb.quantity) - c.cum_out)) * inb.eff_price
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
    f.*,
    COALESCE(LAG(f.baki_jumlah) OVER (PARTITION BY f.item_id ORDER BY f.seq_no ASC), 0::numeric) AS prev_baki_jumlah
  FROM fifo_bal f
)
SELECT
  f.transaction_id,
  f.tahun,
  f.bulan,
  f.suku,
  f.is_opening,
  f.tarikh,
  TO_CHAR(f.tarikh, 'DD.MM.YYYY') AS tarikh_papar,
  f.almari,
  f.no_kod,
  f.nama_item,
  f.kategori,
  f.unit,
  f.no_dokumen,
  f.jenis_transaksi,
  f.daripada_kepada,
  f.jabatan_kod,
  CASE WHEN f.quantity > 0 THEN f.quantity ELSE 0 END AS terimaan_kuantiti,
  CASE WHEN f.quantity > 0 THEN ROUND(f.eff_price, 4) ELSE 0::numeric END AS terimaan_seunit,
  CASE WHEN f.quantity > 0 THEN ROUND(f.quantity * f.eff_price, 2) ELSE 0::numeric END AS terimaan_jumlah,
  CASE WHEN f.quantity < 0 THEN ABS(f.quantity) ELSE 0 END AS keluaran_kuantiti,
  CASE
    WHEN f.quantity < 0 THEN GREATEST(0::numeric, ROUND(f.prev_baki_jumlah - f.baki_jumlah, 2))
    ELSE 0::numeric
  END AS keluaran_jumlah,
  f.baki_kuantiti,
  f.baki_jumlah
FROM fifo_final f;

-- 2. public.v_analytics_monthly_flow
CREATE OR REPLACE VIEW public.v_analytics_monthly_flow AS
SELECT
  l.tahun,
  l.bulan,
  (ARRAY['Jan','Feb','Mac','Apr','Mei','Jun','Jul','Ogs','Sep','Okt','Nov','Dis'])[l.bulan] AS bulan_nama,
  l.suku,
  l.almari,
  l.jenis_transaksi,
  COUNT(*)::integer AS bil_transaksi,
  SUM(l.terimaan_kuantiti + l.keluaran_kuantiti)::integer AS jumlah_kuantiti,
  ROUND(SUM(l.terimaan_jumlah + l.keluaran_jumlah), 2) AS jumlah_rm,
  SUM(l.terimaan_kuantiti)::integer AS terimaan_qty,
  ROUND(SUM(l.terimaan_jumlah), 2) AS terimaan_rm,
  SUM(l.keluaran_kuantiti)::integer AS keluaran_qty,
  ROUND(SUM(l.keluaran_jumlah), 2) AS keluaran_rm
FROM public.v_kewps3_ledger l
WHERE l.is_opening = false
GROUP BY l.tahun, l.bulan, l.suku, l.almari, l.jenis_transaksi;

-- 3. public.v_analytics_dept_consumption
CREATE OR REPLACE VIEW public.v_analytics_dept_consumption AS
SELECT
  EXTRACT(YEAR FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer AS tahun,
  'Suku ' || EXTRACT(QUARTER FROM (t.transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer::text AS suku,
  UPPER(COALESCE(NULLIF(TRIM(cab.name), ''), 'TIADA ALMARI')) AS almari,
  COALESCE(NULLIF(TRIM(cat.name), ''), 'Umum') AS kategori,
  COALESCE(
    NULLIF(TRIM(d.department_code), ''),
    NULLIF(TRIM(rd.department_code), ''),
    'LAIN-LAIN'
  ) AS jabatan_kod,
  COALESCE(
    NULLIF(TRIM(d.name), ''),
    NULLIF(TRIM(rd.name), ''),
    NULLIF(TRIM(t.remarks), ''),
    'LAIN-LAIN'
  ) AS jabatan_nama,
  COUNT(*)::integer AS bil_transaksi,
  SUM(ABS(t.quantity))::integer AS jumlah_kuantiti,
  ROUND(SUM(ABS(t.quantity) * COALESCE(NULLIF(t.unit_price, 0), i.unit_price, 0)), 2) AS jumlah_rm
FROM public.inventory_transactions t
JOIN public.items i ON i.id = t.item_id
LEFT JOIN public.cabinets cab ON cab.id = i.cabinet_id
LEFT JOIN public.categories cat ON cat.id = i.category_id
LEFT JOIN public.requests r ON r.id = t.request_id
LEFT JOIN public.departments d ON d.id = t.department_id
LEFT JOIN public.departments rd ON rd.id = r.department_id
WHERE t.transaction_type = 'ISSUE'
GROUP BY 1, 2, 3, 4, 5, 6;

-- 4. public.v_analytics_stock_health
CREATE OR REPLACE VIEW public.v_analytics_stock_health AS
WITH latest_ledger AS (
  SELECT DISTINCT ON (no_kod)
    no_kod,
    baki_jumlah
  FROM public.v_kewps3_ledger
  ORDER BY no_kod, tarikh DESC, transaction_id DESC
),
last_issue AS (
  SELECT
    item_id,
    MAX((transaction_date AT TIME ZONE 'Asia/Kuala_Lumpur')::date) AS tarikh_keluar_terakhir
  FROM public.inventory_transactions
  WHERE transaction_type = 'ISSUE'
  GROUP BY item_id
)
SELECT
  i.is_active,
  UPPER(COALESCE(NULLIF(TRIM(cab.name), ''), 'TIADA ALMARI')) AS almari,
  COALESCE(NULLIF(TRIM(cat.name), ''), 'Umum') AS kategori,
  TRIM(i.item_code) AS no_kod,
  TRIM(i.name) AS nama_item,
  UPPER(COALESCE(NULLIF(TRIM(i.unit), ''), 'UNIT')) AS unit,
  COALESCE(i.current_stock, 0)::integer AS current_stock,
  COALESCE(i.minimum_stock, 0)::integer AS minimum_stock,
  CASE
    WHEN COALESCE(i.current_stock, 0) <= 0 THEN 'Habis'
    WHEN COALESCE(i.current_stock, 0) <= COALESCE(i.minimum_stock, 0) THEN 'Kritikal'
    ELSE 'Sihat'
  END AS status_stok,
  ROUND(COALESCE(i.unit_price, 0), 4) AS harga_rujukan,
  COALESCE(ll.baki_jumlah, ROUND(COALESCE(i.current_stock, 0) * COALESCE(i.unit_price, 0), 2)) AS nilai_stok_rm,
  li.tarikh_keluar_terakhir,
  CASE
    WHEN li.tarikh_keluar_terakhir IS NULL THEN NULL
    ELSE ((NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')::date - li.tarikh_keluar_terakhir)::integer
  END AS hari_tanpa_pengeluaran
FROM public.items i
LEFT JOIN public.cabinets cab ON cab.id = i.cabinet_id
LEFT JOIN public.categories cat ON cat.id = i.category_id
LEFT JOIN latest_ledger ll ON ll.no_kod = TRIM(i.item_code)
LEFT JOIN last_issue li ON li.item_id = i.id;

-- 5. public.v_analytics_top_items
CREATE OR REPLACE VIEW public.v_analytics_top_items AS
SELECT
  l.tahun,
  l.suku,
  l.almari,
  l.kategori,
  l.no_kod,
  l.nama_item,
  l.unit,
  COUNT(*)::integer AS bil_pengeluaran,
  SUM(l.keluaran_kuantiti)::integer AS jumlah_keluaran_qty,
  ROUND(SUM(l.keluaran_jumlah), 2) AS jumlah_keluaran_rm
FROM public.v_kewps3_ledger l
WHERE l.jenis_transaksi = 'ISSUE'
GROUP BY l.tahun, l.suku, l.almari, l.kategori, l.no_kod, l.nama_item, l.unit;

-- Lock down views: strictly non-public; only service_role (and bi_reader once created) can SELECT
REVOKE ALL ON public.v_kewps3_ledger FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.v_analytics_monthly_flow FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.v_analytics_dept_consumption FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.v_analytics_stock_health FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.v_analytics_top_items FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.v_kewps3_ledger TO service_role;
GRANT SELECT ON public.v_analytics_monthly_flow TO service_role;
GRANT SELECT ON public.v_analytics_dept_consumption TO service_role;
GRANT SELECT ON public.v_analytics_stock_health TO service_role;
GRANT SELECT ON public.v_analytics_top_items TO service_role;
