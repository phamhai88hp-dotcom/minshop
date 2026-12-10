-- Link the existing catalog; inventory is not written by the media pipeline.
ALTER TABLE public.nt_products ADD COLUMN catalog_ref text UNIQUE CHECK(catalog_ref IS NULL OR catalog_ref ~ '^[A-Za-z0-9_-]{8,100}$');
ALTER TABLE public.nt_products DROP CONSTRAINT nt_products_sku_check;
ALTER TABLE public.nt_products ADD CONSTRAINT nt_products_sku_check CHECK (sku ~ '^[A-Z0-9_-]{1,100}$');
CREATE FUNCTION public.nt_ingest_register_catalog(p_catalog_ref text,p_sku text,p_name text,p_attrs jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v uuid;
BEGIN
 IF p_catalog_ref IS NULL OR p_catalog_ref !~ '^[A-Za-z0-9_-]{8,100}$' OR p_sku IS NULL OR p_sku !~ '^[A-Z0-9_-]{1,100}$' OR p_name IS NULL OR length(trim(p_name)) NOT BETWEEN 1 AND 300 OR p_attrs IS NULL OR jsonb_typeof(p_attrs)<>'object' OR octet_length(p_attrs::text)>20000 THEN RAISE EXCEPTION 'invalid_catalog'; END IF;
 INSERT INTO public.nt_products(catalog_ref,sku,name,attributes)
 VALUES(p_catalog_ref,p_sku,p_name,p_attrs) ON CONFLICT(catalog_ref) DO UPDATE SET name=excluded.name,attributes=excluded.attributes
 WHERE public.nt_products.sku=excluded.sku RETURNING id INTO v;
 IF v IS NULL THEN RAISE EXCEPTION 'catalog_identity_conflict'; END IF;
 RETURN v;
END; $$;

CREATE FUNCTION public.nt_ingest_finalize(p_asset uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE a public.nt_assets%ROWTYPE; s text; k text; j uuid;
BEGIN
 SELECT * INTO STRICT a FROM public.nt_assets WHERE id=p_asset FOR UPDATE;
 IF a.drive_file_id IS NULL THEN RAISE EXCEPTION 'drive_id_missing'; END IF;
 SELECT sku INTO STRICT s FROM public.nt_products WHERE id=a.product_id;
 k:=CASE WHEN a.mime_type LIKE 'video/%' THEN 'video' ELSE 'inspect' END;
 IF a.state<>'verified' THEN
  UPDATE public.nt_assets SET state='verified' WHERE id=a.id;
  INSERT INTO public.nt_events(asset_id,event_type,details) VALUES(a.id,'original_verified',jsonb_build_object('sha256',a.sha256,'bytes',a.bytes));
 END IF;
 j:=public.nt_ai_enqueue(s,'gdrive:'||a.drive_file_id,a.sha256,k,'nt-ingest:'||a.id||':'||k);
 RETURN j;
END; $$;

CREATE TABLE public.nt_web_derivatives(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 asset_id uuid NOT NULL REFERENCES public.nt_assets(id),
 job_id uuid NOT NULL UNIQUE,
 preview_key text NOT NULL UNIQUE CHECK(preview_key ~ '^nt-staging/[a-f0-9-]{36}/[a-f0-9-]{36}/[a-f0-9]{64}\.webp$'),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 1048576),
 width integer NOT NULL CHECK(width BETWEEN 1 AND 1600),
 height integer NOT NULL CHECK(height BETWEEN 1 AND 1600),
 report jsonb NOT NULL CHECK(jsonb_typeof(report)='object' AND octet_length(report::text)<=16000),
 state text NOT NULL DEFAULT 'needs_review' CHECK(state IN ('needs_review','approved','published','rejected')),
 published_key text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((state='published')=(published_key IS NOT NULL))
);
CREATE INDEX nt_web_derivatives_asset ON public.nt_web_derivatives(asset_id);
CREATE INDEX nt_web_derivatives_state ON public.nt_web_derivatives(state,created_at);
ALTER TABLE public.nt_web_derivatives ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nt_web_derivatives FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.nt_web_derivatives TO service_role;

-- Dedicated consumer for verified image ingestion jobs; same existing queue.
CREATE FUNCTION public.nt_ingest_claim_image(p_lease_seconds integer DEFAULT 900)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j nt_ai.ai_jobs%ROWTYPE; s nt_ai.media_sources%ROWTYPE;
BEGIN
 IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 900 THEN RAISE EXCEPTION 'invalid_lease'; END IF;
 UPDATE nt_ai.ai_jobs SET state='failed',lease_token=NULL,lease_until=NULL,error_code='lease_exhausted',updated_at=clock_timestamp()
 WHERE kind='inspect' AND idempotency_key LIKE 'nt-ingest:%' AND state='running' AND lease_until<=clock_timestamp() AND attempts>=3;
 SELECT * INTO j FROM nt_ai.ai_jobs
 WHERE kind='inspect' AND idempotency_key LIKE 'nt-ingest:%' AND attempts<3
 AND ((state='queued' AND available_at<=clock_timestamp()) OR (state='running' AND lease_until<=clock_timestamp()))
 ORDER BY available_at,created_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE nt_ai.ai_jobs SET state='running',attempts=attempts+1,lease_token=gen_random_uuid(),lease_until=clock_timestamp()+make_interval(secs=>p_lease_seconds),updated_at=clock_timestamp() WHERE id=j.id RETURNING * INTO j;
 SELECT * INTO STRICT s FROM nt_ai.media_sources WHERE id=j.source_id;
 RETURN jsonb_build_object('id',j.id,'kind',j.kind,'attempt',j.attempts,'lease_token',j.lease_token,'lease_until',j.lease_until,'sku',s.sku,'revision',s.revision);
END; $$;

CREATE FUNCTION public.nt_ingest_authorize_image(p_job uuid,p_token uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('asset_id',a.id,'drive_file_id',a.drive_file_id,'sha256',a.sha256,'bytes',a.bytes,'mime_type',a.mime_type,'sku',s.sku)
 FROM nt_ai.ai_jobs j JOIN nt_ai.media_sources s ON s.id=j.source_id
 JOIN public.nt_assets a ON s.source_ref='gdrive:'||a.drive_file_id AND s.revision=a.sha256
 JOIN public.nt_products p ON p.id=a.product_id AND p.sku=s.sku
 WHERE j.id=p_job AND j.lease_token=p_token AND j.state='running' AND j.lease_until>clock_timestamp()
 AND j.kind='inspect' AND j.idempotency_key='nt-ingest:'||a.id||':inspect' AND a.state='verified';
$$;

CREATE FUNCTION public.nt_ingest_commit_review(p_job uuid,p_token uuid,p_preview_key text,p_sha256 text,p_bytes integer,p_width integer,p_height integer,p_report jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a jsonb; v uuid;
BEGIN
 PERFORM 1 FROM nt_ai.ai_jobs WHERE id=p_job FOR UPDATE;
 a:=public.nt_ingest_authorize_image(p_job,p_token);
 IF a IS NULL THEN RAISE EXCEPTION 'invalid_lease'; END IF;
 IF p_preview_key<>'nt-staging/'||p_job||'/'||p_token||'/'||p_sha256||'.webp' THEN RAISE EXCEPTION 'invalid_preview_key'; END IF;
 INSERT INTO public.nt_web_derivatives(asset_id,job_id,preview_key,sha256,bytes,width,height,report)
 VALUES((a->>'asset_id')::uuid,p_job,p_preview_key,p_sha256,p_bytes,p_width,p_height,p_report) RETURNING id INTO v;
 IF NOT public.nt_ai_finish(p_job,p_token,'staging:'||p_preview_key) THEN RAISE EXCEPTION 'invalid_lease'; END IF;
 INSERT INTO public.nt_events(asset_id,event_type,details) VALUES((a->>'asset_id')::uuid,'preview_ready',jsonb_build_object('derivative_id',v));
 RETURN v;
END; $$;
REVOKE ALL ON FUNCTION public.nt_ingest_register_catalog(text,text,text,jsonb),public.nt_ingest_finalize(uuid),public.nt_ingest_claim_image(integer),public.nt_ingest_authorize_image(uuid,uuid),public.nt_ingest_commit_review(uuid,uuid,text,text,integer,integer,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.nt_ingest_register_catalog(text,text,text,jsonb),public.nt_ingest_finalize(uuid),public.nt_ingest_claim_image(integer),public.nt_ingest_authorize_image(uuid,uuid),public.nt_ingest_commit_review(uuid,uuid,text,text,integer,integer,integer,jsonb) TO service_role;
