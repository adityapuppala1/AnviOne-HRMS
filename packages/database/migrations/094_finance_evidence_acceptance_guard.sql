-- Independent review: acceptance invariants are enforced at the trigger too.
CREATE OR REPLACE FUNCTION finance_evidence_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;d public.finance_evidence%ROWTYPE;current_version integer;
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
   IF NEW.status='accepted' THEN SELECT version INTO current_version FROM public.finance_beneficiary WHERE tenant_id=NEW.tenant_id AND entity_id=NEW.entity_id AND id=NEW.beneficiary_id FOR SHARE; IF current_version IS DISTINCT FROM NEW.beneficiary_version OR(NEW.expires_on IS NOT NULL AND NEW.expires_on<(now() AT TIME ZONE 'UTC')::date) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Evidence expired or beneficiary changed';END IF;END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION finance_evidence_event(p_entity uuid,p_id uuid,p_version integer,p_action text,p_outbox boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid;actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;correlation uuid:=nullif(current_setting('app.request_id',true),'')::uuid;
BEGIN
 IF p_action IS NULL OR p_outbox IS NULL OR p_action NOT IN('finance.document_uploaded','finance.document_reviewed','finance.document_withdrawn','finance.document_downloaded') OR (p_action='finance.document_downloaded' AND p_outbox) OR(p_action<>'finance.document_downloaded' AND NOT p_outbox) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Fixed evidence event required';END IF;
 IF actor IS NULL OR correlation IS NULL OR NOT public.finance_can(p_entity,'documents.read') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Document audit context required';END IF;
 INSERT INTO public.audit_event(id,tenant_id,entity_id,actor_id,actor_label,role,action,target,request_id) VALUES(gen_random_uuid(),tenant,p_entity,actor,'Finance user',current_setting('app.active_role',true),p_action,p_id::text,correlation);
 IF p_outbox THEN INSERT INTO public.outbox_event(id,tenant_id,entity_id,event_type,aggregate_id,aggregate_version) VALUES(gen_random_uuid(),tenant,p_entity,p_action||'.v1',p_id,p_version);END IF;
END $$;
ALTER FUNCTION finance_evidence_event(uuid,uuid,integer,text,boolean) OWNER TO anvione_finance_writer;REVOKE ALL ON FUNCTION finance_evidence_event(uuid,uuid,integer,text,boolean) FROM PUBLIC;
CREATE OR REPLACE FUNCTION finance_upload_evidence(p_id uuid,p_entity uuid,p_beneficiary uuid,p_bversion integer,p_title text,p_category text,p_issued date,p_expires date,p_name text,p_bytes bytea) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid;actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;d public.finance_evidence%ROWTYPE;kind text;current_version integer;
BEGIN
 PERFORM public.finance_assert(p_entity,'documents.upload');
 kind:=public.finance_evidence_type(p_bytes);
 IF p_id IS NULL OR p_beneficiary IS NULL OR p_bversion IS NULL OR p_bversion<=0 OR p_title IS NULL OR p_category IS NULL OR p_name IS NULL OR kind IS NULL OR p_bytes IS NULL OR octet_length(p_bytes)>5242880 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Valid bounded evidence file required';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,93));
 SELECT * INTO d FROM public.finance_evidence WHERE tenant_id=tenant AND id=p_id;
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
ALTER FUNCTION finance_upload_evidence(uuid,uuid,uuid,integer,text,text,date,date,text,bytea) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_upload_evidence(uuid,uuid,uuid,integer,text,text,date,date,text,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_upload_evidence(uuid,uuid,uuid,integer,text,text,date,date,text,bytea) TO anvione_app;
ALTER TABLE finance_evidence ADD CONSTRAINT finance_evidence_bounded_text CHECK(title=btrim(title) AND length(title)<=160 AND (review_reference IS NULL OR (review_reference=btrim(review_reference) AND length(review_reference)<=300)) AND (withdrawal_reference IS NULL OR(withdrawal_reference=btrim(withdrawal_reference) AND length(withdrawal_reference)<=300)));
