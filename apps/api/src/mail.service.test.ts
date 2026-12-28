import { describe, it, expect, vi, afterEach } from "vitest";
import { readConfig } from "./config";
import { MailService } from "./mail.service";
import {
  buildEmployeeWelcomeEmail,
  buildPasswordResetEmail,
  buildCandidateInvitationEmail,
  buildCandidateVerificationCodeEmail,
  buildDocumentRejectedEmail,
} from "./mail.templates";
import {
  buildAssetNoticeEmail,
  buildAttendanceCorrectionDecidedEmail,
  buildAttendanceCorrectionRequestedEmail,
  buildCandidateChangesRequestedEmail,
  buildDocumentVerifiedEmail,
  buildExitEmail,
  buildExpenseDecidedEmail,
  buildExpensePaidEmail,
  buildExpenseSubmittedEmail,
  buildHelpdeskEmail,
  buildLearningAssignedEmail,
  buildLeaveDecidedEmail,
  buildLeaveRequestedEmail,
  buildOnboardingTaskAssignedEmail,
  buildPerformanceEmail,
  buildPolicyPublishedEmail,
  buildProfileChangeDecidedEmail,
  buildRecruitInterviewEmail,
  buildShiftEmail,
  buildWfhDecidedEmail,
  buildWfhRequestedEmail,
} from "./mail.workflow.templates";

const baseEnv = {
  NODE_ENV: "development",
  AUTH_MODE: "demo",
  API_HOST: "127.0.0.1",
  APP_ORIGIN: "http://127.0.0.1:5173",
  DATABASE_URL: "postgresql://localhost/example",
};

const graphEnv = {
  ...baseEnv,
  EMAIL_MODE: "graph",
  MS_GRAPH_TENANT_ID: "11111111-2222-3333-4444-555555555555",
  MS_GRAPH_CLIENT_ID: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  MS_GRAPH_CLIENT_SECRET: "SuperSecretGraphClientSecret!99",
  MS_GRAPH_SENDER_EMAIL: "info@anvi.co",
  EMAIL_FROM_NAME: "Anvi HRMS",
  EMAIL_TIMEOUT_MS: "10000",
  MS_GRAPH_SAVE_TO_SENT_ITEMS: "false",
};

function makeFakeJwt(roles: string[]): string {
  const header = Buffer.from(
    JSON.stringify({ alg: "RS256", typ: "JWT" }),
  ).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ roles })).toString("base64url");
  return `${header}.${payload}.signature`;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("MailService (Microsoft Graph API)", () => {
  it("operates in preview mode without making any HTTP calls", async () => {
    const fetchMock = vi.fn();
    const config = readConfig(baseEnv);
    const mail = new MailService(config, fetchMock as unknown as typeof fetch);

    expect(mail.mode).toBe("preview");

    const result = await mail.sendMail({
      to: "alex@anvi.co",
      subject: "Welcome",
      html: "<p>Hello</p>",
      text: "Hello",
      category: "employee_welcome",
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      delivered: true,
      mode: "preview",
      messageId: null,
    });
    expect(await mail.verifyConnection()).toEqual({
      ok: true,
      mode: "preview",
    });
  });

  it("acquires OAuth2 token, caches it across sends, posts Graph sendMail, and never logs secrets", async () => {
    const fakeToken = makeFakeJwt(["Mail.Send"]);
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/oauth2/v2.0/token")) {
        return new Response(
          JSON.stringify({ access_token: fakeToken, expires_in: 3600 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(null, {
        status: 202,
        headers: { "request-id": "graph-req-123" },
      });
    });

    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const mail = new MailService(
      readConfig(graphEnv),
      fetchMock as unknown as typeof fetch,
    );

    const r1 = await mail.sendMail({
      to: "employee@anvi.co",
      subject: "Welcome",
      html: "<p>SecretTempPass#1</p>",
      text: "SecretTempPass#1",
      category: "employee_welcome",
      correlationId: "corr-1",
    });

    const r2 = await mail.sendMail({
      to: "employee2@anvi.co",
      subject: "Reset",
      html: "<p>https://app/reset-password?token=RAW_RESET_TOKEN_999</p>",
      text: "https://app/reset-password?token=RAW_RESET_TOKEN_999",
      category: "employee_password_reset",
      correlationId: "corr-2",
    });

    expect(r1).toEqual({
      delivered: true,
      mode: "graph",
      messageId: "graph-req-123",
    });
    expect(r2.delivered).toBe(true);

    // 1 token request + 2 sendMail requests = 3 total calls (token was cached!)
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/oauth2/v2.0/token",
    );
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
      "https://graph.microsoft.com/v1.0/users/info%40anvi.co/sendMail",
    );

    const logged = infoSpy.mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).not.toContain("SuperSecretGraphClientSecret!99");
    expect(logged).not.toContain(fakeToken);
    expect(logged).not.toContain("SecretTempPass#1");
    expect(logged).not.toContain("RAW_RESET_TOKEN_999");
    expect(logged).not.toContain("employee@anvi.co");

    mail.onModuleDestroy();
  });

  it("handles Entra OAuth2 auth failures without leaking secrets or falling back to preview", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: "invalid_client",
            error_description:
              "Invalid client secret SuperSecretGraphClientSecret!99",
          }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        ),
    );

    const mail = new MailService(
      readConfig(graphEnv),
      fetchMock as unknown as typeof fetch,
    );

    const res = await mail.sendMail({
      to: "emp@anvi.co",
      subject: "Reset",
      html: "<p>Reset</p>",
      text: "Reset",
      category: "employee_password_reset",
    });

    expect(res.delivered).toBe(false);
    expect(res.mode).toBe("graph");
    if (!res.delivered) {
      expect(res.errorCode).toBe("GRAPH_AUTH_FAILED");
      expect(res.errorMessage).not.toContain("SuperSecretGraphClientSecret!99");
    }

    const logged = errSpy.mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).toContain("GRAPH_AUTH_FAILED");
    expect(logged).not.toContain("SuperSecretGraphClientSecret!99");
  });

  it("classifies 403 permission denied, 404 sender not found, 429 throttling, and network errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fakeToken = makeFakeJwt(["Mail.Send"]);

    const makeService = (sendHandler: () => Promise<Response>) =>
      new MailService(
        readConfig(graphEnv),
        vi.fn(async (input: string | URL | Request) => {
          if (String(input).includes("/oauth2/v2.0/token")) {
            return new Response(
              JSON.stringify({ access_token: fakeToken, expires_in: 3600 }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          return await sendHandler();
        }) as unknown as typeof fetch,
      );

    const r403 = await makeService(
      async () =>
        new Response(JSON.stringify({ error: { code: "ErrorAccessDenied" } }), {
          status: 403,
        }),
    ).sendMail({
      to: "emp@anvi.co",
      subject: "Test",
      html: "<p>Test</p>",
      text: "Test",
      category: "employee_welcome",
    });
    expect(r403.delivered).toBe(false);
    if (!r403.delivered) expect(r403.errorCode).toBe("GRAPH_PERMISSION_DENIED");

    const r404 = await makeService(
      async () =>
        new Response(
          JSON.stringify({ error: { code: "MailboxNotEnabledForRESTAPI" } }),
          { status: 404 },
        ),
    ).sendMail({
      to: "emp@anvi.co",
      subject: "Test",
      html: "<p>Test</p>",
      text: "Test",
      category: "employee_welcome",
    });
    expect(r404.delivered).toBe(false);
    if (!r404.delivered) expect(r404.errorCode).toBe("GRAPH_SENDER_NOT_FOUND");

    const r429 = await makeService(
      async () =>
        new Response(JSON.stringify({ error: { code: "TooManyRequests" } }), {
          status: 429,
        }),
    ).sendMail({
      to: "emp@anvi.co",
      subject: "Test",
      html: "<p>Test</p>",
      text: "Test",
      category: "employee_welcome",
    });
    expect(r429.delivered).toBe(false);
    if (!r429.delivered) expect(r429.errorCode).toBe("GRAPH_THROTTLED");

    const rNet = await makeService(async () => {
      throw new Error("timeout");
    }).sendMail({
      to: "emp@anvi.co",
      subject: "Test",
      html: "<p>Test</p>",
      text: "Test",
      category: "employee_welcome",
    });
    expect(rNet.delivered).toBe(false);
    if (!rNet.delivered) expect(rNet.errorCode).toBe("GRAPH_NETWORK_ERROR");
  });

  it("verifyConnection checks both Entra token acquisition and Mail.Send role claim", async () => {
    const mailOk = new MailService(
      readConfig(graphEnv),
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              access_token: makeFakeJwt(["Mail.Send"]),
              expires_in: 3600,
            }),
            { status: 200 },
          ),
      ) as unknown as typeof fetch,
    );
    expect(await mailOk.verifyConnection()).toEqual({
      ok: true,
      mode: "graph",
      hasMailSendRole: true,
    });

    const mailMissingRole = new MailService(
      readConfig(graphEnv),
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              access_token: makeFakeJwt([]),
              expires_in: 3600,
            }),
            { status: 200 },
          ),
      ) as unknown as typeof fetch,
    );
    const missingRes = await mailMissingRole.verifyConnection();
    expect(missingRes.ok).toBe(false);
    if (!missingRes.ok) {
      expect(missingRes.errorCode).toBe("GRAPH_PERMISSION_DENIED");
    }
  });
});

describe("mail.templates", () => {
  it("renders welcome email with HTML escaping and required details", () => {
    const rendered = buildEmployeeWelcomeEmail({
      employeeName: "Aarav <Admin>",
      employeeCode: "ANV-000301",
      officialEmail: "aarav@anvi.co",
      temporaryPassword: "Tmp<Pass>&123!",
      loginUrl: "https://hr.anvi.co/login",
    });

    expect(rendered.subject).toContain("ANV-000301");
    expect(rendered.html).toContain("Aarav &lt;Admin&gt;");
    expect(rendered.html).toContain("Tmp&lt;Pass&gt;&amp;123!");
    expect(rendered.html).toContain("72 hours");
    expect(rendered.html).toContain("https://hr.anvi.co/login");
    expect(rendered.text).toContain("ANV-000301");
    expect(rendered.text).toContain("aarav@anvi.co");
    expect(rendered.text).toContain("Tmp<Pass>&123!");
  });

  it("renders password reset email with 15-minute expiry and security notice", () => {
    const rendered = buildPasswordResetEmail({
      employeeName: "Meera Nair",
      resetUrl: "https://hr.anvi.co/reset-password?token=abc123",
    });

    expect(rendered.subject).toContain("15 Minutes");
    expect(rendered.html).toContain("15 minutes");
    expect(rendered.html).toContain(
      "https://hr.anvi.co/reset-password?token=abc123",
    );
    expect(rendered.text).toContain("ignore this email");
  });

  it("renders candidate invitation email", () => {
    const rendered = buildCandidateInvitationEmail({
      candidateName: "Riya Sharma",
      invitationUrl: "https://candidate.anvi.co/#invite=xyz",
    });

    expect(rendered.html).toContain("Riya Sharma");
    expect(rendered.html).toContain("https://candidate.anvi.co/#invite=xyz");
    expect(rendered.text).toContain("72 hours");
  });

  it("renders candidate verification code and document rejected emails safely", () => {
    const codeEmail = buildCandidateVerificationCodeEmail({
      candidateName: "Riya Sharma",
      code: "482910",
    });
    expect(codeEmail.subject).toContain("482910");
    expect(codeEmail.html).toContain("482910");
    expect(codeEmail.text).toContain("10 minutes");

    const rejected = buildDocumentRejectedEmail({
      recipientName: "Riya <Candidate>",
      documentTitle: "Aadhaar Card",
      documentCategory: "government_id",
      reason: "Image is blurry <please re-upload clear scan>",
      portalUrl: "http://127.0.0.2:5174",
      isCandidate: true,
    });
    expect(rejected.subject).toContain("Aadhaar Card");
    expect(rejected.html).toContain("Riya &lt;Candidate&gt;");
    expect(rejected.html).toContain("government id");
    expect(rejected.html).toContain(
      "Image is blurry &lt;please re-upload clear scan&gt;",
    );
    expect(rejected.text).toContain("Re-upload Required");
  });

  it("renders workflow notification templates safely with HTML escaping and zero PII on profile changes", () => {
    const changes = buildCandidateChangesRequestedEmail({
      candidateName: "Neha <K>",
      reason: "Upload <clear> PAN card",
      portalUrl: "http://127.0.0.2:5174",
    });
    expect(changes.html).toContain("Neha &lt;K&gt;");
    expect(changes.html).toContain("Upload &lt;clear&gt; PAN card");

    const task = buildOnboardingTaskAssignedEmail({
      assigneeName: "Vikram",
      candidateName: "Neha",
      taskTitle: "Laptop Setup",
      category: "it",
      dueOn: "2026-12-30",
      portalUrl: "http://127.0.0.1:5173/onboarding",
    });
    expect(task.subject).toContain("Laptop Setup");
    expect(task.html).toContain("2026-12-30");

    const interview = buildRecruitInterviewEmail({
      action: "scheduled",
      requisitionTitle: "Senior Engineer",
      candidateName: "Rohan",
      roundName: "Technical <1>",
      startsAt: "2026-12-28 11:00",
      mode: "virtual",
      locationOrLink: "https://meet.anvi.example/123",
      portalUrl: "http://127.0.0.1:5173/recruitment",
    });
    expect(interview.html).toContain("Technical &lt;1&gt;");
    expect(interview.html).toContain("https://meet.anvi.example/123");

    const profile = buildProfileChangeDecidedEmail({
      employeeName: "Asha",
      status: "approved",
      reason: "Verified",
      portalUrl: "http://127.0.0.1:5173/details",
    });
    expect(profile.subject).toContain("Approved");
    expect(profile.html).toContain("/details");

    const expensePaid = buildExpensePaidEmail({
      employeeName: "Asha",
      claimTitle: "Client Travel",
      amountFormatted: "INR 4500.00",
      paidOn: "2026-12-22",
      reference: "UTR-998877",
      portalUrl: "http://127.0.0.1:5173/expenses",
    });
    expect(expensePaid.html).toContain("UTR-998877");
    expect(expensePaid.html).toContain("INR 4500.00");

    expect(
      buildLeaveRequestedEmail({
        employeeName: "Asha",
        leaveType: "Earned Leave",
        startDate: "2026-12-29",
        endDate: "2026-12-30",
        days: 2,
        portalUrl: "http://127.0.0.1:5173/leave",
      }).subject,
    ).toContain("Asha");
    expect(
      buildLeaveDecidedEmail({
        employeeName: "Asha",
        status: "rejected",
        leaveType: "Casual Leave",
        startDate: "2026-12-29",
        endDate: "2026-12-29",
        days: 1,
        reason: "Sprint release",
        portalUrl: "http://127.0.0.1:5173/leave",
      }).html,
    ).toContain("Sprint release");

    expect(
      buildAttendanceCorrectionRequestedEmail({
        employeeName: "Asha",
        workDate: "2026-12-20",
        requestedAction: "09:15 → 18:15",
        portalUrl: "http://127.0.0.1:5173/attendance",
      }).html,
    ).toContain("2026-12-20");
    expect(
      buildAttendanceCorrectionDecidedEmail({
        employeeName: "Asha",
        workDate: "2026-12-20",
        status: "approved",
        portalUrl: "http://127.0.0.1:5173/attendance",
      }).subject,
    ).toContain("Approved");

    expect(
      buildWfhRequestedEmail({
        employeeName: "Asha",
        startDate: "2026-12-24",
        endDate: "2026-12-24",
        days: 1,
        portalUrl: "http://127.0.0.1:5173/attendance",
      }).html,
    ).toContain("2026-12-24");
    expect(
      buildWfhDecidedEmail({
        employeeName: "Asha",
        status: "approved",
        startDate: "2026-12-24",
        endDate: "2026-12-24",
        portalUrl: "http://127.0.0.1:5173/attendance",
      }).subject,
    ).toContain("Approved");

    expect(
      buildExpenseSubmittedEmail({
        employeeName: "Asha",
        claimTitle: "Hotel",
        amountFormatted: "INR 2000.00",
        portalUrl: "http://127.0.0.1:5173/expenses",
      }).subject,
    ).toContain("Hotel");
    expect(
      buildExpenseDecidedEmail({
        employeeName: "Asha",
        claimTitle: "Hotel",
        amountFormatted: "INR 2000.00",
        status: "approved",
        portalUrl: "http://127.0.0.1:5173/expenses",
      }).subject,
    ).toContain("Approved");

    expect(
      buildExitEmail({
        stage: "accepted",
        employeeName: "Asha",
        lastWorkingDay: "2027-01-31",
        portalUrl: "http://127.0.0.1:5173/exits",
      }).html,
    ).toContain("2027-01-31");

    expect(
      buildHelpdeskEmail({
        event: "public_reply",
        caseCode: "HLP-102",
        subjectTitle: "VPN Token",
        priority: "high",
        replyBody: "Try <reconnecting>",
        portalUrl: "http://127.0.0.1:5173/helpdesk",
      }).html,
    ).toContain("Try &lt;reconnecting&gt;");

    expect(
      buildPolicyPublishedEmail({
        policyTitle: "Code of Conduct",
        version: 2,
        category: "ethics",
        acknowledgementRequired: true,
        portalUrl: "http://127.0.0.1:5173/policies",
      }).html,
    ).toContain("v2");

    expect(
      buildLearningAssignedEmail({
        employeeName: "Asha",
        courseTitle: "POSH Awareness",
        required: true,
        portalUrl: "http://127.0.0.1:5173/learning",
      }).subject,
    ).toContain("POSH Awareness");

    expect(
      buildAssetNoticeEmail({
        event: "issued",
        employeeName: "Asha",
        assetName: "ThinkPad X1",
        assetTag: "ANV-LAP-09",
        portalUrl: "http://127.0.0.1:5173/assets",
      }).html,
    ).toContain("ANV-LAP-09");

    expect(
      buildShiftEmail({
        event: "published",
        summary: "Roster published",
        details: [{ label: "Week", value: "2026-12-28" }],
        portalUrl: "http://127.0.0.1:5173/shifts",
      }).html,
    ).toContain("2026-12-28");

    expect(
      buildPerformanceEmail({
        event: "review_finalised",
        recipientName: "Asha",
        cycleName: "FY26 Q4",
        summary: "Review finalised",
        portalUrl: "http://127.0.0.1:5173/performance",
      }).subject,
    ).toContain("FY26 Q4");

    expect(
      buildDocumentVerifiedEmail({
        recipientName: "Asha",
        documentLabel: "Passport",
        portalUrl: "http://127.0.0.1:5173/documents",
      }).subject,
    ).toContain("Passport");
  });
});
