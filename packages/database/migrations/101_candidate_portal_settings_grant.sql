-- 101_candidate_portal_settings_grant.sql
-- Grants the restricted candidate DB role read-only access to portal maintenance / access flags.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anvione_candidate') THEN
    GRANT EXECUTE ON FUNCTION get_default_portal_access_settings() TO anvione_candidate;
  END IF;
END $$;
