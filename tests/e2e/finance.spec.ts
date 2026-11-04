import { test, expect } from "./support/test";
import { loginAs } from "./support/personas";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import pg from "pg";
import AxeBuilder from "@axe-core/playwright";

test("Finance: guarded workspace, role isolation, mobile/theme access and revocation", async ({
  page,
}) => {
  process.loadEnvFile(".env");
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.AUTH_MODE !== "demo"
  )
    throw new Error("Synthetic development environment required");
  for (const key of [
    "MIGRATION_DATABASE_URL",
    "FINANCE_OPERATOR_DATABASE_URL",
    "FINANCE_REVIEWER_DATABASE_URL",
  ]) {
    const url = new URL(process.env[key] ?? "");
    if (
      url.hostname !== "127.0.0.1" ||
      url.port !== "55432" ||
      url.pathname !== "/anvione"
    )
      throw new Error("Local Compose database required");
  }
  const admin = new pg.Client({
    connectionString: process.env.MIGRATION_DATABASE_URL,
  });
  const maker = new pg.Client({
    connectionString: process.env.FINANCE_OPERATOR_DATABASE_URL,
  });
  const checker = new pg.Client({
    connectionString: process.env.FINANCE_REVIEWER_DATABASE_URL,
  });
  await Promise.all([admin.connect(), maker.connect(), checker.connect()]);
  let membershipId: string | undefined;
  let membershipVersion = 0;
  try {
    await loginAs(page, "maya");
    await page.goto("/finance");
    await expect(
      page.getByText(
        "Finance is available only in an authorised Founder or Super Admin workspace.",
      ),
    ).toBeVisible();
    expect((await page.request.get("/api/v1/finance/workspace")).status()).toBe(
      403,
    );
    const { rows } = await admin.query(
      "SELECT tenant_id,entity_id FROM identity_binding WHERE issuer=$1 AND subject=$2",
      ["urn:anvione:local-demo", "maya-demo"],
    );
    const id = randomUUID();
    await maker.query(
      "SELECT request_finance_access($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [
        id,
        rows[0].tenant_id,
        rows[0].entity_id,
        "urn:anvione:local-demo",
        "maya-demo",
        "Synthetic Finance browser review",
        "founder",
        ["workspace.read", "accounting.read"],
        null,
        "synthetic identity evidence",
        "synthetic approval evidence",
      ],
    );
    const grant = await checker.query(
      "SELECT review_finance_access($1,true) AS result",
      [id],
    );
    membershipId = grant.rows[0].result.membershipId;
    membershipVersion = (
      await admin.query("SELECT version FROM finance_membership WHERE id=$1", [
        membershipId,
      ])
    ).rows[0].version;
    const me = await (await page.request.get("/api/v1/me")).json();
    const switched = await page.request.post("/api/v1/session/role-context", {
      headers: {
        Origin: "http://127.0.0.1:5173",
        "X-CSRF-Token": me.csrfToken,
      },
      data: { role: "founder" },
    });
    expect(switched.ok()).toBe(true);
    await page.goto("/finance");
    await expect(
      page.getByRole("heading", { name: "ANVI FINANCE", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Entity access verified")).toBeVisible();
    await expect(
      page.getByText(
        "Planned: clean start with independently reviewed opening balances",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Legal entity/ }),
    ).toBeVisible();
    await page.getByRole("button", { name: /Legal entity/ }).click();
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("Escape");
    await mkdir("docs/acceptance-evidence/finance", { recursive: true });
    for (const mode of ["light", "dark"] as const) {
      await page.setViewportSize({ width: 1440, height: 950 });
      if (mode === "dark")
        await page.getByRole("button", { name: "Use dark theme" }).click();
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 950 });
        await expect(
          page.getByRole("heading", { name: "ANVI FINANCE", exact: true }),
        ).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        ).toBe(true);
        const audit = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(
          audit.violations.map((v) => ({
            id: v.id,
            targets: v.nodes.map((n) => n.target),
          })),
        ).toEqual([]);
        await page.screenshot({
          path: `docs/acceptance-evidence/finance/setup-${width}-${mode}.png`,
          fullPage: true,
        });
      }
    }
    await checker.query("SELECT revoke_finance_access($1,$2,$3)", [
      membershipId,
      membershipVersion,
      randomUUID(),
    ]);
    membershipId = undefined;
    expect((await page.request.get("/api/v1/finance/workspace")).status()).toBe(
      401,
    );
    await page.reload();
    await expect(page).toHaveURL(/\/login/);
    await expect(
      page.getByText("Read accounting records", { exact: true }),
    ).toHaveCount(0);
  } finally {
    if (membershipId)
      await checker
        .query("SELECT revoke_finance_access($1,$2,$3)", [
          membershipId,
          membershipVersion,
          randomUUID(),
        ])
        .catch(async () => {
          // Cleanup through admin only in this explicitly guarded synthetic fixture.
          await admin.query(
            "UPDATE finance_membership SET active=false,version=version+1 WHERE id=$1",
            [membershipId],
          );
        });
    await Promise.all([admin.end(), maker.end(), checker.end()]);
  }
});
