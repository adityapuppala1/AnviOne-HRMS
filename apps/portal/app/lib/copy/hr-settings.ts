export const hrSettingsCopy = {
  page: {
    title: "Settings",
    description: "Manage organization-wide HRMS configurations.",
    noAccess: "HR Settings management requires HR admin permissions.",
  },
  tabs: {
    office: "Office & Location",
    attendance: "Attendance",
    wfh: "Work From Home",
    leave: "Leave Management",
    portal: "Portal & Notifications",
  },
  actions: {
    save: "Save Changes",
    saving: "Saving...",
    saved: "Settings updated successfully.",
    verifyOnMap: "Verify coordinates on Google Maps",
    confirmTitle: "Confirm high-impact settings change",
    confirmCancel: "Review changes",
    confirmProceed: "Confirm and save",
  },
  office: {
    title: "Office location & geofencing",
    hint: "Configure office coordinates and optional radius enforcement for web check-in. Check-out is never blocked by geofencing.",
    nameLabel: "Office name",
    addressLabel: "Office address",
    latLabel: "Office latitude (-90 to 90)",
    lngLabel: "Office longitude (-180 to 180)",
    radiusLabel: "Allowed attendance radius (meters)",
    accuracyLabel: "Max allowed GPS accuracy (meters)",
    geofencingLabel: "Enable office geofencing on check-in",
    geofencingHint:
      "When enabled, non-WFH employees must be within the permitted office radius to check in.",
    attemptsTitle: "Blocked & failed check-in attempts",
    attemptsHint:
      "Audit log of check-in attempts rejected due to radius, GPS accuracy, or denied location permissions.",
    attemptsEmptyTitle: "No blocked check-in attempts",
    attemptsEmptyHint:
      "Rejected check-in attempts from geofencing or location errors will appear here.",
  },
  attendance: {
    title: "Attendance rules & tracking",
    hint: "Control attendance tracking switches, standard working hours, grace period, and half-day/full-day thresholds.",
    enabledLabel: "Attendance tracking enabled",
    enabledHint:
      "Master switch for employee check-in, check-out, and regularization.",
    checkInOutLabel: "Check-in & check-out enabled",
    checkInOutHint:
      "Allow employees to record daily web check-in and check-out punches.",
    geoRequiredLabel: "Require device geolocation on check-in",
    geoRequiredHint:
      "Block check-in if device location permission is denied, unavailable, or times out.",
    regularizationLabel: "Allow attendance regularization requests",
    regularizationHint:
      "Allow employees to submit past-date check-in/out correction requests.",
    workStartLabel: "Office start time",
    workEndLabel: "Office end time",
    graceLabel: "Late arrival grace period (minutes)",
    halfDayLabel: "Half-day threshold (minutes)",
    fullDayLabel: "Full-day working hours (minutes)",
  },
  wfh: {
    title: "Work From Home (WFH)",
    hint: "Enable or disable Work From Home requests. Historical WFH records remain accessible even when disabled.",
    enabledLabel: "Enable Work From Home",
    enabledHint:
      "Allows employees to submit WFH requests and bypasses office radius checks on approved WFH dates while still capturing actual location when granted.",
    approvalLabel: "Require manager/HR approval for WFH",
    approvalHint:
      "When enabled, WFH requests route through manager/HR approval. When off, WFH requests auto-approve.",
  },
  leave: {
    title: "Leave workflow & leave types",
    hint: "Configure leave request controls and active leave types without modifying existing balances or historical leave records.",
    requestsLabel: "Allow new leave requests",
    requestsHint: "When off, employees cannot submit new leave requests.",
    approvalLabel: "Require approval for leave requests",
    approvalHint:
      "When off, valid leave requests with sufficient balance approve automatically.",
    cancelLabel: "Allow employees to cancel leave requests",
    cancelHint:
      "Controls whether employees can cancel pending or upcoming approved leave.",
    typesTitle: "Leave types",
    typesHint:
      "Toggle active leave types. Historical leave records and ledger balances stay intact.",
  },
  portal: {
    title: "Portal access & notifications",
    hint: "Manage portal availability, maintenance mode, announcements, and notification defaults.",
    maintenanceLabel: "Enable maintenance mode",
    maintenanceHint:
      "Restricts portal access for employees and candidates while allowing HR Admins to continue managing settings.",
    maintenanceMsgLabel: "Employee & candidate maintenance message",
    employeePortalLabel: "Employee portal access enabled",
    employeePortalHint:
      "When off, standard employee logins and workspace actions are blocked.",
    candidatePortalLabel: "Candidate portal access enabled",
    candidatePortalHint:
      "Controls access to the onboarding candidate portal challenge and submission APIs.",
    emailNotifyLabel: "Email notifications enabled",
    inAppNotifyLabel: "In-app notifications enabled",
    bannerLabel: "Show organization-wide announcement banner",
    bannerTitleLabel: "Announcement heading",
    bannerMsgLabel: "Announcement message",
  },
  audit: {
    title: "Settings change log",
    hint: "Audited record of configuration changes including who modified each setting and previous/new values.",
    emptyTitle: "No setting changes recorded yet",
    emptyHint: "Changes saved across any Settings section will appear here.",
  },
};
