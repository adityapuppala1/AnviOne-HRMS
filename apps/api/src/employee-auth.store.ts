import {
  Injectable,
  Inject,
  UnauthorizedException,
  ConflictException,
  NotFoundException,
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Pool, PoolClient } from "pg";
import type { Principal } from "@anvi/authz";
import {
  type Role,
  type EmployeePasswordLoginResult,
  type EmployeeResetTokenValidate,
  type EmployeeCredentialRotateResult,
} from "@anvi/contracts";
import { audit, scoped } from "@anvi/database";
import { PlatformStore } from "./platform.store";
import { readDefaultPortalAccess } from "./settings.store";
import { MailService } from "./mail.service";
import {
  buildEmployeeWelcomeEmail,
  buildPasswordResetEmail,
} from "./mail.templates";
import { setSessionCookie } from "./auth";
import { previewKey, seal, unseal } from "./onboarding.crypto";
import {
  generateTemporaryPassword,
  hashPassword,
  verifyPassword,
  generatePasswordToken,
  hashPasswordToken,
} from "./employee-auth.crypto";
import type { Response } from "express";

export interface ResolvedEmployeeAuth {
  credentialId: string;
  tenantId: string;
  entityId: string;
  employeeId: string;
  loginEmail: string;
  tempPasswordHash: string | null;
  tempPasswordSalt: string | null;
  tempPasswordExpiresAt: string | null;
  passwordHash: string | null;
  passwordSalt: string | null;
  passwordUpdatedAt: string | null;
  firstLoginCompletedAt: string | null;
  status: "first_login_pending" | "active" | "disabled";
  failedAttempts: number;
  lockedUntil: string | null;
  empStatus: string;
  joinedOn: string;
  employeeCode: string;
  personName: string;
  actorId: string | null;
  issuer: string | null;
  subject: string | null;
  roles: string[] | null;
}

interface ResolvedPasswordToken {
  tokenId: string;
  purpose: "initial_setup" | "password_reset";
  expiresAt: string;
  consumedAt: string | null;
  credentialId: string;
  tenantId: string;
  entityId: string;
  employeeId: string;
  loginEmail: string;
  tempPasswordHash: string | null;
  tempPasswordSalt: string | null;
  passwordHash: string | null;
  passwordSalt: string | null;
  status: "first_login_pending" | "active" | "disabled";
  empStatus: string;
  employeeCode: string;
  personName: string;
  actorId: string | null;
  roles: string[] | null;
}

const RESET_TTL_MINUTES = 15;
const SETUP_TTL_MINUTES = 15;

@Injectable()
export class EmployeeAuthStore {
  private readonly mail: MailService;

  constructor(
    @Inject(PlatformStore) private readonly platform: PlatformStore,
    @Inject(MailService) mail?: MailService,
  ) {
    this.mail = mail ?? new MailService(platform.config);
  }

  get pool(): Pool {
    return this.platform.pool;
  }

  private async resolveAuth(
    email: string,
  ): Promise<ResolvedEmployeeAuth | null> {
    const cleanEmail = email.trim().toLowerCase();
    const { rows } = await this.pool.query<{
      info: ResolvedEmployeeAuth | null;
    }>("SELECT resolve_employee_auth_by_email($1) AS info", [cleanEmail]);
    return rows[0]?.info ?? null;
  }

  private async resolveToken(
    rawToken: string,
    purpose: "initial_setup" | "password_reset",
  ): Promise<ResolvedPasswordToken | null> {
    const tokenHash = hashPasswordToken(rawToken);
    const { rows } = await this.pool.query<{
      info: ResolvedPasswordToken | null;
    }>("SELECT resolve_employee_password_token($1, $2) AS info", [
      tokenHash,
      purpose,
    ]);
    return rows[0]?.info ?? null;
  }

  private buildActor(record: {
    actorId: string;
    employeeId: string;
    tenantId: string;
    entityId: string;
    roles: string[] | null;
    personName: string;
  }): Principal {
    const roles = (
      record.roles && record.roles.length > 0 ? record.roles : ["employee"]
    ) as Role[];
    return {
      actorId: record.actorId,
      employeeId: record.employeeId,
      tenantId: record.tenantId,
      entityId: record.entityId,
      role: roles[0] ?? "employee",
      roles,
      name: record.personName,
    };
  }

  private async recordFailedAttempt(
    credentialId: string,
    currentAttempts: number,
  ) {
    const nextAttempts = currentAttempts + 1;
    const lockSql =
      nextAttempts >= 5 ? ", locked_until = now() + interval '15 minutes'" : "";
    await this.pool.query(
      `UPDATE employee_auth_credential
       SET failed_attempts = $2 ${lockSql}, updated_at = now()
       WHERE id = $1`,
      [credentialId, nextAttempts],
    );
  }

  /**
   * Look up an employee's authentication mode (first_login vs password)
   */
  async getStatus(
    email: string,
  ): Promise<{ mode: "first_login" | "password" | "unknown"; email: string }> {
    const cleanEmail = email.trim().toLowerCase();
    const record = await this.resolveAuth(cleanEmail);
    if (!record) {
      return { mode: "unknown", email: cleanEmail };
    }
    if (record.status === "first_login_pending") {
      return { mode: "first_login", email: cleanEmail };
    }
    if (record.status === "active") {
      return { mode: "password", email: cleanEmail };
    }
    return { mode: "unknown", email: cleanEmail };
  }

  /**
   * Employee email + password sign-in.
   * - If first login (HR-issued temporary password), validates temp password and returns
   *   a short-lived setupToken requiring the employee to choose a new password.
   * - If active, validates permanent password and creates the session cookie.
   */
  async login(
    email: string,
    password: string,
    requestId: string,
    res: Response,
    oldToken?: string,
  ): Promise<EmployeePasswordLoginResult> {
    const cleanEmail = email.trim().toLowerCase();
    const record = await this.resolveAuth(cleanEmail);
    if (!record) {
      throw new UnauthorizedException("Invalid email or password.");
    }

    if (
      record.status === "disabled" ||
      !["active", "notice"].includes(record.empStatus)
    ) {
      throw new UnauthorizedException(
        "This employee account is inactive or disabled. Contact HR.",
      );
    }

    if (record.lockedUntil && new Date(record.lockedUntil) > new Date()) {
      throw new UnauthorizedException(
        "Account is temporarily locked due to failed attempts. Try again later.",
      );
    }

    if (record.status === "first_login_pending") {
      if (
        !record.tempPasswordHash ||
        !record.tempPasswordSalt ||
        !record.tempPasswordExpiresAt ||
        new Date(record.tempPasswordExpiresAt) <= new Date()
      ) {
        throw new UnauthorizedException(
          "Your temporary password has expired. Contact HR for a fresh credential.",
        );
      }

      const matches = verifyPassword(
        password,
        record.tempPasswordSalt,
        record.tempPasswordHash,
      );
      if (!matches) {
        await this.recordFailedAttempt(
          record.credentialId,
          record.failedAttempts,
        );
        throw new UnauthorizedException("Invalid email or password.");
      }

      // Reset lockout counters and issue a single-use 15-minute initial setup token
      await this.pool.query(
        `UPDATE employee_auth_credential
         SET failed_attempts = 0, locked_until = NULL, updated_at = now()
         WHERE id = $1`,
        [record.credentialId],
      );

      await this.pool.query(
        `UPDATE employee_password_token
         SET consumed_at = now()
         WHERE employee_id = $1 AND purpose = 'initial_setup' AND consumed_at IS NULL`,
        [record.employeeId],
      );

      const setupToken = generatePasswordToken();
      const setupTokenHash = hashPasswordToken(setupToken);
      const expiresAt = new Date(
        Date.now() + SETUP_TTL_MINUTES * 60 * 1000,
      ).toISOString();

      await this.pool.query(
        `INSERT INTO employee_password_token(
           tenant_id, entity_id, employee_id, purpose, token_hash, expires_at
         ) VALUES ($1, $2, $3, 'initial_setup', $4, now() + interval '15 minutes')`,
        [record.tenantId, record.entityId, record.employeeId, setupTokenHash],
      );

      return {
        status: "password_change_required",
        setupToken,
        expiresAt,
        employeeCode: record.employeeCode,
        name: record.personName,
        email: record.loginEmail,
      };
    }

    // Active employee: verify permanent password
    if (!record.passwordHash || !record.passwordSalt) {
      throw new UnauthorizedException(
        "Password setup is incomplete. Use Forgot Password or contact HR.",
      );
    }

    const matches = verifyPassword(
      password,
      record.passwordSalt,
      record.passwordHash,
    );
    if (!matches) {
      await this.recordFailedAttempt(
        record.credentialId,
        record.failedAttempts,
      );
      throw new UnauthorizedException("Invalid email or password.");
    }

    if (!record.actorId) {
      throw new UnauthorizedException(
        "Identity binding for employee is not configured. Contact HR.",
      );
    }

    await this.pool.query(
      `UPDATE employee_auth_credential
       SET failed_attempts = 0, locked_until = NULL, updated_at = now()
       WHERE id = $1`,
      [record.credentialId],
    );

    const actor = this.buildActor({
      actorId: record.actorId,
      employeeId: record.employeeId,
      tenantId: record.tenantId,
      entityId: record.entityId,
      roles: record.roles,
      personName: record.personName,
    });
    const access = await readDefaultPortalAccess(this.pool);
    const isAdmin =
      actor.roles.includes("hr_admin") ||
      actor.roles.includes("platform_admin");
    if (!isAdmin && access.maintenanceMode) {
      throw new ServiceUnavailableException(access.maintenanceMessage);
    }
    if (!isAdmin && !access.employeePortalEnabled) {
      throw new ServiceUnavailableException(
        "Employee portal access is currently disabled by HR settings.",
      );
    }

    const session = await this.platform.createSession(
      actor,
      requestId,
      oldToken,
      "employee.password_login",
    );
    setSessionCookie(this.platform, res, session);

    return {
      status: "signed_in",
      signedIn: true,
      employeeCode: record.employeeCode,
      name: record.personName,
    };
  }

  /**
   * Complete first-time login by setting a new personal password (replacing the HR temporary password).
   */
  async setInitialPassword(
    setupToken: string,
    newPassword: string,
    requestId: string,
    res: Response,
    oldToken?: string,
  ): Promise<{ signedIn: true; employeeCode: string; name: string }> {
    const record = await this.resolveToken(setupToken, "initial_setup");
    if (
      !record ||
      record.consumedAt !== null ||
      new Date(record.expiresAt) <= new Date()
    ) {
      throw new UnauthorizedException(
        "Your password setup session has expired. Please sign in again with your temporary password.",
      );
    }

    if (
      record.status !== "first_login_pending" ||
      !["active", "notice"].includes(record.empStatus)
    ) {
      throw new UnauthorizedException(
        "This account is not eligible for initial password setup.",
      );
    }

    if (
      record.tempPasswordHash &&
      record.tempPasswordSalt &&
      verifyPassword(
        newPassword,
        record.tempPasswordSalt,
        record.tempPasswordHash,
      )
    ) {
      throw new BadRequestException(
        "Your new password must be different from the temporary password provided by HR.",
      );
    }

    if (!record.actorId) {
      throw new UnauthorizedException(
        "Identity binding for employee is not configured. Contact HR.",
      );
    }

    const { hash: pwHash, salt: pwSalt } = hashPassword(newPassword);
    const actor = this.buildActor({
      actorId: record.actorId,
      employeeId: record.employeeId,
      tenantId: record.tenantId,
      entityId: record.entityId,
      roles: record.roles,
      personName: record.personName,
    });
    const access = await readDefaultPortalAccess(this.pool);
    const isAdmin =
      actor.roles.includes("hr_admin") ||
      actor.roles.includes("platform_admin");
    if (!isAdmin && access.maintenanceMode) {
      throw new ServiceUnavailableException(access.maintenanceMessage);
    }
    if (!isAdmin && !access.employeePortalEnabled) {
      throw new ServiceUnavailableException(
        "Employee portal access is currently disabled by HR settings.",
      );
    }

    await scoped(this.platform.pool, actor, async (client) => {
      await client.query(
        `UPDATE employee_auth_credential
         SET password_hash = $2,
             password_salt = $3,
             password_updated_at = now(),
             temp_password_hash = NULL,
             temp_password_salt = NULL,
             temp_password_expires_at = NULL,
             first_login_completed_at = now(),
             status = 'active',
             failed_attempts = 0,
             locked_until = NULL,
             updated_at = now()
         WHERE id = $1`,
        [record.credentialId, pwHash, pwSalt],
      );

      await client.query(
        `UPDATE employee_password_token
         SET consumed_at = now()
         WHERE employee_id = $1 AND consumed_at IS NULL`,
        [record.employeeId],
      );

      await audit(
        client,
        actor,
        "employee.initial_password_set",
        record.employeeId,
        requestId,
      );
    });

    const session = await this.platform.createSession(
      actor,
      requestId,
      oldToken,
      "employee.first_login",
    );
    setSessionCookie(this.platform, res, session);

    return {
      signedIn: true,
      employeeCode: record.employeeCode,
      name: record.personName,
    };
  }

  /**
   * Request a tokenized password reset URL valid for 15 minutes max.
   */
  async forgotPassword(
    email: string,
    requestId: string,
  ): Promise<{ success: true; message: string }> {
    const genericResponse = {
      success: true as const,
      message:
        "If an active employee account exists for this email, a password reset link has been sent.",
    };

    const cleanEmail = email.trim().toLowerCase();
    const record = await this.resolveAuth(cleanEmail);
    if (
      !record ||
      record.status === "disabled" ||
      !["active", "notice"].includes(record.empStatus)
    ) {
      return genericResponse;
    }

    // 60-second resend cooldown
    const recent = await this.pool.query(
      `SELECT id FROM employee_password_token
       WHERE employee_id = $1
         AND purpose = 'password_reset'
         AND created_at > now() - interval '60 seconds'`,
      [record.employeeId],
    );
    if (recent.rowCount && recent.rowCount > 0) {
      throw new ConflictException(
        "Please wait 60 seconds before requesting another password reset link.",
      );
    }

    // Invalidate any previous unused reset tokens for this employee
    await this.pool.query(
      `UPDATE employee_password_token
       SET consumed_at = now()
       WHERE employee_id = $1 AND purpose = 'password_reset' AND consumed_at IS NULL`,
      [record.employeeId],
    );

    const rawToken = generatePasswordToken();
    const tokenHash = hashPasswordToken(rawToken);
    const expiresAt = new Date(
      Date.now() + RESET_TTL_MINUTES * 60 * 1000,
    ).toISOString();

    await this.pool.query(
      `INSERT INTO employee_password_token(
         tenant_id, entity_id, employee_id, purpose, token_hash, expires_at
       ) VALUES ($1, $2, $3, 'password_reset', $4, now() + interval '15 minutes')`,
      [record.tenantId, record.entityId, record.employeeId, tokenHash],
    );

    const resetUrl = `${this.platform.config.APP_ORIGIN}/reset-password?token=${rawToken}`;

    if (
      this.mail.mode === "preview" &&
      this.platform.config.ONBOARDING_PREVIEW_KEY
    ) {
      try {
        const key = previewKey(this.platform.config);
        const payload = {
          employeeName: record.personName,
          employeeCode: record.employeeCode,
          officialEmail: cleanEmail,
          resetUrl,
          expiresAt,
          securityNotice:
            "This password reset link expires in 15 minutes and can only be used once.",
        };
        await this.pool.query(
          `INSERT INTO employee_delivery_preview(
             tenant_id, entity_id, employee_id, kind, ciphertext, expires_at
           ) VALUES ($1, $2, $3, 'password_reset', $4, now() + interval '15 minutes')`,
          [
            record.tenantId,
            record.entityId,
            record.employeeId,
            seal(key, payload),
          ],
        );
      } catch {
        /* local preview optional */
      }
    }

    const rendered = buildPasswordResetEmail({
      employeeName: record.personName,
      resetUrl,
      expiresMinutes: RESET_TTL_MINUTES,
    });
    const delivery = await this.mail.sendMail({
      to: cleanEmail,
      ...rendered,
      category: "employee_password_reset",
      correlationId: requestId,
    });

    if (!delivery.delivered) {
      // Invalidate the unsent token so it does not remain active un-delivered.
      await this.pool.query(
        `UPDATE employee_password_token
         SET consumed_at = now()
         WHERE token_hash = $1 AND consumed_at IS NULL`,
        [tokenHash],
      );
    }

    if (record.actorId) {
      const actor = this.buildActor({
        actorId: record.actorId,
        employeeId: record.employeeId,
        tenantId: record.tenantId,
        entityId: record.entityId,
        roles: record.roles,
        personName: record.personName,
      });
      await scoped(this.platform.pool, actor, async (client) => {
        await audit(
          client,
          actor,
          delivery.delivered
            ? "employee.password_reset_requested"
            : "employee.password_reset_email_failed",
          record.employeeId,
          requestId,
          delivery.delivered
            ? undefined
            : { details: { errorCode: delivery.errorCode } },
        );
      });
    }

    return genericResponse;
  }

  /**
   * Check whether a tokenized reset password URL is valid and unexpired.
   */
  async validateResetToken(token: string): Promise<EmployeeResetTokenValidate> {
    if (!token || token.length < 16) {
      return {
        valid: false,
        reason: "This password reset link is invalid.",
      };
    }

    const record = await this.resolveToken(token, "password_reset");
    if (!record) {
      return {
        valid: false,
        reason: "This password reset link is invalid.",
      };
    }

    if (record.consumedAt !== null) {
      return {
        valid: false,
        reason: "This password reset link has already been used.",
      };
    }

    if (new Date(record.expiresAt) <= new Date()) {
      return {
        valid: false,
        reason:
          "This password reset link has expired (15-minute limit). Request a new one.",
      };
    }

    if (
      record.status === "disabled" ||
      !["active", "notice"].includes(record.empStatus)
    ) {
      return {
        valid: false,
        reason: "This employee account is inactive. Contact HR.",
      };
    }

    return {
      valid: true,
      email: record.loginEmail,
      expiresAt: record.expiresAt,
    };
  }

  /**
   * Complete password reset using the tokenized URL, replacing the old password
   * and invalidating the token and prior sessions.
   */
  async resetPassword(
    token: string,
    newPassword: string,
    requestId: string,
  ): Promise<{ reset: true; message: string }> {
    const record = await this.resolveToken(token, "password_reset");
    if (
      !record ||
      record.consumedAt !== null ||
      new Date(record.expiresAt) <= new Date()
    ) {
      throw new UnauthorizedException(
        "This password reset link is invalid or has expired. Please request a new one.",
      );
    }

    if (
      record.status === "disabled" ||
      !["active", "notice"].includes(record.empStatus)
    ) {
      throw new UnauthorizedException(
        "This employee account is inactive or disabled. Contact HR.",
      );
    }

    if (
      record.passwordHash &&
      record.passwordSalt &&
      verifyPassword(newPassword, record.passwordSalt, record.passwordHash)
    ) {
      throw new BadRequestException(
        "Please choose a new password different from your current password.",
      );
    }

    const { hash: pwHash, salt: pwSalt } = hashPassword(newPassword);

    if (record.actorId) {
      const actor = this.buildActor({
        actorId: record.actorId,
        employeeId: record.employeeId,
        tenantId: record.tenantId,
        entityId: record.entityId,
        roles: record.roles,
        personName: record.personName,
      });

      await scoped(this.platform.pool, actor, async (client) => {
        await client.query(
          `UPDATE employee_auth_credential
           SET password_hash = $2,
               password_salt = $3,
               password_updated_at = now(),
               temp_password_hash = NULL,
               temp_password_salt = NULL,
               temp_password_expires_at = NULL,
               first_login_completed_at = COALESCE(first_login_completed_at, now()),
               status = 'active',
               failed_attempts = 0,
               locked_until = NULL,
               updated_at = now()
           WHERE id = $1`,
          [record.credentialId, pwHash, pwSalt],
        );

        await client.query(
          `UPDATE employee_password_token
           SET consumed_at = now()
           WHERE employee_id = $1 AND consumed_at IS NULL`,
          [record.employeeId],
        );

        // Revoke any existing active sessions so old sessions cannot persist
        await client.query(`DELETE FROM app_session WHERE actor_id = $1`, [
          actor.actorId,
        ]);

        await audit(
          client,
          actor,
          "employee.password_reset",
          record.employeeId,
          requestId,
        );
      });
    } else {
      await this.pool.query(
        `UPDATE employee_auth_credential
         SET password_hash = $2,
             password_salt = $3,
             password_updated_at = now(),
             temp_password_hash = NULL,
             temp_password_salt = NULL,
             temp_password_expires_at = NULL,
             first_login_completed_at = COALESCE(first_login_completed_at, now()),
             status = 'active',
             failed_attempts = 0,
             locked_until = NULL,
             updated_at = now()
         WHERE id = $1`,
        [record.credentialId, pwHash, pwSalt],
      );

      await this.pool.query(
        `UPDATE employee_password_token
         SET consumed_at = now()
         WHERE employee_id = $1 AND consumed_at IS NULL`,
        [record.employeeId],
      );
    }

    return {
      reset: true,
      message:
        "Your password has been updated. You can now sign in with your new password.",
    };
  }

  /**
   * Provision or rotate employee onboarding credentials (HR admin action or during activation)
   */
  async provisionCredential(
    client: PoolClient,
    tenantId: string,
    entityId: string,
    employeeId: string,
    employeeName: string,
    employeeCode: string,
    officialEmail: string,
  ): Promise<{ temporaryPassword: string; expiresAt: string }> {
    const rawTempPassword = generateTemporaryPassword();
    const { hash: pwHash, salt: pwSalt } = hashPassword(rawTempPassword);

    await client.query(
      `INSERT INTO employee_auth_credential(
         tenant_id, entity_id, employee_id, login_email,
         temp_password_hash, temp_password_salt, temp_password_expires_at,
         password_hash, password_salt, password_updated_at,
         status, failed_attempts
       ) VALUES ($1, $2, $3, $4, $5, $6, now() + interval '72 hours', NULL, NULL, NULL, 'first_login_pending', 0)
       ON CONFLICT (tenant_id, entity_id, employee_id) DO UPDATE
       SET login_email = EXCLUDED.login_email,
           temp_password_hash = EXCLUDED.temp_password_hash,
           temp_password_salt = EXCLUDED.temp_password_salt,
           temp_password_expires_at = EXCLUDED.temp_password_expires_at,
           password_hash = NULL,
           password_salt = NULL,
           password_updated_at = NULL,
           status = 'first_login_pending',
           failed_attempts = 0,
           locked_until = NULL,
           updated_at = now()`,
      [
        tenantId,
        entityId,
        employeeId,
        officialEmail.toLowerCase(),
        pwHash,
        pwSalt,
      ],
    );

    await client.query(
      `UPDATE employee_password_token
       SET consumed_at = now()
       WHERE employee_id = $1 AND consumed_at IS NULL`,
      [employeeId],
    );

    const expiresAt = new Date(Date.now() + 72 * 3600 * 1000).toISOString();

    if (
      this.mail.mode === "preview" &&
      this.platform.config.ONBOARDING_PREVIEW_KEY
    ) {
      try {
        const key = previewKey(this.platform.config);
        const previewPayload = {
          employeeName,
          employeeCode,
          officialEmail,
          temporaryPassword: rawTempPassword,
          loginUrl: `${this.platform.config.APP_ORIGIN}/login`,
          expiresAt,
          securityNotice:
            "This is a single-use temporary password. On first sign-in, you will be asked to choose a new password.",
        };
        await client.query(
          `INSERT INTO employee_delivery_preview(tenant_id, entity_id, employee_id, kind, ciphertext, expires_at)
           VALUES ($1, $2, $3, 'first_login_credential', $4, now() + interval '72 hours')`,
          [tenantId, entityId, employeeId, seal(key, previewPayload)],
        );
      } catch {
        /* synthetic preview optional */
      }
    }

    return { temporaryPassword: rawTempPassword, expiresAt };
  }

  /**
   * Retrieve employee delivery preview messages for HR admin inspection (preview mode only).
   */
  async getDeliveryPreview(
    actor: Principal,
    employeeId: string,
    requestId: string,
  ): Promise<Record<string, unknown>> {
    void requestId;
    this.platform.require(actor, "directory.read");
    if (
      this.mail.mode !== "preview" ||
      !this.platform.config.ONBOARDING_PREVIEW_KEY
    ) {
      return { previewOnly: true, messages: [] };
    }
    const key = previewKey(this.platform.config);
    return scoped(this.platform.pool, actor, async (client) => {
      const { rows } = await client.query<{
        ciphertext: string;
        kind: string;
        expires_at: Date;
      }>(
        `SELECT ciphertext, kind, expires_at FROM employee_delivery_preview
         WHERE employee_id = $1 AND expires_at > now()
         ORDER BY created_at DESC LIMIT 5`,
        [employeeId],
      );

      const messages = [];
      for (const r of rows) {
        try {
          const content = unseal(key, r.ciphertext) as Record<string, unknown>;
          messages.push({
            kind: r.kind,
            expiresAt: r.expires_at.toISOString(),
            ...content,
          });
        } catch {
          /* ignore corrupted preview */
        }
      }
      return { previewOnly: true, employeeId, messages };
    });
  }

  /**
   * HR action: rotate / reissue temporary onboarding password for an employee.
   * Sends the new temporary password via MailService AFTER DB commit and
   * NEVER exposes the temporary password in the API response.
   */
  async rotateCredential(
    actor: Principal,
    employeeId: string,
    requestId: string,
  ): Promise<EmployeeCredentialRotateResult> {
    this.platform.require(actor, "onboarding.manage");

    const rotated = await scoped(this.platform.pool, actor, async (client) => {
      const { rows } = await client.query<{
        name: string;
        code: string;
        email: string;
        personal_email: string | null;
        status: string;
        tenant_id: string;
        entity_id: string;
      }>(
        `SELECT p.name, e.code, e.email, cc.email AS personal_email, e.status, e.tenant_id, e.entity_id
         FROM employee e
         JOIN person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
         LEFT JOIN candidate_case cc ON cc.employee_id = e.id AND cc.tenant_id = e.tenant_id
         WHERE e.id = $1 AND e.tenant_id = $2 AND e.entity_id = $3`,
        [employeeId, actor.tenantId, actor.entityId],
      );

      const emp = rows[0];
      if (!emp) {
        throw new NotFoundException("Employee record not found.");
      }
      if (!["active", "notice"].includes(emp.status)) {
        throw new ConflictException(
          "Cannot rotate credentials for an inactive employee.",
        );
      }

      const provisioned = await this.provisionCredential(
        client,
        emp.tenant_id,
        emp.entity_id,
        employeeId,
        emp.name,
        emp.code,
        emp.email,
      );
      await audit(
        client,
        actor,
        "employee.credential_rotated",
        employeeId,
        requestId,
        {
          details: { employeeCode: emp.code },
        },
      );
      return {
        employeeName: emp.name,
        employeeCode: emp.code,
        officialEmail: emp.email,
        personalEmail: emp.personal_email?.trim().toLowerCase() ?? null,
        temporaryPassword: provisioned.temporaryPassword,
        expiresAt: provisioned.expiresAt,
      };
    });

    // Dispatch email strictly AFTER the DB transaction has committed.
    const rendered = buildEmployeeWelcomeEmail({
      employeeName: rotated.employeeName,
      employeeCode: rotated.employeeCode,
      officialEmail: rotated.officialEmail,
      temporaryPassword: rotated.temporaryPassword,
      loginUrl: `${this.platform.config.APP_ORIGIN}/login`,
      expiresHours: 72,
      isRotation: true,
    });
    const recipients = [rotated.officialEmail];
    if (
      rotated.personalEmail &&
      rotated.personalEmail !== rotated.officialEmail.toLowerCase()
    ) {
      recipients.push(rotated.personalEmail);
    }
    const delivery = await this.mail.sendMail({
      to: recipients,
      ...rendered,
      category: "employee_credential_rotated",
      correlationId: requestId,
    });

    if (!delivery.delivered) {
      await scoped(this.platform.pool, actor, async (client) => {
        await audit(
          client,
          actor,
          "employee.credential_email_failed",
          employeeId,
          requestId,
          {
            details: {
              employeeCode: rotated.employeeCode,
              errorCode: delivery.errorCode,
            },
          },
        );
      });
      return {
        rotated: true,
        expiresAt: rotated.expiresAt,
        emailDelivery: {
          status: "failed",
          mode: "graph",
          errorCode: delivery.errorCode,
          errorMessage: delivery.errorMessage,
        },
      };
    }

    return {
      rotated: true,
      expiresAt: rotated.expiresAt,
      emailDelivery: {
        status: delivery.mode === "graph" ? "sent" : "preview",
        mode: delivery.mode,
      },
    };
  }
}
