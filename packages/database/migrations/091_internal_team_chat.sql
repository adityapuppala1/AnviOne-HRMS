-- Migration 091: Internal Team Chat for Employees
CREATE TABLE IF NOT EXISTS chat_channel (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  channel_type text NOT NULL CHECK (channel_type IN ('public', 'department', 'direct')),
  department_id uuid REFERENCES department(id) ON DELETE SET NULL,
  description text CHECK (description IS NULL OR char_length(btrim(description)) <= 250),
  created_by uuid REFERENCES employee(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES legal_entity(tenant_id, id)
);

CREATE INDEX IF NOT EXISTS chat_channel_entity_idx ON chat_channel(tenant_id, entity_id);

CREATE TABLE IF NOT EXISTS chat_member (
  channel_id uuid NOT NULL REFERENCES chat_channel(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES employee(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  last_read_at timestamptz NOT NULL DEFAULT now(),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, employee_id),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES legal_entity(tenant_id, id)
);

CREATE INDEX IF NOT EXISTS chat_member_employee_idx ON chat_member(tenant_id, entity_id, employee_id);

CREATE TABLE IF NOT EXISTS chat_message (
  id uuid PRIMARY KEY,
  channel_id uuid NOT NULL REFERENCES chat_channel(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  sender_id uuid NOT NULL REFERENCES employee(id) ON DELETE CASCADE,
  message text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES legal_entity(tenant_id, id)
);

CREATE INDEX IF NOT EXISTS chat_message_channel_created_idx ON chat_message(channel_id, created_at ASC);

ALTER TABLE chat_channel ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_message ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS chat_channel_tenant_isolation ON chat_channel;
CREATE POLICY chat_channel_tenant_isolation ON chat_channel FOR ALL TO anvione_app USING (
  tenant_id = current_setting('app.tenant_id')::uuid
  AND entity_id = current_setting('app.entity_id')::uuid
) WITH CHECK (
  tenant_id = current_setting('app.tenant_id')::uuid
  AND entity_id = current_setting('app.entity_id')::uuid
);

DROP POLICY IF EXISTS chat_member_tenant_isolation ON chat_member;
CREATE POLICY chat_member_tenant_isolation ON chat_member FOR ALL TO anvione_app USING (
  tenant_id = current_setting('app.tenant_id')::uuid
  AND entity_id = current_setting('app.entity_id')::uuid
) WITH CHECK (
  tenant_id = current_setting('app.tenant_id')::uuid
  AND entity_id = current_setting('app.entity_id')::uuid
);

DROP POLICY IF EXISTS chat_message_tenant_isolation ON chat_message;
CREATE POLICY chat_message_tenant_isolation ON chat_message FOR ALL TO anvione_app USING (
  tenant_id = current_setting('app.tenant_id')::uuid
  AND entity_id = current_setting('app.entity_id')::uuid
) WITH CHECK (
  tenant_id = current_setting('app.tenant_id')::uuid
  AND entity_id = current_setting('app.entity_id')::uuid
);

GRANT SELECT, INSERT, UPDATE, DELETE ON chat_channel TO anvione_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON chat_member TO anvione_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON chat_message TO anvione_app;

-- Seed default public channels for existing legal entities
INSERT INTO chat_channel (id, tenant_id, entity_id, name, channel_type, description, created_at, updated_at)
SELECT
  gen_random_uuid(),
  le.tenant_id,
  le.id,
  'general',
  'public',
  'Company-wide announcements, team updates, and general discussion.',
  now(),
  now()
FROM legal_entity le
WHERE NOT EXISTS (
  SELECT 1 FROM chat_channel cc
  WHERE cc.tenant_id = le.tenant_id AND cc.entity_id = le.id AND cc.name = 'general' AND cc.channel_type = 'public'
);

INSERT INTO chat_channel (id, tenant_id, entity_id, name, channel_type, description, created_at, updated_at)
SELECT
  gen_random_uuid(),
  le.tenant_id,
  le.id,
  'random',
  'public',
  'Watercooler chat, hobbies, jokes, and informal celebrations.',
  now(),
  now()
FROM legal_entity le
WHERE NOT EXISTS (
  SELECT 1 FROM chat_channel cc
  WHERE cc.tenant_id = le.tenant_id AND cc.entity_id = le.id AND cc.name = 'random' AND cc.channel_type = 'public'
);

-- Seed an introductory message in #general from the first active employee
INSERT INTO chat_message (id, channel_id, tenant_id, entity_id, sender_id, message, created_at)
SELECT
  gen_random_uuid(),
  cc.id,
  cc.tenant_id,
  cc.entity_id,
  emp.id,
  '👋 Welcome to the team chat! Feel free to ask questions, share updates, and collaborate here.',
  now() - interval '1 hour'
FROM chat_channel cc
JOIN LATERAL (
  SELECT id FROM employee e
  WHERE e.tenant_id = cc.tenant_id AND e.entity_id = cc.entity_id AND e.status = 'active'
  ORDER BY e.created_at ASC
  LIMIT 1
) emp ON true
WHERE cc.name = 'general' AND cc.channel_type = 'public'
  AND NOT EXISTS (SELECT 1 FROM chat_message m WHERE m.channel_id = cc.id);
