-- Test ONLY isolated disposable PostgreSQL. All fixture writes rolled back.
BEGIN;
DO $$
DECLARE role_name text; f text;
BEGIN
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF has_schema_privilege(role_name,'nt_ai','USAGE') THEN RAISE EXCEPTION 'private schema exposed'; END IF;
  FOREACH f IN ARRAY ARRAY['public.nt_ai_health()','public.nt_ai_enqueue(text,text,text,text,text)','public.nt_ai_claim(integer)','public.nt_ai_finish(uuid,uuid,text)','public.nt_ai_fail(uuid,uuid,text)'] LOOP
   IF has_function_privilege(role_name,f,'EXECUTE') THEN RAISE EXCEPTION 'RPC exposed'; END IF;
  END LOOP;
 END LOOP;
 IF has_schema_privilege('service_role','nt_ai','USAGE') THEN RAISE EXCEPTION 'direct schema access'; END IF;
END $$;
SET LOCAL ROLE service_role;
DO $$
DECLARE j uuid; duplicate uuid; a jsonb; b jsonb; token uuid;
BEGIN
 IF public.nt_ai_health()->>'status'<>'ready' THEN RAISE EXCEPTION 'health failed'; END IF;
 j:=public.nt_ai_enqueue('QA-SKU','qa/file','r1','image','qa-unique');
 duplicate:=public.nt_ai_enqueue('QA-SKU','qa/file','r1','image','qa-unique');
 IF j<>duplicate THEN RAISE EXCEPTION 'duplicate accepted'; END IF;
 BEGIN
  PERFORM public.nt_ai_enqueue('QA-SKU','qa/file','r2','image','qa-unique');
  RAISE EXCEPTION 'unexpected conflict accepted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'idempotency_conflict' THEN RAISE; END IF;
 END;
 a:=public.nt_ai_claim(60);
 IF (a->>'id')::uuid<>j OR (a->>'attempt')::integer<>1 THEN RAISE EXCEPTION 'claim failed'; END IF;
 b:=public.nt_ai_claim(60);
 IF b IS NOT NULL THEN RAISE EXCEPTION 'double claim'; END IF;
 token:=(a->>'lease_token')::uuid;
 IF public.nt_ai_finish(j,gen_random_uuid(),'qa/result') THEN RAISE EXCEPTION 'wrong token accepted'; END IF;
 IF NOT public.nt_ai_fail(j,token,'retry') THEN RAISE EXCEPTION 'retry failed'; END IF;
 IF public.nt_ai_finish(j,token,'qa/result') THEN RAISE EXCEPTION 'stale token accepted'; END IF;
 IF public.nt_ai_claim(60) IS NOT NULL THEN RAISE EXCEPTION 'backoff ignored'; END IF;
END $$;
RESET ROLE;
UPDATE nt_ai.ai_jobs SET available_at=clock_timestamp()-interval '1 second' WHERE idempotency_key='qa-unique';
SET LOCAL ROLE service_role;
DO $$
DECLARE a jsonb;
BEGIN
 a:=public.nt_ai_claim(60);
 IF (a->>'attempt')::integer<>2 THEN RAISE EXCEPTION 'retry attempt wrong'; END IF;
 IF NOT public.nt_ai_finish((a->>'id')::uuid,(a->>'lease_token')::uuid,'qa/result') THEN RAISE EXCEPTION 'finish failed'; END IF;
 IF public.nt_ai_finish((a->>'id')::uuid,(a->>'lease_token')::uuid,'qa/result2') THEN RAISE EXCEPTION 'finished twice'; END IF;
 PERFORM public.nt_ai_enqueue('QA-SKU','qa/video','r1','video','qa-expire');
 PERFORM public.nt_ai_claim(60);
END $$;
RESET ROLE;
UPDATE nt_ai.ai_jobs SET attempts=3,lease_until=clock_timestamp()-interval '1 second' WHERE idempotency_key='qa-expire';
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF public.nt_ai_claim(60) IS NOT NULL THEN RAISE EXCEPTION 'exhausted lease claimed'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT state FROM nt_ai.ai_jobs WHERE idempotency_key='qa-expire')<>'failed' THEN RAISE EXCEPTION 'exhausted lease not failed'; END IF;
 IF (SELECT count(*) FROM nt_ai.media_sources)<>2 THEN RAISE EXCEPTION 'source dedup failed'; END IF;
END $$;
ROLLBACK;
