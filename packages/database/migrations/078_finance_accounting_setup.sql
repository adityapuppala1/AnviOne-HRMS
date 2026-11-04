-- Explicit, immutable accounting masters for the clean-start workflow.
-- No country-based currency/calendar defaults and no opening balances are seeded.
ALTER TABLE finance_access_request DROP CONSTRAINT finance_access_current_actions;
ALTER TABLE finance_membership DROP CONSTRAINT finance_membership_current_actions;
ALTER TABLE finance_access_request ADD CONSTRAINT finance_access_current_actions CHECK(actions <@ ARRAY['workspace.read','accounting.read','accounting.manage']);
ALTER TABLE finance_membership ADD CONSTRAINT finance_membership_current_actions CHECK(actions <@ ARRAY['workspace.read','accounting.read','accounting.manage']);
-- Writers must also be able to inspect the configuration they are adopting.
ALTER TABLE finance_access_request ADD CONSTRAINT finance_setup_read_dependency CHECK(NOT ('accounting.manage'=ANY(actions)) OR actions @> ARRAY['workspace.read','accounting.read']);
ALTER TABLE finance_membership ADD CONSTRAINT finance_setup_read_dependency CHECK(NOT ('accounting.manage'=ANY(actions)) OR actions @> ARRAY['workspace.read','accounting.read']);

CREATE TABLE finance_accounting_config (
 tenant_id uuid NOT NULL, entity_id uuid NOT NULL,
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
 precision integer NOT NULL CHECK(precision BETWEEN 0 AND 6),
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,entity_id),
 FOREIGN KEY(tenant_id,entity_id) REFERENCES legal_entity(tenant_id,id),
 FOREIGN KEY(tenant_id,created_by) REFERENCES identity_binding(tenant_id,id)
);
CREATE TABLE finance_account (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, entity_id uuid NOT NULL,
 code text NOT NULL CHECK(length(code) BETWEEN 1 AND 30 AND code ~ '^[A-Za-z0-9._-]+$'),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 2 AND 120),
 type text NOT NULL CHECK(type IN ('asset','liability','equity','revenue','expense')),
 postable boolean NOT NULL, active boolean NOT NULL DEFAULT true,
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,entity_id,id), UNIQUE(tenant_id,entity_id,code),
 FOREIGN KEY(tenant_id,entity_id) REFERENCES finance_accounting_config(tenant_id,entity_id),
 FOREIGN KEY(tenant_id,created_by) REFERENCES identity_binding(tenant_id,id)
);
CREATE TABLE finance_period (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, entity_id uuid NOT NULL,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 2 AND 80),
 starts_on date NOT NULL CHECK(isfinite(starts_on)), ends_on date NOT NULL CHECK(isfinite(ends_on) AND ends_on>=starts_on),
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','closed')),
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,entity_id,id), UNIQUE(tenant_id,entity_id,name),
 FOREIGN KEY(tenant_id,entity_id) REFERENCES finance_accounting_config(tenant_id,entity_id),
 FOREIGN KEY(tenant_id,created_by) REFERENCES identity_binding(tenant_id,id)
);

-- Period inserts serialize by entity, including concurrent connections. No
-- UPDATE privilege or SECURITY DEFINER helper is needed for this lock.
CREATE FUNCTION finance_setup_guard() RETURNS trigger LANGUAGE plpgsql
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
 IF TG_TABLE_NAME='finance_account' AND NOT NEW.active THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='New accounts must be active'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION finance_setup_guard() FROM PUBLIC;

CREATE FUNCTION finance_setup_event() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target_id uuid;
BEGIN
 IF TG_TABLE_NAME='finance_accounting_config' THEN target_id:=NEW.entity_id; ELSE target_id:=NEW.id; END IF;
 INSERT INTO public.audit_event(id,tenant_id,entity_id,actor_id,actor_label,role,action,target,request_id)
 VALUES(gen_random_uuid(),NEW.tenant_id,NEW.entity_id,NEW.created_by,'Finance user',current_setting('app.active_role',true),TG_TABLE_NAME||'.created',target_id::text,gen_random_uuid());
 INSERT INTO public.outbox_event(id,tenant_id,entity_id,event_type,aggregate_id,aggregate_version)
 VALUES(gen_random_uuid(),NEW.tenant_id,NEW.entity_id,TG_TABLE_NAME||'.created.v1',target_id,1);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION finance_setup_event() FROM PUBLIC;

DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['finance_accounting_config','finance_account','finance_period'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY finance_setup_read ON %I FOR SELECT TO anvione_app USING(tenant_id=nullif(current_setting(''app.tenant_id'',true),'''')::uuid AND finance_can(entity_id,''accounting.read''))',t);
   EXECUTE format('CREATE POLICY finance_setup_insert ON %I FOR INSERT TO anvione_app WITH CHECK(tenant_id=nullif(current_setting(''app.tenant_id'',true),'''')::uuid AND finance_can(entity_id,''accounting.manage''))',t);
   EXECUTE format('GRANT SELECT,INSERT ON %I TO anvione_app',t);
   EXECUTE format('CREATE TRIGGER finance_setup_guard BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION finance_setup_guard()',t);
   EXECUTE format('CREATE TRIGGER finance_setup_event AFTER INSERT ON %I FOR EACH ROW EXECUTE FUNCTION finance_setup_event()',t);
 END LOOP;
END $$;
