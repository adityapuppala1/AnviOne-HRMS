-- Preserve every reviewed account state. Existing rows are explicitly labelled
-- upgrade snapshots: their capture time does not claim a historical review date.
CREATE TABLE finance_account_revision (
 tenant_id uuid NOT NULL, entity_id uuid NOT NULL, account_id uuid NOT NULL,
 version integer NOT NULL CHECK(version>0), name text NOT NULL, active boolean NOT NULL,
 proposal_id uuid, captured_at timestamptz NOT NULL DEFAULT now(),
 provenance text NOT NULL CHECK(provenance IN ('upgrade_snapshot','created','reviewed_change')),
 PRIMARY KEY(tenant_id,entity_id,account_id,version),
 FOREIGN KEY(tenant_id,entity_id,account_id) REFERENCES finance_account(tenant_id,entity_id,id),
 FOREIGN KEY(tenant_id,entity_id,proposal_id) REFERENCES finance_master_proposal(tenant_id,entity_id,id),
 CHECK((provenance='reviewed_change')=(proposal_id IS NOT NULL))
);
INSERT INTO finance_account_revision(tenant_id,entity_id,account_id,version,name,active,provenance)
 SELECT tenant_id,entity_id,id,version,name,active,'upgrade_snapshot' FROM finance_account;
ALTER TABLE finance_account_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_account_revision FORCE ROW LEVEL SECURITY;
CREATE POLICY finance_revision_read ON finance_account_revision FOR SELECT TO anvione_app
 USING(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid AND finance_can(entity_id,'accounting.read'));
CREATE POLICY finance_revision_writer ON finance_account_revision TO anvione_finance_writer USING(true) WITH CHECK(true);
GRANT SELECT ON finance_account_revision TO anvione_app;
GRANT SELECT,INSERT ON finance_account_revision TO anvione_finance_writer;
CREATE FUNCTION finance_capture_account() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE proposal uuid;
BEGIN
 IF NOT public.finance_can(NEW.entity_id,'accounting.manage') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Accounting setup access required'; END IF;
 IF TG_OP='UPDATE' THEN
   proposal:=nullif(current_setting('finance.master_proposal_id',true),'')::uuid;
   IF proposal IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Reviewed change required'; END IF;
 END IF;
 INSERT INTO public.finance_account_revision(tenant_id,entity_id,account_id,version,name,active,proposal_id,provenance)
 VALUES(NEW.tenant_id,NEW.entity_id,NEW.id,NEW.version,NEW.name,NEW.active,proposal,CASE WHEN TG_OP='INSERT' THEN 'created' ELSE 'reviewed_change' END);
 RETURN NEW;
END $$;
ALTER FUNCTION finance_capture_account() OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION finance_capture_account() FROM PUBLIC;
CREATE TRIGGER finance_capture_account AFTER INSERT OR UPDATE ON finance_account FOR EACH ROW EXECUTE FUNCTION finance_capture_account();

-- Explicit NULL rejection supplements the shape checks from 082.
ALTER TABLE finance_master_proposal ADD CONSTRAINT finance_proposal_account_version_required
 CHECK(kind<>'account' OR account_version IS NOT NULL);
ALTER TABLE finance_master_proposal ADD CONSTRAINT finance_proposal_decision_required
 CHECK(state='pending' OR decision_reference IS NOT NULL);
