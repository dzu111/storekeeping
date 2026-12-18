-- ============================================================================
-- Migration: Separate JUALAN SISA (Pelupusan) from Routine Operational Analytics
-- Purpose:   Keep all 25 JUALAN SISA rows intact in inventory_transactions &
--            v_kewps3_ledger (FIFO untouched), while excluding disposal from
--            default operational charts and exposing a dedicated disposal view
--            and toggleable RPC parameter.
-- ============================================================================

-- 1. New read-only view: public.v_analytics_disposal_summary
CREATE OR REPLACE VIEW public.v_analytics_disposal_summary AS
SELECT
  l.tahun,
  l.bulan,
  l.suku,
  l.tarikh,
  COALESCE(l.jabatan_kod, 'LAIN-LAIN') AS jabatan_kod,
  l.no_dokumen AS reference_no,
  COUNT(*)::integer AS bil_transaksi,
  SUM(l.keluaran_kuantiti)::integer AS unit_qty,
  ROUND(SUM(l.keluaran_jumlah), 2) AS nilai_rm
FROM public.v_kewps3_ledger l
WHERE l.jenis_transaksi = 'ISSUE'
  AND UPPER(TRIM(COALESCE(l.no_dokumen, ''))) LIKE '%JUALAN SISA%'
GROUP BY l.tahun, l.bulan, l.suku, l.tarikh, COALESCE(l.jabatan_kod, 'LAIN-LAIN'), l.no_dokumen;

REVOKE ALL ON public.v_analytics_disposal_summary FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_analytics_disposal_summary TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bi_reader') THEN
    GRANT SELECT ON public.v_analytics_disposal_summary TO bi_reader;
  END IF;
END
$$;

-- 2. Update public.v_analytics_monthly_flow (non-breaking: append pelupusan_qty, pelupusan_rm)
CREATE OR REPLACE VIEW public.v_analytics_monthly_flow AS
WITH classified AS (
  SELECT
    l.*,
    (l.jenis_transaksi = 'ISSUE' AND UPPER(TRIM(COALESCE(l.no_dokumen, ''))) LIKE '%JUALAN SISA%') AS is_disposal
  FROM public.v_kewps3_ledger l
  WHERE l.is_opening = false
)
SELECT
  c.tahun,
  c.bulan,
  (ARRAY['Jan','Feb','Mac','Apr','Mei','Jun','Jul','Ogs','Sep','Okt','Nov','Dis'])[c.bulan] AS bulan_nama,
  c.suku,
  c.almari,
  c.jenis_transaksi,
  COUNT(*) FILTER (WHERE NOT c.is_disposal)::integer AS bil_transaksi,
  COALESCE(SUM(CASE WHEN NOT c.is_disposal THEN c.terimaan_kuantiti + c.keluaran_kuantiti ELSE 0 END), 0)::integer AS jumlah_kuantiti,
  ROUND(COALESCE(SUM(CASE WHEN NOT c.is_disposal THEN c.terimaan_jumlah + c.keluaran_jumlah ELSE 0 END), 0), 2) AS jumlah_rm,
  COALESCE(SUM(c.terimaan_kuantiti), 0)::integer AS terimaan_qty,
  ROUND(COALESCE(SUM(c.terimaan_jumlah), 0), 2) AS terimaan_rm,
  COALESCE(SUM(CASE WHEN NOT c.is_disposal THEN c.keluaran_kuantiti ELSE 0 END), 0)::integer AS keluaran_qty,
  ROUND(COALESCE(SUM(CASE WHEN NOT c.is_disposal THEN c.keluaran_jumlah ELSE 0 END), 0), 2) AS keluaran_rm,
  COALESCE(SUM(CASE WHEN c.is_disposal THEN c.keluaran_kuantiti ELSE 0 END), 0)::integer AS pelupusan_qty,
  ROUND(COALESCE(SUM(CASE WHEN c.is_disposal THEN c.keluaran_jumlah ELSE 0 END), 0), 2) AS pelupusan_rm
FROM classified c
GROUP BY c.tahun, c.bulan, c.suku, c.almari, c.jenis_transaksi;

REVOKE ALL ON public.v_analytics_monthly_flow FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_analytics_monthly_flow TO service_role;

-- 3. Update public.v_analytics_dept_consumption (non-breaking: append is_disposal boolean)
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
  ROUND(SUM(ABS(t.quantity) * COALESCE(NULLIF(t.unit_price, 0), i.unit_price, 0)), 2) AS jumlah_rm,
  (COALESCE(UPPER(TRIM(t.reference_no)), '') LIKE '%JUALAN SISA%') AS is_disposal
FROM public.inventory_transactions t
JOIN public.items i ON i.id = t.item_id
LEFT JOIN public.cabinets cab ON cab.id = i.cabinet_id
LEFT JOIN public.categories cat ON cat.id = i.category_id
LEFT JOIN public.requests r ON r.id = t.request_id
LEFT JOIN public.departments d ON d.id = t.department_id
LEFT JOIN public.departments rd ON rd.id = r.department_id
WHERE t.transaction_type = 'ISSUE'
GROUP BY 1, 2, 3, 4, 5, 6, 10;

REVOKE ALL ON public.v_analytics_dept_consumption FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_analytics_dept_consumption TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bi_reader') THEN
    GRANT SELECT ON public.v_analytics_monthly_flow TO bi_reader;
    GRANT SELECT ON public.v_analytics_dept_consumption TO bi_reader;
  END IF;
END
$$;

-- 4. Update public.get_admin_analytics_bundle with p_include_disposal (drop 0-arg overload first to avoid PGRST203)
DROP FUNCTION IF EXISTS public.get_admin_analytics_bundle();

CREATE OR REPLACE FUNCTION public.get_admin_analytics_bundle(p_include_disposal boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Pentadbir (Admin) dibenarkan.'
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
       FROM public.v_analytics_top_items t),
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

REVOKE ALL ON FUNCTION public.get_admin_analytics_bundle(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_analytics_bundle(boolean) TO authenticated;
