import { test, expect } from "./support/test";
import { loginAs } from "./support/personas";
import { randomUUID } from "node:crypto";
import pg from "pg";
import AxeBuilder from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";
test.use({ actionTimeout: 15000 });

test("Finance: independent beneficiary profiles and immutable history", async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  process.loadEnvFile(".env");
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.AUTH_MODE !== "demo"
  )
    throw new Error("Synthetic development environment required");
  const clients = [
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
  const [admin, maker, checker] = clients;
  if (!admin || !maker || !checker)
    throw new Error("Finance test connections required");
  const context = await browser.newContext();
  const reviewPage = await context.newPage();
  await Promise.all(clients.map((c) => c.connect()));
  const grants: string[] = [];
  const entityId = randomUUID();
  try {
    await loginAs(page, "maya");
    await loginAs(reviewPage, "hr");
    const identity = (
      await admin.query(
        "SELECT tenant_id FROM identity_binding WHERE issuer='urn:anvione:local-demo' AND subject='maya-demo'",
      )
    ).rows[0];
    await admin.query(
      "INSERT INTO legal_entity(id,tenant_id,name) VALUES($1,$2,$3)",
      [entityId, identity.tenant_id, `Synthetic beneficiary ${entityId}`],
    );
    for (const [subject, role, target] of [
      ["maya-demo", "super_admin", page],
      ["kabir-demo", "founder", reviewPage],
    ] as const) {
      const id = randomUUID();
      await maker.query(
        "SELECT request_finance_access($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        [
          id,
          identity.tenant_id,
          entityId,
          "urn:anvione:local-demo",
          subject,
          "Synthetic ledger review",
          role,
          [
            "workspace.read",
            "accounting.read",
            "accounting.manage",
            "journal.prepare",
            "journal.post",
            "period.close",
            "beneficiaries.read",
            "beneficiaries.manage",
          ],
          null,
          "synthetic identity reference",
          "synthetic grant reference",
        ],
      );
      grants.push(
        (
          await checker.query(
            "SELECT review_finance_access($1,true) AS result",
            [id],
          )
        ).rows[0].result.membershipId,
      );
      const me = await (await target.request.get("/api/v1/me")).json();
      expect(
        (
          await target.request.post("/api/v1/session/role-context", {
            headers: {
              Origin: "http://127.0.0.1:5173",
              "X-CSRF-Token": me.csrfToken,
            },
            data: { role },
          })
        ).ok(),
      ).toBe(true);
    }

    await page.goto(`/finance?entity=${entityId}`);
    const form = page.getByRole("form", {
      name: "Propose beneficiary profile",
    });
    await form.getByLabel("Legal name").fill("Synthetic supplier legal");
    await form.getByLabel("Display name").fill("Synthetic supplier display");
    await form
      .getByLabel("Contact email", { exact: true })
      .fill("synthetic@example.test");
    await form.getByLabel("Eligible from").fill("2026-01-01");
    await form
      .getByLabel("Reason for beneficiary change")
      .fill("Synthetic supplier profile review");
    await form
      .getByLabel("Beneficiary evidence reference")
      .fill("synthetic-party-evidence");
    await form
      .getByRole("button", { name: "Send for independent review", exact: true })
      .click();
    await expect(
      page.getByText(
        "Proposal recorded. Another authorised identity must review it.",
        { exact: true },
      ),
    ).toBeVisible();
    const own = page
      .getByRole("article")
      .filter({ hasText: "synthetic-party-evidence" });
    await expect(
      own.getByRole("button", { name: "Apply reviewed profile", exact: true }),
    ).toHaveCount(0);
    await reviewPage.goto(`/finance?entity=${entityId}`);
    const proposal = reviewPage
      .getByRole("article")
      .filter({ hasText: "synthetic-party-evidence" });
    await proposal
      .getByLabel("Beneficiary review evidence")
      .fill("synthetic-independent-party-review");
    await proposal
      .getByRole("button", { name: "Apply reviewed profile", exact: true })
      .click();
    await expect(proposal).toContainText("Applied");
    await page.goto("/finance");
    const register = page.getByRole("region", {
      name: "Reviewed beneficiary register",
    });
    await register
      .getByRole("button", { name: "Inspect beneficiary", exact: true })
      .click();
    const detail = page.getByRole("dialog", {
      name: "Beneficiary profile",
      exact: true,
    });
    await expect(detail).toContainText("synthetic@example.test");
    const stable = page.url();
    expect(new URL(stable).searchParams.get("entity")).toBe(entityId);
    await page.reload();
    await expect(detail).toContainText("Profile version 1");
    expect(page.url()).toBe(stable);
    await detail
      .getByRole("button", { name: "Propose profile changes", exact: true })
      .click();
    await expect(detail).toHaveCount(0);
    const correction = page.getByRole("form", {
      name: "Propose profile changes",
    });
    await correction
      .getByLabel("Display name")
      .fill("Reviewed supplier display");
    await correction
      .getByRole("checkbox", { name: "Entity eligibility active", exact: true })
      .uncheck({ force: true });
    await correction
      .getByLabel("Reason for beneficiary change")
      .fill("Synthetic reviewed deactivation");
    await correction
      .getByLabel("Beneficiary evidence reference")
      .fill("synthetic-deactivate-evidence");
    await correction
      .getByRole("button", { name: "Send for independent review", exact: true })
      .click();
    await expect(
      page.getByText(
        "Proposal recorded. Another authorised identity must review it.",
        { exact: true },
      ),
    ).toBeVisible();
    await reviewPage.reload();
    const change = reviewPage
      .getByRole("article")
      .filter({ hasText: "synthetic-deactivate-evidence" });
    await change
      .getByLabel("Beneficiary review evidence")
      .fill("synthetic-independent-deactivation");
    await change
      .getByRole("button", { name: "Apply reviewed profile", exact: true })
      .click();
    await expect(change).toContainText("Applied");
    await page.reload();
    await register
      .getByRole("button", { name: "Inspect beneficiary", exact: true })
      .click();
    await expect(detail).toContainText("Profile version 2");
    await expect(detail).toContainText("Inactive eligibility");
    await detail
      .getByRole("button", { name: "Close dialog", exact: true })
      .click();
    await expect(detail).toHaveCount(0);
    const history = page.getByRole("region", {
      name: "Beneficiary proposals and history",
    });
    await expect(
      history.getByText("Recorded profile history", { exact: true }),
    ).toBeVisible();
    await expect(history.getByRole("article")).toHaveCount(2);
    await mkdir("docs/acceptance-evidence/finance", { recursive: true });
    for (const mode of ["light", "dark"] as const) {
      if (mode === "dark")
        await page
          .getByRole("button", { name: "Use dark theme", exact: true })
          .click();
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.evaluate(() => window.scrollTo(0, 0));
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        expect(
          await page
            .locator(".finance-profile-values dd")
            .evaluateAll((nodes) =>
              nodes.every((node) => node.getBoundingClientRect().width >= 200),
            ),
        ).toBe(true);
        const axe = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(
          axe.violations.map((v) => ({
            id: v.id,
            targets: v.nodes.map((n) => n.target),
          })),
        ).toEqual([]);
        await page.screenshot({
          path: `docs/acceptance-evidence/finance/beneficiaries-${width}-${mode}.png`,
          fullPage: true,
        });
      }
    }
  } finally {
    for (const id of grants)
      await checker.query("SELECT revoke_finance_access($1,1,$2)", [
        id,
        randomUUID(),
      ]);
    await context.close();
    await Promise.all(clients.map((c) => c.end()));
  }
});
