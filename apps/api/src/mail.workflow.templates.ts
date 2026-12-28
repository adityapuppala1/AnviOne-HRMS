import type { RenderedEmail } from "./mail.templates";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

interface ShellOptions {
  badge?: string;
  heading: string;
  greetingName?: string;
  intro: string;
  rows?: Array<{ label: string; value: string }>;
  note?: { label: string; value: string };
  ctaLabel: string;
  ctaUrl: string;
  footer?: string;
}

function renderBrandedEmail(options: ShellOptions): RenderedEmail {
  const badge = options.badge ? escapeHtml(options.badge) : "AnviOne HRMS";
  const heading = escapeHtml(options.heading);
  const greeting = options.greetingName
    ? `Hello ${escapeHtml(options.greetingName)},`
    : "Hello,";
  const intro = escapeHtml(options.intro);
  const ctaLabel = escapeHtml(options.ctaLabel);
  const ctaUrl = escapeHtml(options.ctaUrl);
  const footer = escapeHtml(
    options.footer ??
      "This is an automated notification from AnviOne HRMS. Sign in to view full details.",
  );

  const detailRowsHtml =
    options.rows && options.rows.length > 0
      ? `<table role="presentation" style="width:100%;border-collapse:collapse;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;margin:20px 0;">
${options.rows
  .map(
    (r, idx) =>
      `  <tr>
    <td style="padding:10px 16px;font-size:13px;color:#475569;${idx === options.rows!.length - 1 ? "" : "border-bottom:1px solid #e2e8f0;"}width:170px;">${escapeHtml(r.label)}</td>
    <td style="padding:10px 16px;font-size:14px;color:#0f172a;font-weight:600;${idx === options.rows!.length - 1 ? "" : "border-bottom:1px solid #e2e8f0;"}">${escapeHtml(r.value)}</td>
  </tr>`,
  )
  .join("\n")}
</table>`
      : "";

  const noteHtml = options.note
    ? `<div style="margin:16px 0;padding:14px 16px;background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;">
  <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#9a3412;margin-bottom:4px;">${escapeHtml(options.note.label)}</div>
  <div style="font-size:14px;line-height:1.55;color:#431407;white-space:pre-line;">${escapeHtml(options.note.value)}</div>
</div>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:24px auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#0f172a;padding:20px 28px;color:#ffffff;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#94a3b8;">${badge}</div>
      <h1 style="margin:6px 0 0;font-size:20px;font-weight:600;color:#ffffff;">${heading}</h1>
    </div>
    <div style="padding:28px;">
      <p style="margin:0 0 14px;font-size:15px;line-height:1.6;">${greeting}</p>
      <p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#334155;">${intro}</p>
      ${detailRowsHtml}
      ${noteHtml}
      <div style="margin:24px 0;">
        <a href="${ctaUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:8px;">${ctaLabel}</a>
      </div>
      <p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:#64748b;">${footer}</p>
    </div>
  </div>
</body>
</html>`;

  const textLines = [
    options.heading,
    "",
    options.greetingName ? `Hello ${options.greetingName},` : "Hello,",
    "",
    options.intro,
    "",
    ...(options.rows ?? []).map((r) => `${r.label}: ${r.value}`),
    ...(options.note ? ["", `${options.note.label}:`, options.note.value] : []),
    "",
    `${options.ctaLabel}: ${options.ctaUrl}`,
  ];

  return {
    subject: options.heading,
    html,
    text: textLines.join("\n"),
  };
}

export function buildCandidateChangesRequestedEmail(input: {
  candidateName: string;
  reason: string;
  portalUrl: string;
}): RenderedEmail {
  const rendered = renderBrandedEmail({
    badge: "AnviOne Candidate Portal",
    heading:
      "Action Required — Updates Requested on Your Onboarding Submission",
    greetingName: input.candidateName,
    intro:
      "Our HR team reviewed your onboarding submission and requested updates before verification can be completed.",
    note: { label: "Reviewer Note", value: input.reason },
    ctaLabel: "Open Candidate Portal",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject:
      "AnviOne Onboarding — Action Required: Updates Requested on Your Submission",
  };
}

export function buildOnboardingTaskAssignedEmail(input: {
  assigneeName: string;
  candidateName: string;
  taskTitle: string;
  category: string;
  dueOn?: string | null;
  portalUrl: string;
}): RenderedEmail {
  const rendered = renderBrandedEmail({
    badge: "AnviOne Onboarding",
    heading: `Onboarding Task Assigned: ${input.taskTitle}`,
    greetingName: input.assigneeName,
    intro: `An onboarding checklist task has been assigned to you for incoming joiner ${input.candidateName}.`,
    rows: [
      { label: "Candidate", value: input.candidateName },
      { label: "Task", value: input.taskTitle },
      { label: "Category", value: input.category },
      ...(input.dueOn ? [{ label: "Due Date", value: input.dueOn }] : []),
    ],
    ctaLabel: "View Onboarding Tasks",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne HRMS — Onboarding Task Assigned (${input.taskTitle})`,
  };
}

export function buildRecruitInterviewEmail(input: {
  action: "scheduled" | "rescheduled" | "cancelled" | "updated";
  requisitionTitle: string;
  candidateName: string;
  roundName: string;
  startsAt: string;
  mode: string;
  locationOrLink?: string | null;
  portalUrl: string;
}): RenderedEmail {
  const actionLabel =
    input.action === "scheduled"
      ? "Scheduled"
      : input.action === "rescheduled"
        ? "Rescheduled"
        : input.action === "cancelled"
          ? "Cancelled"
          : "Updated";
  const rendered = renderBrandedEmail({
    badge: "AnviOne Recruitment",
    heading: `Interview ${actionLabel}: ${input.candidateName} (${input.roundName})`,
    intro: `An interview panel slot for ${input.requisitionTitle} has been ${actionLabel.toLowerCase()}.`,
    rows: [
      { label: "Role", value: input.requisitionTitle },
      { label: "Candidate", value: input.candidateName },
      { label: "Round", value: input.roundName },
      { label: "Schedule", value: input.startsAt },
      { label: "Mode", value: input.mode },
      ...(input.locationOrLink
        ? [{ label: "Location / Link", value: input.locationOrLink }]
        : []),
    ],
    ctaLabel: "Open Recruitment",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne Recruitment — Interview ${actionLabel}: ${input.candidateName} (${input.roundName})`,
  };
}

export function buildDocumentVerifiedEmail(input: {
  recipientName: string;
  documentLabel: string;
  portalUrl: string;
  isCandidate?: boolean;
}): RenderedEmail {
  const rendered = renderBrandedEmail({
    badge: input.isCandidate ? "AnviOne Candidate Portal" : "AnviOne HRMS",
    heading: `Document Verified: ${input.documentLabel}`,
    greetingName: input.recipientName,
    intro: `Your uploaded document "${input.documentLabel}" has been reviewed and verified by HR.`,
    rows: [
      { label: "Document", value: input.documentLabel },
      { label: "Verification Status", value: "Verified" },
    ],
    ctaLabel: input.isCandidate ? "Open Candidate Portal" : "Open Documents",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne HRMS — Document Verified (${input.documentLabel})`,
  };
}

export function buildProfileChangeDecidedEmail(input: {
  employeeName: string;
  status: "approved" | "rejected" | "applied";
  reason?: string | null;
  portalUrl: string;
}): RenderedEmail {
  const statusLabel =
    input.status === "approved"
      ? "Approved"
      : input.status === "applied"
        ? "Applied"
        : "Rejected";
  const rendered = renderBrandedEmail({
    badge: "AnviOne My Details",
    heading: `Personal Details Change Request ${statusLabel}`,
    greetingName: input.employeeName,
    intro: `Your submitted personal details update request has been ${statusLabel.toLowerCase()} by HR. Sign in to review your current profile status.`,
    rows: [{ label: "Request Status", value: statusLabel }],
    note: input.reason
      ? { label: "Reviewer Note", value: input.reason }
      : undefined,
    ctaLabel: "Open My Details",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne HRMS — Personal Details Request ${statusLabel}`,
  };
}

export function buildLeaveRequestedEmail(input: {
  employeeName: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  days: number;
  portalUrl: string;
}): RenderedEmail {
  const rendered = renderBrandedEmail({
    badge: "AnviOne Leave",
    heading: `Leave Request Pending Approval — ${input.employeeName}`,
    intro: `${input.employeeName} has submitted a leave request that requires your review.`,
    rows: [
      { label: "Employee", value: input.employeeName },
      { label: "Leave Type", value: input.leaveType },
      { label: "Dates", value: `${input.startDate} to ${input.endDate}` },
      { label: "Duration", value: `${input.days} day(s)` },
    ],
    ctaLabel: "Review Leave Request",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne Leave — Approval Needed for ${input.employeeName} (${input.startDate})`,
  };
}

export function buildLeaveDecidedEmail(input: {
  employeeName: string;
  status: "approved" | "rejected" | "cancelled";
  leaveType: string;
  startDate: string;
  endDate: string;
  days: number;
  reason?: string | null;
  portalUrl: string;
}): RenderedEmail {
  const label =
    input.status === "approved"
      ? "Approved"
      : input.status === "rejected"
        ? "Rejected"
        : "Cancelled";
  const rendered = renderBrandedEmail({
    badge: "AnviOne Leave",
    heading: `Leave Request ${label}`,
    greetingName: input.employeeName,
    intro: `Your ${input.leaveType} leave request has been ${label.toLowerCase()}.`,
    rows: [
      { label: "Leave Type", value: input.leaveType },
      { label: "Dates", value: `${input.startDate} to ${input.endDate}` },
      { label: "Duration", value: `${input.days} day(s)` },
      { label: "Decision", value: label },
    ],
    note: input.reason
      ? { label: "Decision Note", value: input.reason }
      : undefined,
    ctaLabel: "View Leave",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne Leave — Request ${label} (${input.startDate})`,
  };
}

export function buildAttendanceCorrectionRequestedEmail(input: {
  employeeName: string;
  workDate: string;
  requestedAction: string;
  portalUrl: string;
}): RenderedEmail {
  const rendered = renderBrandedEmail({
    badge: "AnviOne Attendance",
    heading: `Attendance Correction Pending — ${input.employeeName}`,
    intro: `${input.employeeName} submitted an attendance correction request requiring your approval.`,
    rows: [
      { label: "Employee", value: input.employeeName },
      { label: "Work Date", value: input.workDate },
      { label: "Requested Change", value: input.requestedAction },
    ],
    ctaLabel: "Review Attendance Corrections",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne Attendance — Correction Request from ${input.employeeName} (${input.workDate})`,
  };
}

export function buildAttendanceCorrectionDecidedEmail(input: {
  employeeName: string;
  workDate: string;
  status: "approved" | "rejected" | "cancelled";
  reason?: string | null;
  portalUrl: string;
}): RenderedEmail {
  const label =
    input.status === "approved"
      ? "Approved"
      : input.status === "rejected"
        ? "Rejected"
        : "Cancelled";
  const rendered = renderBrandedEmail({
    badge: "AnviOne Attendance",
    heading: `Attendance Correction ${label}`,
    greetingName: input.employeeName,
    intro: `Your attendance correction request for ${input.workDate} has been ${label.toLowerCase()}.`,
    rows: [
      { label: "Work Date", value: input.workDate },
      { label: "Decision", value: label },
    ],
    note: input.reason
      ? { label: "Decision Note", value: input.reason }
      : undefined,
    ctaLabel: "Open Attendance",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne Attendance — Correction ${label} (${input.workDate})`,
  };
}

export function buildWfhRequestedEmail(input: {
  employeeName: string;
  startDate: string;
  endDate: string;
  days: number;
  portalUrl: string;
}): RenderedEmail {
  const rendered = renderBrandedEmail({
    badge: "AnviOne Work From Home",
    heading: `Work From Home Request Pending — ${input.employeeName}`,
    intro: `${input.employeeName} submitted a Work From Home request awaiting approval.`,
    rows: [
      { label: "Employee", value: input.employeeName },
      { label: "Dates", value: `${input.startDate} to ${input.endDate}` },
      { label: "Days", value: String(input.days) },
    ],
    ctaLabel: "Review WFH Requests",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne WFH — Request Pending from ${input.employeeName} (${input.startDate})`,
  };
}

export function buildWfhDecidedEmail(input: {
  employeeName: string;
  status: "approved" | "rejected" | "cancelled";
  startDate: string;
  endDate: string;
  reason?: string | null;
  portalUrl: string;
}): RenderedEmail {
  const label =
    input.status === "approved"
      ? "Approved"
      : input.status === "rejected"
        ? "Rejected"
        : "Cancelled";
  const rendered = renderBrandedEmail({
    badge: "AnviOne Work From Home",
    heading: `Work From Home Request ${label}`,
    greetingName: input.employeeName,
    intro: `Your Work From Home request (${input.startDate} to ${input.endDate}) has been ${label.toLowerCase()}.`,
    rows: [
      { label: "Dates", value: `${input.startDate} to ${input.endDate}` },
      { label: "Decision", value: label },
    ],
    note: input.reason
      ? { label: "Decision Note", value: input.reason }
      : undefined,
    ctaLabel: "View Attendance & WFH",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne WFH — Request ${label} (${input.startDate})`,
  };
}

export function buildExpenseSubmittedEmail(input: {
  employeeName: string;
  claimTitle: string;
  amountFormatted: string;
  portalUrl: string;
}): RenderedEmail {
  const rendered = renderBrandedEmail({
    badge: "AnviOne Expenses",
    heading: `Expense Claim Submitted for Approval — ${input.employeeName}`,
    intro: `${input.employeeName} has submitted an expense claim for your review.`,
    rows: [
      { label: "Employee", value: input.employeeName },
      { label: "Claim", value: input.claimTitle },
      { label: "Amount", value: input.amountFormatted },
    ],
    ctaLabel: "Review Expense Claim",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne Expenses — Approval Needed (${input.claimTitle})`,
  };
}

export function buildExpenseDecidedEmail(input: {
  employeeName: string;
  claimTitle: string;
  amountFormatted: string;
  status: "approved" | "rejected";
  reason?: string | null;
  portalUrl: string;
}): RenderedEmail {
  const label = input.status === "approved" ? "Approved" : "Rejected";
  const rendered = renderBrandedEmail({
    badge: "AnviOne Expenses",
    heading: `Expense Claim ${label}`,
    greetingName: input.employeeName,
    intro: `Your expense claim "${input.claimTitle}" has been ${label.toLowerCase()}.`,
    rows: [
      { label: "Claim", value: input.claimTitle },
      { label: "Amount", value: input.amountFormatted },
      { label: "Decision", value: label },
    ],
    note: input.reason
      ? { label: "Reviewer Note", value: input.reason }
      : undefined,
    ctaLabel: "View Expenses",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne Expenses — Claim ${label} (${input.claimTitle})`,
  };
}

export function buildExpensePaidEmail(input: {
  employeeName: string;
  claimTitle: string;
  amountFormatted: string;
  paidOn: string;
  reference: string;
  portalUrl: string;
}): RenderedEmail {
  const rendered = renderBrandedEmail({
    badge: "AnviOne Expenses",
    heading: `Expense Reimbursement Paid — ${input.claimTitle}`,
    greetingName: input.employeeName,
    intro: `Payment has been recorded for your approved expense claim "${input.claimTitle}".`,
    rows: [
      { label: "Claim", value: input.claimTitle },
      { label: "Amount Paid", value: input.amountFormatted },
      { label: "Paid On", value: input.paidOn },
      { label: "Payment Reference", value: input.reference },
    ],
    ctaLabel: "View Expenses",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne Expenses — Reimbursement Paid (${input.claimTitle})`,
  };
}

export function buildExitEmail(input: {
  stage: "submitted" | "accepted" | "completed";
  employeeName: string;
  lastWorkingDay?: string | null;
  portalUrl: string;
}): RenderedEmail {
  const headingMap = {
    submitted: `Resignation / Exit Case Submitted — ${input.employeeName}`,
    accepted: `Resignation Accepted & Clearance Started`,
    completed: `Exit Process Completed`,
  };
  const introMap = {
    submitted: `${input.employeeName} has submitted a resignation / exit request for HR review.`,
    accepted: `Your exit case has been accepted and offboarding clearance tasks are now underway.`,
    completed: `All exit clearance items for ${input.employeeName}'s separation case have been completed.`,
  };
  const rendered = renderBrandedEmail({
    badge: "AnviOne Exits",
    heading: headingMap[input.stage],
    greetingName: input.stage === "submitted" ? undefined : input.employeeName,
    intro: introMap[input.stage],
    rows: [
      { label: "Employee", value: input.employeeName },
      ...(input.lastWorkingDay
        ? [{ label: "Last Working Day", value: input.lastWorkingDay }]
        : []),
    ],
    ctaLabel: "Open Exits",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne HRMS — ${headingMap[input.stage]}`,
  };
}

export function buildHelpdeskEmail(input: {
  event: "created" | "assigned" | "public_reply" | "resolved";
  caseCode: string;
  subjectTitle: string;
  priority: string;
  recipientName?: string;
  replyBody?: string | null;
  portalUrl: string;
}): RenderedEmail {
  const headingMap = {
    created: `New Helpdesk Ticket ${input.caseCode}: ${input.subjectTitle}`,
    assigned: `Helpdesk Ticket ${input.caseCode} Assigned to You`,
    public_reply: `New Reply on Helpdesk Ticket ${input.caseCode}`,
    resolved: `Helpdesk Ticket ${input.caseCode} Resolved`,
  };
  const introMap = {
    created:
      "A new helpdesk case has been raised and added to the support queue.",
    assigned: `Helpdesk ticket ${input.caseCode} has been assigned to you for handling.`,
    public_reply: `There is a new public reply on helpdesk ticket ${input.caseCode}.`,
    resolved: `Your helpdesk ticket ${input.caseCode} has been marked resolved.`,
  };
  const rendered = renderBrandedEmail({
    badge: "AnviOne Helpdesk",
    heading: headingMap[input.event],
    greetingName: input.recipientName,
    intro: introMap[input.event],
    rows: [
      { label: "Ticket Code", value: input.caseCode },
      { label: "Subject", value: input.subjectTitle },
      { label: "Priority", value: input.priority },
    ],
    note: input.replyBody
      ? { label: "Reply", value: input.replyBody }
      : undefined,
    ctaLabel: "Open Helpdesk Ticket",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne Helpdesk — ${headingMap[input.event]}`,
  };
}

export function buildPolicyPublishedEmail(input: {
  policyTitle: string;
  version: number;
  category: string;
  acknowledgementRequired: boolean;
  portalUrl: string;
}): RenderedEmail {
  const rendered = renderBrandedEmail({
    badge: "AnviOne Policies",
    heading: `Policy Published: ${input.policyTitle}`,
    intro: input.acknowledgementRequired
      ? `A company policy has been published and requires your review and acknowledgement.`
      : `A company policy has been published for your reference.`,
    rows: [
      { label: "Policy", value: input.policyTitle },
      { label: "Category", value: input.category },
      { label: "Version", value: `v${input.version}` },
      {
        label: "Acknowledgement",
        value: input.acknowledgementRequired ? "Required" : "Informational",
      },
    ],
    ctaLabel: "Review Policy",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne Policies — ${input.policyTitle} (v${input.version})`,
  };
}

export function buildLearningAssignedEmail(input: {
  employeeName: string;
  courseTitle: string;
  dueOn?: string | null;
  required: boolean;
  portalUrl: string;
}): RenderedEmail {
  const rendered = renderBrandedEmail({
    badge: "AnviOne Learning",
    heading: `Course Assigned: ${input.courseTitle}`,
    greetingName: input.employeeName,
    intro: `A learning course has been assigned to you by HR.`,
    rows: [
      { label: "Course", value: input.courseTitle },
      {
        label: "Requirement",
        value: input.required ? "Mandatory" : "Optional",
      },
      ...(input.dueOn ? [{ label: "Due Date", value: input.dueOn }] : []),
    ],
    ctaLabel: "Open Learning",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne Learning — Assigned: ${input.courseTitle}`,
  };
}

export function buildAssetNoticeEmail(input: {
  event: "issued" | "return_requested";
  employeeName: string;
  assetName: string;
  assetTag: string;
  portalUrl: string;
}): RenderedEmail {
  const isIssued = input.event === "issued";
  const rendered = renderBrandedEmail({
    badge: "AnviOne Assets",
    heading: isIssued
      ? `Asset Assigned: ${input.assetName} (${input.assetTag})`
      : `Asset Return Requested: ${input.assetName} (${input.assetTag})`,
    greetingName: input.employeeName,
    intro: isIssued
      ? `A company asset has been issued to you and recorded under your custody.`
      : `HR has initiated a return request for the company asset assigned to you.`,
    rows: [
      { label: "Asset", value: input.assetName },
      { label: "Tag", value: input.assetTag },
      {
        label: "Status",
        value: isIssued ? "Issued" : "Return Requested",
      },
    ],
    ctaLabel: "View My Assets",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne Assets — ${isIssued ? "Issued" : "Return Requested"}: ${input.assetName}`,
  };
}

export function buildShiftEmail(input: {
  event: "published" | "changed" | "swap_requested" | "swap_decided";
  recipientName?: string;
  summary: string;
  details: Array<{ label: string; value: string }>;
  portalUrl: string;
}): RenderedEmail {
  const titleMap = {
    published: "Shift Roster Published",
    changed: "Published Shift Updated",
    swap_requested: "Shift Swap Request Submitted",
    swap_decided: "Shift Swap Decision Updated",
  };
  const rendered = renderBrandedEmail({
    badge: "AnviOne Shifts",
    heading: titleMap[input.event],
    greetingName: input.recipientName,
    intro: input.summary,
    rows: input.details,
    ctaLabel: "Open Shifts",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne Shifts — ${titleMap[input.event]}`,
  };
}

export function buildPerformanceEmail(input: {
  event: "cycle_opened" | "review_finalised";
  recipientName?: string;
  cycleName: string;
  summary: string;
  portalUrl: string;
}): RenderedEmail {
  const heading =
    input.event === "cycle_opened"
      ? `Performance Cycle Opened: ${input.cycleName}`
      : `Performance Review Finalised: ${input.cycleName}`;
  const rendered = renderBrandedEmail({
    badge: "AnviOne Performance",
    heading,
    greetingName: input.recipientName,
    intro: input.summary,
    rows: [{ label: "Cycle", value: input.cycleName }],
    ctaLabel: "Open Performance",
    ctaUrl: input.portalUrl,
  });
  return {
    ...rendered,
    subject: `AnviOne Performance — ${heading}`,
  };
}
