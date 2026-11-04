-- Exact functional-currency ledger. Runtime has read/execute, never raw ledger DML.
ALTER TABLE finance_access_request DROP CONSTRAINT finance_access_current_actions;
ALTER TABLE finance_membership DROP CONSTRAINT finance_membership_current_actions;
ALTER TABLE finance_access_request ADD CONSTRAINT finance_access_current_actions CHECK(actions <@ ARRAY['workspace.read','accounting.read','accounting.manage','journal.prepare','journal.post','period.close']);
ALTER TABLE finance_membership ADD CONSTRAINT finance_membership_current_actions CHECK(actions <@ ARRAY['workspace.read','accounting.read','accounting.manage','journal.prepare','journal.post','period.close']);
ALTER TABLE finance_access_request ADD CONSTRAINT finance_journal_read_dependency CHECK(NOT actions && ARRAY['journal.prepare','journal.post','period.close'] OR actions @> ARRAY['workspace.read','accounting.read']);
ALTER TABLE finance_membership ADD CONSTRAINT finance_journal_read_dependency CHECK(NOT actions && ARRAY['journal.prepare','journal.post','period.close'] OR actions @> ARRAY['workspace.read','accounting.read']);

ALTER TABLE finance_period ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK(version>0);
ALTER TABLE finance_period ADD COLUMN closed_by uuid;
ALTER TABLE finance_period ADD COLUMN closed_at timestamptz;
ALTER TABLE finance_period ADD COLUMN close_reference text;
ALTER TABLE finance_period ADD FOREIGN KEY(tenant_id,closed_by) REFERENCES identity_binding(tenant_id,id);
ALTER TABLE finance_period ADD CONSTRAINT finance_period_closed_metadata CHECK(
 (state='open' AND closed_by IS NULL AND closed_at IS NULL AND close_reference IS NULL AND version=1)
 OR (state='closed' AND closed_by IS NOT NULL AND closed_at IS NOT NULL AND close_reference IS NOT NULL AND length(btrim(close_reference)) BETWEEN 3 AND 300 AND version=2));
GRANT UPDATE ON finance_period TO anvione_finance_writer;
CREATE POLICY finance_period_writer_update ON finance_period FOR UPDATE TO anvione_finance_writer USING(true) WITH CHECK(true);

CREATE TABLE finance_journal (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, entity_id uuid NOT NULL, period_id uuid NOT NULL,
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), posting_date date NOT NULL CHECK(isfinite(posting_date)),
 source_type text NOT NULL CHECK(source_type IN ('manual_journal','opening_balance','reversal')),
 source_id uuid NOT NULL, source_version integer NOT NULL CHECK(source_version>0), source_fingerprint text NOT NULL CHECK(source_fingerprint ~ '^[0-9a-f]{64}$'),
 evidence_reference text NOT NULL CHECK(length(btrim(evidence_reference)) BETWEEN 3 AND 300),
 zero_opening boolean NOT NULL DEFAULT false, reversal_of uuid,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','posted','withdrawn')), version integer NOT NULL DEFAULT 1 CHECK(version IN (1,2)),
 prepared_by uuid NOT NULL, prepared_at timestamptz NOT NULL DEFAULT now(),
 posted_by uuid, posted_at timestamptz, withdrawn_by uuid, withdrawn_at timestamptz, decision_reference text,
 UNIQUE(tenant_id,entity_id,id),
 FOREIGN KEY(tenant_id,entity_id,period_id) REFERENCES finance_period(tenant_id,entity_id,id),
 FOREIGN KEY(tenant_id,entity_id,reversal_of) REFERENCES finance_journal(tenant_id,entity_id,id),
 FOREIGN KEY(tenant_id,prepared_by) REFERENCES identity_binding(tenant_id,id),
 FOREIGN KEY(tenant_id,posted_by) REFERENCES identity_binding(tenant_id,id),
 FOREIGN KEY(tenant_id,withdrawn_by) REFERENCES identity_binding(tenant_id,id),
 CHECK(NOT zero_opening OR source_type='opening_balance'),
 CHECK((source_type='reversal')=(reversal_of IS NOT NULL)),
 CHECK(source_type<>'reversal' OR (source_id=reversal_of AND NOT zero_opening)),
 CHECK((status='draft' AND version=1 AND posted_by IS NULL AND posted_at IS NULL AND withdrawn_by IS NULL AND withdrawn_at IS NULL AND decision_reference IS NULL)
 OR (status='posted' AND version=2 AND posted_by IS NOT NULL AND posted_by<>prepared_by AND posted_at IS NOT NULL AND withdrawn_by IS NULL AND withdrawn_at IS NULL AND decision_reference IS NOT NULL AND length(btrim(decision_reference)) BETWEEN 3 AND 300)
 OR (status='withdrawn' AND version=2 AND posted_by IS NULL AND posted_at IS NULL AND withdrawn_by=prepared_by AND withdrawn_by IS NOT NULL AND withdrawn_at IS NOT NULL AND decision_reference IS NOT NULL AND length(btrim(decision_reference)) BETWEEN 3 AND 300))
);
CREATE UNIQUE INDEX finance_journal_active_source ON finance_journal(tenant_id,entity_id,source_type,source_id) WHERE status<>'withdrawn';
CREATE UNIQUE INDEX finance_journal_one_opening ON finance_journal(tenant_id,entity_id) WHERE source_type='opening_balance' AND status='posted';
CREATE UNIQUE INDEX finance_journal_active_reversal ON finance_journal(tenant_id,entity_id,reversal_of) WHERE reversal_of IS NOT NULL AND status<>'withdrawn';
CREATE INDEX finance_journal_register ON finance_journal(tenant_id,entity_id,posting_date DESC,id);
CREATE INDEX finance_journal_period_status ON finance_journal(tenant_id,entity_id,period_id,status);
CREATE TABLE finance_journal_line (
 tenant_id uuid NOT NULL, entity_id uuid NOT NULL, journal_id uuid NOT NULL, position integer NOT NULL CHECK(position BETWEEN 1 AND 1000),
 account_id uuid NOT NULL, account_version integer NOT NULL CHECK(account_version>0),
 -- Unconstrained NUMERIC rejects excess scale in CHECK/guards rather than rounding
 -- before the trigger as NUMERIC(24,6) would. All API amounts remain strings.
 debit numeric NOT NULL CHECK(debit>=0 AND debit<1000000000000000000 AND scale(debit)<=6),
 credit numeric NOT NULL CHECK(credit>=0 AND credit<1000000000000000000 AND scale(credit)<=6),
 PRIMARY KEY(tenant_id,entity_id,journal_id,position),
 FOREIGN KEY(tenant_id,entity_id,journal_id) REFERENCES finance_journal(tenant_id,entity_id,id),
 FOREIGN KEY(tenant_id,entity_id,account_id,account_version) REFERENCES finance_account_revision(tenant_id,entity_id,account_id,version),
 CHECK((debit>0 AND credit=0) OR (credit>0 AND debit=0))
);
CREATE INDEX finance_journal_line_account ON finance_journal_line(tenant_id,entity_id,account_id,journal_id);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['finance_journal','finance_journal_line'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY finance_ledger_read ON %I FOR SELECT TO anvione_app USING(tenant_id=nullif(current_setting(''app.tenant_id'',true),'''')::uuid AND finance_can(entity_id,''accounting.read''))',t);
   EXECUTE format('CREATE POLICY finance_ledger_writer ON %I TO anvione_finance_writer USING(true) WITH CHECK(true)',t);
   EXECUTE format('GRANT SELECT ON %I TO anvione_app',t);
 END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE ON finance_journal TO anvione_finance_writer;
GRANT SELECT,INSERT ON finance_journal_line TO anvione_finance_writer;

-- Keep an authorised membership stable through the financial transaction. A
-- completed revocation cannot precede a commit that was authorised by that grant.
CREATE FUNCTION finance_assert(p_entity uuid,p_action text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT public.finance_can(p_entity,p_action) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Finance action unavailable'; END IF;
 PERFORM 1 FROM public.finance_membership WHERE tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid
  AND entity_id=p_entity AND actor_id=nullif(current_setting('app.actor_id',true),'')::uuid
  AND role=current_setting('app.active_role',true) AND active AND p_action=ANY(actions) AND (expires_at IS NULL OR expires_at>now()) FOR SHARE;
 IF NOT FOUND OR NOT public.finance_can(p_entity,p_action) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Finance action unavailable'; END IF;
END $$;
ALTER FUNCTION finance_assert(uuid,text) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_assert(uuid,text) FROM PUBLIC;

CREATE FUNCTION finance_journal_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.finance_period%ROWTYPE; cfg public.finance_accounting_config%ROWTYPE;
 actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;
 n integer; debits numeric; credits numeric;
BEGIN
 IF current_user<>'anvione_finance_writer' OR TG_OP='DELETE' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fixed ledger workflow required'; END IF;
 IF TG_OP='INSERT' THEN
   PERFORM public.finance_assert(NEW.entity_id,'journal.prepare');
   IF NEW.status<>'draft' OR NEW.version<>1 OR NEW.prepared_by IS DISTINCT FROM actor THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Journal preparer context required'; END IF;
   RETURN NEW;
 END IF;
 IF OLD.status<>'draft' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Final journal history is immutable'; END IF;
 IF ROW(NEW.id,NEW.tenant_id,NEW.entity_id,NEW.period_id,NEW.currency,NEW.posting_date,NEW.source_type,NEW.source_id,NEW.source_version,NEW.source_fingerprint,NEW.evidence_reference,NEW.zero_opening,NEW.reversal_of,NEW.prepared_by,NEW.prepared_at)
 IS DISTINCT FROM ROW(OLD.id,OLD.tenant_id,OLD.entity_id,OLD.period_id,OLD.currency,OLD.posting_date,OLD.source_type,OLD.source_id,OLD.source_version,OLD.source_fingerprint,OLD.evidence_reference,OLD.zero_opening,OLD.reversal_of,OLD.prepared_by,OLD.prepared_at)
 OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Journal financial dimensions are immutable'; END IF;
 IF NEW.status='withdrawn' THEN
   PERFORM public.finance_assert(OLD.entity_id,'journal.prepare');
   IF OLD.prepared_by IS DISTINCT FROM actor OR NEW.withdrawn_by IS DISTINCT FROM actor THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Only the preparer may withdraw a draft'; END IF;
   RETURN NEW;
 END IF;
 IF NEW.status<>'posted' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Invalid journal transition'; END IF;
 PERFORM public.finance_assert(OLD.entity_id,'journal.post');
 IF OLD.prepared_by IS NOT DISTINCT FROM actor OR NEW.posted_by IS DISTINCT FROM actor THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Independent journal reviewer required'; END IF;
 SELECT * INTO p FROM public.finance_period WHERE tenant_id=OLD.tenant_id AND entity_id=OLD.entity_id AND id=OLD.period_id FOR UPDATE;
 SELECT * INTO cfg FROM public.finance_accounting_config WHERE tenant_id=OLD.tenant_id AND entity_id=OLD.entity_id;
 IF p.state IS DISTINCT FROM 'open' OR OLD.posting_date NOT BETWEEN p.starts_on AND p.ends_on OR OLD.currency IS DISTINCT FROM cfg.currency
 OR NOT EXISTS(SELECT 1 FROM public.finance_fiscal_period WHERE tenant_id=OLD.tenant_id AND entity_id=OLD.entity_id AND period_id=p.id) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Journal needs an adopted open period'; END IF;
 SELECT count(*)::int,coalesce(sum(debit),0),coalesce(sum(credit),0) INTO n,debits,credits FROM public.finance_journal_line WHERE tenant_id=OLD.tenant_id AND entity_id=OLD.entity_id AND journal_id=OLD.id;
 IF debits<>credits OR (OLD.zero_opening AND n<>0) OR (NOT OLD.zero_opening AND n<2) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Journal must balance exactly'; END IF;
 PERFORM 1 FROM public.finance_account WHERE tenant_id=OLD.tenant_id AND entity_id=OLD.entity_id AND id IN(SELECT account_id FROM public.finance_journal_line WHERE journal_id=OLD.id) ORDER BY id FOR SHARE;
 IF EXISTS(SELECT 1 FROM public.finance_journal_line l JOIN public.finance_account a ON a.tenant_id=l.tenant_id AND a.entity_id=l.entity_id AND a.id=l.account_id WHERE l.journal_id=OLD.id AND (NOT a.active OR NOT a.postable OR a.version<>l.account_version)) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Journal account snapshot changed'; END IF;
 IF EXISTS(SELECT 1 FROM public.finance_journal_line WHERE journal_id=OLD.id AND (scale(debit)>cfg.precision OR scale(credit)>cfg.precision)) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Currency precision exceeded'; END IF;
 IF OLD.source_type<>'opening_balance' AND NOT EXISTS(SELECT 1 FROM public.finance_journal WHERE tenant_id=OLD.tenant_id AND entity_id=OLD.entity_id AND source_type='opening_balance' AND status='posted' AND posting_date<=OLD.posting_date) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Reviewed opening balances required before posting'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION finance_journal_guard() FROM PUBLIC;
CREATE TRIGGER finance_journal_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_journal FOR EACH ROW EXECUTE FUNCTION finance_journal_guard();

CREATE FUNCTION finance_journal_line_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j public.finance_journal%ROWTYPE; cfg public.finance_accounting_config%ROWTYPE;
BEGIN
 IF current_user<>'anvione_finance_writer' OR TG_OP<>'INSERT' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Ledger lines are immutable'; END IF;
 SELECT * INTO j FROM public.finance_journal WHERE tenant_id=NEW.tenant_id AND entity_id=NEW.entity_id AND id=NEW.journal_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'draft' OR j.zero_opening OR j.prepared_by IS DISTINCT FROM nullif(current_setting('app.actor_id',true),'')::uuid THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Draft preparation context required'; END IF;
 PERFORM public.finance_assert(j.entity_id,'journal.prepare');
 SELECT * INTO cfg FROM public.finance_accounting_config WHERE tenant_id=j.tenant_id AND entity_id=j.entity_id;
 IF scale(NEW.debit)>cfg.precision OR scale(NEW.credit)>cfg.precision THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Currency precision exceeded'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.finance_account WHERE tenant_id=j.tenant_id AND entity_id=j.entity_id AND id=NEW.account_id AND active AND postable AND version=NEW.account_version) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Posting account unavailable'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION finance_journal_line_guard() FROM PUBLIC;
CREATE TRIGGER finance_journal_line_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_journal_line FOR EACH ROW EXECUTE FUNCTION finance_journal_line_guard();

CREATE FUNCTION finance_prepare_journal(p_entity uuid,p_period uuid,p_currency text,p_date date,p_type text,p_source uuid,p_source_version integer,p_reference text,p_lines jsonb,p_zero boolean,p_reversal uuid) RETURNS jsonb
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
   SELECT jsonb_agg(jsonb_build_object('accountId',account_id,'debit',trim_scale(credit)::text,'credit',trim_scale(debit)::text) ORDER BY position) INTO inverse FROM public.finance_journal_line WHERE journal_id=original.id;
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
ALTER FUNCTION finance_prepare_journal(uuid,uuid,text,date,text,uuid,integer,text,jsonb,boolean,uuid) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_prepare_journal(uuid,uuid,text,date,text,uuid,integer,text,jsonb,boolean,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_prepare_journal(uuid,uuid,text,date,text,uuid,integer,text,jsonb,boolean,uuid) TO anvione_app;

CREATE FUNCTION finance_post_journal(p_id uuid,p_version integer,p_reference text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j public.finance_journal%ROWTYPE; tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid; actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;
BEGIN
 SELECT * INTO j FROM public.finance_journal WHERE tenant_id=tenant AND id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Journal unavailable'; END IF;
 PERFORM public.finance_assert(j.entity_id,'journal.post');
 SELECT * INTO j FROM public.finance_journal WHERE tenant_id=tenant AND id=p_id FOR UPDATE;
 IF j.prepared_by=actor THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Independent journal reviewer required'; END IF;
 IF p_reference IS NULL OR length(btrim(p_reference)) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Posting evidence required'; END IF;
 IF j.status='posted' AND j.version-1 IS NOT DISTINCT FROM p_version AND j.posted_by=actor AND j.decision_reference=p_reference THEN RETURN jsonb_build_object('id',j.id,'status',j.status,'version',j.version); END IF;
 IF j.status<>'draft' OR j.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Journal changed or already decided'; END IF;
 UPDATE public.finance_journal SET status='posted',version=2,posted_by=actor,posted_at=statement_timestamp(),decision_reference=p_reference WHERE id=j.id;
 PERFORM public.finance_emit(j.entity_id,'finance.journal_posted',j.id,2);
 RETURN jsonb_build_object('id',j.id,'status','posted','version',2);
END $$;
ALTER FUNCTION finance_post_journal(uuid,integer,text) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_post_journal(uuid,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_post_journal(uuid,integer,text) TO anvione_app;

CREATE FUNCTION finance_withdraw_journal(p_id uuid,p_version integer,p_reference text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j public.finance_journal%ROWTYPE; actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;
BEGIN
 SELECT * INTO j FROM public.finance_journal WHERE tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid AND id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Journal unavailable'; END IF;
 PERFORM public.finance_assert(j.entity_id,'journal.prepare');
 SELECT * INTO j FROM public.finance_journal WHERE id=p_id FOR UPDATE;
 IF j.prepared_by IS DISTINCT FROM actor THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Only the preparer may withdraw'; END IF;
 IF p_reference IS NULL OR length(btrim(p_reference)) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Withdrawal evidence required'; END IF;
 IF j.status='withdrawn' AND j.version-1 IS NOT DISTINCT FROM p_version AND j.decision_reference=p_reference THEN RETURN jsonb_build_object('id',j.id,'status',j.status,'version',j.version); END IF;
 IF j.status<>'draft' OR j.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Draft changed'; END IF;
 UPDATE public.finance_journal SET status='withdrawn',version=2,withdrawn_by=actor,withdrawn_at=statement_timestamp(),decision_reference=p_reference WHERE id=p_id;
 PERFORM public.finance_emit(j.entity_id,'finance.journal_withdrawn',j.id,2);
 RETURN jsonb_build_object('id',j.id,'status','withdrawn','version',2);
END $$;
ALTER FUNCTION finance_withdraw_journal(uuid,integer,text) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_withdraw_journal(uuid,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_withdraw_journal(uuid,integer,text) TO anvione_app;

CREATE FUNCTION finance_reverse_journal(p_id uuid,p_period uuid,p_date date,p_reference text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j public.finance_journal%ROWTYPE; tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid; lines jsonb; attempt integer;
BEGIN
 SELECT * INTO j FROM public.finance_journal WHERE tenant_id=tenant AND id=p_id AND status='posted';
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Posted journal unavailable'; END IF;
 PERFORM public.finance_assert(j.entity_id,'journal.prepare');
 IF j.zero_opening THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Zero-opening attestation has no monetary reversal'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(tenant::text||j.entity_id::text||'reversal'||j.id::text,84));
 SELECT source_version INTO attempt FROM public.finance_journal WHERE tenant_id=tenant AND entity_id=j.entity_id AND source_type='reversal' AND source_id=j.id AND status<>'withdrawn';
 IF NOT FOUND THEN SELECT coalesce(max(source_version),0)+1 INTO attempt FROM public.finance_journal WHERE tenant_id=tenant AND entity_id=j.entity_id AND source_type='reversal' AND source_id=j.id; END IF;
 SELECT jsonb_agg(jsonb_build_object('accountId',account_id,'debit',credit::text,'credit',debit::text) ORDER BY position) INTO lines FROM public.finance_journal_line WHERE journal_id=j.id;
 RETURN public.finance_prepare_journal(j.entity_id,p_period,j.currency,p_date,'reversal',j.id,attempt,p_reference,lines,false,j.id);
END $$;
ALTER FUNCTION finance_reverse_journal(uuid,uuid,date,text) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_reverse_journal(uuid,uuid,date,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_reverse_journal(uuid,uuid,date,text) TO anvione_app;

CREATE FUNCTION finance_close_period(p_id uuid,p_version integer,p_reference text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.finance_period%ROWTYPE; actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid; tenant uuid:=nullif(current_setting('app.tenant_id',true),'')::uuid;
BEGIN
 SELECT * INTO p FROM public.finance_period WHERE tenant_id=tenant AND id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Period unavailable'; END IF;
 PERFORM public.finance_assert(p.entity_id,'period.close');
 SELECT * INTO p FROM public.finance_period WHERE id=p_id FOR UPDATE;
 IF p_reference IS NULL OR length(btrim(p_reference)) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Close evidence required'; END IF;
 IF p.state='closed' AND p.version-1 IS NOT DISTINCT FROM p_version AND p.closed_by=actor AND p.close_reference=p_reference THEN RETURN jsonb_build_object('id',p.id,'state','closed','version',p.version); END IF;
 IF p.version IS DISTINCT FROM p_version OR p.state<>'open' THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Period changed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.finance_fiscal_period WHERE tenant_id=tenant AND entity_id=p.entity_id AND period_id=p.id)
 OR NOT EXISTS(SELECT 1 FROM public.finance_journal WHERE tenant_id=tenant AND entity_id=p.entity_id AND source_type='opening_balance' AND status='posted' AND posting_date<=p.ends_on) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Adopted calendar and reviewed opening balances required'; END IF;
 IF EXISTS(SELECT 1 FROM public.finance_journal WHERE tenant_id=tenant AND entity_id=p.entity_id AND period_id=p.id AND status='draft') THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Post or withdraw pending drafts before closing'; END IF;
 PERFORM set_config('finance.closing_period',p.id::text,true);
 UPDATE public.finance_period SET state='closed',version=2,closed_by=actor,closed_at=statement_timestamp(),close_reference=p_reference WHERE id=p.id;
 PERFORM public.finance_emit(p.entity_id,'finance.period_closed',p.id,2);
 RETURN jsonb_build_object('id',p.id,'state','closed','version',2);
END $$;
ALTER FUNCTION finance_close_period(uuid,integer,text) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_close_period(uuid,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_close_period(uuid,integer,text) TO anvione_app;

-- Preserve the reviewed account guard while adding one fixed close transition.
DO $$ DECLARE definition text; BEGIN
 SELECT pg_get_functiondef('finance_setup_guard()'::regprocedure) INTO definition;
 definition:=replace(definition,'BEGIN',E'BEGIN\n IF TG_TABLE_NAME=''finance_period'' AND TG_OP=''UPDATE'' THEN\n   IF current_user<>''anvione_finance_writer'' OR nullif(current_setting(''finance.closing_period'',true),'''')::uuid IS DISTINCT FROM OLD.id OR NOT public.finance_can(OLD.entity_id,''period.close'')\n   OR OLD.state<>''open'' OR NEW.state<>''closed'' OR NEW.version<>OLD.version+1 OR NEW.closed_by IS DISTINCT FROM nullif(current_setting(''app.actor_id'',true),'''')::uuid\n   OR ROW(NEW.id,NEW.tenant_id,NEW.entity_id,NEW.name,NEW.starts_on,NEW.ends_on,NEW.created_by,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.tenant_id,OLD.entity_id,OLD.name,OLD.starts_on,OLD.ends_on,OLD.created_by,OLD.created_at) THEN\n     RAISE EXCEPTION USING ERRCODE=''42501'',MESSAGE=''Fixed period close workflow required'';\n   END IF;\n   RETURN NEW;\n END IF;');
 EXECUTE definition;
END $$;
DO $$ DECLARE existing text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT existing FROM pg_constraint WHERE conrelid='public.outbox_event'::regclass AND conname='outbox_event_event_type_check';
 ALTER TABLE public.outbox_event DROP CONSTRAINT outbox_event_event_type_check;
 EXECUTE 'ALTER TABLE public.outbox_event ADD CONSTRAINT outbox_event_event_type_check CHECK (('||existing||') OR event_type IN (''finance.journal_prepared.v1'',''finance.journal_posted.v1'',''finance.journal_withdrawn.v1'',''finance.period_closed.v1''))';
END $$;
