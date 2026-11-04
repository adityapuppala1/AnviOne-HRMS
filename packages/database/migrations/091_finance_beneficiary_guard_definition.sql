-- Literal corrected trigger definition; behavior matches applied089.
CREATE OR REPLACE FUNCTION finance_beneficiary_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.finance_beneficiary_proposal%ROWTYPE; actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Beneficiary history is immutable'; END IF;
 IF TG_TABLE_NAME='finance_beneficiary_proposal' THEN IF TG_OP='UPDATE' THEN IF OLD.state<>'pending' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Beneficiary history is immutable'; END IF; END IF; END IF;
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
