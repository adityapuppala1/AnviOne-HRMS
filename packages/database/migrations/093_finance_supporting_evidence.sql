-- Private, version-bound supporting files. No tax certification or payment authority.
DO $$ DECLARE t text; prefix text; BEGIN
 FOREACH t IN ARRAY ARRAY['finance_access_request','finance_membership'] LOOP
 prefix:=CASE WHEN t='finance_access_request' THEN 'finance_access' ELSE 'finance_membership' END;
 EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I',t,prefix||'_current_actions');
 EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK(cardinality(actions)>0 AND actions <@ ARRAY[''workspace.read'',''accounting.read'',''accounting.manage'',''journal.prepare'',''journal.post'',''period.close'',''beneficiaries.read'',''beneficiaries.manage'',''documents.read'',''documents.upload'',''documents.review''])',t,prefix||'_current_actions');
 EXECUTE format('ALTER TABLE %I ADD CONSTRAINT finance_document_dependencies CHECK(NOT actions && ARRAY[''documents.read'',''documents.upload'',''documents.review''] OR actions @> ARRAY[''workspace.read'',''beneficiaries.read'',''documents.read''])',t);
 END LOOP;
END $$;
CREATE FUNCTION finance_evidence_type(p bytea) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN octet_length(p)>5 AND substring(p FROM 1 FOR 5)=decode('255044462d','hex') THEN 'application/pdf'
 WHEN octet_length(p)>8 AND substring(p FROM 1 FOR 8)=decode('89504e470d0a1a0a','hex') THEN 'image/png'
 WHEN octet_length(p)>3 AND substring(p FROM 1 FOR 3)=decode('ffd8ff','hex') THEN 'image/jpeg' ELSE NULL END
$$;
REVOKE ALL ON FUNCTION finance_evidence_type(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_evidence_type(bytea) TO anvione_finance_writer;
CREATE TABLE finance_evidence(
 id uuid PRIMARY KEY,tenant_id uuid NOT NULL,entity_id uuid NOT NULL,beneficiary_id uuid NOT NULL,beneficiary_version integer NOT NULL CHECK(beneficiary_version>0),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 2 AND 160 AND title !~ '[[:cntrl:]]'),category text NOT NULL CHECK(category IN('tax_identity','contract')),
 issued_on date CHECK(isfinite(issued_on)),expires_on date CHECK(isfinite(expires_on)),CHECK(issued_on IS NULL OR expires_on IS NULL OR expires_on>=issued_on),
 file_name text NOT NULL CHECK(length(file_name) BETWEEN 1 AND 120 AND position('/' IN file_name)=0 AND position(chr(92) IN file_name)=0 AND file_name !~ '[[:cntrl:]"]'),
 content_type text NOT NULL CHECK(content_type IN('application/pdf','image/png','image/jpeg')),size_bytes integer NOT NULL CHECK(size_bytes BETWEEN 1 AND 5242880),sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 uploaded_by uuid NOT NULL,uploaded_at timestamptz NOT NULL DEFAULT now(),status text NOT NULL DEFAULT 'pending',version integer NOT NULL DEFAULT 1,
 review_outcome text CHECK(review_outcome IN('accepted','rejected')),reviewed_by uuid,reviewed_at timestamptz,review_reference text,
 withdrawn_by uuid,withdrawn_at timestamptz,withdrawal_reference text,
 UNIQUE(tenant_id,entity_id,id),FOREIGN KEY(tenant_id,entity_id,beneficiary_id) REFERENCES finance_beneficiary(tenant_id,entity_id,id),
 FOREIGN KEY(tenant_id,uploaded_by) REFERENCES identity_binding(tenant_id,id),FOREIGN KEY(tenant_id,reviewed_by) REFERENCES identity_binding(tenant_id,id),FOREIGN KEY(tenant_id,withdrawn_by) REFERENCES identity_binding(tenant_id,id),
 CHECK((review_outcome IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_reference IS NULL) OR(review_outcome IS NOT NULL AND reviewed_by IS NOT NULL AND reviewed_by<>uploaded_by AND reviewed_at IS NOT NULL AND review_reference IS NOT NULL AND length(btrim(review_reference)) BETWEEN 3 AND 300)),
 CHECK((withdrawn_by IS NULL AND withdrawn_at IS NULL AND withdrawal_reference IS NULL) OR(withdrawn_by=uploaded_by AND withdrawn_by IS NOT NULL AND withdrawn_at IS NOT NULL AND withdrawal_reference IS NOT NULL AND length(btrim(withdrawal_reference)) BETWEEN 3 AND 300)),
 CHECK((status='pending' AND version=1 AND review_outcome IS NULL AND withdrawn_by IS NULL)
 OR(status IN('accepted','rejected') AND status=review_outcome AND version=2 AND reviewed_by IS NOT NULL AND withdrawn_by IS NULL)
 OR(status='withdrawn' AND withdrawn_by IS NOT NULL AND version=CASE WHEN review_outcome IS NULL THEN 2 ELSE 3 END))
);
CREATE TABLE finance_evidence_content(document_id uuid PRIMARY KEY,tenant_id uuid NOT NULL,entity_id uuid NOT NULL,bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 1 AND 5242880),FOREIGN KEY(tenant_id,entity_id,document_id) REFERENCES finance_evidence(tenant_id,entity_id,id));
CREATE INDEX finance_evidence_party ON finance_evidence(tenant_id,entity_id,beneficiary_id,uploaded_at DESC,id);
CREATE INDEX finance_evidence_uploader ON finance_evidence(tenant_id,uploaded_by);
CREATE INDEX finance_evidence_reviewer ON finance_evidence(tenant_id,reviewed_by) WHERE reviewed_by IS NOT NULL;
CREATE INDEX finance_evidence_withdrawer ON finance_evidence(tenant_id,withdrawn_by) WHERE withdrawn_by IS NOT NULL;
ALTER TABLE finance_evidence ENABLE ROW LEVEL SECURITY;ALTER TABLE finance_evidence FORCE ROW LEVEL SECURITY;
ALTER TABLE finance_evidence_content ENABLE ROW LEVEL SECURITY;ALTER TABLE finance_evidence_content FORCE ROW LEVEL SECURITY;
CREATE POLICY finance_evidence_read ON finance_evidence FOR SELECT TO anvione_app USING(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid AND finance_can(entity_id,'documents.read'));
CREATE POLICY finance_evidence_writer ON finance_evidence TO anvione_finance_writer USING(true) WITH CHECK(true);
CREATE POLICY finance_evidence_content_writer ON finance_evidence_content TO anvione_finance_writer USING(true) WITH CHECK(true);
GRANT SELECT ON finance_evidence TO anvione_app;
GRANT SELECT,INSERT,UPDATE ON finance_evidence TO anvione_finance_writer;
GRANT SELECT,INSERT ON finance_evidence_content TO anvione_finance_writer;
CREATE FUNCTION finance_evidence_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;d public.finance_evidence%ROWTYPE;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Evidence history is immutable';END IF;
 IF current_user<>'anvione_finance_writer' OR NEW.tenant_id IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'')::uuid THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fixed evidence workflow required'; END IF;
 IF TG_TABLE_NAME='finance_evidence_content' THEN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Evidence bytes are immutable';END IF;
  PERFORM public.finance_assert(NEW.entity_id,'documents.upload');
  SELECT * INTO d FROM public.finance_evidence WHERE tenant_id=NEW.tenant_id AND entity_id=NEW.entity_id AND id=NEW.document_id;
  IF NOT FOUND OR d.uploaded_by IS DISTINCT FROM actor OR d.status<>'pending' OR d.id IS DISTINCT FROM nullif(current_setting('finance.evidence_upload',true),'')::uuid OR d.size_bytes<>octet_length(NEW.bytes) OR d.sha256<>encode(sha256(NEW.bytes),'hex') OR d.content_type IS DISTINCT FROM public.finance_evidence_type(NEW.bytes) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fixed evidence upload required';END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='INSERT' THEN
  PERFORM public.finance_assert(NEW.entity_id,'documents.upload');
  IF NEW.id IS DISTINCT FROM nullif(current_setting('finance.evidence_upload',true),'')::uuid OR NEW.uploaded_by IS DISTINCT FROM actor OR NEW.status<>'pending' OR NEW.version<>1 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fixed evidence upload required';END IF;
 ELSE
  IF OLD.status='withdrawn' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Withdrawn evidence is immutable';END IF;
  IF NEW.id IS DISTINCT FROM nullif(current_setting('finance.evidence_decision',true),'')::uuid OR NEW.version<>OLD.version+1
   OR ROW(NEW.id,NEW.tenant_id,NEW.entity_id,NEW.beneficiary_id,NEW.beneficiary_version,NEW.title,NEW.category,NEW.issued_on,NEW.expires_on,NEW.file_name,NEW.content_type,NEW.size_bytes,NEW.sha256,NEW.uploaded_by,NEW.uploaded_at)
   IS DISTINCT FROM ROW(OLD.id,OLD.tenant_id,OLD.entity_id,OLD.beneficiary_id,OLD.beneficiary_version,OLD.title,OLD.category,OLD.issued_on,OLD.expires_on,OLD.file_name,OLD.content_type,OLD.size_bytes,OLD.sha256,OLD.uploaded_by,OLD.uploaded_at) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Evidence content and metadata are immutable';END IF;
  IF NEW.status='withdrawn' THEN
   PERFORM public.finance_assert(NEW.entity_id,'documents.upload');
   IF NEW.withdrawn_by IS DISTINCT FROM actor OR actor IS DISTINCT FROM OLD.uploaded_by OR ROW(NEW.review_outcome,NEW.reviewed_by,NEW.reviewed_at,NEW.review_reference) IS DISTINCT FROM ROW(OLD.review_outcome,OLD.reviewed_by,OLD.reviewed_at,OLD.review_reference) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Own evidence withdrawal required';END IF;
  ELSE
   PERFORM public.finance_assert(NEW.entity_id,'documents.review');
   IF OLD.status<>'pending' OR NEW.status NOT IN('accepted','rejected') OR NEW.reviewed_by IS DISTINCT FROM actor OR actor=OLD.uploaded_by OR NEW.withdrawn_by IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Independent evidence review required';END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION finance_evidence_guard() FROM PUBLIC;
CREATE TRIGGER finance_evidence_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_evidence FOR EACH ROW EXECUTE FUNCTION finance_evidence_guard();
CREATE TRIGGER finance_evidence_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_evidence_content FOR EACH ROW EXECUTE FUNCTION finance_evidence_guard();
CREATE FUNCTION finance_evidence_event(p_entity uuid,p_id uuid,p_version integer,p_action text,p_outbox boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid;actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;correlation uuid:=nullif(current_setting('app.request_id',true),'')::uuid;
BEGIN
 IF actor IS NULL OR correlation IS NULL OR NOT public.finance_can(p_entity,'documents.read') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Document audit context required';END IF;
 INSERT INTO public.audit_event(id,tenant_id,entity_id,actor_id,actor_label,role,action,target,request_id) VALUES(gen_random_uuid(),tenant,p_entity,actor,'Finance user',current_setting('app.active_role',true),p_action,p_id::text,correlation);
 IF p_outbox THEN INSERT INTO public.outbox_event(id,tenant_id,entity_id,event_type,aggregate_id,aggregate_version) VALUES(gen_random_uuid(),tenant,p_entity,p_action||'.v1',p_id,p_version);END IF;
END $$;
ALTER FUNCTION finance_evidence_event(uuid,uuid,integer,text,boolean) OWNER TO anvione_finance_writer;REVOKE ALL ON FUNCTION finance_evidence_event(uuid,uuid,integer,text,boolean) FROM PUBLIC;
CREATE FUNCTION finance_upload_evidence(p_id uuid,p_entity uuid,p_beneficiary uuid,p_bversion integer,p_title text,p_category text,p_issued date,p_expires date,p_name text,p_bytes bytea) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid;actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;d public.finance_evidence%ROWTYPE;kind text;current_version integer;
BEGIN
 PERFORM public.finance_assert(p_entity,'documents.upload');
 kind:=public.finance_evidence_type(p_bytes);
 IF p_id IS NULL OR p_beneficiary IS NULL OR p_bversion IS NULL OR p_bversion<=0 OR p_title IS NULL OR p_category IS NULL OR p_name IS NULL OR kind IS NULL OR p_bytes IS NULL OR octet_length(p_bytes)>5242880 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Valid bounded evidence file required';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,93));
 SELECT * INTO d FROM public.finance_evidence WHERE id=p_id;
 IF FOUND THEN
  IF ROW(d.tenant_id,d.entity_id,d.beneficiary_id,d.beneficiary_version,d.title,d.category,d.issued_on,d.expires_on,d.file_name,d.sha256,d.uploaded_by) IS DISTINCT FROM ROW(tenant,p_entity,p_beneficiary,p_bversion,p_title,p_category,p_issued,p_expires,p_name,encode(sha256(p_bytes),'hex'),actor) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Evidence upload identity changed';END IF;
  RETURN jsonb_build_object('id',d.id,'status',d.status,'version',d.version);
 END IF;
 SELECT version INTO current_version FROM public.finance_beneficiary WHERE tenant_id=tenant AND entity_id=p_entity AND id=p_beneficiary FOR SHARE;
 IF current_version IS DISTINCT FROM p_bversion THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Beneficiary version changed';END IF;
 PERFORM set_config('finance.evidence_upload',p_id::text,true);
 INSERT INTO public.finance_evidence(id,tenant_id,entity_id,beneficiary_id,beneficiary_version,title,category,issued_on,expires_on,file_name,content_type,size_bytes,sha256,uploaded_by) VALUES(p_id,tenant,p_entity,p_beneficiary,p_bversion,p_title,p_category,p_issued,p_expires,p_name,kind,octet_length(p_bytes),encode(sha256(p_bytes),'hex'),actor);
 INSERT INTO public.finance_evidence_content(document_id,tenant_id,entity_id,bytes) VALUES(p_id,tenant,p_entity,p_bytes);
 PERFORM public.finance_evidence_event(p_entity,p_id,1,'finance.document_uploaded',true);
 RETURN jsonb_build_object('id',p_id,'status','pending','version',1);
END $$;
CREATE FUNCTION finance_decide_evidence(p_id uuid,p_version integer,p_decision text,p_reference text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid;actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;d public.finance_evidence%ROWTYPE;current_version integer;target text;
BEGIN
 SELECT * INTO d FROM public.finance_evidence WHERE tenant_id=tenant AND id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Evidence unavailable';END IF;
 IF p_version IS NULL OR p_decision IS NULL OR p_decision NOT IN('accept','reject','withdraw') OR p_reference IS NULL OR length(btrim(p_reference)) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Evidence decision required';END IF;
 PERFORM public.finance_assert(d.entity_id,CASE WHEN p_decision='withdraw' THEN 'documents.upload' ELSE 'documents.review' END);
 SELECT * INTO d FROM public.finance_evidence WHERE tenant_id=tenant AND id=p_id FOR UPDATE;
 IF (p_decision='withdraw' AND actor IS DISTINCT FROM d.uploaded_by) OR(p_decision<>'withdraw' AND actor IS NOT DISTINCT FROM d.uploaded_by) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Evidence decision separation required';END IF;
 target:=CASE p_decision WHEN 'accept' THEN 'accepted' WHEN 'reject' THEN 'rejected' ELSE 'withdrawn' END;
 IF d.status=target AND d.version=p_version+1 AND ((p_decision='withdraw' AND d.withdrawn_by=actor AND d.withdrawal_reference=p_reference) OR(p_decision<>'withdraw' AND d.reviewed_by=actor AND d.review_reference=p_reference)) THEN RETURN jsonb_build_object('id',d.id,'status',d.status,'version',d.version);END IF;
 IF d.version<>p_version OR d.status='withdrawn' OR(p_decision<>'withdraw' AND d.status<>'pending') THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Evidence version changed';END IF;
 IF p_decision='accept' THEN
  SELECT version INTO current_version FROM public.finance_beneficiary WHERE tenant_id=tenant AND entity_id=d.entity_id AND id=d.beneficiary_id FOR SHARE;
  IF current_version IS DISTINCT FROM d.beneficiary_version OR (d.expires_on IS NOT NULL AND d.expires_on<(now() AT TIME ZONE 'UTC')::date) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Evidence expired or beneficiary changed';END IF;
 END IF;
 PERFORM set_config('finance.evidence_decision',p_id::text,true);
 IF p_decision='withdraw' THEN UPDATE public.finance_evidence SET status=target,version=version+1,withdrawn_by=actor,withdrawn_at=now(),withdrawal_reference=p_reference WHERE tenant_id=tenant AND entity_id=d.entity_id AND id=d.id;
 ELSE UPDATE public.finance_evidence SET status=target,version=version+1,review_outcome=target,reviewed_by=actor,reviewed_at=now(),review_reference=p_reference WHERE tenant_id=tenant AND entity_id=d.entity_id AND id=d.id;END IF;
 PERFORM public.finance_evidence_event(d.entity_id,d.id,d.version+1,CASE WHEN p_decision='withdraw' THEN 'finance.document_withdrawn' ELSE 'finance.document_reviewed' END,true);
 RETURN jsonb_build_object('id',d.id,'status',target,'version',d.version+1);
END $$;
CREATE FUNCTION finance_download_evidence(p_id uuid) RETURNS TABLE(bytes bytea,file_name text,content_type text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid;d public.finance_evidence%ROWTYPE;
BEGIN
 SELECT * INTO d FROM public.finance_evidence WHERE tenant_id=tenant AND id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Evidence unavailable';END IF;
 PERFORM public.finance_assert(d.entity_id,'documents.read');
 SELECT * INTO d FROM public.finance_evidence WHERE tenant_id=tenant AND id=p_id FOR SHARE;
 PERFORM public.finance_evidence_event(d.entity_id,d.id,d.version,'finance.document_downloaded',false);
 RETURN QUERY SELECT c.bytes,d.file_name,d.content_type FROM public.finance_evidence_content c WHERE c.tenant_id=tenant AND c.entity_id=d.entity_id AND c.document_id=d.id;
END $$;
ALTER FUNCTION finance_upload_evidence(uuid,uuid,uuid,integer,text,text,date,date,text,bytea) OWNER TO anvione_finance_writer;
ALTER FUNCTION finance_decide_evidence(uuid,integer,text,text) OWNER TO anvione_finance_writer;
ALTER FUNCTION finance_download_evidence(uuid) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_upload_evidence(uuid,uuid,uuid,integer,text,text,date,date,text,bytea),finance_decide_evidence(uuid,integer,text,text),finance_download_evidence(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_upload_evidence(uuid,uuid,uuid,integer,text,text,date,date,text,bytea),finance_decide_evidence(uuid,integer,text,text),finance_download_evidence(uuid) TO anvione_app;
DO $$ DECLARE existing text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT existing FROM pg_constraint WHERE conrelid='public.outbox_event'::regclass AND conname='outbox_event_event_type_check';
 ALTER TABLE public.outbox_event DROP CONSTRAINT outbox_event_event_type_check;
 EXECUTE 'ALTER TABLE public.outbox_event ADD CONSTRAINT outbox_event_event_type_check CHECK (('||existing||') OR event_type IN (''finance.document_uploaded.v1'',''finance.document_reviewed.v1'',''finance.document_withdrawn.v1''))';
END $$;
