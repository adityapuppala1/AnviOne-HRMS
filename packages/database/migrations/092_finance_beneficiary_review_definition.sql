-- Literal corrected review function; behavior matches applied090.
CREATE OR REPLACE FUNCTION finance_review_beneficiary(p_id uuid,p_version integer,p_approve boolean,p_evidence text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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
 IF p_approve AND p.expected_version IS NOT NULL THEN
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
ALTER FUNCTION finance_review_beneficiary(uuid,integer,boolean,text) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_review_beneficiary(uuid,integer,boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_review_beneficiary(uuid,integer,boolean,text) TO anvione_app;
