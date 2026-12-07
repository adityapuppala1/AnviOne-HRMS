-- Migration 111 (originally 087): Profile Seeding on Activation and Manager Resolution
-- 1. Update guard_employee_profile to allow initial seeding of verified contact values
--    by anvione_profile_writer.
-- 2. Provide seed_employee_profile() owned by anvione_profile_writer for atomic activation seeding.
-- 3. Provide resolve_employee_manager() owned by anvione_identity_reader for safe manager lookup without exposing peer directory rows.

CREATE OR REPLACE FUNCTION guard_employee_profile() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF current_user<>'anvione_profile_writer' THEN
    RAISE EXCEPTION 'The profile changes only through an approved request' USING ERRCODE='PF005';
  END IF;
  IF TG_OP='INSERT' THEN
    NEW.version := 1;
  ELSIF NEW.version<>OLD.version+1 OR NEW.tenant_id<>OLD.tenant_id OR NEW.entity_id<>OLD.entity_id
    OR NEW.employee_id<>OLD.employee_id THEN
    RAISE EXCEPTION 'A profile changes one version at a time' USING ERRCODE='PF004';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION seed_employee_profile(
  p_employee_id uuid,
  p_personal_phone text,
  p_personal_email text,
  p_emergency_name text,
  p_emergency_phone text,
  p_emergency_relationship text,
  p_address_line1 text,
  p_address_line2 text,
  p_city text,
  p_postal_code text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
  t uuid := nullif(current_setting('app.tenant_id',true),'')::uuid;
  e uuid := nullif(current_setting('app.entity_id',true),'')::uuid;
BEGIN
  IF t IS NULL OR e IS NULL OR current_setting('app.onboarding_scope',true)<>'write' THEN
    RAISE EXCEPTION 'Only HR activation can seed employee profiles' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('profile:'||p_employee_id::text,0));
  INSERT INTO public.employee_profile(
    tenant_id, entity_id, employee_id,
    personal_phone, personal_email,
    emergency_name, emergency_phone, emergency_relationship,
    address_line1, address_line2, address_city, address_postal_code,
    version, updated_by_label
  ) VALUES (
    t, e, p_employee_id,
    p_personal_phone, p_personal_email,
    p_emergency_name, p_emergency_phone, p_emergency_relationship,
    p_address_line1, p_address_line2, p_city, p_postal_code,
    1, 'Onboarding'
  )
  ON CONFLICT (tenant_id, entity_id, employee_id) DO UPDATE SET
    personal_phone = coalesce(excluded.personal_phone, employee_profile.personal_phone),
    personal_email = coalesce(excluded.personal_email, employee_profile.personal_email),
    emergency_name = coalesce(excluded.emergency_name, employee_profile.emergency_name),
    emergency_phone = coalesce(excluded.emergency_phone, employee_profile.emergency_phone),
    emergency_relationship = coalesce(excluded.emergency_relationship, employee_profile.emergency_relationship),
    address_line1 = coalesce(excluded.address_line1, employee_profile.address_line1),
    address_line2 = coalesce(excluded.address_line2, employee_profile.address_line2),
    address_city = coalesce(excluded.address_city, employee_profile.address_city),
    address_postal_code = coalesce(excluded.address_postal_code, employee_profile.address_postal_code),
    version = employee_profile.version + 1,
    updated_at = now(),
    updated_by_label = 'Onboarding';
END $$;

ALTER FUNCTION seed_employee_profile(uuid,text,text,text,text,text,text,text,text,text) OWNER TO anvione_profile_writer;
REVOKE ALL ON FUNCTION seed_employee_profile(uuid,text,text,text,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION seed_employee_profile(uuid,text,text,text,text,text,text,text,text,text) TO anvione_app;

CREATE OR REPLACE FUNCTION resolve_employee_manager(p_employee_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT jsonb_build_object(
    'id', m.id,
    'code', m.code,
    'name', p.name,
    'title', m.title,
    'email', m.email,
    'initials', p.initials
  )
  FROM public.employee e
  JOIN public.employee m ON m.id = e.manager_id AND m.tenant_id = e.tenant_id AND m.entity_id = e.entity_id
  JOIN public.person p ON p.id = m.person_id AND p.tenant_id = m.tenant_id
  WHERE e.id = p_employee_id
    AND e.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND e.entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
    AND (
      e.id = nullif(current_setting('app.employee_id', true), '')::uuid
      OR current_setting('app.directory_scope', true) IN ('entity', 'team')
      OR coalesce(current_setting('app.hr_scope', true), 'none') IN ('read', 'write')
    );
$$;

ALTER FUNCTION resolve_employee_manager(uuid) OWNER TO anvione_identity_reader;
REVOKE ALL ON FUNCTION resolve_employee_manager(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_employee_manager(uuid) TO anvione_app;
