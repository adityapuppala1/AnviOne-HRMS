const person = (count: number) => (count === 1 ? "person" : "people");

export const homeCopy = {
  summaryLabel: "Workspace summary",
  greeting: (firstName: string | undefined) =>
    `Good to see you, ${firstName ?? ""}`,
  summary: (total: number, teams: number) =>
    `${total} ${person(total)} across ${teams} teams, woven into one workspace.`,
  stats: {
    yourProfile: "Your profile",
    peopleInWorkspace: "People in your workspace",
    departments: "Departments",
    departmentsNote: "Find the team behind the work",
    locations: "Work locations",
    locationsNote: "Connected across your locations",
  },
  recent: {
    title: "New faces, shared purpose",
    subtitle: "Recently joined in your current workspace.",
    viewPeople: "View people",
    colleague: "Colleague",
    department: "Department",
    empty: "No people are visible in this workspace.",
    footnote: (total: number) =>
      `Ordered by joining date · ${total} ${person(total)} in scope`,
  },
  composition: {
    title: "The shape of your team",
    subtitle: "Select a department to explore.",
  },
  locations: {
    title: "A shared place to work",
    subtitle: "People by work location.",
    explore: "Explore",
    count: (count: number) => `${count} ${person(count)}`,
  },
  shortcut: {
    eyebrow: "Your place in the picture",
    title: "Your work profile",
    subtitle: "Work details. Your team. All together.",
    badge: "View profile",
  },
  admin: {
    eyebrow: "Your workspace, in focus",
    subtitleAuditor: "A clear record of your workspace's activity.",
    subtitleAdmin: "Shape the everyday experience for your organization.",
    badgeAuditor: "Auditor workspace",
    badgeAdmin: "Platform admin workspace",
    titleAuditor: "Every change has a story.",
    titleAdmin: "Make AnviOne your own.",
    bodyAuditor:
      "Review sign-ins, role changes and published settings. Filter the record and open an event for its details.",
    bodyAdmin:
      "Choose a palette, update your workspace names and preview the result before publishing.",
    actionAuditor: "View activity",
    actionAdmin: "Customize workspace",
    note: (auditor: boolean) =>
      `This role manages ${auditor ? "activity records" : "workspace configuration"}. Switch to an assigned people role to open employee records.`,
  },
};

export const profileCopy = {
  emailCopied: "Email copied",
  copyUnavailable: "Copy unavailable. Select and copy the email below.",
  backToPeople: "Back to people",
  pageLabel: "Employee profile",
  banner: "Every person brings a perspective.",
  status: {
    activeEmployee: "Active employee",
    notice: "Notice period",
    active: "Active",
  },
  copyEmail: "Copy work email",
  sectionsLabel: "Profile sections",
  tabs: {
    overview: "Overview",
    employment: "Employment",
  },
  overview: {
    title: "The essentials",
    description: "Work details to help you connect.",
    fullName: "Full name",
    workEmail: "Work email",
    department: "Department",
    workLocation: "Work location",
  },
  employment: {
    title: "Employment record",
    description: "Current work assignment and joining details.",
    code: "Employee code",
    designation: "Designation",
    joiningDate: "Joining date",
    status: "Employment status",
    milestone: "Joined the organization",
  },
  privacy:
    "This profile contains work details. Personal and confidential records are not part of the directory.",
  aside: {
    eyebrow: "Part of the team",
    description: "Explore colleagues visible in your workspace.",
    viewDepartment: "View department",
    since: "With the organization since",
  },
};

export const teamsCopy = {
  noAccess: "Your current workspace does not include team or people access.",
  eyebrow: "Different talents. Shared direction.",
  title: "Meet the bigger picture.",
  subtitleEmployee: "Your department and location, based on your own profile.",
  subtitleOther: "Explore the departments and locations within your access.",
  inScope: (total: number) => `${total} ${person(total)} in scope`,
  exploreLabel: "Explore your organization",
  tabs: {
    departments: "Departments",
    locations: "Locations",
  },
  card: {
    inWorkspace: (count: number) =>
      `${count} ${person(count)} in your workspace`,
    share: (percent: number) => `${percent}% of scope`,
  },
  empty: {
    title: (kind: string) => `No ${kind} to show`,
    detail: "Visible assignments will appear here.",
  },
  breakdown: {
    title: "Connected by people",
    subtitle: "Your department composition.",
    note: "Counts reflect your current role. They may represent part of a department or location.",
  },
};

export const peopleCopy = {
  noAccess:
    "This workspace does not include access to the people directory. Choose an assigned people workspace to continue.",
  eyebrow: "People directory",
  searchLabel: "Search directory",
  searchPlaceholder: "Search by name, role, or team…",
  department: "Department",
  location: "Location",
  allDepartments: "All departments",
  allLocations: "All locations",
  total: (total: number | undefined) =>
    `${total ?? "…"} ${total === 1 ? "person" : "people"}`,
  workspaceSuffix: " · Your current workspace",
  clearFilters: "Clear filters",
  displayLabel: "Directory display",
  gridView: "Grid view",
  listView: "List view",
  page: (page: number, pages: number) => `Page ${page} of ${pages}`,
  list: {
    title: "Directory list",
    label: "People list",
    name: "Name",
    role: "Role",
    team: "Team",
    location: "Location",
    status: "Status",
  },
  previousLabel: "Previous page",
  previous: "Previous",
  nextLabel: "Next page",
  next: "Next",
};

export const loginCopy = {
  signInFailed: "Unable to sign in.",
  story: {
    title: "Every person, woven into one workspace.",
    body: "Find colleagues, guide new joiners and keep your organization in step, all from one place.",
    footerBrand: "AnviOne / MyAnvi",
    footerTagline: "Made for your people",
  },
  // Decorative cards floating around the globe; they show what the product does.
  stage: {
    leave: { title: "Leave approved", detail: "Your manager said yes" },
    attendance: { title: "Checked in", detail: "Your day, on record" },
    documents: { title: "Document verified", detail: "HR confirmed it" },
  },
  useLightTheme: "Use light theme",
  useDarkTheme: "Use dark theme",
  badge: "Your people workspace",
  welcome: "Welcome to AnviOne.",
  welcomeSubtitle: "Settle in. Your workday starts here.",
  demoNote: {
    title: "A workspace to explore",
    body: "Meet a synthetic team, switch roles and try the experience. No real employee data.",
  },
  idleSignedOut:
    "You were signed out after a period of inactivity. Sign in to continue.",
  verifyFailed:
    "We could not verify your access. Try again or contact your HR team.",
  tooManyRequests: "Too many sign-in requests. Wait a minute, then try again.",
  serviceUnavailable: "The sign-in service is unavailable.",
  retrying: "Trying again…",
  retry: "Try again",
  preparing: "Preparing sign-in…",
  openingDemo: "Opening your workspace…",
  exploreDemo: "Explore demo workspace",
  personas: {
    title: "Or sign in as",
    body: "Synthetic people, each with only their own roles.",
    allRoles: "Multiple roles",
    signInAs: (name: string, role: string) => `Sign in as ${name} (${role})`,
    opening: (name: string) => `Opening ${name}’s workspace…`,
  },
  microsoft: "Sign in with Microsoft",
  helpIdentity: "Use the company identity approved by your HR team.",
  helpInvite: "New here? Your account starts with an invitation.",
  accessNote: "Access is limited to your assigned workspace.",
  footerBrand: "AnviOne · People, connected.",
  signInHelp: "Sign-in help",
  help: {
    title: "Getting into your workspace",
    teamQuestion: "Already part of the team?",
    teamAnswer:
      "Use the company account approved by HR. If sign-in fails, ask HR or your identity administrator to confirm your access.",
    joiningQuestion: "Joining the organization?",
    joiningAnswer:
      "Employee access begins after HR approves your activation and binds your company identity. There is no public signup.",
    previewQuestion: "Exploring the preview?",
    previewAnswer:
      "The demo opens a synthetic HR workspace. Use your avatar to try other assigned roles.",
  },
  employeeLogin: {
    title: "Employee Sign In",
    emailLabel: "Company Email",
    emailPlaceholder: "name@anvi.co",
    passwordLabel: "Password",
    passwordPlaceholder: "Enter your password",
    showPassword: "Show password",
    hidePassword: "Hide password",
    signInSubmit: "Sign In",
    signingIn: "Signing in…",
    signInNote:
      "First-time sign-in? Enter the temporary password provided by HR — you will be asked to choose a new password.",
    forgotPasswordLink: "Forgot password?",
    setPasswordTitle: "Set your new password",
    setPasswordSubtitle: (name: string) =>
      `Welcome, ${name}. Replace the temporary password from HR with a personal password to finish setup.`,
    newPasswordLabel: "New Password",
    newPasswordPlaceholder: "At least 10 characters",
    confirmPasswordLabel: "Confirm New Password",
    confirmPasswordPlaceholder: "Re-enter your new password",
    passwordPolicyHint:
      "Minimum 10 characters with uppercase, lowercase, a number, and a special character.",
    passwordMismatch: "New password and confirm password must match.",
    setPasswordSubmit: "Save Password & Sign In",
    savingPassword: "Saving password…",
    backToSignIn: "Back to sign in",
    forgotTitle: "Reset your password",
    forgotSubtitle:
      "Enter your registered company Outlook email. We will generate a single-use reset link valid for 15 minutes.",
    forgotSubmit: "Send Reset Link",
    sendingReset: "Sending reset link…",
    resetPageTitle: "Choose a new password",
    resetPageSubtitle: (email: string) =>
      `Create a new password for ${email}. Your previous password will be replaced immediately.`,
    resetSubmit: "Update Password",
    updatingPassword: "Updating password…",
    resetExpiredTitle: "Reset link unavailable",
    requestNewReset: "Request a new reset link",
    passwordUpdatedTitle: "Password updated",
    passwordUpdatedBody:
      "Your password has been replaced. Sign in using your company email and new password.",
    goToSignIn: "Go to Sign In",
  },
};

export const notFoundCopy = {
  eyebrow: "404 · PAGE NOT FOUND",
  title: "Let’s get you back to your workspace.",
  body: "This page may have moved, or the address may be incomplete.",
  home: "Return home",
};

// Anvi Assist: next steps are computed from the person's own access; the AI
// helper is shown as off until its privacy and security review is complete.
export const assistCopy = {
  label: "Anvi Assist",
  title: "Anvi Assist",
  aiOff: "AI helper is off",
  aiNote:
    "Questions about policy, answered with sources, are planned. The helper stays off until privacy and security review is complete.",
  stepsTitle: "Suggested next steps",
  noSteps: "Nothing needs you right now.",
  steps: {
    approvals: (count: number) => ({
      title: `Review ${count} waiting ${count === 1 ? "decision" : "decisions"}`,
      detail: "Leave, attendance, documents and onboarding",
    }),
    leave: { title: "Request leave", detail: "See your balance first" },
    attendance: { title: "Check in", detail: "Record today's attendance" },
    documents: {
      title: "Add a document",
      detail: "PDF, PNG or JPEG up to 5 MB",
    },
    holidays: {
      title: "View the holiday calendar",
      detail: "Plan around days off",
    },
  },
};
