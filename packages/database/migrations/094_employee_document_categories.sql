-- Migration 094: Expand employee_document category check constraint to support candidate intake categories
ALTER TABLE employee_document DROP CONSTRAINT IF EXISTS employee_document_category_check;
ALTER TABLE employee_document ADD CONSTRAINT employee_document_category_check
  CHECK(category IN (
    'identity',
    'education',
    'employment',
    'other',
    'government_id',
    'proof_of_address',
    'education_certificate',
    'previous_employment',
    'bank_document',
    'photograph'
  ));
