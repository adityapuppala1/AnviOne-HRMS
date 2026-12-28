import type {
  AttendanceCheckInAttemptReason,
  AttendanceGeoInput,
  GeoPermissionStatus,
} from "@anvi/contracts";

const EARTH_RADIUS_METERS = 6_371_000;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Computes the great-circle distance in meters between two WGS84 coordinates
 * using the Haversine formula.
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

export interface GeoPolicySettings {
  officeLatitude: number | null;
  officeLongitude: number | null;
  allowedRadiusMeters: number;
  maxGpsAccuracyMeters: number;
  geofencingEnabled: boolean;
  geolocationRequired: boolean;
}

export interface NormalizedGeoLocation {
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  permissionStatus: GeoPermissionStatus;
}

export interface CheckInGeoEvaluation {
  allowed: boolean;
  location: NormalizedGeoLocation;
  distanceMeters: number | null;
  allowedRadiusMeters: number | null;
  reasonCode: AttendanceCheckInAttemptReason | null;
  reasonMessage: string | null;
}

export function normalizeGeoInput(
  input?: AttendanceGeoInput,
): NormalizedGeoLocation {
  if (!input) {
    return {
      latitude: null,
      longitude: null,
      accuracyMeters: null,
      permissionStatus: "not_requested",
    };
  }
  const hasCoords =
    typeof input.latitude === "number" &&
    Number.isFinite(input.latitude) &&
    typeof input.longitude === "number" &&
    Number.isFinite(input.longitude);

  const status: GeoPermissionStatus =
    input.permissionStatus ?? (hasCoords ? "granted" : "not_requested");

  if (status !== "granted" || !hasCoords) {
    return {
      latitude: null,
      longitude: null,
      accuracyMeters: null,
      permissionStatus:
        status === "granted" && !hasCoords ? "unavailable" : status,
    };
  }

  return {
    latitude: input.latitude!,
    longitude: input.longitude!,
    accuracyMeters:
      typeof input.accuracyMeters === "number" &&
      Number.isFinite(input.accuracyMeters) &&
      input.accuracyMeters >= 0
        ? Math.round(input.accuracyMeters * 100) / 100
        : null,
    permissionStatus: "granted",
  };
}

/**
 * Evaluates geolocation & office geofencing rules for check-in only.
 * Check-out is never blocked by geofencing once an employee is checked in.
 */
export function evaluateCheckInGeolocation(
  input: AttendanceGeoInput | undefined,
  policy: GeoPolicySettings,
  hasApprovedWfh: boolean,
): CheckInGeoEvaluation {
  const location = normalizeGeoInput(input);
  const enforceGeofence = policy.geofencingEnabled && !hasApprovedWfh;
  const requiresLocation = policy.geolocationRequired || enforceGeofence;

  if (location.permissionStatus !== "granted") {
    if (!requiresLocation) {
      return {
        allowed: true,
        location,
        distanceMeters: null,
        allowedRadiusMeters: null,
        reasonCode: null,
        reasonMessage: null,
      };
    }

    const reasonMap: Record<
      Exclude<GeoPermissionStatus, "granted">,
      { code: AttendanceCheckInAttemptReason; message: string }
    > = {
      denied: {
        code: "permission_denied",
        message:
          "Location permission is required to check in. Enable device location access and retry.",
      },
      timeout: {
        code: "location_timeout",
        message:
          "Could not capture your location in time. Enable device location permissions and retry.",
      },
      unavailable: {
        code: "location_unavailable",
        message:
          "Your device location could not be retrieved. Check GPS/location settings and retry.",
      },
      not_requested: {
        code: "permission_denied",
        message:
          "Location permission is required to check in. Enable device location access and retry.",
      },
    };
    const failure =
      reasonMap[
        location.permissionStatus as Exclude<GeoPermissionStatus, "granted">
      ];
    return {
      allowed: false,
      location,
      distanceMeters: null,
      allowedRadiusMeters: enforceGeofence ? policy.allowedRadiusMeters : null,
      reasonCode: failure.code,
      reasonMessage: failure.message,
    };
  }

  // Reasonable GPS accuracy guard when strict geolocation or geofencing is enabled.
  if (
    requiresLocation &&
    location.accuracyMeters !== null &&
    location.accuracyMeters > policy.maxGpsAccuracyMeters
  ) {
    return {
      allowed: false,
      location,
      distanceMeters: null,
      allowedRadiusMeters: enforceGeofence ? policy.allowedRadiusMeters : null,
      reasonCode: "low_accuracy",
      reasonMessage: `Location accuracy (${Math.round(location.accuracyMeters)}m) exceeds the permitted ${policy.maxGpsAccuracyMeters}m limit. Move to an area with clearer GPS signal and retry.`,
    };
  }

  if (!enforceGeofence) {
    return {
      allowed: true,
      location,
      distanceMeters: null,
      allowedRadiusMeters: null,
      reasonCode: null,
      reasonMessage: null,
    };
  }

  if (
    policy.officeLatitude === null ||
    policy.officeLongitude === null ||
    !Number.isFinite(policy.officeLatitude) ||
    !Number.isFinite(policy.officeLongitude)
  ) {
    return {
      allowed: false,
      location,
      distanceMeters: null,
      allowedRadiusMeters: policy.allowedRadiusMeters,
      reasonCode: "not_configured",
      reasonMessage:
        "Office geofencing is enabled, but office coordinates have not been configured by HR yet.",
    };
  }

  const distance = haversineDistanceMeters(
    location.latitude!,
    location.longitude!,
    policy.officeLatitude,
    policy.officeLongitude,
  );
  const roundedDistance = Math.round(distance);

  if (distance > policy.allowedRadiusMeters) {
    return {
      allowed: false,
      location,
      distanceMeters: roundedDistance,
      allowedRadiusMeters: policy.allowedRadiusMeters,
      reasonCode: "outside_radius",
      reasonMessage: `You are outside the permitted office attendance radius. Please move closer to the office to check in. (Distance: ${roundedDistance}m, permitted radius: ${policy.allowedRadiusMeters}m)`,
    };
  }

  return {
    allowed: true,
    location,
    distanceMeters: roundedDistance,
    allowedRadiusMeters: policy.allowedRadiusMeters,
    reasonCode: null,
    reasonMessage: null,
  };
}
