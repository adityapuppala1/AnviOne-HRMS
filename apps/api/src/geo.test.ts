import { describe, expect, it } from "vitest";
import {
  evaluateCheckInGeolocation,
  haversineDistanceMeters,
  normalizeGeoInput,
  type GeoPolicySettings,
} from "./geo";

const BASE_POLICY: GeoPolicySettings = {
  officeLatitude: 12.971599,
  officeLongitude: 77.594566,
  allowedRadiusMeters: 200,
  maxGpsAccuracyMeters: 250,
  geofencingEnabled: false,
  geolocationRequired: false,
};

describe("geo utilities", () => {
  it("computes accurate Haversine distances", () => {
    expect(
      haversineDistanceMeters(12.971599, 77.594566, 12.971599, 77.594566),
    ).toBe(0);

    // ~111m per 0.001 degree latitude
    const meters = haversineDistanceMeters(
      12.971599,
      77.594566,
      12.972599,
      77.594566,
    );
    expect(meters).toBeGreaterThan(105);
    expect(meters).toBeLessThan(118);
  });

  it("strips coordinates when permission is denied or timed out", () => {
    expect(
      normalizeGeoInput({
        latitude: 12.97,
        longitude: 77.59,
        accuracyMeters: 15,
        permissionStatus: "denied",
      }),
    ).toEqual({
      latitude: null,
      longitude: null,
      accuracyMeters: null,
      permissionStatus: "denied",
    });

    expect(normalizeGeoInput({ permissionStatus: "timeout" })).toEqual({
      latitude: null,
      longitude: null,
      accuracyMeters: null,
      permissionStatus: "timeout",
    });
  });

  it("allows check-in without location when geolocation and geofencing are disabled", () => {
    const res = evaluateCheckInGeolocation(
      { permissionStatus: "denied" },
      BASE_POLICY,
      false,
    );
    expect(res.allowed).toBe(true);
    expect(res.location.permissionStatus).toBe("denied");
  });

  it("blocks check-in when geolocation is mandatory and permission is denied", () => {
    const res = evaluateCheckInGeolocation(
      { permissionStatus: "denied" },
      { ...BASE_POLICY, geolocationRequired: true },
      false,
    );
    expect(res.allowed).toBe(false);
    expect(res.reasonCode).toBe("permission_denied");
  });

  it("blocks check-in outside office radius when geofencing is enabled", () => {
    // ~555m north of office
    const res = evaluateCheckInGeolocation(
      {
        latitude: 12.976599,
        longitude: 77.594566,
        accuracyMeters: 20,
        permissionStatus: "granted",
      },
      { ...BASE_POLICY, geofencingEnabled: true },
      false,
    );
    expect(res.allowed).toBe(false);
    expect(res.reasonCode).toBe("outside_radius");
    expect(res.distanceMeters).toBeGreaterThan(200);
    expect(res.reasonMessage).toContain(
      "You are outside the permitted office attendance radius",
    );
  });

  it("allows check-in inside office radius when geofencing is enabled", () => {
    // ~111m north of office (< 200m)
    const res = evaluateCheckInGeolocation(
      {
        latitude: 12.972599,
        longitude: 77.594566,
        accuracyMeters: 18,
        permissionStatus: "granted",
      },
      { ...BASE_POLICY, geofencingEnabled: true },
      false,
    );
    expect(res.allowed).toBe(true);
    expect(res.distanceMeters).toBeLessThan(200);
  });

  it("rejects check-in when GPS accuracy exceeds max threshold under geofencing", () => {
    const res = evaluateCheckInGeolocation(
      {
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 1200,
        permissionStatus: "granted",
      },
      { ...BASE_POLICY, geofencingEnabled: true, maxGpsAccuracyMeters: 250 },
      false,
    );
    expect(res.allowed).toBe(false);
    expect(res.reasonCode).toBe("low_accuracy");
  });

  it("bypasses office radius check on approved WFH day while capturing coordinates", () => {
    const res = evaluateCheckInGeolocation(
      {
        latitude: 19.076,
        longitude: 72.8777,
        accuracyMeters: 25,
        permissionStatus: "granted",
      },
      { ...BASE_POLICY, geofencingEnabled: true },
      true,
    );
    expect(res.allowed).toBe(true);
    expect(res.location.latitude).toBe(19.076);
    expect(res.location.longitude).toBe(72.8777);
  });
});
