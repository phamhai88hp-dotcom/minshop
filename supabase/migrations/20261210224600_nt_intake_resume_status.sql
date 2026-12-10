ALTER TABLE public.nt_assets ADD COLUMN catalog_snapshot jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(catalog_snapshot)='object' AND octet_length(catalog_snapshot::text)<=20000);
ALTER TABLE public.nt_assets ADD COLUMN session_ciphertext text;
ALTER TABLE public.nt_assets ADD COLUMN session_expires_at timestamptz;
ALTER TABLE public.nt_assets ADD CONSTRAINT nt_assets_session_pair CHECK((session_ciphertext IS NULL)=(session_expires_at IS NULL));
CREATE FUNCTION public.nt_ingest_status(p_catalog_ref text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC),'[]'::jsonb)
 FROM (SELECT a.id,a.original_name,a.bytes,a.mime_type,a.state,a.created_at,
 j.state AS ai_state,j.error_code,
 d.id AS derivative_id,d.state AS derivative_state,d.width,d.height,d.bytes AS web_bytes,d.report,d.published_key
 FROM public.nt_products p JOIN public.nt_assets a ON a.product_id=p.id
 LEFT JOIN nt_ai.ai_jobs j ON j.idempotency_key='nt-ingest:'||a.id||':'||CASE WHEN a.mime_type LIKE 'video/%' THEN 'video' ELSE 'inspect' END
 LEFT JOIN public.nt_web_derivatives d ON d.job_id=j.id
 WHERE p.catalog_ref=p_catalog_ref ORDER BY a.created_at DESC LIMIT 100) x;
$$;
REVOKE ALL ON FUNCTION public.nt_ingest_status(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.nt_ingest_status(text) TO service_role;
