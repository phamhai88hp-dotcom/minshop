-- Nguyet Thu AI orchestration foundation. Additive; no commerce data imported.
-- Apply only to a dedicated, explicitly selected Supabase project.
BEGIN;
CREATE SCHEMA nt_ai;
REVOKE ALL ON SCHEMA nt_ai FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE nt_ai.media_sources (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 sku text NOT NULL CHECK(length(sku) BETWEEN 1 AND 100),
 source_ref text NOT NULL CHECK(length(source_ref) BETWEEN 1 AND 500),
 revision text NOT NULL CHECK(length(revision) BETWEEN 1 AND 150),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(source_ref,revision,sku)
);
CREATE TABLE nt_ai.ai_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source_id uuid NOT NULL REFERENCES nt_ai.media_sources(id),
 kind text NOT NULL CHECK(kind IN ('inspect','image','video','quality')),
 idempotency_key text NOT NULL UNIQUE CHECK(length(idempotency_key) BETWEEN 1 AND 160),
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','succeeded','failed')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
 available_at timestamptz NOT NULL DEFAULT now(),
 lease_token uuid,
 lease_until timestamptz,
 result_ref text CHECK(length(result_ref)<=500),
 error_code text CHECK(length(error_code)<=80),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((state='running')=(lease_token IS NOT NULL AND lease_until IS NOT NULL))
);
CREATE INDEX nt_ai_job_ready ON nt_ai.ai_jobs(state,available_at,created_at);
ALTER TABLE nt_ai.media_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE nt_ai.ai_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA nt_ai FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.nt_ai_health() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT jsonb_build_object('schema_version',1,'status','ready'); $$;

CREATE FUNCTION public.nt_ai_enqueue(p_sku text,p_source_ref text,p_revision text,p_kind text,p_key text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE sid uuid; jid uuid; existing nt_ai.ai_jobs%ROWTYPE;
BEGIN
 INSERT INTO nt_ai.media_sources(sku,source_ref,revision) VALUES(p_sku,p_source_ref,p_revision)
 ON CONFLICT(source_ref,revision,sku) DO NOTHING RETURNING id INTO sid;
 IF sid IS NULL THEN
  SELECT id INTO STRICT sid FROM nt_ai.media_sources WHERE sku=p_sku AND source_ref=p_source_ref AND revision=p_revision;
 END IF;
 INSERT INTO nt_ai.ai_jobs(source_id,kind,idempotency_key) VALUES(sid,p_kind,p_key)
 ON CONFLICT(idempotency_key) DO NOTHING RETURNING id INTO jid;
 IF jid IS NULL THEN
  SELECT * INTO STRICT existing FROM nt_ai.ai_jobs WHERE idempotency_key=p_key;
  IF existing.source_id<>sid OR existing.kind<>p_kind THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
  jid:=existing.id;
 END IF;
 RETURN jid;
END; $$;

CREATE FUNCTION public.nt_ai_claim(p_lease_seconds integer DEFAULT 300)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE j nt_ai.ai_jobs%ROWTYPE; s nt_ai.media_sources%ROWTYPE;
BEGIN
 IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 900 THEN RAISE EXCEPTION 'invalid_lease'; END IF;
 UPDATE nt_ai.ai_jobs SET state='failed',lease_token=NULL,lease_until=NULL,error_code='lease_exhausted',updated_at=clock_timestamp()
 WHERE state='running' AND lease_until<=clock_timestamp() AND attempts>=3;
 SELECT * INTO j FROM nt_ai.ai_jobs
 WHERE attempts<3 AND ((state='queued' AND available_at<=clock_timestamp()) OR (state='running' AND lease_until<=clock_timestamp()))
 ORDER BY available_at,created_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE nt_ai.ai_jobs SET state='running',attempts=attempts+1,lease_token=gen_random_uuid(),
 lease_until=clock_timestamp()+make_interval(secs=>p_lease_seconds),updated_at=clock_timestamp()
 WHERE id=j.id RETURNING * INTO j;
 SELECT * INTO STRICT s FROM nt_ai.media_sources WHERE id=j.source_id;
 RETURN jsonb_build_object('id',j.id,'kind',j.kind,'attempt',j.attempts,'lease_token',j.lease_token,'lease_until',j.lease_until,
 'sku',s.sku,'source_ref',s.source_ref,'revision',s.revision);
END; $$;

CREATE FUNCTION public.nt_ai_finish(p_job uuid,p_token uuid,p_result_ref text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF p_result_ref IS NULL OR length(trim(p_result_ref)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'invalid_result'; END IF;
 UPDATE nt_ai.ai_jobs SET state='succeeded',result_ref=p_result_ref,lease_token=NULL,lease_until=NULL,error_code=NULL,updated_at=clock_timestamp()
 WHERE id=p_job AND state='running' AND lease_token=p_token AND lease_until>clock_timestamp();
 RETURN FOUND;
END; $$;

CREATE FUNCTION public.nt_ai_fail(p_job uuid,p_token uuid,p_error_code text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF p_error_code IS NULL OR p_error_code !~ '^[a-zA-Z0-9_-]{1,80}$' THEN RAISE EXCEPTION 'invalid_error_code'; END IF;
 UPDATE nt_ai.ai_jobs SET state=CASE WHEN attempts>=3 THEN 'failed' ELSE 'queued' END,
 available_at=clock_timestamp()+make_interval(secs=>30*attempts),lease_token=NULL,lease_until=NULL,error_code=p_error_code,updated_at=clock_timestamp()
 WHERE id=p_job AND state='running' AND lease_token=p_token AND lease_until>clock_timestamp();
 RETURN FOUND;
END; $$;

REVOKE ALL ON FUNCTION public.nt_ai_health() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.nt_ai_enqueue(text,text,text,text,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.nt_ai_claim(integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.nt_ai_finish(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.nt_ai_fail(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.nt_ai_health(),public.nt_ai_enqueue(text,text,text,text,text),public.nt_ai_claim(integer),public.nt_ai_finish(uuid,uuid,text),public.nt_ai_fail(uuid,uuid,text) TO service_role;
COMMIT;
