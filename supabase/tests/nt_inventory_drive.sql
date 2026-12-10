BEGIN;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM nt_ai.ai_jobs WHERE kind='inspect' AND idempotency_key LIKE 'nt-ingest:%' AND state IN ('queued','running')) THEN RAISE EXCEPTION 'test_requires_empty_ingest_queue'; END IF;
END $$;
SET LOCAL ROLE service_role;
DO $$
DECLARE p uuid; p2 uuid; a uuid; j uuid; j2 uuid; claim jsonb; review uuid; token uuid; s jsonb; h text:=repeat('a',64); k text; ref text:='prod_fixture_'||replace(gen_random_uuid()::text,'-',''); sku text:='NT-FIXTURE-'||upper(replace(gen_random_uuid()::text,'-',''));
BEGIN
 p:=public.nt_ingest_register_catalog(ref,sku,'Fixture','{"glaze":"test"}'::jsonb);
 p2:=public.nt_ingest_register_catalog(ref,sku,'Fixture updated','{"glaze":"test2"}'::jsonb);
 IF p<>p2 THEN RAISE EXCEPTION 'catalog_not_idempotent'; END IF;
 INSERT INTO public.nt_assets(product_id,request_id,original_name,mime_type,bytes,sha256,drive_file_id,catalog_snapshot)
 VALUES(p,gen_random_uuid(),'fixture.jpg','image/jpeg',1234,h,'fixture-'||gen_random_uuid(),'{"name":"fixture"}') RETURNING id INTO a;
 s:=public.nt_ingest_status(ref);
 IF s->0->>'state'<>'pending' OR s->0->>'ai_state' IS NOT NULL THEN RAISE EXCEPTION 'queued_before_verification'; END IF;
 j:=public.nt_ingest_finalize(a);j2:=public.nt_ingest_finalize(a);
 IF j<>j2 THEN RAISE EXCEPTION 'duplicate_job'; END IF;
 IF (SELECT count(*) FROM public.nt_events WHERE asset_id=a AND event_type='original_verified')<>1 THEN RAISE EXCEPTION 'duplicate_event'; END IF;
 claim:=public.nt_ingest_claim_image(900);
 IF (claim->>'id')::uuid<>j THEN RAISE EXCEPTION 'wrong_job'; END IF;
 token:=(claim->>'lease_token')::uuid;
 IF public.nt_ingest_authorize_image(j,gen_random_uuid()) IS NOT NULL THEN RAISE EXCEPTION 'bad_lease_accepted'; END IF;
 IF public.nt_ingest_authorize_image(j,token)->>'sha256'<>h THEN RAISE EXCEPTION 'asset_integrity'; END IF;
 IF public.nt_ingest_claim_image(900) IS NOT NULL THEN RAISE EXCEPTION 'duplicate_claim'; END IF;
 k:='nt-staging/'||j||'/'||token||'/'||h||'.webp';
 review:=public.nt_ingest_commit_review(j,token,k,h,1000,800,1200,'{"rubric":"nt-image-v1","technical_pass":true,"vision_status":"passed"}');
 s:=public.nt_ingest_status(ref);
 IF s->0->>'ai_state'<>'succeeded' OR s->0->>'derivative_state'<>'needs_review' OR (s->0->>'derivative_id')::uuid<>review OR s->0->>'published_key' IS NOT NULL THEN RAISE EXCEPTION 'review_gate_failed'; END IF;
 IF public.nt_ingest_authorize_image(j,token) IS NOT NULL THEN RAISE EXCEPTION 'completed_lease_still_valid'; END IF;
 IF (SELECT total_stock FROM public.nt_products WHERE id=p)<>0 OR (SELECT sale_stock FROM public.nt_products WHERE id=p)<>0 THEN RAISE EXCEPTION 'catalog_stock_written'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_function_privilege('anon','public.nt_ingest_finalize(uuid)','EXECUTE') OR has_function_privilege('authenticated','public.nt_ingest_commit_review(uuid,uuid,text,text,integer,integer,integer,jsonb)','EXECUTE') OR has_table_privilege('anon','public.nt_web_derivatives','SELECT') OR has_table_privilege('service_role','public.nt_assets','DELETE') THEN RAISE EXCEPTION 'permission_leak'; END IF;
END $$;
ROLLBACK;
