function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export interface EmployeeWelcomeEmailInput {
  employeeName: string;
  employeeCode: string;
  officialEmail: string;
  temporaryPassword: string;
  loginUrl: string;
  expiresHours?: number;
  isRotation?: boolean;
}

export function buildEmployeeWelcomeEmail(
  input: EmployeeWelcomeEmailInput,
): RenderedEmail {
  const hours = input.expiresHours ?? 72;
  const name = escapeHtml(input.employeeName);
  const code = escapeHtml(input.employeeCode);
  const email = escapeHtml(input.officialEmail);
  const tempPassword = escapeHtml(input.temporaryPassword);
  const loginUrl = escapeHtml(input.loginUrl);

  const heading = input.isRotation
    ? "Your AnviOne HRMS Temporary Password Has Been Reissued"
    : "Welcome to AnviOne HRMS";

  const subject = input.isRotation
    ? `AnviOne HRMS — Temporary Sign-In Password Reissued (${input.employeeCode})`
    : `Welcome to AnviOne HRMS — Your Employee Account (${input.employeeCode})`;

  const introText = input.isRotation
    ? "Your HR administrator has reissued a temporary sign-in password for your AnviOne HRMS employee account."
    : "Your employee account on AnviOne HRMS is now active. Use the temporary password below to complete your first-time sign-in.";

  const html = `<!doctype html>
<html lang="en">
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; color: #1f2937; line-height: 1.6; margin: 0; padding: 24px; background: #f8fafc;">
  <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 28px;">
    <h1 style="margin: 0 0 12px; font-size: 20px; color: #111827;">${heading}</h1>
    <p style="margin: 0 0 16px;">Hello ${name},</p>
    <p style="margin: 0 0 18px;">${introText}</p>
    <table style="width: 100%; border-collapse: collapse; margin: 0 0 20px; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px;">
      <tr>
        <td style="padding: 10px 14px; font-size: 13px; color: #6b7280; width: 42%;">Employee Code</td>
        <td style="padding: 10px 14px; font-size: 14px; font-weight: 600; color: #111827;">${code}</td>
      </tr>
      <tr>
        <td style="padding: 10px 14px; font-size: 13px; color: #6b7280; border-top: 1px solid #e5e7eb;">Company Login Email</td>
        <td style="padding: 10px 14px; font-size: 14px; font-weight: 600; color: #111827; border-top: 1px solid #e5e7eb;">${email}</td>
      </tr>
      <tr>
        <td style="padding: 10px 14px; font-size: 13px; color: #6b7280; border-top: 1px solid #e5e7eb;">Temporary Password</td>
        <td style="padding: 10px 14px; font-size: 15px; font-family: monospace; font-weight: 700; color: #111827; border-top: 1px solid #e5e7eb;">${tempPassword}</td>
      </tr>
      <tr>
        <td style="padding: 10px 14px; font-size: 13px; color: #6b7280; border-top: 1px solid #e5e7eb;">Validity</td>
        <td style="padding: 10px 14px; font-size: 14px; color: #111827; border-top: 1px solid #e5e7eb;">${hours} hours (single-use)</td>
      </tr>
    </table>
    <p style="margin: 0 0 20px;">
      <a href="${loginUrl}" style="display: inline-block; background: #1d4ed8; color: #ffffff; text-decoration: none; font-weight: 600; padding: 11px 20px; border-radius: 6px;">Sign In to AnviOne HRMS</a>
    </p>
    <p style="margin: 0 0 10px; font-size: 13px; color: #374151;">
      <strong>Mandatory First-Login Step:</strong> Immediately after signing in with this temporary password, you will be required to choose and confirm your own personal password. Your temporary password will be invalidated right away.
    </p>
    <p style="margin: 0 0 10px; font-size: 13px; color: #6b7280;">
      <strong>Security Notice:</strong> Do not share this password with anyone, including HR or IT staff. If this password expires after ${hours} hours, contact HR to issue a replacement.
    </p>
    <p style="margin: 18px 0 0; font-size: 12px; color: #9ca3af;">
      Portal link: ${loginUrl}
    </p>
  </div>
</body>
</html>`;

  const text = [
    heading,
    "",
    `Hello ${input.employeeName},`,
    "",
    introText,
    "",
    `Employee Code: ${input.employeeCode}`,
    `Company Login Email: ${input.officialEmail}`,
    `Temporary Password: ${input.temporaryPassword}`,
    `Validity: ${hours} hours (single-use)`,
    `Portal Login URL: ${input.loginUrl}`,
    "",
    "Mandatory First-Login Step:",
    "Immediately after signing in with this temporary password, you will be required to set and confirm a new personal password. The temporary password will be replaced automatically.",
    "",
    "Security Notice:",
    `Do not share this temporary password with anyone. If it expires after ${hours} hours, contact HR for a replacement.`,
  ].join("\n");

  return { subject, html, text };
}

export interface PasswordResetEmailInput {
  employeeName: string;
  resetUrl: string;
  expiresMinutes?: number;
}

export function buildPasswordResetEmail(
  input: PasswordResetEmailInput,
): RenderedEmail {
  const minutes = input.expiresMinutes ?? 15;
  const name = escapeHtml(input.employeeName);
  const resetUrl = escapeHtml(input.resetUrl);

  const subject = `AnviOne HRMS — Password Reset Request (Expires in ${minutes} Minutes)`;

  const html = `<!doctype html>
<html lang="en">
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; color: #1f2937; line-height: 1.6; margin: 0; padding: 24px; background: #f8fafc;">
  <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 28px;">
    <h1 style="margin: 0 0 12px; font-size: 20px; color: #111827;">Reset Your AnviOne HRMS Password</h1>
    <p style="margin: 0 0 16px;">Hello ${name},</p>
    <p style="margin: 0 0 18px;">
      We received a request to reset the password for your AnviOne HRMS employee account. Click the button below to choose a new password.
    </p>
    <p style="margin: 0 0 18px;">
      <a href="${resetUrl}" style="display: inline-block; background: #1d4ed8; color: #ffffff; text-decoration: none; font-weight: 600; padding: 11px 20px; border-radius: 6px;">Reset Password</a>
    </p>
    <p style="margin: 0 0 12px; font-size: 13px; color: #374151;">
      <strong>Expiry Notice:</strong> This reset link is single-use and will expire in <strong>${minutes} minutes</strong>. Once you set a new password, your previous password will be replaced and any existing sessions will be signed out.
    </p>
    <p style="margin: 0 0 12px; font-size: 13px; color: #6b7280;">
      <strong>Didn't request this?</strong> If you did not request a password reset, you can safely ignore this email — your current password will remain unchanged. If you suspect unauthorised access, notify HR or IT security immediately.
    </p>
    <p style="margin: 18px 0 0; font-size: 12px; color: #9ca3af; word-break: break-all;">
      If the button above does not open, copy and paste this link into your browser:<br />
      ${resetUrl}
    </p>
  </div>
</body>
</html>`;

  const text = [
    "Reset Your AnviOne HRMS Password",
    "",
    `Hello ${input.employeeName},`,
    "",
    "We received a request to reset the password for your AnviOne HRMS employee account.",
    "",
    `Reset Link (expires in ${minutes} minutes, single-use):`,
    input.resetUrl,
    "",
    `Expiry Notice: This link is valid for ${minutes} minutes only. Once used, your old password is replaced immediately.`,
    "",
    "Security Warning:",
    "If you did not request a password reset, please ignore this email. Your existing password will remain unchanged.",
  ].join("\n");

  return { subject, html, text };
}

export interface CandidateInvitationEmailInput {
  candidateName: string;
  invitationUrl: string;
  expiresHours?: number;
}

export function buildCandidateInvitationEmail(
  input: CandidateInvitationEmailInput,
): RenderedEmail {
  const hours = input.expiresHours ?? 72;
  const name = escapeHtml(input.candidateName);
  const invitationUrl = escapeHtml(input.invitationUrl);

  const subject = "AnviOne HRMS — Complete Your Candidate Onboarding Form";

  const html = `<!doctype html>
<html lang="en">
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; color: #1f2937; line-height: 1.6; margin: 0; padding: 24px; background: #f8fafc;">
  <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 28px;">
    <h1 style="margin: 0 0 12px; font-size: 20px; color: #111827;">Complete Your Onboarding Details</h1>
    <p style="margin: 0 0 16px;">Hello ${name},</p>
    <p style="margin: 0 0 18px;">
      Our HR team has invited you to complete your onboarding profile and upload your required verification documents on the AnviOne Candidate Portal.
    </p>
    <p style="margin: 0 0 18px;">
      <a href="${invitationUrl}" style="display: inline-block; background: #1d4ed8; color: #ffffff; text-decoration: none; font-weight: 600; padding: 11px 20px; border-radius: 6px;">Open Candidate Portal</a>
    </p>
    <p style="margin: 0 0 12px; font-size: 13px; color: #6b7280;">
      This private invitation link is valid for <strong>${hours} hours</strong>. Do not forward this email.
    </p>
    <p style="margin: 18px 0 0; font-size: 12px; color: #9ca3af; word-break: break-all;">
      Invitation link: ${invitationUrl}
    </p>
  </div>
</body>
</html>`;

  const text = [
    "Complete Your Onboarding Details",
    "",
    `Hello ${input.candidateName},`,
    "",
    "Our HR team has invited you to complete your onboarding profile and upload your required verification documents on the AnviOne Candidate Portal.",
    "",
    `Open Candidate Portal (valid for ${hours} hours):`,
    input.invitationUrl,
    "",
    "Do not forward this private invitation link.",
  ].join("\n");

  return { subject, html, text };
}

export interface CandidateVerificationCodeEmailInput {
  candidateName: string;
  code: string;
  expiresMinutes?: number;
}

export function buildCandidateVerificationCodeEmail(
  input: CandidateVerificationCodeEmailInput,
): RenderedEmail {
  const minutes = input.expiresMinutes ?? 10;
  const name = escapeHtml(input.candidateName);
  const code = escapeHtml(input.code);

  const subject = `AnviOne HRMS — Your Candidate Verification Code (${input.code})`;

  const html = `<!doctype html>
<html lang="en">
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; color: #1f2937; line-height: 1.6; margin: 0; padding: 24px; background: #f8fafc;">
  <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 28px;">
    <h1 style="margin: 0 0 12px; font-size: 20px; color: #111827;">Your Candidate Portal Verification Code</h1>
    <p style="margin: 0 0 16px;">Hello ${name},</p>
    <p style="margin: 0 0 18px;">
      Enter the 6-digit verification code below to open your AnviOne HRMS Candidate Onboarding form:
    </p>
    <div style="margin: 0 0 20px; padding: 16px; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; text-align: center; font-family: monospace; font-size: 28px; font-weight: 700; letter-spacing: 0.25em; color: #111827;">
      ${code}
    </div>
    <p style="margin: 0 0 10px; font-size: 13px; color: #6b7280;">
      This code is single-use and expires in <strong>${minutes} minutes</strong>. Do not share it with anyone.
    </p>
  </div>
</body>
</html>`;

  const text = [
    "Your Candidate Portal Verification Code",
    "",
    `Hello ${input.candidateName},`,
    "",
    "Enter the 6-digit verification code below to open your AnviOne HRMS Candidate Onboarding form:",
    "",
    input.code,
    "",
    `This code is single-use and expires in ${minutes} minutes. Do not share it with anyone.`,
  ].join("\n");

  return { subject, html, text };
}

export interface DocumentRejectedEmailInput {
  recipientName: string;
  documentTitle: string;
  documentCategory: string;
  reason: string;
  portalUrl?: string;
  isCandidate?: boolean;
}

export function buildDocumentRejectedEmail(
  input: DocumentRejectedEmailInput,
): RenderedEmail {
  const name = escapeHtml(input.recipientName);
  const docTitle = escapeHtml(input.documentTitle);
  const category = escapeHtml(input.documentCategory.replace(/_/g, " "));
  const reason = escapeHtml(input.reason);
  const portalUrl = input.portalUrl ? escapeHtml(input.portalUrl) : null;

  const subject = `AnviOne HRMS — Action Required: Re-upload Rejected Document (${input.documentTitle})`;

  const actionNote = input.isCandidate
    ? "Please open your Candidate Onboarding Portal using your invitation link and upload a corrected copy of this document. If your previous invitation link has expired, contact HR for a fresh link."
    : "Please sign in to AnviOne HRMS and upload a corrected copy of this document under Documents.";

  const buttonLabel = input.isCandidate
    ? "Open Candidate Portal"
    : "Open Employee Documents";

  const html = `<!doctype html>
<html lang="en">
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; color: #1f2937; line-height: 1.6; margin: 0; padding: 24px; background: #f8fafc;">
  <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 28px;">
    <h1 style="margin: 0 0 12px; font-size: 20px; color: #b91c1c;">Document Rejected — Re-upload Required</h1>
    <p style="margin: 0 0 16px;">Hello ${name},</p>
    <p style="margin: 0 0 18px;">
      Our HR team reviewed your uploaded document and could not verify it. Please re-upload a clear, corrected copy.
    </p>
    <table style="width: 100%; border-collapse: collapse; margin: 0 0 20px; background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px;">
      <tr>
        <td style="padding: 10px 14px; font-size: 13px; color: #7f1d1d; width: 38%;">Document</td>
        <td style="padding: 10px 14px; font-size: 14px; font-weight: 600; color: #111827;">${docTitle}</td>
      </tr>
      <tr>
        <td style="padding: 10px 14px; font-size: 13px; color: #7f1d1d; border-top: 1px solid #fecaca;">Category</td>
        <td style="padding: 10px 14px; font-size: 14px; color: #111827; border-top: 1px solid #fecaca; text-transform: capitalize;">${category}</td>
      </tr>
      <tr>
        <td style="padding: 10px 14px; font-size: 13px; color: #7f1d1d; border-top: 1px solid #fecaca;">Reason for Rejection</td>
        <td style="padding: 10px 14px; font-size: 14px; color: #991b1b; border-top: 1px solid #fecaca;">${reason}</td>
      </tr>
    </table>
    <p style="margin: 0 0 18px; font-size: 14px; color: #374151;">${actionNote}</p>
    ${
      portalUrl
        ? `<p style="margin: 0 0 16px;">
      <a href="${portalUrl}" style="display: inline-block; background: #1d4ed8; color: #ffffff; text-decoration: none; font-weight: 600; padding: 11px 20px; border-radius: 6px;">${buttonLabel}</a>
    </p>`
        : ""
    }
    <p style="margin: 14px 0 0; font-size: 12px; color: #6b7280;">
      If you have any questions about this requirement, please reply to or contact the HR team.
    </p>
  </div>
</body>
</html>`;

  const text = [
    "Document Rejected — Re-upload Required",
    "",
    `Hello ${input.recipientName},`,
    "",
    "Our HR team reviewed your uploaded document and could not verify it. Please re-upload a clear, corrected copy.",
    "",
    `Document: ${input.documentTitle}`,
    `Category: ${input.documentCategory.replace(/_/g, " ")}`,
    `Reason for Rejection: ${input.reason}`,
    "",
    actionNote,
    ...(input.portalUrl ? ["", `Portal Link: ${input.portalUrl}`] : []),
  ].join("\n");

  return { subject, html, text };
}
