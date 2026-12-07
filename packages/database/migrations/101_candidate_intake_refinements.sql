-- Migration 101 (originally 077): Candidate Intake Refinements (Mobile, Creator, Rejection state, Document Re-upload)

-- 1. Add mobile and created_by to candidate_case
ALTER TABLE candidate_case ADD COLUMN mobile text;
ALTER TABLE candidate_case ADD COLUMN created_by uuid;

-- Backfill existing candidate cases with synthetic mobile and default creator
UPDATE candidate_case 
SET mobile = '+91 98765 43210' 
WHERE mobile IS NULL;

ALTER TABLE candidate_case ALTER COLUMN mobile SET NOT NULL;
ALTER TABLE candidate_case ADD CONSTRAINT candidate_case_mobile_check 
  CHECK (mobile ~ '^\+?[0-9\s-]{7,20}$');

-- 2. Extend state check on candidate_case to support 'rejected' state
ALTER TABLE candidate_case DROP CONSTRAINT IF EXISTS candidate_case_state_check;
ALTER TABLE candidate_case ADD CONSTRAINT candidate_case_state_check 
  CHECK (state IN ('draft','invited','in_progress','submitted','changes_requested','approved','cancelled','rejected'));

-- 3. Update guard_candidate_document to support document replacement and withdrawal
CREATE OR REPLACE FUNCTION guard_candidate_document() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
  c_state text;
  actor uuid := nullif(current_setting('app.actor_id', true), '')::uuid;
  cand_id uuid := nullif(current_setting('candidate.id', true), '')::uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT state INTO c_state FROM public.candidate_case WHERE id = NEW.candidate_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Candidate case not found' USING ERRCODE = '23514';
    END IF;
    IF c_state = 'cancelled' OR c_state = 'rejected' THEN
      RAISE EXCEPTION 'Cancelled or rejected intake cannot accept documents' USING ERRCODE = '23514';
    END IF;
    IF c_state = 'approved' THEN
      RAISE EXCEPTION 'Approved intake cannot accept documents' USING ERRCODE = '23514';
    END IF;

    IF current_user = 'anvione_candidate' THEN
      IF NEW.candidate_id IS DISTINCT FROM cand_id THEN
        RAISE EXCEPTION 'Candidate can only upload their own documents' USING ERRCODE = '23514';
      END IF;
      IF NEW.status <> 'pending' OR NEW.version <> 1 OR NEW.reviewed_by IS NOT NULL OR NEW.reviewer_label IS NOT NULL OR NEW.review_note IS NOT NULL OR NEW.reviewed_at IS NOT NULL THEN
        RAISE EXCEPTION 'New candidate documents must start in pending review status' USING ERRCODE = '23514';
      END IF;
      IF c_state = 'submitted' AND NOT EXISTS(
        SELECT 1 FROM public.candidate_document WHERE candidate_id = NEW.candidate_id AND category = NEW.category AND status = 'rejected'
      ) THEN
        RAISE EXCEPTION 'Once submitted, candidates can only re-upload rejected document categories' USING ERRCODE = '23514';
      END IF;
    END IF;

    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Allow candidate to withdraw their own pending document before submission (when replacing)
    IF current_user = 'anvione_candidate' THEN
      IF OLD.candidate_id IS DISTINCT FROM cand_id THEN
        RAISE EXCEPTION 'Candidate can only modify their own documents' USING ERRCODE = '23514';
      END IF;
      IF OLD.status = 'verified' THEN
        RAISE EXCEPTION 'Verified documents are immutable' USING ERRCODE = '23514';
      END IF;
      IF NEW.status = 'withdrawn' AND OLD.status IN ('pending', 'rejected') THEN
        NEW.updated_at := now();
        RETURN NEW;
      ELSE
        RAISE EXCEPTION 'Candidates can only withdraw pending or rejected documents when replacing' USING ERRCODE = '23514';
      END IF;
    END IF;

    -- HR actions: review (verified/rejected) or replace (withdrawn)
    IF current_user = 'anvione_app' THEN
      -- HR replacement marks old document as withdrawn
      IF NEW.status = 'withdrawn' THEN
        NEW.updated_at := now();
        RETURN NEW;
      END IF;

      -- Standard HR review
      IF OLD.status = 'verified' THEN
        RAISE EXCEPTION 'Verified documents are immutable' USING ERRCODE = '23514';
      END IF;
      IF OLD.status <> 'pending' THEN
        RAISE EXCEPTION 'Only pending documents can be reviewed' USING ERRCODE = '23514';
      END IF;

      IF (to_jsonb(NEW) - ARRAY['status', 'version', 'reviewed_by', 'reviewer_label', 'review_note', 'reviewed_at', 'updated_at'])
         IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'reviewed_by', 'reviewer_label', 'review_note', 'reviewed_at', 'updated_at'])
         OR NEW.version <> OLD.version + 1 THEN
        RAISE EXCEPTION 'Document metadata is immutable during review' USING ERRCODE = '23514';
      END IF;

      IF NEW.status NOT IN ('verified', 'rejected', 'withdrawn') THEN
        RAISE EXCEPTION 'Document review status must be verified or rejected' USING ERRCODE = '23514';
      END IF;

      IF NEW.status = 'rejected' AND (NEW.review_note IS NULL OR char_length(btrim(NEW.review_note)) < 10) THEN
        RAISE EXCEPTION 'A rejection reason of at least 10 characters is required' USING ERRCODE = '23514';
      END IF;

      NEW.reviewed_at := now();
      NEW.updated_at := now();
      RETURN NEW;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF current_user IN ('anvione_app', 'anvione_candidate') THEN
      RAISE EXCEPTION 'Candidate documents cannot be deleted' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
END $$;

-- 4. Grant update permissions for withdrawal on candidate_document
GRANT UPDATE(status, updated_at) ON candidate_document TO anvione_candidate;
