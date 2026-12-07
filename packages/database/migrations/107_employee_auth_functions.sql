-- Migration 107 (originally 083): Security Definer helper for employee login authentication

GRANT SELECT ON public.employee_auth_credential TO anvione_identity_reader;
GRANT SELECT ON public.employee_auth_otp TO anvione_identity_reader;
GRANT SELECT ON public.employee_delivery_preview TO anvione_identity_reader;

CREATE POLICY employee_auth_credential_reader ON public.employee_auth_credential
  FOR SELECT TO anvione_identity_reader
  USING (true);

CREATE POLICY employee_auth_otp_reader ON public.employee_auth_otp
  FOR SELECT TO anvione_identity_reader
  USING (true);

CREATE POLICY employee_delivery_preview_reader ON public.employee_delivery_preview
  FOR SELECT TO anvione_identity_reader
  USING (true);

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
