-- Lets the Worker remove the rows the post-deploy end-to-end check creates.
-- The service key has no DELETE on these tables (by design), so this narrow
-- SECURITY DEFINER function deletes only products whose SKU starts with
-- 'QA-E2E-' and everything hanging off them. It takes no arguments, so it
-- cannot be pointed at real products. Apply once in the Supabase SQL editor.
CREATE OR REPLACE FUNCTION public.nt_qa_purge()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  n integer;
BEGIN
  DELETE FROM nt_events WHERE asset_id IN (SELECT a.id FROM nt_assets a JOIN nt_products p ON p.id = a.product_id WHERE p.sku LIKE 'QA-E2E-%');
  DELETE FROM nt_web_derivatives WHERE asset_id IN (SELECT a.id FROM nt_assets a JOIN nt_products p ON p.id = a.product_id WHERE p.sku LIKE 'QA-E2E-%');
  DELETE FROM nt_jobs WHERE asset_id IN (SELECT a.id FROM nt_assets a JOIN nt_products p ON p.id = a.product_id WHERE p.sku LIKE 'QA-E2E-%');
  DELETE FROM nt_assets WHERE id IN (SELECT a.id FROM nt_assets a JOIN nt_products p ON p.id = a.product_id WHERE p.sku LIKE 'QA-E2E-%');
  DELETE FROM nt_products WHERE sku LIKE 'QA-E2E-%';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.nt_qa_purge() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nt_qa_purge() TO service_role;
