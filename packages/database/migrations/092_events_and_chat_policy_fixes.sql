-- Migration 092: Fix RLS policies and relax created_by constraint for company_event and chat
ALTER TABLE company_event ALTER COLUMN created_by DROP NOT NULL;

DROP POLICY IF EXISTS company_event_visible ON company_event;
CREATE POLICY company_event_visible ON company_event FOR SELECT TO anvione_app USING (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
);

DROP POLICY IF EXISTS company_event_write ON company_event;
CREATE POLICY company_event_write ON company_event FOR ALL TO anvione_app USING (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  AND current_setting('app.hr_scope', true) = 'write'
) WITH CHECK (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  AND current_setting('app.hr_scope', true) = 'write'
);

DROP POLICY IF EXISTS chat_channel_tenant_isolation ON chat_channel;
CREATE POLICY chat_channel_tenant_isolation ON chat_channel FOR ALL TO anvione_app USING (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
) WITH CHECK (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
);

DROP POLICY IF EXISTS chat_member_tenant_isolation ON chat_member;
CREATE POLICY chat_member_tenant_isolation ON chat_member FOR ALL TO anvione_app USING (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
) WITH CHECK (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
);

DROP POLICY IF EXISTS chat_message_tenant_isolation ON chat_message;
CREATE POLICY chat_message_tenant_isolation ON chat_message FOR ALL TO anvione_app USING (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
) WITH CHECK (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
);
