import type {
  CandidateDraft,
  CandidateDocumentCategory,
  CandidateDocumentStatus,
} from "./index";
import {
  activationReadinessSchema,
  MANDATORY_CANDIDATE_DOCUMENT_CATEGORIES,
} from "./index";

export type ReadinessTask = {
  required: boolean;
  state: "pending" | "blocked" | "completed";
};

export type ReadinessDocument = {
  category: CandidateDocumentCategory;
  status: CandidateDocumentStatus;
};

export function activationReadiness(
  state:
    | "draft"
    | "invited"
    | "in_progress"
    | "submitted"
    | "changes_requested"
    | "approved"
    | "cancelled"
    | "rejected",
  tasks: ReadinessTask[],
  documents?: ReadinessDocument[],
) {
  const required = tasks.filter((task) => task.required);
  const completed = required.filter(
    (task) => task.state === "completed",
  ).length;
  const remaining = required.length - completed;

  const mandatoryVerified = MANDATORY_CANDIDATE_DOCUMENT_CATEGORIES.filter(
    (cat) =>
      documents?.some(
        (doc) => doc.category === cat && doc.status === "verified",
      ),
  );
  const allMandatoryVerified =
    Boolean(documents) &&
    mandatoryVerified.length === MANDATORY_CANDIDATE_DOCUMENT_CATEGORIES.length;

  const documentDetail =
    documents === undefined
      ? "Private upload, scanning and authorized verification are not available."
      : allMandatoryVerified
        ? "All mandatory candidate documents are verified."
        : `${mandatoryVerified.length} of ${MANDATORY_CANDIDATE_DOCUMENT_CATEGORIES.length} mandatory documents verified.`;

  const documentStatus = allMandatoryVerified ? "passed" : "blocked";
  const documentSource = allMandatoryVerified ? "preview" : "external";

  const controls = [
    {
      id: "form",
      label: "Candidate form review",
      status: state === "approved" ? "passed" : "blocked",
      source: "preview",
      detail:
        state === "approved"
          ? "The latest synthetic form submission is approved."
          : "The latest synthetic form submission still needs approval.",
    },
    {
      id: "checklist",
      label: "Required onboarding tasks",
      status: required.length > 0 && remaining === 0 ? "passed" : "blocked",
      source: "preview",
      detail:
        required.length === 0
          ? "No required checklist is configured. Start one before local readiness can complete."
          : remaining === 0
            ? `${completed} of ${required.length} required tasks are complete.`
            : `${remaining} required task${remaining === 1 ? "" : "s"} remain before local readiness is complete.`,
    },
    {
      id: "email_ownership",
      label: "Nominated address ownership",
      status: "blocked",
      source: "external",
      detail: "Local OTP preview is not evidence of delivered-email ownership.",
    },
    {
      id: "identity",
      label: "Identity and official account",
      status: "blocked",
      source: "external",
      detail:
        "Identity evidence and a verified official email are not connected.",
    },
    {
      id: "documents",
      label: "Required documents and checks",
      status: documentStatus,
      source: documentSource,
      detail: documentDetail,
    },
    {
      id: "privacy",
      label: "Privacy and policy approval",
      status: "blocked",
      source: "external",
      detail:
        "Approved notices, purposes and retention controls remain a release gate.",
    },
  ];
  return activationReadinessSchema.parse({
    activationReady: controls.every((control) => control.status === "passed"),
    controls,
  });
}
export const onboardingStarter = [
  {
    label: "Share a fictional collaboration preference",
    owner: "candidate",
    required: true,
    dueOffsetDays: -2,
    prerequisite: null,
  },
  {
    label: "Record a fictional readiness check",
    owner: "hr",
    required: true,
    dueOffsetDays: -1,
    prerequisite: 0,
  },
  {
    label: "Prepare a fictional equipment plan",
    owner: "it",
    required: false,
    dueOffsetDays: 0,
    prerequisite: 1,
  },
  {
    label: "Plan the fictional induction",
    owner: "administration",
    required: true,
    dueOffsetDays: 1,
    prerequisite: 1,
  },
  {
    label: "Arrange a fictional team introduction",
    owner: "manager",
    required: false,
    dueOffsetDays: 2,
    prerequisite: 1,
  },
] as const;
export function submissionChanges(
  before: Partial<CandidateDraft>,
  after: Partial<CandidateDraft>,
) {
  const fields = [
    { key: "preferredName", label: "Preferred name" },
    { key: "introduction", label: "Professional introduction" },
    { key: "acknowledged", label: "Preview acknowledgement" },
    // Documentation / Personal
    { key: "fullNameAsPerAadhaar", label: "Name in Full (As per Aadhaar)" },
    { key: "dobAsPerSsc", label: "DOB (As per SSC Certificate)" },
    { key: "dobIfDifferent", label: "DOB (If Different)" },
    { key: "gender", label: "Gender" },
    { key: "bloodGroup", label: "Blood Group" },
    // Previous Employments Details
    { key: "designationCurrent", label: "Current Designation" },
    { key: "designationPrevious", label: "Previous Designation" },
    { key: "designationBeforePrevious", label: "Designation Before Previous" },
    { key: "totalExp", label: "Total Experience" },
    { key: "previousOrganisationName", label: "Previous Organisation Name" },
    { key: "employmentPeriod", label: "Employment Period" },
    { key: "initialDesignation", label: "Initial Designation" },
    { key: "lastDesignation", label: "Last Designation" },
    // Organisational & Emergency Purpose
    { key: "addressPresent", label: "Present Address" },
    { key: "addressPermanent", label: "Permanent Address" },
    { key: "homeNumber", label: "Home Number" },
    { key: "workNumber", label: "Work Number" },
    { key: "mobile", label: "Mobile" },
    { key: "emailId", label: "Personal Email ID" },
    { key: "fatherName", label: "Father's Name" },
    { key: "fatherProfession", label: "Father's Profession" },
    { key: "motherName", label: "Mother's Name" },
    { key: "motherProfession", label: "Mother's Profession" },
    { key: "maritalStatus", label: "Marital Status" },
    { key: "dateOfAnniversary", label: "Date of Anniversary" },
    { key: "spouseName", label: "Spouse Name" },
    { key: "spouseProfession", label: "Spouse Profession" },
    { key: "spouseDob", label: "Spouse DOB" },
    { key: "firstChildName", label: "1st Child Name" },
    { key: "firstChildDob", label: "1st Child DOB" },
    { key: "secondChildName", label: "2nd Child Name" },
    { key: "secondChildDob", label: "2nd Child DOB" },
    // Educational Details
    { key: "matric10th", label: "Matric (10th)" },
    { key: "matricYearOfPassing", label: "10th Year of Passing" },
    { key: "intermediate12th", label: "Intermediate (12th)" },
    { key: "intermediateYearOfPassing", label: "12th Year of Passing" },
    { key: "diploma", label: "Diploma" },
    { key: "diplomaYearOfPassing", label: "Diploma Year of Passing" },
    { key: "graduation", label: "Graduation" },
    { key: "graduationYearOfPassing", label: "Graduation Year of Passing" },
    { key: "postGraduation", label: "Post Graduation" },
    {
      key: "postGraduationYearOfPassing",
      label: "Post Graduation Year of Passing",
    },
    // Transactional Purpose
    { key: "bankName", label: "Bank Name" },
    { key: "bankAccountNumber", label: "Bank Account #" },
    { key: "bankIfscCode", label: "Bank IFSC Code" },
    { key: "bankBranch", label: "Bank Branch" },
    { key: "bankAccountType", label: "Bank Account Type" },
    // Insurance & Medical / Statutory Purpose
    { key: "aadharNumber", label: "Aadhaar #" },
    { key: "panNumber", label: "PAN #" },
    { key: "esicNumber", label: "ESIC #" },
    { key: "uanNumber", label: "UAN #" },
    { key: "passportNumber", label: "Passport #" },
    // Column (Skills, Hobbies, etc.)
    { key: "skills", label: "Skills" },
    { key: "hobbies", label: "Hobbies" },
    { key: "interests", label: "Interests" },
    { key: "sports", label: "Sports" },
    { key: "achievements", label: "Achievements" },
    // Company Records
    { key: "probationPeriod", label: "Probation Period" },
    { key: "dateOfConfirmation", label: "Date of Confirmation" },
    { key: "ndaStatus", label: "NDA Status" },
    { key: "clientName", label: "Client Name" },
    { key: "employmentCategory", label: "Employment Category" },
  ] as const;
  return fields
    .filter((f) => (before[f.key] ?? "") !== (after[f.key] ?? ""))
    .map((f) => ({
      field: f.key,
      label: f.label,
      before: before[f.key],
      after: after[f.key],
    }));
}
