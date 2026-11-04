-- Independent review: master mutations must hold the same membership lock as
-- financial posting, so completed revocation cannot overtake an accepted write.
DO $$ DECLARE definition text; needle text; replacement text; BEGIN
 SELECT pg_get_functiondef('finance_propose_master(uuid,uuid,text,uuid,integer,text,boolean,date,date,uuid[],text,text)'::regprocedure) INTO definition;
 needle:='IF NOT public.finance_can(p_entity,''accounting.manage'') THEN RAISE EXCEPTION USING ERRCODE=''42501'',MESSAGE=''Accounting setup access required''; END IF;';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'Expected master proposal guard unavailable'; END IF;
 EXECUTE replace(definition,needle,'PERFORM public.finance_assert(p_entity,''accounting.manage'');');
 SELECT pg_get_functiondef('finance_review_master(uuid,integer,boolean,text)'::regprocedure) INTO definition;
 needle:='IF NOT FOUND OR NOT public.finance_can(p.entity_id,''accounting.manage'') THEN RAISE EXCEPTION USING ERRCODE=''42501'',MESSAGE=''Proposal unavailable''; END IF;';
 replacement:='IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE=''42501'',MESSAGE=''Proposal unavailable''; END IF; PERFORM public.finance_assert(p.entity_id,''accounting.manage'');';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'Expected master review guard unavailable'; END IF;
 EXECUTE replace(definition,needle,replacement);
END $$;

-- Initial configuration/account/period inserts use runtime INSERT privileges,
-- so a separate trigger-only definer acquires the private assertion lock without
-- granting the runtime access to the private emitter or changing HR context.
CREATE FUNCTION finance_authorize_master_insert() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.tenant_id IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'')::uuid THEN
   RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Finance tenant context required';
 END IF;
 PERFORM public.finance_assert(NEW.entity_id,'accounting.manage');
 RETURN NEW;
END $$;
ALTER FUNCTION finance_authorize_master_insert() OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_authorize_master_insert() FROM PUBLIC;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['finance_accounting_config','finance_account','finance_period'] LOOP
   EXECUTE format('CREATE TRIGGER finance_authorize_master_insert BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION finance_authorize_master_insert()',t);
 END LOOP;
END $$;
