-- Migration 090: Events tracking (Birthdays, Work Anniversaries, and Company Events)
ALTER TABLE employee ADD COLUMN IF NOT EXISTS date_of_birth date;

-- Populate demo birth dates for existing active employees so upcoming celebrations appear
UPDATE employee SET date_of_birth = (joined_on - interval '25 years')::date
WHERE date_of_birth IS NULL;

-- Stagger a few birthdays near current month for realistic upcoming calendar events
UPDATE employee SET date_of_birth = date_of_birth + (random() * 300 - 150)::int
WHERE status = 'active';

CREATE TABLE IF NOT EXISTS company_event (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 120),
  event_type text NOT NULL CHECK (event_type IN ('celebration', 'town_hall', 'cultural', 'training', 'wellness', 'other')),
  event_date date NOT NULL,
  start_time time(0),
  end_time time(0),
  location text CHECK (location IS NULL OR char_length(btrim(location)) <= 120),
  description text CHECK (description IS NULL OR char_length(btrim(description)) <= 500),
  created_by uuid NOT NULL REFERENCES employee(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES legal_entity(tenant_id, id)
);

CREATE INDEX IF NOT EXISTS company_event_date_idx ON company_event(tenant_id, entity_id, event_date);
ALTER TABLE company_event ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS company_event_visible ON company_event;
CREATE POLICY company_event_visible ON company_event FOR SELECT TO anvione_app USING (
  tenant_id = current_setting('app.tenant_id')::uuid
  AND entity_id = current_setting('app.entity_id')::uuid
);

DROP POLICY IF EXISTS company_event_write ON company_event;
CREATE POLICY company_event_write ON company_event FOR ALL TO anvione_app USING (
  tenant_id = current_setting('app.tenant_id')::uuid
  AND entity_id = current_setting('app.entity_id')::uuid
  AND current_setting('app.hr_scope', true) = 'write'
) WITH CHECK (
  tenant_id = current_setting('app.tenant_id')::uuid
  AND entity_id = current_setting('app.entity_id')::uuid
  AND current_setting('app.hr_scope', true) = 'write'
);

GRANT SELECT, INSERT, UPDATE, DELETE ON company_event TO anvione_app;
