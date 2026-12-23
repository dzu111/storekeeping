-- ============================================================================
-- Migration: 20261223000003_hardening_guards.sql
-- Purpose:
--   1. Harden public.guard_items_stock() with COALESCE around current_setting
--      to prevent NULL <> 'true' bypass when app.allow_terimaan_mutation is unset.
--   2. Restrict EXECUTE on public.record_stock_receipt_batch(jsonb) to
--      authenticated and service_role only (revoking PUBLIC and anon).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.guard_items_stock()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.current_stock IS DISTINCT FROM OLD.current_stock
     AND pg_trigger_depth() = 1
     AND COALESCE(current_setting('app.allow_terimaan_mutation', true), '') <> 'true' THEN
    RAISE EXCEPTION 'Stok hanya boleh diubah melalui lejar transaksi';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_stock_receipt_batch(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_stock_receipt_batch(jsonb) TO authenticated, service_role;
