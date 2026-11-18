import {
  randomBytes,
  randomInt,
  scryptSync,
  createHash,
  timingSafeEqual,
} from "node:crypto";

const PASSWORD_CHARS_UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const PASSWORD_CHARS_LOWER = "abcdefghijkmnopqrstuvwxyz";
const PASSWORD_CHARS_DIGITS = "23456789";
const PASSWORD_CHARS_SPECIAL = "!@#$%^&*";
const ALL_PASSWORD_CHARS =
  PASSWORD_CHARS_UPPER +
  PASSWORD_CHARS_LOWER +
  PASSWORD_CHARS_DIGITS +
  PASSWORD_CHARS_SPECIAL;

/**
 * Generate a strong, unambiguous 14-character temporary password
 * Guaranteed to have at least one uppercase, lowercase, digit, and symbol.
 */
export function generateTemporaryPassword(length = 14): string {
  const chars: string[] = [
    PASSWORD_CHARS_UPPER[randomInt(0, PASSWORD_CHARS_UPPER.length)]!,
    PASSWORD_CHARS_LOWER[randomInt(0, PASSWORD_CHARS_LOWER.length)]!,
    PASSWORD_CHARS_DIGITS[randomInt(0, PASSWORD_CHARS_DIGITS.length)]!,
    PASSWORD_CHARS_SPECIAL[randomInt(0, PASSWORD_CHARS_SPECIAL.length)]!,
  ];
  while (chars.length < length) {
    chars.push(ALL_PASSWORD_CHARS[randomInt(0, ALL_PASSWORD_CHARS.length)]!);
  }
  // Fisher-Yates shuffle
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    const temp = chars[i]!;
    chars[i] = chars[j]!;
    chars[j] = temp;
  }
  return chars.join("");
}

/**
 * Securely hashes a password using Scrypt with a 16-byte random salt.
 */
export function hashPassword(
  password: string,
  existingSalt?: string,
): { hash: string; salt: string } {
  const salt = existingSalt ?? randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64);
  return { hash: derived.toString("hex"), salt };
}

/**
 * Validates a password against its hash and salt using constant-time comparison.
 */
export function verifyPassword(
  password: string,
  salt: string,
  expectedHash: string,
): boolean {
  try {
    const derived = scryptSync(password, salt, 64);
    const expectedBuf = Buffer.from(expectedHash, "hex");
    if (derived.length !== expectedBuf.length) return false;
    return timingSafeEqual(derived, expectedBuf);
  } catch {
    return false;
  }
}

/**
 * Generates a cryptographically secure 32-byte URL-safe token for
 * initial password setup or password reset links.
 */
export function generatePasswordToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Hashes a URL token using SHA-256 so raw tokens are never stored in the database.
 */
export function hashPasswordToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
