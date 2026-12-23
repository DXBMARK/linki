-- The part of the Lead Intelligence schema that Linki uses, as deployed. For tests only: Linki never creates or changes it.
CREATE SCHEMA ne;
CREATE TABLE ne.projects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 250), created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE ne.lead_lists (
  project_id uuid NOT NULL REFERENCES ne.projects(id) ON DELETE CASCADE, id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 250), source_key text NOT NULL CHECK (length(btrim(source_key)) BETWEEN 1 AND 250),
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'), authorization_ref text NOT NULL CHECK (length(btrim(authorization_ref)) BETWEEN 1 AND 250),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), operational_meta jsonb,
  PRIMARY KEY (project_id, id), UNIQUE (project_id, source_key));
CREATE TABLE ne.leads (
  project_id uuid NOT NULL REFERENCES ne.projects(id) ON DELETE CASCADE, id uuid NOT NULL DEFAULT gen_random_uuid(),
  profile_key text NOT NULL CHECK (length(btrim(profile_key)) BETWEEN 1 AND 300),
  profile_url text CHECK (length(profile_url) <= 500 AND profile_url ~ '^https://([a-z0-9-]+\.)?linkedin\.com/(in/|sales/lead/)[^[:space:]]+$'),
  first_name text NOT NULL CHECK (length(btrim(first_name)) BETWEEN 1 AND 120), last_name text NOT NULL CHECK (length(btrim(last_name)) BETWEEN 1 AND 120),
  company_name text CHECK (length(company_name) <= 250), company_domain text CHECK (length(company_domain) <= 253), job_title text CHECK (length(job_title) <= 250),
  submitted_email text CHECK (submitted_email IS NULL OR (length(submitted_email) <= 254 AND submitted_email = lower(submitted_email) AND submitted_email ~ '^[^@[:space:]]+@[a-z0-9.-]+$')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (project_id, id), UNIQUE (project_id, profile_key));
CREATE TABLE ne.lead_list_members (
  project_id uuid NOT NULL, list_id uuid NOT NULL, lead_id uuid NOT NULL, source_row integer NOT NULL CHECK (source_row > 0),
  PRIMARY KEY (project_id, list_id, lead_id), UNIQUE (project_id, list_id, source_row),
  FOREIGN KEY (project_id, list_id) REFERENCES ne.lead_lists(project_id, id) ON DELETE CASCADE, FOREIGN KEY (project_id, lead_id) REFERENCES ne.leads(project_id, id) ON DELETE CASCADE);
CREATE TABLE ne.processing_jobs (
  project_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), list_id uuid NOT NULL, idempotency_key text NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 1 AND 250),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','running','paused','completed','cancelled')), max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 8),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (project_id, id), UNIQUE (project_id, idempotency_key), FOREIGN KEY (project_id, list_id) REFERENCES ne.lead_lists(project_id, id) ON DELETE CASCADE);
CREATE TABLE ne.job_items (
  project_id uuid NOT NULL, job_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), lead_id uuid NOT NULL, source_row integer NOT NULL CHECK (source_row > 0),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','processing','verified','invalid','unknown','not_found','failed','excluded')),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt BETWEEN 0 AND 8), available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lease_token uuid, lease_until timestamptz, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (project_id, job_id, id), UNIQUE (project_id, job_id, lead_id),
  FOREIGN KEY (project_id, job_id) REFERENCES ne.processing_jobs(project_id, id) ON DELETE CASCADE, FOREIGN KEY (project_id, lead_id) REFERENCES ne.leads(project_id, id) ON DELETE CASCADE,
  CHECK ((state = 'processing' AND lease_token IS NOT NULL AND lease_until IS NOT NULL) OR (state <> 'processing' AND lease_token IS NULL AND lease_until IS NULL)));
CREATE TABLE ne.enrichment_results (
  project_id uuid NOT NULL, job_id uuid NOT NULL, item_id uuid NOT NULL, status text NOT NULL CHECK (status IN ('verified','invalid','unknown','not_found','failed','excluded')),
  email text CHECK (email IS NULL OR (length(email) <= 254 AND email = lower(email) AND email ~ '^[^@[:space:]]+@[a-z0-9.-]+$')),
  source text CHECK (length(source) <= 250), verified_at timestamptz, evidence jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(evidence) = 'object' AND octet_length(evidence::text) <= 8192),
  processed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (project_id, job_id, item_id), FOREIGN KEY (project_id, job_id, item_id) REFERENCES ne.job_items(project_id, job_id, id) ON DELETE CASCADE,
  CHECK ((status = 'verified' AND email IS NOT NULL AND verified_at IS NOT NULL AND source IS NOT NULL) OR (status <> 'verified' AND email IS NULL AND verified_at IS NULL)));
CREATE TABLE ne.processing_errors (
  project_id uuid NOT NULL, job_id uuid NOT NULL, item_id uuid NOT NULL, id bigint GENERATED ALWAYS AS IDENTITY, attempt integer NOT NULL CHECK (attempt BETWEEN 1 AND 8),
  code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{0,79}$'), occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (project_id, job_id, item_id, id), FOREIGN KEY (project_id, job_id, item_id) REFERENCES ne.job_items(project_id, job_id, id) ON DELETE CASCADE);
CREATE TABLE ne.suppression_list (
  project_id uuid NOT NULL REFERENCES ne.projects(id) ON DELETE CASCADE, kind text NOT NULL CHECK (kind IN ('profile_key','email')), value text NOT NULL,
  reason_code text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY (project_id, kind, value));

CREATE OR REPLACE FUNCTION ne.refresh_job(p uuid, j uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'ne'
AS $function$
UPDATE ne.processing_jobs h SET state='completed',updated_at=clock_timestamp()
WHERE h.project_id=p AND h.id=j AND h.state IN ('pending','running','paused')
AND NOT EXISTS(SELECT 1 FROM ne.job_items i WHERE i.project_id=p AND i.job_id=j AND i.state IN ('pending','processing'));
$function$;

CREATE OR REPLACE FUNCTION ne.create_job(p uuid, l uuid, k text, max_attempts integer DEFAULT 3)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'ne'
AS $function$
DECLARE item_job uuid; old_list uuid; old_attempts integer;
BEGIN
  IF k IS NULL OR max_attempts IS NULL OR max_attempts NOT BETWEEN 1 AND 8 THEN
    RAISE EXCEPTION 'invalid job configuration' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM ne.lead_lists s WHERE s.project_id=p AND s.id=l FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'list not found in project' USING ERRCODE='P0002'; END IF;
  INSERT INTO ne.processing_jobs AS h(project_id,list_id,idempotency_key,max_attempts)
    VALUES (p,l,k,max_attempts) ON CONFLICT(project_id,idempotency_key) DO NOTHING
    RETURNING h.id INTO item_job;
  IF item_job IS NULL THEN
    SELECT h.id,h.list_id,h.max_attempts INTO STRICT item_job,old_list,old_attempts
    FROM ne.processing_jobs h WHERE h.project_id=p AND h.idempotency_key=k;
    IF old_list<>l OR old_attempts<>max_attempts THEN
      RAISE EXCEPTION 'job idempotency key reused with different input' USING ERRCODE='23505';
    END IF;
    RETURN item_job;
  END IF;
  INSERT INTO ne.job_items(project_id,job_id,lead_id,source_row)
    SELECT p,item_job,m.lead_id,m.source_row
    FROM ne.lead_list_members m WHERE m.project_id=p AND m.list_id=l;
  PERFORM ne.refresh_job(p,item_job);
  RETURN item_job;
END
$function$;

CREATE OR REPLACE FUNCTION ne.claim_items(p uuid, j uuid, batch_size integer, lease_seconds integer)
 RETURNS TABLE(item_id uuid, lead_id uuid, lease_token uuid, attempt integer, first_name text, last_name text, profile_url text, company_name text, company_domain text, job_title text, submitted_email text)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'ne'
AS $function$
DECLARE h ne.processing_jobs%ROWTYPE;
BEGIN
  IF batch_size IS NULL OR batch_size NOT BETWEEN 1 AND 50 OR lease_seconds IS NULL OR lease_seconds NOT BETWEEN 1 AND 900 THEN
    RAISE EXCEPTION 'invalid batch or lease' USING ERRCODE='22023';
  END IF;
  SELECT * INTO h FROM ne.processing_jobs x WHERE x.project_id=p AND x.id=j FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'job not found in project' USING ERRCODE='P0002'; END IF;
  IF h.state NOT IN ('pending','running') THEN RETURN; END IF;

  WITH expired AS (
    UPDATE ne.job_items i SET state=CASE WHEN i.attempt<h.max_attempts THEN 'pending' ELSE 'failed' END,
       available_at=clock_timestamp(),lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp()
    WHERE i.project_id=p AND i.job_id=j AND i.state='processing' AND i.lease_until<=clock_timestamp()
    RETURNING i.id,i.attempt
  ) INSERT INTO ne.processing_errors(project_id,job_id,item_id,attempt,code)
    SELECT p,j,e.id,e.attempt,'lease_expired' FROM expired e;

  UPDATE ne.job_items i SET state='excluded',updated_at=clock_timestamp()
    FROM ne.leads ld INNER JOIN ne.suppression_list s 
      ON s.project_id=ld.project_id AND ((s.kind='profile_key' AND s.value=ld.profile_key)
      OR (s.kind='email' AND s.value=ld.submitted_email))
    WHERE i.project_id=p AND i.job_id=j AND i.state='pending' AND ld.project_id=i.project_id AND ld.id=i.lead_id;

  PERFORM ne.refresh_job(p,j);
  UPDATE ne.processing_jobs x SET state='running',updated_at=clock_timestamp()
    WHERE x.project_id=p AND x.id=j AND x.state='pending';

  RETURN QUERY WITH candidates AS (
    SELECT i.id FROM ne.job_items i WHERE i.project_id=p AND i.job_id=j
      AND i.state='pending' AND i.available_at<=clock_timestamp() AND i.attempt<h.max_attempts
    ORDER BY i.source_row,i.id LIMIT batch_size
  ), claimed AS (
    UPDATE ne.job_items i SET state='processing',attempt=i.attempt+1,
      lease_token=gen_random_uuid(),lease_until=clock_timestamp()+make_interval(secs=>lease_seconds),
      updated_at=clock_timestamp()
    FROM candidates c WHERE i.project_id=p AND i.job_id=j AND i.id=c.id
    RETURNING i.id,i.lead_id,i.lease_token,i.attempt,i.source_row
  ) SELECT c.id,c.lead_id,c.lease_token,c.attempt,ld.first_name,ld.last_name,ld.profile_url,
      ld.company_name,ld.company_domain,ld.job_title,ld.submitted_email
    FROM claimed c INNER JOIN ne.leads ld ON ld.project_id=p AND ld.id=c.lead_id
    ORDER BY c.source_row,c.id;
END
$function$;

CREATE OR REPLACE FUNCTION ne.finish_item(p uuid, j uuid, iid uuid, token uuid, result_status text, result_email text, result_source text, result_verified_at timestamp with time zone, result_evidence jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'ne'
AS $function$
DECLARE h ne.processing_jobs%ROWTYPE; it ne.job_items%ROWTYPE; final_state text;
  ld_key text; code_value text;
BEGIN
  SELECT * INTO h FROM ne.processing_jobs x WHERE x.project_id=p AND x.id=j FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'job not found in project' USING ERRCODE='P0002'; END IF;
  SELECT * INTO it FROM ne.job_items x WHERE x.project_id=p AND x.job_id=j AND x.id=iid;
  IF NOT FOUND OR h.state NOT IN ('running','paused') OR it.state<>'processing'
    OR token IS NULL OR it.lease_token IS DISTINCT FROM token OR it.lease_until<=clock_timestamp()
    THEN RAISE EXCEPTION 'stale item lease' USING ERRCODE='40001';
  END IF;
  IF result_status IS NULL OR result_status NOT IN ('verified','invalid','unknown','not_found','failed','excluded','retry') THEN
    RAISE EXCEPTION 'invalid result status' USING ERRCODE='22023';
  END IF;
  IF result_status='verified' AND (result_email IS NULL OR result_source IS NULL OR result_verified_at IS NULL)
     OR result_status<>'verified' AND (result_email IS NOT NULL OR result_verified_at IS NOT NULL) THEN
    RAISE EXCEPTION 'email and verification provenance required only for verified' USING ERRCODE='22023';
  END IF;
  SELECT l.profile_key INTO STRICT ld_key FROM ne.leads l WHERE l.project_id=p AND l.id=it.lead_id;
  final_state:=result_status;
  IF EXISTS(SELECT 1 FROM ne.suppression_list s WHERE s.project_id=p
      AND ((s.kind='profile_key' AND s.value=ld_key) OR
           (s.kind='email' AND s.value=lower(result_email)))) THEN
    final_state:='excluded';
    result_email:=NULL;
    result_verified_at:=NULL;
    result_source:=NULL;
    result_evidence:='{}'::jsonb;
  END IF;
  IF final_state IN ('retry','failed') THEN
    code_value:=COALESCE(result_evidence->>'error_code','worker_error');
    IF code_value !~ '^[a-z][a-z0-9_]{0,79}$' THEN code_value:='worker_error'; END IF;
    INSERT INTO ne.processing_errors(project_id,job_id,item_id,attempt,code)
      VALUES(p,j,iid,it.attempt,code_value);
    IF final_state='retry' THEN
      final_state:=CASE WHEN it.attempt<h.max_attempts THEN 'pending' ELSE 'failed' END;
    END IF;
  END IF;
  UPDATE ne.job_items x SET state=final_state,lease_token=NULL,lease_until=NULL,
    updated_at=clock_timestamp(),
    available_at=CASE WHEN final_state='pending' THEN clock_timestamp()
      +make_interval(secs=>least(900,15*(1<<(it.attempt-1)))) ELSE x.available_at END
    WHERE x.project_id=p AND x.job_id=j AND x.id=iid;
  IF final_state<>'pending' THEN
    INSERT INTO ne.enrichment_results(project_id,job_id,item_id,status,email,source,verified_at,evidence)
    VALUES(p,j,iid,final_state,result_email,result_source,result_verified_at,COALESCE(result_evidence,'{}'::jsonb));
  END IF;
  PERFORM ne.refresh_job(p,j);
  RETURN final_state;
END
$function$;

CREATE OR REPLACE FUNCTION ne.export_rows(p uuid, j uuid)
 RETURNS TABLE(source_row integer, lead_id uuid, first_name text, last_name text, profile_url text, company_name text, company_domain text, job_title text, email text, status text, source text, verified_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'ne'
AS $function$
  SELECT i.source_row,l.id,l.first_name,l.last_name,l.profile_url,l.company_name,l.company_domain,l.job_title,
    CASE WHEN s.blocked THEN NULL ELSE r.email END,
    CASE WHEN s.blocked THEN 'excluded' ELSE i.state END,
    CASE WHEN s.blocked THEN NULL ELSE r.source END,
    CASE WHEN s.blocked THEN NULL ELSE r.verified_at END
  FROM ne.job_items i
  JOIN ne.leads l ON l.project_id=i.project_id AND l.id=i.lead_id
  LEFT JOIN ne.enrichment_results r ON r.project_id=i.project_id AND r.job_id=i.job_id AND r.item_id=i.id
  CROSS JOIN LATERAL (SELECT EXISTS (
    SELECT 1 FROM ne.suppression_list f WHERE f.project_id=i.project_id AND
      ((f.kind='profile_key' AND f.value=l.profile_key) OR (f.kind='email' AND f.value=r.email))
  ) AS blocked) s
  WHERE i.project_id=p AND i.job_id=j
  ORDER BY i.source_row,i.id;
$function$;

CREATE OR REPLACE FUNCTION ne.job_counts(p uuid, j uuid)
 RETURNS TABLE(job_id uuid, list_id uuid, state text, total integer, pending integer, processing integer, verified integer, invalid integer, unknown integer, not_found integer, failed integer, excluded integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'ne'
AS $function$
  SELECT h.id,h.list_id,h.state,count(e.lead_id)::int,
    count(*) FILTER(WHERE e.status='pending')::int,count(*) FILTER(WHERE e.status='processing')::int,
    count(*) FILTER(WHERE e.status='verified')::int,count(*) FILTER(WHERE e.status='invalid')::int,
    count(*) FILTER(WHERE e.status='unknown')::int,count(*) FILTER(WHERE e.status='not_found')::int,
    count(*) FILTER(WHERE e.status='failed')::int,count(*) FILTER(WHERE e.status='excluded')::int
  FROM ne.processing_jobs h LEFT JOIN LATERAL ne.export_rows(p,j) e ON true
  WHERE h.project_id=p AND h.id=j GROUP BY h.project_id,h.id;
$function$;
