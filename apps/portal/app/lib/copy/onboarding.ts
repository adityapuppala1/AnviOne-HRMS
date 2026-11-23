// English copy for onboarding screens (UX-02). Keys are stable for later locale resources.
export const candidatesCopy = {
  states: {
    draft: "Draft",
    invited: "Invited",
    in_progress: "In progress",
    submitted: "Ready for review",
    changes_requested: "Changes requested",
    approved: "Form approved",
    cancelled: "Cancelled",
    rejected: "Rejected",
  },
  stats: {
    total: "In your intake",
    totalHint: "Latest records shown",
    review: "Ready for review",
    reviewHint: "Waiting on you",
    changes: "Changes requested",
    changesHint: "Back with the candidate",
    approved: "Form approved",
    approvedHint: "Activation checks next",
  },
  denied: "Candidate intake requires an assigned HR admin workspace.",
  eyebrow: "An introduction. A considered next step.",
  heading: "Make room for someone new.",
  intro:
    "Invite, review and guide your next colleague through their first form.",
  newIntake: "New intake",
  noticeTitle: "Synthetic onboarding preview",
  noticeBody:
    " · Only @anvi.example addresses. The local delivery tray previews messages; no email is sent. Form approval is followed by separate activation checks.",
  ledgerTitle: "Candidate intake",
  ledgerSubtitle: "Latest 50 records in your legal entity.",
  shown: (count: number | string) => `${count} shown`,
  searchLabel: "Search intake",
  searchPlaceholder: "Find a name or nominated address…",
  emptyTitle: "A thoughtful first welcome.",
  emptyBody: "Create a synthetic intake to start the invitation journey.",
  noSelectionTitle: "Every welcome has a story.",
  noSelectionBody:
    "Select an intake to see the form, review history and next action.",
  create: {
    reviewFields:
      "Review all fields. Use a synthetic @anvi.example address and active assignments.",
    failed: "Could not create intake.",
    title: "New candidate intake",
    intro: "Prepare a synthetic welcome for your current legal entity.",
    fullName: "Full name",
    email: "Nominated email",
    emailPlaceholder: "new.colleague@anvi.example",
    role: "Proposed role",
    joiningDate: "Proposed joining date",
    department: "Department",
    location: "Location",
    manager: "Reporting manager",
    select: "Select…",
    cancel: "Cancel",
    creating: "Creating…",
    submit: "Create intake",
  },
  review: {
    reasonTooShort: "Explain the action in at least 10 characters.",
    updateFailed: "Could not update intake.",
    previewUnavailable: "Preview unavailable.",
    eyebrow: "A welcome in progress",
    nominatedAddress: "Nominated address",
    assignment: "Assignment",
    manager: "Manager",
    joiningDate: "Joining date",
    submittedForm: "Submitted form",
    savedDraft: "Saved draft",
    preferredName: "Preferred name:",
    notSupplied: "Not supplied",
    noIntroduction: "The candidate has not added an introduction yet.",
    latestReview: (note: string) => `Latest review: ${note}`,
    submissions: (count: number) =>
      `${count} immutable submission${count === 1 ? "" : "s"}`,
    version: (version: number) => `Version ${version}`,
    reasonLabel: "Action / review reason",
    reasonPlaceholder: "Record the reason; avoid confidential details.",
    rotateInvitation: "Rotate invitation preview",
    createInvitation: "Create invitation preview",
    openTray: "Open delivery tray",
    requestChanges: "Request changes",
    approve: "Approve form",
    cancelIntake: "Cancel intake and revoke access",
    approvalNote:
      "Approval covers this form only. Employee activation and its remaining checks are separate.",
  },
  delivery: {
    title: "Local delivery tray",
    badge: "Development preview · no email sent",
    note: "Only synthetic addresses are supported. These previews expire and are cleared after verification.",
    openInvitation: "Open candidate invitation",
    verificationCode: "Verification code",
    none: "No active preview message. Request a verification code from the latest invitation, then refresh.",
    refresh: "Refresh delivery tray",
  },
};

export const candidateDocumentsCopy = {
  sectionTitle: "Candidate verification documents",
  sectionSubtitle:
    "Verification documents uploaded by the candidate for identity, address, and qualifications.",
  badgeStatus: {
    missing: "Not uploaded",
    pending: "Pending review",
    verified: "Verified",
    rejected: "Changes requested",
  },
  categories: {
    government_id: {
      label: "Government ID",
      description: "Passport, national identity card or driving license.",
      required: true,
    },
    proof_of_address: {
      label: "Proof of Address",
      description: "Utility bill or bank statement dated within 3 months.",
      required: true,
    },
    education_certificate: {
      label: "Highest Education Certificate",
      description: "Degree certificate, diploma or qualification award.",
      required: true,
    },
    previous_employment: {
      label: "Previous Employment Records",
      description:
        "Relieving letter, experience certificate or recent payslips.",
      required: false,
    },
    bank_document: {
      label: "Bank Account Proof (Bank Copy)",
      description:
        "Cancelled cheque or bank passbook front copy showing account number and IFSC.",
      required: false,
    },
    photograph: {
      label: "Candidate Photograph",
      description:
        "Recent passport-size colour photograph with plain light background.",
      required: true,
    },
  },
  download: "Download document",
  reviewButton: "Review document",
  verifiedHint: "This document has been verified by HR and is locked.",
  dialog: {
    title: "Review candidate document",
    intro:
      "Inspect the candidate-provided document before recording an approval or rejection.",
    decisionLabel: "Review decision",
    verifyOption: "Verify document",
    rejectOption: "Request changes (Reject)",
    reasonLabel: "Review note / reason",
    reasonRequiredHelp:
      "Provide specific feedback on why the document is rejected (minimum 10 characters).",
    reasonOptionalHelp: "Optional note for verification audit log.",
    cancel: "Cancel",
    confirm: "Save review",
    saving: "Saving review…",
  },
  errorMinReason:
    "Rejection requires an explanation of at least 10 characters.",
  reviewFailed: "Could not submit document review.",
};

export const assignedTasksCopy = {
  statuses: {
    pending: "To do",
    blocked: "Blocked",
    completed: "Completed",
  },
  stats: {
    open: "Needs attention",
    openHint: "To do or blocked",
    blocked: "Blocked",
    blockedHint: "Waiting on a prerequisite",
    completed: "Completed",
    completedHint: "Done so far",
  },
  denied: "Assigned onboarding work requires an employee or manager workspace.",
  updateFailed: "Could not update this task.",
  eyebrow: "Assigned onboarding",
  heading: "Work in your name.",
  intro:
    "A private docket of the onboarding steps assigned to you—nothing more.",
  sealMy: "MY",
  sealWork: "WORK",
  docketLabel: "My onboarding tasks",
  kicker: "LIVE DOCKET",
  assigned: (count: number | string) => `${count} assigned`,
  filterLabel: "Filter assigned tasks",
  filters: {
    open: "Needs attention",
    all: "All tasks",
    completed: "Completed",
    blocked: "Blocked",
  },
  emptyTitle: "Your docket is clear.",
  emptyBody: "No assigned tasks match this view.",
  required: "Required",
  optional: "Optional",
  forCandidate: "For",
  waiting: "Waiting for a prerequisite to be completed.",
  latestNote: (note: string) => `Latest note: ${note}`,
  updateLabel: (label: string) => `Update ${label}`,
  updateWork: "Update work",
  dialogTitle: "Update assigned task",
  newStatus: "New task status",
  noteLabel: "Completion / change note",
  noteHelp:
    "Use fictional operational notes only. Candidate contact details are intentionally unavailable here.",
  cancel: "Cancel",
  saving: "Saving…",
  save: "Save task status",
};

export const activationCopy = {
  badge: "Employee Activation",
  readyTitle: "Eligible for Employee Activation",
  readyDescription:
    "Intake form, required checklist tasks, mandatory documents, and local readiness maker-checker are complete. You can now convert this candidate into an active employee.",
  blockedTitle: "Activation Blocked",
  blockedDescription:
    "Complete all prerequisites before employee activation can be initiated.",
  activatedTitle: "Employee Activated",
  activatedDescription: (code: string) =>
    `This candidate has been activated as an employee with issued code ${code}.`,
  viewDirectory: "View in Directory",
  activateCTA: "Activate Employee",
  dialog: {
    title: "Activate Candidate as Employee",
    intro:
      "This action converts the approved intake into an official employee record, allocates a permanent employee code, transfers verified documents to personnel files, and initializes Day-1 baselines.",
    candidateName: "Candidate Name",
    officialEmail: "Official Corporate Email (@anvi.co)",
    emailPlaceholder: "firstname.lastname@anvi.co",
    joiningDate: "Official Date of Joining",
    shiftTemplate: "Day-1 Shift Template (Optional)",
    noShift: "No default shift (schedule later)",
    auditReason: "Activation Reason / Authorization Reference",
    auditReasonPlaceholder:
      "Record the activation approval and authorization reference (min 10 characters)…",
    cancel: "Cancel",
    confirm: "Confirm & Activate",
    activating: "Activating…",
    successTitle: "Employee Activation Complete",
    issuedCode: "Issued Employee Code",
    transferredDocs: "Transferred Personnel Documents",
    done: "Done",
  },
  errors: {
    minReason: "Please enter an activation reason of at least 10 characters.",
    invalidDomain: "Official employee email must end with @anvi.co.",
    failed: "Failed to activate candidate as employee.",
  },
};
