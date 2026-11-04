-- Record fields differ by master table; resolve account fields only in its branch.
CREATE OR REPLACE FUNCTION finance_setup_guard() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Accounting masters are immutable'; END IF;
 IF NOT public.finance_can(NEW.entity_id,'accounting.manage') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Accounting setup access required'; END IF;
 NEW.created_by := nullif(current_setting('app.actor_id',true),'')::uuid;
 NEW.created_at := statement_timestamp();
 IF TG_TABLE_NAME='finance_period' THEN
   IF NEW.state<>'open' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='New periods must be open'; END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text||NEW.entity_id::text,78));
   PERFORM 1 FROM public.finance_accounting_config WHERE tenant_id=NEW.tenant_id AND entity_id=NEW.entity_id;
   IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Accounting configuration required'; END IF;
   IF EXISTS(SELECT 1 FROM public.finance_period WHERE tenant_id=NEW.tenant_id AND entity_id=NEW.entity_id AND starts_on<=NEW.ends_on AND ends_on>=NEW.starts_on) THEN
     RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Accounting periods cannot overlap';
   END IF;
 END IF;
 IF TG_TABLE_NAME='finance_account' THEN
   IF NOT NEW.active THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='New accounts must be active'; END IF;
 END IF;
 RETURN NEW;
END $$;

