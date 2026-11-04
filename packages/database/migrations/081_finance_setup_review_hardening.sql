-- Independent Opus review: enforce overlap at every transaction isolation level.
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE finance_period ADD CONSTRAINT finance_period_no_overlap
 EXCLUDE USING gist (tenant_id WITH =,entity_id WITH =,daterange(starts_on,ends_on,'[]') WITH &&);

-- Events carry the actual Finance entity without changing the actor's HR context.
GRANT INSERT ON outbox_event TO anvione_finance_writer;
CREATE POLICY finance_setup_outbox ON outbox_event FOR INSERT TO anvione_finance_writer WITH CHECK(true);
GRANT EXECUTE ON FUNCTION finance_can(uuid,text) TO anvione_finance_writer;
CREATE OR REPLACE FUNCTION finance_setup_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target_id uuid; correlation uuid;
BEGIN
 IF NOT public.finance_can(NEW.entity_id,'accounting.manage') OR NEW.created_by IS DISTINCT FROM nullif(current_setting('app.actor_id',true),'')::uuid THEN
   RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Finance setup context required';
 END IF;
 correlation:=nullif(current_setting('app.request_id',true),'')::uuid;
 IF correlation IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Finance request correlation required'; END IF;
 IF TG_TABLE_NAME='finance_accounting_config' THEN target_id:=NEW.entity_id; ELSE target_id:=NEW.id; END IF;
 INSERT INTO public.audit_event(id,tenant_id,entity_id,actor_id,actor_label,role,action,target,request_id)
 VALUES(gen_random_uuid(),NEW.tenant_id,NEW.entity_id,NEW.created_by,'Finance user',current_setting('app.active_role',true),TG_TABLE_NAME||'.created',target_id::text,correlation);
 INSERT INTO public.outbox_event(id,tenant_id,entity_id,event_type,aggregate_id,aggregate_version)
 VALUES(gen_random_uuid(),NEW.tenant_id,NEW.entity_id,TG_TABLE_NAME||'.created.v1',target_id,1);
 RETURN NEW;
END $$;
ALTER FUNCTION finance_setup_event() OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_setup_event() FROM PUBLIC;

-- Remove the isolation-dependent advisory overlap probe; EXCLUDE is authoritative.
CREATE OR REPLACE FUNCTION finance_setup_guard() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Accounting masters are immutable'; END IF;
 IF NOT public.finance_can(NEW.entity_id,'accounting.manage') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Accounting setup access required'; END IF;
 NEW.created_by := nullif(current_setting('app.actor_id',true),'')::uuid;
 IF NEW.created_by IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Finance actor context required'; END IF;
 NEW.created_at := statement_timestamp();
 IF TG_TABLE_NAME='finance_period' THEN
   IF NEW.state<>'open' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='New periods must be open'; END IF;
 END IF;
 IF TG_TABLE_NAME='finance_account' THEN
   IF NOT NEW.active THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='New accounts must be active'; END IF;
 END IF;
 RETURN NEW;
END $$;
