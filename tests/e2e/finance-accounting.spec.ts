import { test, expect } from "./support/test";
import { loginAs } from "./support/personas";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import pg from "pg";
import AxeBuilder from "@axe-core/playwright";

test("Finance: explicit accounting masters, persisted setup and pending opening review", async ({
  page,
}) => {
  process.loadEnvFile(".env");
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.AUTH_MODE !== "demo"
  )
    throw new Error("Synthetic development environment required");
  const pools = [
    "MIGRATION_DATABASE_URL",
    "FINANCE_OPERATOR_DATABASE_URL",
    "FINANCE_REVIEWER_DATABASE_URL",
  ].map((name) => {
    const url = new URL(process.env[name] ?? "");
    if (
      url.hostname !== "127.0.0.1" ||
      url.port !== "55432" ||
      url.pathname !== "/anvione"
    )
      throw new Error("Local Compose database required");
    return new pg.Client({ connectionString: process.env[name] });
  });
  const [admin, maker, checker] = pools;
  if (!admin || !maker || !checker)
    throw new Error("Accounting test connections unavailable");
  await Promise.all(pools.map((p) => p.connect()));
  let membershipId: string | undefined;
  const entityId = randomUUID();
  try {
    await loginAs(page, "maya");
    const identity = (
      await admin.query(
        "SELECT tenant_id FROM identity_binding WHERE issuer='urn:anvione:local-demo' AND subject='maya-demo'",
      )
    ).rows[0];
    await admin.query(
      "INSERT INTO legal_entity(id,tenant_id,name) VALUES($1,$2,$3)",
      [entityId, identity.tenant_id, `Synthetic accounting ${entityId}`],
    );
    const requestId = randomUUID();
    await maker.query(
      "SELECT request_finance_access($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [
        requestId,
        identity.tenant_id,
        entityId,
        "urn:anvione:local-demo",
        "maya-demo",
        "Synthetic accounting browser",
        "super_admin",
        ["workspace.read", "accounting.read", "accounting.manage"],
        null,
        "synthetic identity evidence",
        "synthetic approval evidence",
      ],
    );
    membershipId = (
      await checker.query("SELECT review_finance_access($1,true) AS result", [
        requestId,
      ])
    ).rows[0].result.membershipId;
    const me = await (await page.request.get("/api/v1/me")).json();
    expect(
      (
        await page.request.post("/api/v1/session/role-context", {
          headers: {
            Origin: "http://127.0.0.1:5173",
            "X-CSRF-Token": me.csrfToken,
          },
          data: { role: "super_admin" },
        })
      ).ok(),
    ).toBe(true);
    await page.goto(`/finance?entity=${entityId}`);
    await expect(
      page.getByRole("heading", { name: "Accounting masters", exact: true }),
    ).toBeVisible();
    await page
      .getByLabel("Currency code (three uppercase letters)")
      .fill("INR");
    await page.getByLabel("Decimal places").fill("2");
    await page
      .getByRole("button", { name: "Adopt functional currency", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Adopt functional currency",
        exact: true,
      }),
    ).toHaveCount(0);
    await page.getByLabel("Account code").fill("1000");
    await page.getByLabel("Account name").fill("Synthetic bank");
    await page
      .getByRole("button", { name: "Add posting account", exact: true })
      .click();
    await expect(
      page.getByText("Synthetic bank", { exact: false }),
    ).toBeVisible();
    await page.getByLabel("Period name").fill("Transition");
    await page.getByLabel("Period starts").fill("2026-04-01");
    await page.getByLabel("Period ends").fill("2026-04-07");
    await page
      .getByRole("button", { name: "Add accounting period", exact: true })
      .click();
    await expect(
      page.getByText(
        "Accounting masters configured; opening balances pending",
        { exact: true },
      ),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByText("Synthetic bank", { exact: false }),
    ).toBeVisible();
    await expect(
      page.getByText("Opening balances pending independent review", {
        exact: true,
      }),
    ).toBeVisible();
    await page.getByLabel("Period name").fill("Overlap");
    await page.getByLabel("Period starts").fill("2026-04-06");
    await page.getByLabel("Period ends").fill("2026-04-09");
    await page
      .getByRole("button", { name: "Add accounting period", exact: true })
      .click();
    await expect(
      page.getByRole("alert").getByText("Accounting periods cannot overlap."),
    ).toBeVisible();
    await mkdir("docs/acceptance-evidence/finance", { recursive: true });
    for (const mode of ["light", "dark"] as const) {
      await page.setViewportSize({ width: 1440, height: 1000 });
      if (mode === "dark")
        await page.getByRole("button", { name: "Use dark theme" }).click();
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.evaluate(() => window.scrollTo(0, 0));
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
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
          path: `docs/acceptance-evidence/finance/masters-${width}-${mode}.png`,
          fullPage: true,
        });
      }
    }
  } finally {
    if (membershipId)
      await checker.query("SELECT revoke_finance_access($1,1,$2)", [
        membershipId,
        randomUUID(),
      ]);
    await Promise.all(pools.map((p) => p.end()));
  }
});
