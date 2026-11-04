-- Independent Opus review: chronological corrections/close and immutable proposals.
DO $$ DECLARE definition text; needle text; replacement text; BEGIN
 SELECT pg_get_functiondef('finance_prepare_journal(uuid,uuid,text,date,text,uuid,integer,text,jsonb,boolean,uuid)'::regprocedure) INTO definition;
 needle:='SELECT jsonb_agg(jsonb_build_object(''accountId'',l.account_id';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'Expected reversal validation unavailable'; END IF;
 definition:=replace(definition,needle,'IF p_date<original.posting_date THEN RAISE EXCEPTION USING ERRCODE=''22023'',MESSAGE=''Reversal cannot predate the original posting''; END IF; '||needle);
 definition:=replace(definition,'debit numeric; credit numeric;','v_debit numeric; v_credit numeric;');
 definition:=replace(definition,'debit:=','v_debit:=');
 definition:=replace(definition,'credit:=','v_credit:=');
 definition:=replace(definition,'scale(debit)','scale(v_debit)');
 definition:=replace(definition,'scale(credit)','scale(v_credit)');
 definition:=replace(definition,'(debit>0)=(credit>0)','(v_debit>0)=(v_credit>0)');
 definition:=replace(definition,'debits:=debits+debit; credits:=credits+credit;','debits:=debits+v_debit; credits:=credits+v_credit;');
 definition:=replace(definition,'trim_scale(debit)','trim_scale(v_debit)');
 definition:=replace(definition,'trim_scale(credit)','trim_scale(v_credit)');
 EXECUTE definition;

 SELECT pg_get_functiondef('finance_close_period(uuid,integer,text)'::regprocedure) INTO definition;
 needle:='SELECT * INTO p FROM public.finance_period WHERE id=p_id FOR UPDATE;';
 replacement:='PERFORM pg_advisory_xact_lock(hashtextextended(tenant::text||p.entity_id::text,87)); SELECT * INTO p FROM public.finance_period WHERE tenant_id=tenant AND id=p_id FOR UPDATE;';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'Expected period close lock unavailable'; END IF;
 definition:=replace(definition,needle,replacement);
 needle:='PERFORM set_config(''finance.closing_period'',p.id::text,true);';
 replacement:='IF EXISTS(SELECT 1 FROM public.finance_period earlier JOIN public.finance_fiscal_period adopted ON adopted.tenant_id=earlier.tenant_id AND adopted.entity_id=earlier.entity_id AND adopted.period_id=earlier.id WHERE earlier.tenant_id=tenant AND earlier.entity_id=p.entity_id AND earlier.starts_on<p.starts_on AND earlier.state=''open'') THEN RAISE EXCEPTION USING ERRCODE=''40001'',MESSAGE=''Close earlier adopted periods first''; END IF; '||needle;
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'Expected period close transition unavailable'; END IF;
 EXECUTE replace(definition,needle,replacement);

 SELECT pg_get_functiondef('finance_review_master(uuid,integer,boolean,text)'::regprocedure) INTO definition;
 needle:='INSERT INTO public.finance_fiscal_year(id,tenant_id,entity_id,name,starts_on,ends_on,adopted_by)';
 replacement:='PERFORM pg_advisory_xact_lock(hashtextextended(tenant::text||p.entity_id::text,87)); IF EXISTS(SELECT 1 FROM public.finance_period WHERE tenant_id=tenant AND entity_id=p.entity_id AND state=''closed'' AND ends_on>=p.starts_on) THEN RAISE EXCEPTION USING ERRCODE=''40001'',MESSAGE=''Cannot adopt a calendar before an already closed period''; END IF; '||needle;
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'Expected fiscal adoption transition unavailable'; END IF;
 definition:=replace(definition,needle,replacement);
 needle:='UPDATE public.finance_master_proposal SET state=';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'Expected proposal decision unavailable'; END IF;
 definition:=replace(definition,needle,'PERFORM set_config(''finance.reviewing_proposal'',p.id::text,true); '||needle);
 definition:=replace(definition,'WHERE proposal_id=p.id;','WHERE tenant_id=tenant AND entity_id=p.entity_id AND proposal_id=p.id;');
 EXECUTE definition;

 SELECT pg_get_functiondef('finance_propose_master(uuid,uuid,text,uuid,integer,text,boolean,date,date,uuid[],text,text)'::regprocedure) INTO definition;
 EXECUTE replace(definition,'WHERE proposal_id=p_id;','WHERE tenant_id=tenant AND entity_id=p_entity AND proposal_id=p_id;');
END $$;

CREATE FUNCTION finance_master_proposal_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF OLD.state<>'pending' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Decided master proposals are immutable'; END IF;
 IF TG_OP<>'UPDATE' OR current_user<>'anvione_finance_writer' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fixed master review workflow required'; END IF;
 IF nullif(current_setting('finance.reviewing_proposal',true),'')::uuid IS DISTINCT FROM OLD.id
 OR NEW.reviewed_by IS DISTINCT FROM nullif(current_setting('app.actor_id',true),'')::uuid
 OR NEW.reviewed_by IS NOT DISTINCT FROM OLD.proposed_by OR NEW.state NOT IN('applied','rejected') OR NEW.version<>OLD.version+1
 OR ROW(NEW.id,NEW.tenant_id,NEW.entity_id,NEW.kind,NEW.account_id,NEW.account_version,NEW.name,NEW.active,NEW.starts_on,NEW.ends_on,NEW.rationale,NEW.evidence_reference,NEW.proposed_by,NEW.created_at)
 IS DISTINCT FROM ROW(OLD.id,OLD.tenant_id,OLD.entity_id,OLD.kind,OLD.account_id,OLD.account_version,OLD.name,OLD.active,OLD.starts_on,OLD.ends_on,OLD.rationale,OLD.evidence_reference,OLD.proposed_by,OLD.created_at) THEN
   RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fixed master review workflow required';
 END IF;
 PERFORM public.finance_assert(OLD.entity_id,'accounting.manage');
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION finance_master_proposal_guard() FROM PUBLIC;
CREATE TRIGGER finance_master_proposal_guard BEFORE UPDATE OR DELETE ON finance_master_proposal FOR EACH ROW EXECUTE FUNCTION finance_master_proposal_guard();

CREATE INDEX finance_journal_created_register ON finance_journal(tenant_id,entity_id,prepared_at DESC,id);
CREATE INDEX finance_journal_posted_asof ON finance_journal(tenant_id,entity_id,posting_date,id) WHERE status='posted';
CREATE INDEX finance_fiscal_period_year ON finance_fiscal_period(tenant_id,entity_id,fiscal_year_id);
CREATE INDEX finance_proposal_period_id ON finance_proposal_period(proposal_id);
CREATE INDEX finance_master_proposed_by ON finance_master_proposal(tenant_id,proposed_by);
CREATE INDEX finance_master_reviewed_by ON finance_master_proposal(tenant_id,reviewed_by) WHERE reviewed_by IS NOT NULL;
CREATE INDEX finance_period_closed_by ON finance_period(tenant_id,closed_by) WHERE closed_by IS NOT NULL;
