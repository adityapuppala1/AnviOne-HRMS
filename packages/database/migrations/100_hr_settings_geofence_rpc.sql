-- 100_hr_settings_geofence_rpc.sql
-- Adds a strictly scoped SECURITY DEFINER helper so check-in geofencing validation
-- can read configured office coordinates on the server without opening hr_settings SELECT to employees.

CREATE OR REPLACE FUNCTION get_checkin_geo_policy(p_tenant uuid, p_entity uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_tenant IS DISTINCT FROM nullif(current_setting('app.tenant_id', true), '')::uuid
     OR p_entity IS DISTINCT FROM nullif(current_setting('app.entity_id', true), '')::uuid
     OR current_setting('app.attendance_scope', true) NOT IN ('self', 'team', 'entity') THEN
    RAISE EXCEPTION 'Attendance scope required for check-in geolocation policy' USING ERRCODE = '42501';
  END IF;

  RETURN (
    SELECT jsonb_build_object(
      'officeLatitude', s.office_latitude,
      'officeLongitude', s.office_longitude,
      'allowedRadiusMeters', coalesce(s.allowed_radius_meters, 200),
      'maxGpsAccuracyMeters', coalesce(s.max_gps_accuracy_meters, 250),
      'geofencingEnabled', coalesce(s.geofencing_enabled, false),
      'geolocationRequired', coalesce(s.geolocation_required, false)
    )
    FROM public.hr_settings s
    WHERE s.tenant_id = p_tenant AND s.entity_id = p_entity
  );
END $$;

ALTER FUNCTION get_checkin_geo_policy(uuid, uuid) OWNER TO anvione_settings_keeper;
REVOKE ALL ON FUNCTION get_checkin_geo_policy(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_checkin_geo_policy(uuid, uuid) TO anvione_app;
