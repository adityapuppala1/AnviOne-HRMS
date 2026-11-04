-- Reviewed account corrections and explicit fiscal-calendar adoption.
ALTER TABLE finance_account ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK(version>0);

CREATE TABLE finance_master_proposal (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, entity_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('account','fiscal_year')),
 account_id uuid, account_version integer,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 2 AND 120), active boolean,
 starts_on date, ends_on date,
 rationale text NOT NULL CHECK(length(btrim(rationale)) BETWEEN 3 AND 500),
 evidence_reference text NOT NULL CHECK(length(btrim(evidence_reference)) BETWEEN 3 AND 300),
 proposed_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','applied','rejected')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 reviewed_by uuid, reviewed_at timestamptz, decision_reference text,
 UNIQUE(tenant_id,entity_id,id),
 FOREIGN KEY(tenant_id,entity_id) REFERENCES finance_accounting_config(tenant_id,entity_id),
 FOREIGN KEY(tenant_id,entity_id,account_id) REFERENCES finance_account(tenant_id,entity_id,id),
 FOREIGN KEY(tenant_id,proposed_by) REFERENCES identity_binding(tenant_id,id),
 FOREIGN KEY(tenant_id,reviewed_by) REFERENCES identity_binding(tenant_id,id),
 CHECK((kind='account' AND account_id IS NOT NULL AND account_version>0 AND active IS NOT NULL AND starts_on IS NULL AND ends_on IS NULL)
 OR (kind='fiscal_year' AND account_id IS NULL AND account_version IS NULL AND active IS NULL AND starts_on IS NOT NULL AND ends_on IS NOT NULL
 AND isfinite(starts_on) AND isfinite(ends_on) AND ends_on>=starts_on)),
 CHECK((state='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND decision_reference IS NULL AND version=1)
 OR (state<>'pending' AND reviewed_by IS NOT NULL AND reviewed_by<>proposed_by AND reviewed_at IS NOT NULL AND length(btrim(decision_reference)) BETWEEN 3 AND 300 AND version=2))
);
CREATE TABLE finance_proposal_period (
 tenant_id uuid NOT NULL, entity_id uuid NOT NULL, proposal_id uuid NOT NULL, period_id uuid NOT NULL,
 PRIMARY KEY(tenant_id,entity_id,proposal_id,period_id),
 FOREIGN KEY(tenant_id,entity_id,proposal_id) REFERENCES finance_master_proposal(tenant_id,entity_id,id),
 FOREIGN KEY(tenant_id,entity_id,period_id) REFERENCES finance_period(tenant_id,entity_id,id)
);
CREATE TABLE finance_fiscal_year (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, entity_id uuid NOT NULL,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 2 AND 120), starts_on date NOT NULL, ends_on date NOT NULL,
 adopted_by uuid NOT NULL, adopted_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,entity_id,id), UNIQUE(tenant_id,entity_id,name),
 FOREIGN KEY(tenant_id,entity_id,id) REFERENCES finance_master_proposal(tenant_id,entity_id,id),
 FOREIGN KEY(tenant_id,adopted_by) REFERENCES identity_binding(tenant_id,id),
 CHECK(isfinite(starts_on) AND isfinite(ends_on) AND ends_on>=starts_on),
 EXCLUDE USING gist(tenant_id WITH =,entity_id WITH =,daterange(starts_on,ends_on,'[]') WITH &&)
);
CREATE TABLE finance_fiscal_period (
 tenant_id uuid NOT NULL, entity_id uuid NOT NULL, fiscal_year_id uuid NOT NULL, period_id uuid NOT NULL,
 PRIMARY KEY(tenant_id,entity_id,period_id),
 FOREIGN KEY(tenant_id,entity_id,fiscal_year_id) REFERENCES finance_fiscal_year(tenant_id,entity_id,id),
 FOREIGN KEY(tenant_id,entity_id,period_id) REFERENCES finance_period(tenant_id,entity_id,id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['finance_master_proposal','finance_proposal_period','finance_fiscal_year','finance_fiscal_period'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY finance_master_read ON %I FOR SELECT TO anvione_app USING(tenant_id=nullif(current_setting(''app.tenant_id'',true),'''')::uuid AND finance_can(entity_id,''accounting.read''))',t);
   EXECUTE format('CREATE POLICY finance_master_writer ON %I TO anvione_finance_writer USING(true) WITH CHECK(true)',t);
   EXECUTE format('GRANT SELECT ON %I TO anvione_app',t);
 END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE ON finance_master_proposal TO anvione_finance_writer;
GRANT SELECT,INSERT ON finance_proposal_period,finance_fiscal_year,finance_fiscal_period TO anvione_finance_writer;
GRANT SELECT,UPDATE ON finance_account TO anvione_finance_writer;
GRANT SELECT ON finance_accounting_config,finance_period TO anvione_finance_writer;
CREATE POLICY finance_account_writer ON finance_account TO anvione_finance_writer USING(true) WITH CHECK(true);
CREATE POLICY finance_config_writer_read ON finance_accounting_config FOR SELECT TO anvione_finance_writer USING(true);
CREATE POLICY finance_period_writer_read ON finance_period FOR SELECT TO anvione_finance_writer USING(true);

-- Private event emitter, unavailable to runtime callers. No names, evidence or values.
CREATE FUNCTION finance_emit(p_entity uuid,p_type text,p_id uuid,p_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid;
 actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;
 correlation uuid:=nullif(current_setting('app.request_id',true),'')::uuid;
BEGIN
 IF NOT public.finance_can(p_entity,'accounting.read') OR actor IS NULL OR correlation IS NULL THEN
   RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Finance context required';
 END IF;
 INSERT INTO public.audit_event(id,tenant_id,entity_id,actor_id,actor_label,role,action,target,request_id)
 VALUES(gen_random_uuid(),tenant,p_entity,actor,'Finance user',current_setting('app.active_role',true),p_type,p_id::text,correlation);
 INSERT INTO public.outbox_event(id,tenant_id,entity_id,event_type,aggregate_id,aggregate_version)
 VALUES(gen_random_uuid(),tenant,p_entity,p_type||'.v1',p_id,p_version);
END $$;
ALTER FUNCTION finance_emit(uuid,text,uuid,integer) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_emit(uuid,text,uuid,integer) FROM PUBLIC;

CREATE FUNCTION finance_propose_master(p_id uuid,p_entity uuid,p_kind text,p_account uuid,p_account_version integer,
 p_name text,p_active boolean,p_start date,p_end date,p_periods uuid[],p_rationale text,p_evidence text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid;
 actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;
 a public.finance_account%ROWTYPE; existing public.finance_master_proposal%ROWTYPE;
 period_ids uuid[]; existing_ids uuid[];
BEGIN
 IF NOT public.finance_can(p_entity,'accounting.manage') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Accounting setup access required'; END IF;
 IF p_id IS NULL OR p_kind IS NULL OR p_name IS NULL OR p_rationale IS NULL OR p_evidence IS NULL OR p_periods IS NULL THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Complete master proposal required';
 END IF;
 IF cardinality(p_periods)>60 OR EXISTS(SELECT 1 FROM unnest(p_periods) x WHERE x IS NULL)
 OR cardinality(p_periods)<>(SELECT count(DISTINCT x) FROM unnest(p_periods) x) THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Choose distinct accounting periods';
 END IF;
 SELECT coalesce(array_agg(x ORDER BY x),'{}'::uuid[]) INTO period_ids FROM unnest(p_periods) x;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,82));
 SELECT * INTO existing FROM public.finance_master_proposal WHERE id=p_id;
 IF FOUND THEN
   SELECT coalesce(array_agg(period_id ORDER BY period_id),'{}'::uuid[]) INTO existing_ids FROM public.finance_proposal_period WHERE proposal_id=p_id;
   IF ROW(existing.tenant_id,existing.entity_id,existing.kind,existing.account_id,existing.account_version,existing.name,existing.active,existing.starts_on,existing.ends_on,existing.rationale,existing.evidence_reference,existing.proposed_by,existing_ids)
      IS DISTINCT FROM ROW(tenant,p_entity,p_kind,p_account,p_account_version,p_name,p_active,p_start,p_end,p_rationale,p_evidence,actor,period_ids) THEN
     RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Proposal identity already used';
   END IF;
   RETURN jsonb_build_object('id',existing.id,'state',existing.state,'version',existing.version);
 END IF;
 IF p_kind='account' THEN
   IF cardinality(p_periods)<>0 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Account proposals cannot change periods'; END IF;
   SELECT * INTO a FROM public.finance_account WHERE tenant_id=tenant AND entity_id=p_entity AND id=p_account FOR SHARE;
   IF NOT FOUND OR a.version IS DISTINCT FROM p_account_version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Account changed or unavailable'; END IF;
   IF ROW(a.name,a.active) IS NOT DISTINCT FROM ROW(p_name,p_active) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Proposal must change the account'; END IF;
 ELSIF p_kind='fiscal_year' THEN
   IF p_start IS NULL OR p_end IS NULL OR p_end<p_start OR cardinality(p_periods)=0 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Fiscal year and periods required'; END IF;
   IF EXISTS(SELECT 1 FROM public.finance_fiscal_year WHERE tenant_id=tenant AND entity_id=p_entity AND starts_on<=p_end AND ends_on>=p_start) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Fiscal year already adopted'; END IF;
   IF (SELECT count(*) FROM public.finance_period WHERE tenant_id=tenant AND entity_id=p_entity AND id=ANY(p_periods) AND starts_on>=p_start AND ends_on<=p_end AND state='open')<>cardinality(p_periods)
   OR (SELECT min(starts_on) FROM public.finance_period WHERE tenant_id=tenant AND entity_id=p_entity AND id=ANY(p_periods))<>p_start
   OR (SELECT max(ends_on) FROM public.finance_period WHERE tenant_id=tenant AND entity_id=p_entity AND id=ANY(p_periods))<>p_end
   OR EXISTS(SELECT 1 FROM (SELECT starts_on,lag(ends_on) OVER(ORDER BY starts_on) AS previous_end FROM public.finance_period WHERE tenant_id=tenant AND entity_id=p_entity AND id=ANY(p_periods)) periods WHERE previous_end IS NOT NULL AND starts_on<>previous_end+1) THEN
     RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Periods must cover the fiscal year exactly without gaps';
   END IF;
 ELSE RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Unknown master proposal kind'; END IF;
 INSERT INTO public.finance_master_proposal(id,tenant_id,entity_id,kind,account_id,account_version,name,active,starts_on,ends_on,rationale,evidence_reference,proposed_by)
 VALUES(p_id,tenant,p_entity,p_kind,p_account,p_account_version,p_name,p_active,p_start,p_end,p_rationale,p_evidence,actor);
 INSERT INTO public.finance_proposal_period(tenant_id,entity_id,proposal_id,period_id) SELECT tenant,p_entity,p_id,x FROM unnest(p_periods) x;
 PERFORM public.finance_emit(p_entity,'finance.master_proposed',p_id,1);
 RETURN jsonb_build_object('id',p_id,'state','pending','version',1);
END $$;
ALTER FUNCTION finance_propose_master(uuid,uuid,text,uuid,integer,text,boolean,date,date,uuid[],text,text) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_propose_master(uuid,uuid,text,uuid,integer,text,boolean,date,date,uuid[],text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_propose_master(uuid,uuid,text,uuid,integer,text,boolean,date,date,uuid[],text,text) TO anvione_app;

CREATE FUNCTION finance_review_master(p_id uuid,p_version integer,p_approve boolean,p_reference text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.finance_master_proposal%ROWTYPE; a public.finance_account%ROWTYPE;
 tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid;
 actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;
BEGIN
 SELECT * INTO p FROM public.finance_master_proposal WHERE id=p_id AND tenant_id=tenant FOR UPDATE;
 IF NOT FOUND OR NOT public.finance_can(p.entity_id,'accounting.manage') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Proposal unavailable'; END IF;
 IF p.proposed_by=actor THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Independent reviewer required'; END IF;
 IF p_approve IS NULL OR p_reference IS NULL OR length(btrim(p_reference)) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Decision evidence required'; END IF;
 IF p.state<>'pending' THEN
   IF p.version-1 IS DISTINCT FROM p_version OR (p.state='applied') IS DISTINCT FROM p_approve OR p.reviewed_by IS DISTINCT FROM actor OR p.decision_reference IS DISTINCT FROM p_reference THEN
     RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Decision already recorded';
   END IF;
   RETURN jsonb_build_object('id',p.id,'state',p.state,'version',p.version);
 END IF;
 IF p.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Proposal changed'; END IF;
 IF p_approve THEN
   IF p.kind='account' THEN
     SELECT * INTO a FROM public.finance_account WHERE tenant_id=tenant AND entity_id=p.entity_id AND id=p.account_id FOR UPDATE;
     IF NOT FOUND OR a.version IS DISTINCT FROM p.account_version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Account changed after proposal'; END IF;
     PERFORM set_config('finance.master_proposal_id',p.id::text,true);
     UPDATE public.finance_account SET name=p.name,active=p.active,version=version+1 WHERE id=p.account_id;
   ELSE
     INSERT INTO public.finance_fiscal_year(id,tenant_id,entity_id,name,starts_on,ends_on,adopted_by) VALUES(p.id,tenant,p.entity_id,p.name,p.starts_on,p.ends_on,actor);
     INSERT INTO public.finance_fiscal_period(tenant_id,entity_id,fiscal_year_id,period_id)
       SELECT tenant_id,entity_id,proposal_id,period_id FROM public.finance_proposal_period WHERE proposal_id=p.id;
   END IF;
 END IF;
 UPDATE public.finance_master_proposal SET state=CASE WHEN p_approve THEN 'applied' ELSE 'rejected' END,version=2,reviewed_by=actor,reviewed_at=statement_timestamp(),decision_reference=p_reference WHERE id=p.id;
 PERFORM public.finance_emit(p.entity_id,CASE WHEN p_approve THEN 'finance.master_applied' ELSE 'finance.master_rejected' END,p.id,2);
 RETURN jsonb_build_object('id',p.id,'state',CASE WHEN p_approve THEN 'applied' ELSE 'rejected' END,'version',2);
END $$;
ALTER FUNCTION finance_review_master(uuid,integer,boolean,text) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_review_master(uuid,integer,boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_review_master(uuid,integer,boolean,text) TO anvione_app;

-- Only the fixed independent-review function may update account name/state.
CREATE OR REPLACE FUNCTION finance_setup_guard() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.finance_master_proposal%ROWTYPE;
BEGIN
 IF TG_TABLE_NAME='finance_account' AND TG_OP='UPDATE' THEN
   IF current_user<>'anvione_finance_writer' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Reviewed account correction required'; END IF;
   SELECT * INTO p FROM public.finance_master_proposal WHERE id=nullif(current_setting('finance.master_proposal_id',true),'')::uuid AND tenant_id=OLD.tenant_id AND entity_id=OLD.entity_id AND account_id=OLD.id AND kind='account' AND state='pending';
   IF NOT FOUND OR NOT public.finance_can(OLD.entity_id,'accounting.manage') OR p.proposed_by=nullif(current_setting('app.actor_id',true),'')::uuid
    OR p.account_version IS DISTINCT FROM OLD.version OR NEW.version IS DISTINCT FROM OLD.version+1 OR NEW.name IS DISTINCT FROM p.name OR NEW.active IS DISTINCT FROM p.active
    OR ROW(NEW.id,NEW.tenant_id,NEW.entity_id,NEW.code,NEW.type,NEW.postable,NEW.created_by,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.tenant_id,OLD.entity_id,OLD.code,OLD.type,OLD.postable,OLD.created_by,OLD.created_at) THEN
     RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Reviewed account correction required';
   END IF;
   RETURN NEW;
 END IF;
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Accounting masters are immutable'; END IF;
 IF NOT public.finance_can(NEW.entity_id,'accounting.manage') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Accounting setup access required'; END IF;
 NEW.created_by:=nullif(current_setting('app.actor_id',true),'')::uuid;
 IF NEW.created_by IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Finance actor context required'; END IF;
 NEW.created_at:=statement_timestamp();
 IF TG_TABLE_NAME='finance_period' THEN
   IF NEW.state<>'open' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='New periods must be open'; END IF;
 END IF;
 IF TG_TABLE_NAME='finance_account' THEN
   IF NOT NEW.active OR NEW.version<>1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='New accounts must start active at version one'; END IF;
 END IF;
 RETURN NEW;
END $$;

DO $$ DECLARE existing text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT existing FROM pg_constraint WHERE conrelid='public.outbox_event'::regclass AND conname='outbox_event_event_type_check';
 ALTER TABLE public.outbox_event DROP CONSTRAINT outbox_event_event_type_check;
 EXECUTE 'ALTER TABLE public.outbox_event ADD CONSTRAINT outbox_event_event_type_check CHECK (('||existing||') OR event_type IN (''finance.master_proposed.v1'',''finance.master_applied.v1'',''finance.master_rejected.v1''))';
END $$;
