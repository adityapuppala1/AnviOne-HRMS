-- Migration 108 (originally 084): Employee Password Authentication & Tokenized 15-Minute Password Reset

-- 1. Add permanent password columns to employee_auth_credential
ALTER TABLE public.employee_auth_credential
  ADD COLUMN IF NOT EXISTS password_hash text,
  ADD COLUMN IF NOT EXISTS password_salt text,
  ADD COLUMN IF NOT EXISTS password_updated_at timestamptz;

-- 2. Token table for first-login password setup and 15-minute password resets
CREATE TABLE IF NOT EXISTS public.employee_password_token (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('initial_setup', 'password_reset')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT employee_password_token_emp_fk
    FOREIGN KEY (tenant_id, entity_id, employee_id)
    REFERENCES public.employee(tenant_id, entity_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS employee_password_token_emp_purpose_idx
  ON public.employee_password_token(employee_id, purpose, created_at DESC);

-- 3. Enable and force Row Level Security on employee_password_token
ALTER TABLE public.employee_password_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_password_token FORCE ROW LEVEL SECURITY;

CREATE POLICY employee_password_token_app_all ON public.employee_password_token
  FOR ALL TO anvione_app
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    OR nullif(current_setting('app.tenant_id', true), '') IS NULL
  )
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    OR nullif(current_setting('app.tenant_id', true), '') IS NULL
  );

CREATE POLICY employee_password_token_reader ON public.employee_password_token
  FOR SELECT TO anvione_identity_reader
  USING (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.employee_password_token TO anvione_app;
GRANT SELECT, DELETE ON public.employee_password_token TO anvione_worker;
GRANT SELECT ON public.employee_password_token TO anvione_identity_reader;

-- 4. Allow 'password_reset' messages in employee_delivery_preview
ALTER TABLE public.employee_delivery_preview
  DROP CONSTRAINT IF EXISTS employee_delivery_preview_kind_check;

ALTER TABLE public.employee_delivery_preview
  ADD CONSTRAINT employee_delivery_preview_kind_check
  CHECK (kind IN ('first_login_credential', 'credential_rotated', 'password_reset', 'login_otp'));

-- 5. Update resolve_employee_auth_by_email to include password hash/salt
CREATE OR REPLACE FUNCTION resolve_employee_auth_by_email(p_email text)
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'credentialId', c.id,
    'tenantId', c.tenant_id,
    'entityId', c.entity_id,
    'employeeId', c.employee_id,
    'loginEmail', c.login_email,
    'tempPasswordHash', c.temp_password_hash,
    'tempPasswordSalt', c.temp_password_salt,
    'tempPasswordExpiresAt', c.temp_password_expires_at,
    'passwordHash', c.password_hash,
    'passwordSalt', c.password_salt,
    'passwordUpdatedAt', c.password_updated_at,
    'firstLoginCompletedAt', c.first_login_completed_at,
    'status', c.status,
    'failedAttempts', c.failed_attempts,
    'lockedUntil', c.locked_until,
    'empStatus', e.status,
    'joinedOn', e.joined_on,
    'employeeCode', e.code,
    'personName', p.name,
    'actorId', ib.id,
    'issuer', ib.issuer,
    'subject', ib.subject,
    'roles', ib.roles
  )
  FROM public.employee_auth_credential c
  JOIN public.employee e ON e.id = c.employee_id AND e.tenant_id = c.tenant_id AND e.entity_id = c.entity_id
  JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
  LEFT JOIN public.identity_binding ib ON ib.employee_id = e.id AND ib.tenant_id = e.tenant_id AND ib.entity_id = e.entity_id AND ib.active
  WHERE lower(c.login_email) = lower(p_email)
  LIMIT 1;
$$;

ALTER FUNCTION resolve_employee_auth_by_email(text) OWNER TO anvione_identity_reader;
GRANT EXECUTE ON FUNCTION resolve_employee_auth_by_email(text) TO anvione_app, anvione_worker;

-- 6. Security Definer lookup for unauthenticated initial-setup & reset-password tokens
CREATE OR REPLACE FUNCTION resolve_employee_password_token(p_token_hash text, p_purpose text)
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'tokenId', t.id,
    'purpose', t.purpose,
    'expiresAt', t.expires_at,
    'consumedAt', t.consumed_at,
    'credentialId', c.id,
    'tenantId', c.tenant_id,
    'entityId', c.entity_id,
    'employeeId', c.employee_id,
    'loginEmail', c.login_email,
    'tempPasswordHash', c.temp_password_hash,
    'tempPasswordSalt', c.temp_password_salt,
    'passwordHash', c.password_hash,
    'passwordSalt', c.password_salt,
    'status', c.status,
    'empStatus', e.status,
    'employeeCode', e.code,
    'personName', p.name,
    'actorId', ib.id,
    'roles', ib.roles
  )
  FROM public.employee_password_token t
  JOIN public.employee_auth_credential c
    ON c.employee_id = t.employee_id AND c.tenant_id = t.tenant_id AND c.entity_id = t.entity_id
  JOIN public.employee e
    ON e.id = c.employee_id AND e.tenant_id = c.tenant_id AND e.entity_id = c.entity_id
  JOIN public.person p
    ON p.id = e.person_id AND p.tenant_id = e.tenant_id
  LEFT JOIN public.identity_binding ib
    ON ib.employee_id = e.id AND ib.tenant_id = e.tenant_id AND ib.entity_id = e.entity_id AND ib.active
  WHERE t.token_hash = p_token_hash
    AND t.purpose = p_purpose
  LIMIT 1;
$$;

ALTER FUNCTION resolve_employee_password_token(text, text) OWNER TO anvione_identity_reader;
GRANT EXECUTE ON FUNCTION resolve_employee_password_token(text, text) TO anvione_app, anvione_worker;
