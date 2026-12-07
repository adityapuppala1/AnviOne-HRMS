-- Migration 105 (originally 081): Add bank_document category to candidate_document check constraint
ALTER TABLE candidate_document DROP CONSTRAINT IF EXISTS candidate_document_category_check;
ALTER TABLE candidate_document ADD CONSTRAINT candidate_document_category_check
  CHECK(category IN ('government_id', 'proof_of_address', 'education_certificate', 'previous_employment', 'bank_document'));
