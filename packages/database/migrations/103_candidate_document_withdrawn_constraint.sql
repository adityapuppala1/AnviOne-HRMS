-- Migration 103 (originally 079): Allow status = 'withdrawn' to have reviewed_at IS NULL

ALTER TABLE candidate_document DROP CONSTRAINT IF EXISTS candidate_document_check;
ALTER TABLE candidate_document ADD CONSTRAINT candidate_document_check
  CHECK (status = 'withdrawn' OR ((status = 'pending') = (reviewed_at IS NULL)));
