-- Migration 106 (originally 082): Employee Login with Temporary Password and OTP Authentication

-- 1. Employee Auth Credential Table
CREATE TABLE IF NOT EXISTS public.employee_auth_credential (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  login_email text NOT NULL,
  temp_password_hash text,
  temp_password_salt text,
  temp_password_expires_at timestamptz,
  first_login_completed_at timestamptz,
  status text NOT NULL DEFAULT 'first_login_pending'
    CHECK (status IN ('first_login_pending', 'active', 'disabled')),
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT employee_auth_credential_emp_fk
    FOREIGN KEY (tenant_id, entity_id, employee_id)
    REFERENCES public.employee(tenant_id, entity_id, id) ON DELETE CASCADE,
  CONSTRAINT employee_auth_credential_emp_unique
    UNIQUE (tenant_id, entity_id, employee_id),
  CONSTRAINT employee_auth_credential_email_unique
    UNIQUE (tenant_id, login_email)
);

CREATE INDEX IF NOT EXISTS employee_auth_credential_email_idx
  ON public.employee_auth_credential(tenant_id, lower(login_email));

-- 2. Employee Auth OTP Table
CREATE TABLE IF NOT EXISTS public.employee_auth_otp (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  otp_hash text NOT NULL,
  otp_salt text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT employee_auth_otp_emp_fk
    FOREIGN KEY (tenant_id, entity_id, employee_id)
    REFERENCES public.employee(tenant_id, entity_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS employee_auth_otp_lookup_idx
  ON public.employee_auth_otp(employee_id, created_at DESC);

-- 3. Employee Delivery Preview Table (for local preview & delivery tray)
CREATE TABLE IF NOT EXISTS public.employee_delivery_preview (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('first_login_credential', 'login_otp', 'credential_rotated')),
  ciphertext text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT employee_delivery_preview_emp_fk
    FOREIGN KEY (tenant_id, entity_id, employee_id)
    REFERENCES public.employee(tenant_id, entity_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS employee_delivery_preview_emp_idx
  ON public.employee_delivery_preview(employee_id, created_at DESC);

-- 4. Enable Row Level Security
ALTER TABLE public.employee_auth_credential ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_auth_credential FORCE ROW LEVEL SECURITY;

ALTER TABLE public.employee_auth_otp ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_auth_otp FORCE ROW LEVEL SECURITY;

ALTER TABLE public.employee_delivery_preview ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_delivery_preview FORCE ROW LEVEL SECURITY;

-- 5. RLS Policies for anvione_app
CREATE POLICY employee_auth_credential_app_all ON public.employee_auth_credential
  FOR ALL TO anvione_app
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    OR nullif(current_setting('app.tenant_id', true), '') IS NULL
  )
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    OR nullif(current_setting('app.tenant_id', true), '') IS NULL
  );

CREATE POLICY employee_auth_otp_app_all ON public.employee_auth_otp
  FOR ALL TO anvione_app
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    OR nullif(current_setting('app.tenant_id', true), '') IS NULL
  )
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    OR nullif(current_setting('app.tenant_id', true), '') IS NULL
  );

CREATE POLICY employee_delivery_preview_app_all ON public.employee_delivery_preview
  FOR ALL TO anvione_app
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    OR nullif(current_setting('app.tenant_id', true), '') IS NULL
  )
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    OR nullif(current_setting('app.tenant_id', true), '') IS NULL
  );

-- 6. Grant Permissions to anvione_app, anvione_worker, anvione_migrator
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employee_auth_credential TO anvione_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employee_auth_otp TO anvione_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employee_delivery_preview TO anvione_app;

GRANT SELECT, DELETE ON public.employee_auth_otp TO anvione_worker;
GRANT SELECT, DELETE ON public.employee_delivery_preview TO anvione_worker;
