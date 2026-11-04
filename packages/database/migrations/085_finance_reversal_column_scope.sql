-- Qualify monetary columns against PL/pgSQL locals; do not alter applied084.
CREATE OR REPLACE FUNCTION finance_prepare_journal(p_entity uuid,p_period uuid,p_currency text,p_date date,p_type text,p_source uuid,p_source_version integer,p_reference text,p_lines jsonb,p_zero boolean,p_reversal uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid; actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;
 cfg public.finance_accounting_config%ROWTYPE; period public.finance_period%ROWTYPE; existing public.finance_journal%ROWTYPE; original public.finance_journal%ROWTYPE;
 item jsonb; normal jsonb:='[]'::jsonb; inverse jsonb; debit numeric; credit numeric; debits numeric:=0; credits numeric:=0;
 fingerprint text; journal_id uuid; account public.finance_account%ROWTYPE; pos integer:=0;
BEGIN
 PERFORM public.finance_assert(p_entity,'journal.prepare');
 SELECT * INTO cfg FROM public.finance_accounting_config WHERE tenant_id=tenant AND entity_id=p_entity;
 IF NOT FOUND OR p_currency IS DISTINCT FROM cfg.currency OR p_date IS NULL OR NOT isfinite(p_date) OR p_type IS NULL OR p_type NOT IN('manual_journal','opening_balance','reversal') OR p_source IS NULL OR p_source_version IS NULL OR p_source_version<1
 OR p_reference IS NULL OR length(btrim(p_reference)) NOT BETWEEN 3 AND 300 OR p_zero IS NULL OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Complete functional-currency journal required'; END IF;
 IF (p_zero AND (p_type<>'opening_balance' OR jsonb_array_length(p_lines)<>0)) OR (NOT p_zero AND jsonb_array_length(p_lines) NOT BETWEEN 2 AND 1000)
 OR ((p_type='reversal') IS DISTINCT FROM (p_reversal IS NOT NULL)) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Journal line count or source invalid'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
   IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Journal line object required'; END IF;
   IF (SELECT count(*) FROM jsonb_object_keys(item))<>3 OR NOT item ?& ARRAY['accountId','debit','credit'] OR jsonb_typeof(item->'accountId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(item->'debit') IS DISTINCT FROM 'string' OR jsonb_typeof(item->'credit') IS DISTINCT FROM 'string'
    OR (item->>'debit') !~ '^(0|[1-9][0-9]{0,17})(\.[0-9]{1,6})?$' OR (item->>'credit') !~ '^(0|[1-9][0-9]{0,17})(\.[0-9]{1,6})?$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Use exact nonnegative decimal strings'; END IF;
   debit:=(item->>'debit')::numeric; credit:=(item->>'credit')::numeric;
   IF scale(debit)>cfg.precision OR scale(credit)>cfg.precision OR (debit>0)=(credit>0) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='One positive side within currency precision required'; END IF;
   debits:=debits+debit; credits:=credits+credit;
   normal:=normal||jsonb_build_array(jsonb_build_object('accountId',(item->>'accountId')::uuid,'debit',trim_scale(debit)::text,'credit',trim_scale(credit)::text));
 END LOOP;
 IF debits<>credits THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Journal must balance exactly'; END IF;
 fingerprint:=encode(sha256(convert_to(jsonb_build_object('period',p_period,'currency',p_currency,'date',p_date,'type',p_type,'sourceVersion',p_source_version,'evidence',p_reference,'lines',normal,'zeroOpening',p_zero,'reversal',p_reversal)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(tenant::text||p_entity::text||p_type||p_source::text,84));
 SELECT * INTO existing FROM public.finance_journal WHERE tenant_id=tenant AND entity_id=p_entity AND source_type=p_type AND source_id=p_source AND status<>'withdrawn';
 IF FOUND THEN
   IF existing.source_fingerprint IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Source identity already has a different journal'; END IF;
   RETURN jsonb_build_object('id',existing.id,'status',existing.status,'version',existing.version);
 END IF;
 IF EXISTS(SELECT 1 FROM public.finance_journal WHERE tenant_id=tenant AND entity_id=p_entity AND source_type=p_type AND source_id=p_source AND source_version>=p_source_version) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Withdrawn intent needs a newer source version'; END IF;
 SELECT * INTO period FROM public.finance_period WHERE tenant_id=tenant AND entity_id=p_entity AND id=p_period FOR UPDATE;
 IF NOT FOUND OR period.state<>'open' OR p_date NOT BETWEEN period.starts_on AND period.ends_on OR NOT EXISTS(SELECT 1 FROM public.finance_fiscal_period WHERE tenant_id=tenant AND entity_id=p_entity AND period_id=period.id) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Adopted open fiscal period required'; END IF;
 IF p_type='reversal' THEN
   SELECT * INTO original FROM public.finance_journal WHERE tenant_id=tenant AND entity_id=p_entity AND id=p_reversal AND status='posted';
   IF NOT FOUND OR p_source IS DISTINCT FROM p_reversal OR original.zero_opening THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Monetary posted journal required for reversal'; END IF;
   SELECT jsonb_agg(jsonb_build_object('accountId',l.account_id,'debit',trim_scale(l.credit)::text,'credit',trim_scale(l.debit)::text) ORDER BY l.position) INTO inverse FROM public.finance_journal_line l WHERE l.journal_id=original.id;
   IF inverse IS DISTINCT FROM normal THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Reversal must exactly invert the original journal'; END IF;
 END IF;
 PERFORM 1 FROM public.finance_account WHERE tenant_id=tenant AND entity_id=p_entity AND id IN(SELECT (value->>'accountId')::uuid FROM jsonb_array_elements(normal)) ORDER BY id FOR SHARE;
 FOR item IN SELECT value FROM jsonb_array_elements(normal) LOOP
   SELECT * INTO account FROM public.finance_account WHERE tenant_id=tenant AND entity_id=p_entity AND id=(item->>'accountId')::uuid;
   IF NOT FOUND OR NOT account.active OR NOT account.postable THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Active posting account required'; END IF;
 END LOOP;
 INSERT INTO public.finance_journal(tenant_id,entity_id,period_id,currency,posting_date,source_type,source_id,source_version,source_fingerprint,evidence_reference,zero_opening,reversal_of,prepared_by)
 VALUES(tenant,p_entity,p_period,p_currency,p_date,p_type,p_source,p_source_version,fingerprint,p_reference,p_zero,p_reversal,actor) RETURNING id INTO journal_id;
 FOR item IN SELECT value FROM jsonb_array_elements(normal) LOOP
   pos:=pos+1;
   SELECT * INTO account FROM public.finance_account WHERE tenant_id=tenant AND entity_id=p_entity AND id=(item->>'accountId')::uuid;
   INSERT INTO public.finance_journal_line(tenant_id,entity_id,journal_id,position,account_id,account_version,debit,credit)
   VALUES(tenant,p_entity,journal_id,pos,account.id,account.version,trunc((item->>'debit')::numeric,cfg.precision),trunc((item->>'credit')::numeric,cfg.precision));
 END LOOP;
 PERFORM public.finance_emit(p_entity,'finance.journal_prepared',journal_id,1);
 RETURN jsonb_build_object('id',journal_id,'status','draft','version',1);
END $$;
