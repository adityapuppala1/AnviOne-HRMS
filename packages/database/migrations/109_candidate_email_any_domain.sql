-- Migration 109 (originally 085): Allow any valid email domain for candidate intake while keeping @anvi.co for HR-assigned employee emails

ALTER TABLE public.candidate_case
  DROP CONSTRAINT IF EXISTS candidate_case_email_check;

ALTER TABLE public.candidate_case
  ADD CONSTRAINT candidate_case_email_check
  CHECK (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
