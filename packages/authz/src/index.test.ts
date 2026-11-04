import { describe, expect, it } from "vitest";
import {
  scopeFor,
  canSwitch,
  permissionsFor,
  type Principal,
  type Permission,
} from "./index";
import type { Role } from "@anvi/contracts";
const actor: Principal = {
  actorId: "actor",
  employeeId: "employee",
  tenantId: "tenant",
  entityId: "entity",
  role: "hr_admin",
  roles: ["hr_admin", "employee"],
  name: "Synthetic",
};
describe("deny-by-default role contexts", () => {
  it("allows Finance entry only in an explicitly active finance role", () => {
    for (const role of ["founder", "super_admin"] as Role[]) {
      const privileged = { ...actor, role, roles: [role, "employee" as const] };
      expect(scopeFor(privileged, "finance.enter" as Permission)).toBe(
        "entity",
      );
      expect(
        scopeFor(
          { ...privileged, role: "employee" },
          "finance.enter" as Permission,
        ),
      ).toBeUndefined();
      expect(scopeFor(privileged, "organization.write")).toBeUndefined();
    }
  });
  it("does not infer Finance entry from any existing HRMS role", () => {
    for (const role of [
      "employee",
      "manager",
      "hr_admin",
      "platform_admin",
      "auditor",
    ] as const) {
      expect(
        scopeFor(
          { ...actor, role, roles: [role] },
          "finance.enter" as Permission,
        ),
      ).toBeUndefined();
    }
  });
  it("reduces scope after a role switch", () => {
    expect(scopeFor(actor, "directory.read")).toBe("entity");
    expect(scopeFor({ ...actor, role: "employee" }, "directory.read")).toBe(
      "self",
    );
  });
  it("rejects roles not granted to the actor", () => {
    expect(canSwitch(actor, "platform_admin")).toBe(false);
    expect(permissionsFor({ ...actor, role: "platform_admin" })).toEqual([]);
  });
  it("configuration authority does not expose employee records or audit", () => {
    const admin = {
      ...actor,
      role: "platform_admin" as const,
      roles: ["platform_admin" as const],
    };
    expect(permissionsFor(admin)).toEqual(["branding.write", "admin.read"]);
  });
  it("keeps auditors read-only", () => {
    expect(
      permissionsFor({ ...actor, role: "auditor", roles: ["auditor"] }),
    ).toEqual(["audit.read", "admin.read"]);
  });
  it("limits organization maintenance to an assigned HR context", () => {
    expect(scopeFor(actor, "organization.write")).toBe("entity");
    for (const role of [
      "employee",
      "manager",
      "platform_admin",
      "auditor",
    ] as const) {
      const other = { ...actor, role, roles: [role] };
      expect(scopeFor(other, "organization.read")).toBeUndefined();
      expect(scopeFor(other, "organization.write")).toBeUndefined();
    }
    expect(
      scopeFor({ ...actor, roles: ["employee"] }, "organization.write"),
    ).toBeUndefined();
  });
  it("shows workforce insights to managers (team) and HR (organization) only", () => {
    expect(scopeFor(actor, "insights.read")).toBe("entity");
    expect(
      scopeFor(
        { ...actor, role: "manager", roles: ["manager"] },
        "insights.read",
      ),
    ).toBe("team");
    for (const role of ["employee", "platform_admin", "auditor"] as const)
      expect(
        scopeFor({ ...actor, role, roles: [role] }, "insights.read"),
      ).toBeUndefined();
  });
  it("lets managers run team reports, and only HR export them", () => {
    const manager = {
      ...actor,
      role: "manager" as const,
      roles: ["manager" as const],
    };
    expect(scopeFor(actor, "report.run")).toBe("entity");
    expect(scopeFor(actor, "report.export")).toBe("entity");
    expect(scopeFor(manager, "report.run")).toBe("team");
    expect(scopeFor(manager, "report.export")).toBeUndefined();
    for (const role of ["employee", "platform_admin", "auditor"] as const) {
      expect(
        scopeFor({ ...actor, role, roles: [role] }, "report.run"),
      ).toBeUndefined();
      expect(
        scopeFor({ ...actor, role, roles: [role] }, "report.export"),
      ).toBeUndefined();
    }
  });
  it("grants only self-scoped onboarding work to employee contexts", () => {
    for (const role of ["employee", "manager"] as const)
      expect(
        scopeFor({ ...actor, role, roles: [role] }, "onboarding.task.update"),
      ).toBe("self");
    expect(scopeFor(actor, "onboarding.task.update")).toBeUndefined();
    expect(
      scopeFor(
        { ...actor, role: "auditor", roles: ["auditor"] },
        "onboarding.task.update",
      ),
    ).toBeUndefined();
  });
});
