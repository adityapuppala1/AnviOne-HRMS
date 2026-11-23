-- Migration 093: Relax foreign key on company_event.created_by
ALTER TABLE company_event DROP CONSTRAINT IF EXISTS company_event_created_by_fkey;
ALTER TABLE company_event ADD CONSTRAINT company_event_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES employee(id) ON DELETE SET NULL;
