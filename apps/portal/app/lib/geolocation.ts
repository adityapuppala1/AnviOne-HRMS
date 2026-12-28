import type {
  AttendanceGeoInput,
  AttendancePunchLocation,
} from "@anvi/contracts";

export function captureCurrentLocation(
  timeoutMs = 10000,
): Promise<AttendanceGeoInput> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    return Promise.resolve({ permissionStatus: "unavailable" });
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyMeters: Number.isFinite(pos.coords.accuracy)
            ? Math.round(pos.coords.accuracy * 100) / 100
            : null,
          permissionStatus: "granted",
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          resolve({ permissionStatus: "denied" });
        } else if (err.code === err.TIMEOUT) {
          resolve({ permissionStatus: "timeout" });
        } else {
          resolve({ permissionStatus: "unavailable" });
        }
      },
      {
        enableHighAccuracy: true,
        timeout: timeoutMs,
        maximumAge: 0,
      },
    );
  });
}

export function googleMapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat},${lng}`;
}

export function formatPunchCoordinates(
  loc: AttendancePunchLocation | null | undefined,
): string {
  if (!loc) return "Not captured";
  if (
    loc.permissionStatus === "granted" &&
    loc.latitude !== null &&
    loc.longitude !== null
  ) {
    const coords = `${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}`;
    return loc.accuracyMeters !== null
      ? `${coords} (±${Math.round(loc.accuracyMeters)}m)`
      : coords;
  }
  switch (loc.permissionStatus) {
    case "denied":
      return "Location permission denied";
    case "timeout":
      return "Location timed out";
    case "unavailable":
      return "Location unavailable";
    default:
      return "Not captured";
  }
}
