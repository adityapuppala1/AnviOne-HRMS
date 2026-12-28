import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import type { Config } from "./config";

export type MailCategory =
  | "employee_welcome"
  | "employee_credential_rotated"
  | "employee_password_reset"
  | "candidate_invitation"
  | "candidate_verification_code"
  | "document_rejected"
  | "candidate_changes_requested"
  | "onboarding_task_assigned"
  | "recruit_interview_scheduled"
  | "recruit_interview_updated"
  | "document_verified"
  | "profile_change_decided"
  | "leave_requested"
  | "leave_decided"
  | "attendance_correction_requested"
  | "attendance_correction_decided"
  | "wfh_requested"
  | "wfh_decided"
  | "expense_submitted"
  | "expense_decided"
  | "expense_paid"
  | "exit_submitted"
  | "exit_accepted"
  | "exit_completed"
  | "helpdesk_case_created"
  | "helpdesk_agent_assigned"
  | "helpdesk_public_reply"
  | "helpdesk_case_resolved"
  | "policy_published"
  | "learning_course_assigned"
  | "asset_issued"
  | "asset_return_requested"
  | "shift_roster_published"
  | "shift_changed"
  | "shift_swap_requested"
  | "shift_swap_decided"
  | "perf_cycle_opened"
  | "perf_review_finalised";

export interface SendMailInput {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  category: MailCategory;
  correlationId?: string;
}

export type MailErrorCode =
  | "GRAPH_AUTH_FAILED"
  | "GRAPH_PERMISSION_DENIED"
  | "GRAPH_SENDER_NOT_FOUND"
  | "GRAPH_THROTTLED"
  | "GRAPH_NETWORK_ERROR"
  | "GRAPH_DELIVERY_FAILED";

export type MailDeliveryResult =
  | {
      delivered: true;
      mode: "preview";
      messageId: null;
    }
  | {
      delivered: true;
      mode: "graph";
      messageId: string | null;
    }
  | {
      delivered: false;
      mode: "graph";
      errorCode: MailErrorCode;
      errorMessage: string;
    };

interface GraphRuntimeConfig {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  senderEmail: string;
  fromName: string;
  timeoutMs: number;
  saveToSentItems: boolean;
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

class GraphTokenError extends Error {
  constructor(
    readonly errorCode: MailErrorCode,
    readonly httpStatus: number | null,
    message: string,
  ) {
    super(message);
  }
}

function isSyntheticAddress(address: string): boolean {
  const domain = address.trim().split("@")[1]?.toLowerCase() ?? "";
  if (!domain) return false;
  return (
    domain === "example.com" ||
    domain === "example.net" ||
    domain === "example.org" ||
    domain.endsWith(".example") ||
    domain.endsWith(".invalid") ||
    domain.endsWith(".test") ||
    domain.endsWith(".localhost")
  );
}

function decodeJwtRoles(accessToken: string): string[] {
  try {
    const parts = accessToken.split(".");
    if (parts.length < 2 || !parts[1]) return [];
    const payload = JSON.parse(
      Buffer.from(parts[1], "base64url").toString("utf8"),
    ) as { roles?: unknown };
    if (!Array.isArray(payload.roles)) return [];
    return payload.roles.filter((r): r is string => typeof r === "string");
  } catch {
    return [];
  }
}

function classifyGraphHttpError(
  status: number,
  bodyCode?: string,
): {
  errorCode: MailErrorCode;
  errorMessage: string;
} {
  const code = (bodyCode ?? "").toLowerCase();
  if (status === 401) {
    return {
      errorCode: "GRAPH_AUTH_FAILED",
      errorMessage:
        "Microsoft Graph rejected the application access token. Verify client credentials and tenant ID.",
    };
  }
  if (
    status === 403 ||
    code.includes("accessdenied") ||
    code.includes("authorization_requestdenied")
  ) {
    return {
      errorCode: "GRAPH_PERMISSION_DENIED",
      errorMessage:
        "Microsoft Graph denied Mail.Send permission. Confirm the Entra app has Microsoft Graph Application permission 'Mail.Send' with admin consent and Exchange Application Access Policy permits this sender mailbox.",
    };
  }
  if (
    status === 404 ||
    code.includes("mailboxnotenabledforrestapi") ||
    code.includes("errorinvaliduser") ||
    code.includes("request_resourcenotfound")
  ) {
    return {
      errorCode: "GRAPH_SENDER_NOT_FOUND",
      errorMessage:
        "Microsoft Graph could not find an Exchange Online mailbox for MS_GRAPH_SENDER_EMAIL.",
    };
  }
  if (status === 429) {
    return {
      errorCode: "GRAPH_THROTTLED",
      errorMessage:
        "Microsoft Graph throttled the mail request. Retry shortly.",
    };
  }
  return {
    errorCode: "GRAPH_DELIVERY_FAILED",
    errorMessage: `Microsoft Graph sendMail failed with HTTP ${status}.`,
  };
}

@Injectable()
export class MailService implements OnModuleDestroy {
  readonly mode: "preview" | "graph";
  private readonly graphConfig: GraphRuntimeConfig | null;
  private readonly fetchImpl: typeof fetch;
  private cachedToken: CachedToken | null = null;
  private pendingTokenPromise: Promise<string> | null = null;

  constructor(config: Config, fetchImpl: typeof fetch = fetch) {
    this.mode = config.EMAIL_MODE;
    this.fetchImpl = fetchImpl;

    if (this.mode === "graph") {
      if (
        !config.MS_GRAPH_TENANT_ID ||
        !config.MS_GRAPH_CLIENT_ID ||
        !config.MS_GRAPH_CLIENT_SECRET ||
        !config.MS_GRAPH_SENDER_EMAIL
      ) {
        throw new Error(
          "Microsoft Graph email configuration is incomplete. Missing required MS_GRAPH_* variables.",
        );
      }

      this.graphConfig = {
        tenantId: config.MS_GRAPH_TENANT_ID,
        clientId: config.MS_GRAPH_CLIENT_ID,
        clientSecret: config.MS_GRAPH_CLIENT_SECRET,
        senderEmail: config.MS_GRAPH_SENDER_EMAIL,
        fromName: config.EMAIL_FROM_NAME,
        timeoutMs: config.EMAIL_TIMEOUT_MS,
        saveToSentItems: config.MS_GRAPH_SAVE_TO_SENT_ITEMS,
      };
    } else {
      this.graphConfig = null;
    }
  }

  private async getAccessToken(forceRefresh = false): Promise<string> {
    const cfg = this.graphConfig;
    if (!cfg) {
      throw new GraphTokenError(
        "GRAPH_DELIVERY_FAILED",
        null,
        "Microsoft Graph transport is not initialised.",
      );
    }

    const now = Date.now();
    // Reuse cached token if at least 60 seconds remain before expiry.
    if (
      !forceRefresh &&
      this.cachedToken &&
      this.cachedToken.expiresAtMs - 60_000 > now
    ) {
      return this.cachedToken.accessToken;
    }

    if (!forceRefresh && this.pendingTokenPromise) {
      return this.pendingTokenPromise;
    }

    const promise = (async () => {
      const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/token`;
      const body = new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        scope: "https://graph.microsoft.com/.default",
        grant_type: "client_credentials",
      });

      let response: Response;
      try {
        response = await this.fetchImpl(tokenUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: body.toString(),
          signal: AbortSignal.timeout(cfg.timeoutMs),
        });
      } catch {
        throw new GraphTokenError(
          "GRAPH_NETWORK_ERROR",
          null,
          "Could not reach Microsoft Entra token endpoint within the configured timeout.",
        );
      }

      const data = (await response.json().catch(() => null)) as {
        access_token?: string;
        expires_in?: number;
        error?: string;
      } | null;

      if (!response.ok || !data?.access_token) {
        throw new GraphTokenError(
          "GRAPH_AUTH_FAILED",
          response.status,
          "Microsoft Entra OAuth2 authentication failed. Verify MS_GRAPH_TENANT_ID, MS_GRAPH_CLIENT_ID, and MS_GRAPH_CLIENT_SECRET.",
        );
      }

      const expiresInSec =
        typeof data.expires_in === "number" && data.expires_in > 0
          ? data.expires_in
          : 3600;
      this.cachedToken = {
        accessToken: data.access_token,
        expiresAtMs: Date.now() + expiresInSec * 1000,
      };
      return data.access_token;
    })();

    this.pendingTokenPromise = promise;
    try {
      return await promise;
    } finally {
      if (this.pendingTokenPromise === promise) {
        this.pendingTokenPromise = null;
      }
    }
  }

  private async postSendMail(
    accessToken: string,
    input: SendMailInput,
  ): Promise<Response> {
    const cfg = this.graphConfig!;
    const endpoint = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(cfg.senderEmail)}/sendMail`;
    const rawRecipients = Array.isArray(input.to) ? input.to : [input.to];
    const seen = new Set<string>();
    const recipients: string[] = [];
    for (const addr of rawRecipients) {
      const clean = addr.trim();
      const key = clean.toLowerCase();
      if (clean && !seen.has(key)) {
        seen.add(key);
        recipients.push(clean);
      }
    }
    const payload = {
      message: {
        subject: input.subject,
        body: {
          contentType: "HTML",
          content: input.html,
        },
        toRecipients: recipients.map((address) => ({
          emailAddress: {
            address,
          },
        })),
      },
      saveToSentItems: cfg.saveToSentItems,
    };

    return await this.fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
  }

  async sendMail(input: SendMailInput): Promise<MailDeliveryResult> {
    if (this.mode === "preview") {
      return {
        delivered: true,
        mode: "preview",
        messageId: null,
      };
    }

    const rawRecipients = Array.isArray(input.to) ? input.to : [input.to];
    const cleanRecipients = rawRecipients
      .map((addr) => addr.trim())
      .filter(Boolean);
    if (cleanRecipients.length === 0) {
      return {
        delivered: true,
        mode: "preview",
        messageId: null,
      };
    }

    // Never fire real Microsoft Graph emails to RFC-2606 synthetic test/demo
    // addresses when using the live fetch implementation; mocked fetch transports
    // passed by unit/integration tests still exercise the full Graph flow.
    if (
      this.fetchImpl === globalThis.fetch &&
      cleanRecipients.every((addr) => isSyntheticAddress(addr))
    ) {
      return {
        delivered: true,
        mode: "preview",
        messageId: null,
      };
    }

    if (!this.graphConfig) {
      return {
        delivered: false,
        mode: "graph",
        errorCode: "GRAPH_DELIVERY_FAILED",
        errorMessage: "Microsoft Graph transport is not initialised.",
      };
    }

    let accessToken: string;
    try {
      accessToken = await this.getAccessToken(false);
    } catch (error) {
      const tokenErr =
        error instanceof GraphTokenError
          ? error
          : new GraphTokenError(
              "GRAPH_AUTH_FAILED",
              null,
              "Failed to acquire Microsoft Graph access token.",
            );
      console.error(
        JSON.stringify({
          event: "mail.failed",
          mode: "graph",
          category: input.category,
          correlationId: input.correlationId ?? null,
          errorCode: tokenErr.errorCode,
          httpStatus: tokenErr.httpStatus,
        }),
      );
      return {
        delivered: false,
        mode: "graph",
        errorCode: tokenErr.errorCode,
        errorMessage: tokenErr.message,
      };
    }

    let response: Response;
    try {
      response = await this.postSendMail(accessToken, input);
      // If cached token was rejected with 401, refresh once and retry.
      if (response.status === 401) {
        this.cachedToken = null;
        accessToken = await this.getAccessToken(true);
        response = await this.postSendMail(accessToken, input);
      }
    } catch (error) {
      const errorCode: MailErrorCode =
        error instanceof GraphTokenError
          ? error.errorCode
          : "GRAPH_NETWORK_ERROR";
      const errorMessage =
        error instanceof GraphTokenError
          ? error.message
          : "Could not reach Microsoft Graph sendMail endpoint within the configured timeout.";
      console.error(
        JSON.stringify({
          event: "mail.failed",
          mode: "graph",
          category: input.category,
          correlationId: input.correlationId ?? null,
          errorCode,
          httpStatus:
            error instanceof GraphTokenError ? error.httpStatus : null,
        }),
      );
      return {
        delivered: false,
        mode: "graph",
        errorCode,
        errorMessage,
      };
    }

    if (response.ok) {
      const graphRequestId =
        response.headers.get("request-id") ??
        response.headers.get("client-request-id") ??
        null;
      // Structured operational log: metadata only, never secrets, tokens, or email bodies.
      console.info(
        JSON.stringify({
          event: "mail.sent",
          mode: "graph",
          category: input.category,
          correlationId: input.correlationId ?? null,
          requestId: graphRequestId,
        }),
      );
      return {
        delivered: true,
        mode: "graph",
        messageId: graphRequestId,
      };
    }

    const errorBody = (await response.json().catch(() => null)) as {
      error?: { code?: string };
    } | null;
    const classified = classifyGraphHttpError(
      response.status,
      errorBody?.error?.code,
    );

    console.error(
      JSON.stringify({
        event: "mail.failed",
        mode: "graph",
        category: input.category,
        correlationId: input.correlationId ?? null,
        errorCode: classified.errorCode,
        httpStatus: response.status,
        graphCode: errorBody?.error?.code ?? null,
      }),
    );

    return {
      delivered: false,
      mode: "graph",
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
    };
  }

  async verifyConnection(): Promise<
    | { ok: true; mode: "preview" }
    | { ok: true; mode: "graph"; hasMailSendRole: true }
    | {
        ok: false;
        mode: "graph";
        errorCode: MailErrorCode;
        errorMessage: string;
      }
  > {
    if (this.mode === "preview" || !this.graphConfig) {
      return { ok: true, mode: "preview" };
    }

    try {
      const token = await this.getAccessToken(true);
      const roles = decodeJwtRoles(token);
      if (!roles.includes("Mail.Send")) {
        return {
          ok: false,
          mode: "graph",
          errorCode: "GRAPH_PERMISSION_DENIED",
          errorMessage:
            "Microsoft Entra token was acquired, but the 'Mail.Send' Application permission is missing or lacks admin consent.",
        };
      }
      return { ok: true, mode: "graph", hasMailSendRole: true };
    } catch (error) {
      const tokenErr =
        error instanceof GraphTokenError
          ? error
          : new GraphTokenError(
              "GRAPH_AUTH_FAILED",
              null,
              "Microsoft Graph verification failed.",
            );
      return {
        ok: false,
        mode: "graph",
        errorCode: tokenErr.errorCode,
        errorMessage: tokenErr.message,
      };
    }
  }

  onModuleDestroy() {
    this.cachedToken = null;
    this.pendingTokenPromise = null;
  }
}
