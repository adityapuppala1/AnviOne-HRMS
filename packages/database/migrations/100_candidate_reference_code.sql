-- Migration 100 (originally 076): Sequential Candidate Reference Number and Profile Intake Linkage

-- 1. Candidate reference code sequence & allocation
CREATE SEQUENCE IF NOT EXISTS candidate_code_sequence AS bigint MINVALUE 1 NO CYCLE;

CREATE TABLE candidate_code_allocation (
  tenant_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  candidate_id uuid NOT NULL,
  code text NOT NULL,
  allocation_sequence bigint NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, code),
  UNIQUE (tenant_id, candidate_id),
  UNIQUE (tenant_id, allocation_sequence),
  UNIQUE (tenant_id, entity_id, candidate_id, code),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES legal_entity(tenant_id, id),
  CHECK (allocation_sequence > 0),
  CHECK (code ~ '^CND-[0-9]{6}$')
);

-- 2. Add code column to candidate_case
ALTER TABLE candidate_case ADD COLUMN code text;

-- 3. Backfill existing candidates deterministically by creation date & id
DO $$
DECLARE
  rec RECORD;
  seq bigint := 0;
  gen_code text;
BEGIN
  FOR rec IN SELECT id, tenant_id, entity_id FROM candidate_case ORDER BY created_at ASC, id ASC LOOP
    seq := seq + 1;
    gen_code := 'CND-' || lpad(seq::text, 6, '0');
    INSERT INTO candidate_code_allocation(tenant_id, entity_id, candidate_id, code, allocation_sequence)
      VALUES (rec.tenant_id, rec.entity_id, rec.id, gen_code, seq)
      ON CONFLICT (tenant_id, candidate_id) DO NOTHING;
    UPDATE candidate_case SET code = gen_code WHERE id = rec.id AND (code IS NULL OR code = '');
  END LOOP;
  IF seq > 0 THEN
    PERFORM setval('candidate_code_sequence', seq, true);
  END IF;
END $$;

ALTER TABLE candidate_case ALTER COLUMN code SET NOT NULL;
ALTER TABLE candidate_case ADD CONSTRAINT candidate_case_code_key UNIQUE (tenant_id, entity_id, code);
ALTER TABLE candidate_case ADD CONSTRAINT candidate_case_issued_code_fk
  FOREIGN KEY (tenant_id, entity_id, id, code)
  REFERENCES candidate_code_allocation(tenant_id, entity_id, candidate_id, code);

-- 4. Code immutability triggers
CREATE FUNCTION reject_candidate_code_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'Issued candidate codes are immutable and cannot be recycled' USING ERRCODE='23514';
END;
$$;

CREATE TRIGGER candidate_code_allocation_immutable BEFORE UPDATE OR DELETE ON candidate_code_allocation
FOR EACH ROW EXECUTE FUNCTION reject_candidate_code_mutation();

CREATE FUNCTION guard_candidate_code_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NEW.code IS DISTINCT FROM OLD.code THEN
    RAISE EXCEPTION 'Candidate code is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER candidate_code_immutable BEFORE UPDATE ON candidate_case
FOR EACH ROW EXECUTE FUNCTION guard_candidate_code_immutable();

-- 5. Allocation generator function
CREATE FUNCTION issue_candidate_code(p_tenant uuid, p_entity uuid, p_candidate uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
  existing_code text;
  existing_entity uuid;
  issued_sequence bigint;
  issued_code text;
BEGIN
  PERFORM pg_advisory_xact_lock(804213);
  SELECT code, entity_id INTO existing_code, existing_entity FROM public.candidate_code_allocation
    WHERE tenant_id = p_tenant AND candidate_id = p_candidate;
  IF FOUND THEN
    IF existing_entity <> p_entity THEN
      RAISE EXCEPTION 'Candidate allocation belongs to another entity' USING ERRCODE='23514';
    END IF;
    RETURN existing_code;
  END IF;
  issued_sequence := nextval('public.candidate_code_sequence');
  issued_code := 'CND-' || lpad(issued_sequence::text, greatest(6, length(issued_sequence::text)), '0');
  INSERT INTO public.candidate_code_allocation(tenant_id, entity_id, candidate_id, code, allocation_sequence)
    VALUES (p_tenant, p_entity, p_candidate, issued_code, issued_sequence);
  RETURN issued_code;
END;
$$;

ALTER FUNCTION issue_candidate_code(uuid, uuid, uuid) OWNER TO anvione_lifecycle_allocator;
REVOKE ALL ON FUNCTION issue_candidate_code(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION issue_candidate_code(uuid, uuid, uuid) TO anvione_app;

-- 6. Permissions and RLS for candidate_code_allocation
GRANT USAGE ON SEQUENCE candidate_code_sequence TO anvione_lifecycle_allocator, anvione_app;
GRANT SELECT, INSERT ON candidate_code_allocation TO anvione_lifecycle_allocator, anvione_app;

ALTER TABLE candidate_code_allocation ENABLE ROW LEVEL SECURITY;
ALTER TABLE candidate_code_allocation FORCE ROW LEVEL SECURITY;

CREATE POLICY candidate_code_allocator ON candidate_code_allocation TO anvione_lifecycle_allocator USING (true) WITH CHECK (true);
CREATE POLICY candidate_code_app ON candidate_code_allocation TO anvione_app USING (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
) WITH CHECK (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
);

-- 7. Allow activated employees and HR to read linked candidate intake data for profile display
CREATE POLICY candidate_case_employee_self_read ON candidate_case FOR SELECT TO anvione_app USING (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  AND employee_id IS NOT NULL
  AND (
    employee_id = nullif(current_setting('app.employee_id', true), '')::uuid
    OR coalesce(current_setting('app.onboarding_scope', true), 'none') IN ('write', 'entity', 'hr')
    OR coalesce(current_setting('app.document_scope', true), 'none') = 'entity'
  )
);

