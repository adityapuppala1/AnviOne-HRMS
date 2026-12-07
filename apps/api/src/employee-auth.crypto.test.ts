import { describe, it, expect } from "vitest";
import {
  generateTemporaryPassword,
  hashPassword,
  verifyPassword,
  generatePasswordToken,
  hashPasswordToken,
} from "./employee-auth.crypto";

describe("employee-auth.crypto", () => {
  it("generates a random temporary password meeting complexity requirements", () => {
    const pw1 = generateTemporaryPassword();
    const pw2 = generateTemporaryPassword();
    expect(pw1).toHaveLength(14);
    expect(pw2).toHaveLength(14);
    expect(pw1).not.toBe(pw2);
    expect(/[A-Z]/.test(pw1)).toBe(true);
    expect(/[a-z]/.test(pw1)).toBe(true);
    expect(/[0-9]/.test(pw1)).toBe(true);
    expect(/[!@#$%^&*]/.test(pw1)).toBe(true);
  });

  it("hashes and correctly verifies passwords", () => {
    const password = "Temporary@Password123!";
    const { hash, salt } = hashPassword(password);
    expect(verifyPassword(password, salt, hash)).toBe(true);
    expect(verifyPassword("WrongPassword123!", salt, hash)).toBe(false);
    expect(verifyPassword(password, salt, "abcdef")).toBe(false);
  });

  it("generates unique URL-safe password tokens and deterministic SHA-256 hashes", () => {
    const t1 = generatePasswordToken();
    const t2 = generatePasswordToken();
    expect(t1.length).toBeGreaterThanOrEqual(40);
    expect(t1).not.toBe(t2);
    expect(/^[A-Za-z0-9_-]+$/.test(t1)).toBe(true);

    const h1 = hashPasswordToken(t1);
    expect(h1).toHaveLength(64);
    expect(hashPasswordToken(t1)).toBe(h1);
    expect(hashPasswordToken(t2)).not.toBe(h1);
  });
});
