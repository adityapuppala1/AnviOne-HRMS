import {
  Controller,
  Inject,
  Get,
  Post,
  Body,
  Req,
  Res,
  Query,
  Param,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import {
  roleSchema,
  employeePasswordLoginSchema,
  employeeSetInitialPasswordSchema,
  employeeForgotPasswordSchema,
  employeeResetPasswordSchema,
} from "@anvi/contracts";
import { PlatformStore } from "./platform.store";
import { EmployeeAuthStore } from "./employee-auth.store";
import { readDefaultPortalAccess } from "./settings.store";
import { parse } from "./http";
import {
  DEMO_ISSUER,
  demoPersonas,
  demoPersonaKeySchema,
} from "./demo-personas";
import {
  OidcService,
  cookieName,
  setSessionCookie,
  assertOrigin,
  type AppRequest,
} from "./auth";

// One structured event per refused sign-in, for security monitoring.
function signInFailed(req: AppRequest, method: string, reason: string) {
  console.warn(
    JSON.stringify({
      event: "auth.sign_in_failed",
      method,
      reason,
      client: req.ip,
      requestId: req.requestId,
    }),
  );
}

function loopback(req: AppRequest) {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
    req.socket.remoteAddress ?? "",
  );
}

// Health, sign-in, session and role context.
@Controller()
export class SessionController {
  private readonly oidc;
  constructor(
    @Inject(PlatformStore) private readonly store: PlatformStore,
    @Inject(EmployeeAuthStore) private readonly employeeAuth: EmployeeAuthStore,
  ) {
    this.oidc = new OidcService(store);
  }

  @Get("api/v1/auth/employee/status") async employeeStatus(
    @Query("email") email?: string,
  ) {
    if (!email) throw new NotFoundException("Email parameter required.");
    return await this.employeeAuth.getStatus(email);
  }

  @Post("api/v1/auth/employee/login") async employeeLogin(
    @Req() req: AppRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertOrigin(this.store, req);
    const data = parse(employeePasswordLoginSchema, body);
    return await this.employeeAuth.login(
      data.email,
      data.password,
      req.requestId,
      res,
      req.cookies?.[cookieName(this.store)],
    );
  }

  @Post("api/v1/auth/employee/set-initial-password")
  async employeeSetInitialPassword(
    @Req() req: AppRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertOrigin(this.store, req);
    const data = parse(employeeSetInitialPasswordSchema, body);
    return await this.employeeAuth.setInitialPassword(
      data.setupToken,
      data.newPassword,
      req.requestId,
      res,
      req.cookies?.[cookieName(this.store)],
    );
  }

  @Post("api/v1/auth/employee/forgot-password")
  async employeeForgotPassword(
    @Req() req: AppRequest,
    @Body() body: unknown,
  ) {
    assertOrigin(this.store, req);
    const data = parse(employeeForgotPasswordSchema, body);
    return await this.employeeAuth.forgotPassword(data.email, req.requestId);
  }

  @Get("api/v1/auth/employee/reset-password/validate")
  async employeeValidateResetToken(@Query("token") token?: string) {
    return await this.employeeAuth.validateResetToken(token ?? "");
  }

  @Post("api/v1/auth/employee/reset-password")
  async employeeResetPassword(
    @Req() req: AppRequest,
    @Body() body: unknown,
  ) {
    assertOrigin(this.store, req);
    const data = parse(employeeResetPasswordSchema, body);
    return await this.employeeAuth.resetPassword(
      data.token,
      data.newPassword,
      req.requestId,
    );
  }

  @Get("api/v1/employees/:id/delivery-preview") async employeeDeliveryPreview(
    @Req() req: AppRequest,
    @Param("id") id: string,
  ) {
    return await this.employeeAuth.getDeliveryPreview(
      req.actor,
      parse(z.string().uuid(), id),
      req.requestId,
    );
  }

  @Post("api/v1/employees/:id/rotate-credential") async employeeRotateCredential(
    @Req() req: AppRequest,
    @Param("id") id: string,
  ) {
    assertOrigin(this.store, req);
    return await this.employeeAuth.rotateCredential(
      req.actor,
      parse(z.string().uuid(), id),
      req.requestId,
    );
  }
  @Get("healthz") health() {
    return { status: "ok" };
  }
  @Get("readyz") async ready() {
    await this.store.pool.query("SELECT 1");
    return { status: "ready" };
  }
  @Get("api/v1/auth/config") async authConfig() {
    const access = await readDefaultPortalAccess(this.store.pool);
    return {
      mode: this.store.config.AUTH_MODE,
      demo: this.store.config.AUTH_MODE === "demo",
      maintenanceMode: access.maintenanceMode,
      maintenanceMessage: access.maintenanceMessage,
      employeePortalEnabled: access.employeePortalEnabled,
    };
  }
  // Demo personas for the sign-in screen: names and roles come from the live
  // bindings, so a persona the script has not bound yet is simply left out.
  @Get("api/v1/auth/demo/personas") async demoPersonaList(
    @Req() req: AppRequest,
  ) {
    if (this.store.config.AUTH_MODE !== "demo" || !loopback(req))
      throw new NotFoundException();
    const items = [];
    for (const persona of demoPersonas) {
      try {
        const actor = await this.store.resolveIdentity(
          DEMO_ISSUER,
          persona.subject,
        );
        items.push({
          key: persona.key,
          name: actor.name,
          title: persona.title,
          roles: actor.roles,
          summary: persona.summary,
        });
      } catch {
        /* Not bound in this database: omit it. */
      }
    }
    return items;
  }
  @Post("api/v1/auth/demo") async demo(
    @Req() req: AppRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertOrigin(this.store, req);
    if (this.store.config.AUTH_MODE !== "demo" || !loopback(req)) {
      signInFailed(req, "demo", "not_allowed");
      throw new ForbiddenException("Demo sign-in is unavailable.");
    }
    // Without a body this stays the original single demo identity (Maya).
    const { persona = "maya" } = parse(
      z.object({ persona: demoPersonaKeySchema.optional() }).strict(),
      body ?? {},
    );
    const actor = await this.store.resolveIdentity(
      DEMO_ISSUER,
      demoPersonas.find((p) => p.key === persona)!.subject,
    );
    const access = await readDefaultPortalAccess(this.store.pool);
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
    setSessionCookie(
      this.store,
      res,
      await this.store.createSession(
        actor,
        req.requestId,
        req.cookies?.[cookieName(this.store)],
      ),
    );
    return { signedIn: true };
  }
  @Get("api/v1/auth/login") login(@Res() res: Response) {
    return this.oidc.start(res);
  }
  @Get("api/v1/auth/callback") async callback(
    @Req() req: AppRequest,
    @Res() res: Response,
  ) {
    try {
      await this.oidc.callback(req, res);
    } catch (error) {
      // The error class only: messages can echo tokens or identity claims.
      signInFailed(
        req,
        "oidc",
        error instanceof Error ? error.name : "unknown",
      );
      res.redirect("/login?error=access");
    }
  }
  @Post("api/v1/auth/logout") async logout(
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.store.logout(
      req.actor,
      req.cookies[cookieName(this.store)],
      req.requestId,
    );
    res.clearCookie(cookieName(this.store), { path: "/" });
    return { signedOut: true };
  }
  @Get("api/v1/me") me(@Req() req: AppRequest) {
    return this.store.me(req.actor);
  }
  @Post("api/v1/session/role-context") async role(
    @Req() req: AppRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { role } = parse(z.object({ role: roleSchema }).strict(), body);
    const token = await this.store.switchRole(
      req.actor,
      role,
      req.cookies[cookieName(this.store)],
      req.requestId,
    );
    setSessionCookie(this.store, res, token);
    return { changed: true };
  }
}
