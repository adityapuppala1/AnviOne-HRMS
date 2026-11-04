-- Reviewed non-employee party profiles. No banking or payment readiness.
DO $$ DECLARE t text; prefix text; BEGIN
 FOREACH t IN ARRAY ARRAY['finance_access_request','finance_membership'] LOOP
  prefix:=CASE WHEN t='finance_access_request' THEN 'finance_access' ELSE 'finance_membership' END;
  EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I',t,t||'_actions_check');
  EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I',t,prefix||'_current_actions');
  EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK(cardinality(actions)>0 AND actions <@ ARRAY[''workspace.read'',''accounting.read'',''accounting.manage'',''journal.prepare'',''journal.post'',''period.close'',''beneficiaries.read'',''beneficiaries.manage''])',t,prefix||'_current_actions');
  EXECUTE format('ALTER TABLE %I ADD CONSTRAINT finance_beneficiary_dependencies CHECK((NOT ''beneficiaries.read''=ANY(actions) OR ''workspace.read''=ANY(actions)) AND (NOT ''beneficiaries.manage''=ANY(actions) OR actions @> ARRAY[''workspace.read'',''accounting.read'',''beneficiaries.read'']))',t);
 END LOOP;
END $$;
CREATE FUNCTION finance_valid_beneficiary(p jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE k text; bound integer; BEGIN
 IF p IS NULL OR jsonb_typeof(p)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(p))<>12
 OR NOT p ?& ARRAY['type','legalName','displayName','address','contactName','email','phone','taxReference','paymentTerms','validFrom','validUntil','active'] THEN RETURN false; END IF;
 IF p->>'type' NOT IN('vendor','consultant','other') OR jsonb_typeof(p->'active')<>'boolean' THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['type','legalName','displayName','address','contactName','email','phone','taxReference','paymentTerms','validFrom'] LOOP
  bound:=CASE k WHEN 'address' THEN 1000 WHEN 'legalName' THEN 200 WHEN 'displayName' THEN 120 WHEN 'contactName' THEN 120 WHEN 'email' THEN 254 WHEN 'phone' THEN 40 WHEN 'taxReference' THEN 120 WHEN 'paymentTerms' THEN 300 ELSE 20 END;
  IF jsonb_typeof(p->k)<>'string' OR length(p->>k)>bound OR p->>k<>btrim(p->>k) OR (p->>k) ~ '[[:cntrl:]]' THEN RETURN false; END IF;
 END LOOP;
 IF length(p->>'legalName')<2 OR length(p->>'displayName')<2 OR (p->>'email'<>'' AND p->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') THEN RETURN false; END IF;
 IF p->>'validFrom' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR NOT isfinite((p->>'validFrom')::date) THEN RETURN false; END IF;
 IF p->'validUntil'<>'null'::jsonb AND (jsonb_typeof(p->'validUntil')<>'string' OR p->>'validUntil' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR NOT isfinite((p->>'validUntil')::date) OR (p->>'validUntil')::date<(p->>'validFrom')::date) THEN RETURN false; END IF;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false; END $$;
REVOKE ALL ON FUNCTION finance_valid_beneficiary(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_valid_beneficiary(jsonb) TO anvione_finance_writer;
CREATE TABLE finance_beneficiary_proposal(
 id uuid PRIMARY KEY,tenant_id uuid NOT NULL,entity_id uuid NOT NULL,beneficiary_id uuid NOT NULL,expected_version integer CHECK(expected_version>0),
 profile jsonb NOT NULL CHECK(finance_valid_beneficiary(profile)),rationale text NOT NULL CHECK(length(btrim(rationale)) BETWEEN 3 AND 500),evidence_reference text NOT NULL CHECK(length(btrim(evidence_reference)) BETWEEN 3 AND 300),
 proposed_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),state text NOT NULL DEFAULT 'pending' CHECK(state IN('pending','applied','rejected')),version integer NOT NULL DEFAULT 1,
 reviewed_by uuid,reviewed_at timestamptz,decision_reference text,
 UNIQUE(tenant_id,entity_id,id),FOREIGN KEY(tenant_id,entity_id) REFERENCES legal_entity(tenant_id,id),FOREIGN KEY(tenant_id,proposed_by) REFERENCES identity_binding(tenant_id,id),FOREIGN KEY(tenant_id,reviewed_by) REFERENCES identity_binding(tenant_id,id),
 CHECK(expected_version IS NOT NULL OR beneficiary_id=id),
 CHECK((state='pending' AND version=1 AND reviewed_by IS NULL AND reviewed_at IS NULL AND decision_reference IS NULL) OR(state IN('applied','rejected') AND version=2 AND reviewed_by IS NOT NULL AND reviewed_by<>proposed_by AND reviewed_at IS NOT NULL AND length(btrim(decision_reference)) BETWEEN 3 AND 300 AND decision_reference IS NOT NULL))
);
CREATE TABLE finance_beneficiary(
 id uuid PRIMARY KEY,tenant_id uuid NOT NULL,entity_id uuid NOT NULL,profile jsonb NOT NULL CHECK(finance_valid_beneficiary(profile)),version integer NOT NULL CHECK(version>0),proposal_id uuid NOT NULL,
 UNIQUE(tenant_id,entity_id,id),FOREIGN KEY(tenant_id,entity_id,proposal_id) REFERENCES finance_beneficiary_proposal(tenant_id,entity_id,id)
);
CREATE INDEX finance_beneficiary_register ON finance_beneficiary(tenant_id,entity_id,id);
CREATE INDEX finance_beneficiary_review_register ON finance_beneficiary_proposal(tenant_id,entity_id,created_at DESC,id);
CREATE INDEX finance_beneficiary_history ON finance_beneficiary_proposal(tenant_id,entity_id,beneficiary_id,created_at DESC,id);
CREATE INDEX finance_beneficiary_proposer ON finance_beneficiary_proposal(tenant_id,proposed_by);
CREATE INDEX finance_beneficiary_reviewer ON finance_beneficiary_proposal(tenant_id,reviewed_by) WHERE reviewed_by IS NOT NULL;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['finance_beneficiary','finance_beneficiary_proposal'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t); EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY finance_beneficiary_read ON %I FOR SELECT TO anvione_app USING(tenant_id=nullif(current_setting(''app.tenant_id'',true),'''')::uuid AND finance_can(entity_id,''beneficiaries.read''))',t);
 EXECUTE format('CREATE POLICY finance_beneficiary_writer ON %I TO anvione_finance_writer USING(true) WITH CHECK(true)',t);
 EXECUTE format('GRANT SELECT ON %I TO anvione_app',t);EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I TO anvione_finance_writer',t);
 END LOOP;
END $$;
CREATE FUNCTION finance_beneficiary_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.finance_beneficiary_proposal%ROWTYPE; actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Beneficiary history is immutable'; END IF;
 IF TG_TABLE_NAME='finance_beneficiary_proposal' AND TG_OP='UPDATE' AND OLD.state<>'pending' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Beneficiary history is immutable'; END IF;
 IF current_user<>'anvione_finance_writer' OR NEW.tenant_id IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'')::uuid THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fixed beneficiary workflow required'; END IF;
 PERFORM public.finance_assert(NEW.entity_id,'beneficiaries.manage');
 IF TG_TABLE_NAME='finance_beneficiary_proposal' THEN
  IF TG_OP='INSERT' THEN
   IF NEW.proposed_by IS DISTINCT FROM actor OR NEW.state<>'pending' OR NEW.version<>1 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fixed beneficiary workflow required'; END IF;
  ELSE
   IF nullif(current_setting('finance.reviewing_beneficiary',true),'')::uuid IS DISTINCT FROM OLD.id OR NEW.reviewed_by IS DISTINCT FROM actor OR NEW.reviewed_by=OLD.proposed_by OR NEW.state NOT IN('applied','rejected') OR NEW.version<>OLD.version+1
   OR ROW(NEW.id,NEW.tenant_id,NEW.entity_id,NEW.beneficiary_id,NEW.expected_version,NEW.profile,NEW.rationale,NEW.evidence_reference,NEW.proposed_by,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.tenant_id,OLD.entity_id,OLD.beneficiary_id,OLD.expected_version,OLD.profile,OLD.rationale,OLD.evidence_reference,OLD.proposed_by,OLD.created_at) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fixed beneficiary workflow required'; END IF;
  END IF;
 ELSE
  SELECT * INTO p FROM public.finance_beneficiary_proposal WHERE tenant_id=NEW.tenant_id AND entity_id=NEW.entity_id AND id=NEW.proposal_id;
  IF NOT FOUND OR p.id IS DISTINCT FROM nullif(current_setting('finance.reviewing_beneficiary',true),'')::uuid OR p.state<>'pending' OR p.proposed_by=actor OR NEW.id<>p.beneficiary_id OR NEW.profile IS DISTINCT FROM p.profile OR NEW.version<>coalesce(p.expected_version,0)+1 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fixed beneficiary workflow required'; END IF;
  IF TG_OP='UPDATE' AND (ROW(NEW.id,NEW.tenant_id,NEW.entity_id) IS DISTINCT FROM ROW(OLD.id,OLD.tenant_id,OLD.entity_id) OR OLD.version IS DISTINCT FROM p.expected_version) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Beneficiary changed'; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION finance_beneficiary_guard() FROM PUBLIC;
CREATE TRIGGER finance_beneficiary_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_beneficiary FOR EACH ROW EXECUTE FUNCTION finance_beneficiary_guard();
CREATE TRIGGER finance_beneficiary_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_beneficiary_proposal FOR EACH ROW EXECUTE FUNCTION finance_beneficiary_guard();
CREATE FUNCTION finance_propose_beneficiary(p_id uuid,p_entity uuid,p_beneficiary uuid,p_version integer,p_profile jsonb,p_reason text,p_evidence text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid; actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid; existing public.finance_beneficiary_proposal%ROWTYPE; BEGIN
 PERFORM public.finance_assert(p_entity,'beneficiaries.manage');
 IF p_id IS NULL OR (p_beneficiary IS NULL)<>(p_version IS NULL) OR p_version<=0 OR NOT public.finance_valid_beneficiary(p_profile) OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_evidence IS NULL OR length(btrim(p_evidence)) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Complete beneficiary proposal required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,88));
 SELECT * INTO existing FROM public.finance_beneficiary_proposal WHERE id=p_id;
 IF FOUND THEN
  IF ROW(existing.tenant_id,existing.entity_id,existing.beneficiary_id,existing.expected_version,existing.profile,existing.rationale,existing.evidence_reference,existing.proposed_by) IS DISTINCT FROM ROW(tenant,p_entity,coalesce(p_beneficiary,p_id),p_version,p_profile,p_reason,p_evidence,actor) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Beneficiary proposal identity changed'; END IF;
  RETURN jsonb_build_object('id',existing.id,'state',existing.state,'version',existing.version);
 END IF;
 IF p_beneficiary IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.finance_beneficiary WHERE tenant_id=tenant AND entity_id=p_entity AND id=p_beneficiary AND version=p_version) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Beneficiary changed'; END IF;
 INSERT INTO public.finance_beneficiary_proposal(id,tenant_id,entity_id,beneficiary_id,expected_version,profile,rationale,evidence_reference,proposed_by) VALUES(p_id,tenant,p_entity,coalesce(p_beneficiary,p_id),p_version,p_profile,p_reason,p_evidence,actor);
 PERFORM public.finance_emit(p_entity,'finance.beneficiary_proposed',p_id,1);
 RETURN jsonb_build_object('id',p_id,'state','pending','version',1);
END $$;
CREATE FUNCTION finance_review_beneficiary(p_id uuid,p_version integer,p_approve boolean,p_evidence text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.finance_beneficiary_proposal%ROWTYPE; tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid; actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid; current_version integer; BEGIN
 SELECT * INTO p FROM public.finance_beneficiary_proposal WHERE tenant_id=tenant AND id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Beneficiary proposal unavailable'; END IF;
 PERFORM public.finance_assert(p.entity_id,'beneficiaries.manage');
 SELECT * INTO p FROM public.finance_beneficiary_proposal WHERE tenant_id=tenant AND id=p_id FOR UPDATE;
 IF actor IS NOT DISTINCT FROM p.proposed_by THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Independent beneficiary reviewer required'; END IF;
 IF p_approve IS NULL OR p_version IS NULL OR p_evidence IS NULL OR length(btrim(p_evidence)) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Beneficiary decision required'; END IF;
 IF p.state<>'pending' THEN
  IF p.reviewed_by=actor AND p.version=p_version+1 AND p.decision_reference=p_evidence AND p.state=(CASE WHEN p_approve THEN 'applied' ELSE 'rejected' END) THEN RETURN jsonb_build_object('id',p.id,'state',p.state,'version',p.version); END IF;
  RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Beneficiary proposal changed';
 END IF;
 IF p.version<>p_version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Beneficiary proposal changed'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p.beneficiary_id::text,89));
 IF p.expected_version IS NOT NULL THEN
  SELECT version INTO current_version FROM public.finance_beneficiary WHERE tenant_id=tenant AND entity_id=p.entity_id AND id=p.beneficiary_id FOR UPDATE;
  IF current_version IS DISTINCT FROM p.expected_version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Beneficiary changed'; END IF;
 END IF;
 PERFORM set_config('finance.reviewing_beneficiary',p.id::text,true);
 IF p_approve THEN
  IF p.expected_version IS NULL THEN INSERT INTO public.finance_beneficiary(id,tenant_id,entity_id,profile,version,proposal_id) VALUES(p.beneficiary_id,tenant,p.entity_id,p.profile,1,p.id);
  ELSE UPDATE public.finance_beneficiary SET profile=p.profile,version=version+1,proposal_id=p.id WHERE tenant_id=tenant AND entity_id=p.entity_id AND id=p.beneficiary_id; END IF;
 END IF;
 UPDATE public.finance_beneficiary_proposal SET state=CASE WHEN p_approve THEN 'applied' ELSE 'rejected' END,version=2,reviewed_by=actor,reviewed_at=now(),decision_reference=p_evidence WHERE tenant_id=tenant AND entity_id=p.entity_id AND id=p.id;
 PERFORM public.finance_emit(p.entity_id,CASE WHEN p_approve THEN 'finance.beneficiary_applied' ELSE 'finance.beneficiary_rejected' END,p.id,2);
 RETURN jsonb_build_object('id',p.id,'state',CASE WHEN p_approve THEN 'applied' ELSE 'rejected' END,'version',2);
END $$;
ALTER FUNCTION finance_propose_beneficiary(uuid,uuid,uuid,integer,jsonb,text,text) OWNER TO anvione_finance_writer;
ALTER FUNCTION finance_review_beneficiary(uuid,integer,boolean,text) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_propose_beneficiary(uuid,uuid,uuid,integer,jsonb,text,text),finance_review_beneficiary(uuid,integer,boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_propose_beneficiary(uuid,uuid,uuid,integer,jsonb,text,text),finance_review_beneficiary(uuid,integer,boolean,text) TO anvione_app;
DO $$ DECLARE existing text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT existing FROM pg_constraint WHERE conrelid='public.outbox_event'::regclass AND conname='outbox_event_event_type_check';
 ALTER TABLE public.outbox_event DROP CONSTRAINT outbox_event_event_type_check;
 EXECUTE 'ALTER TABLE public.outbox_event ADD CONSTRAINT outbox_event_event_type_check CHECK (('||existing||') OR event_type IN (''finance.beneficiary_proposed.v1'',''finance.beneficiary_applied.v1'',''finance.beneficiary_rejected.v1''))';
END $$;
