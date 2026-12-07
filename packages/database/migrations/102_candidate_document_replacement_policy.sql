-- Migration 102 (originally 078): Candidate document update RLS policy and trigger adjustment

-- 1. Create RLS policy for candidate document updates (needed for withdrawing replaced documents)
DROP POLICY IF EXISTS candidate_doc_self_update ON candidate_document;
CREATE POLICY candidate_doc_self_update ON candidate_document FOR UPDATE TO anvione_candidate
  USING (candidate_id = nullif(current_setting('candidate.id', true), '')::uuid)
  WITH CHECK (candidate_id = nullif(current_setting('candidate.id', true), '')::uuid);

-- 2. Adjust guard_candidate_document trigger to allow NEW.version >= 1 on candidate insert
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
      IF NEW.status <> 'pending' OR NEW.version < 1 OR NEW.reviewed_by IS NOT NULL OR NEW.reviewer_label IS NOT NULL OR NEW.review_note IS NOT NULL OR NEW.reviewed_at IS NOT NULL THEN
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
    -- Allow candidate to withdraw their own pending or rejected document (when replacing)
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

      NEW.updated_at := now();
      RETURN NEW;
    END IF;

    RETURN NEW;
  END IF;

  RETURN NULL;
END;
$$;
