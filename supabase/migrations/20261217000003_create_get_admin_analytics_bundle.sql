-- ============================================================================
-- Migration: Admin-Only Analytics Bundle RPC
-- Purpose:   Expose non-PII aggregated data from the 4 analytics views to
--            authenticated Admin sessions in a single round-trip while keeping
--            base views locked down (REVOKED from PUBLIC, anon, authenticated).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_admin_analytics_bundle()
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
    'monthly_flow', COALESCE(
      (SELECT jsonb_agg(row_to_json(m) ORDER BY m.tahun ASC, m.bulan ASC, m.almari ASC, m.jenis_transaksi ASC)
       FROM public.v_analytics_monthly_flow m),
      '[]'::jsonb
    ),
    'dept_consumption', COALESCE(
      (SELECT jsonb_agg(row_to_json(d) ORDER BY d.tahun DESC, d.suku ASC, d.jumlah_rm DESC)
       FROM public.v_analytics_dept_consumption d),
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
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_analytics_bundle() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_analytics_bundle() TO authenticated;
