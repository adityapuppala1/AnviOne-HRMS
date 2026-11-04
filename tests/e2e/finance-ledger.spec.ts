import { test, expect } from "./support/test";
import { loginAs } from "./support/personas";
import { randomUUID } from "node:crypto";
import pg from "pg";
import AxeBuilder from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";
test.use({ actionTimeout: 15000 });

test("Finance: independent master correction and fiscal-calendar adoption", async ({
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
      [entityId, identity.tenant_id, `Synthetic reviewed ledger ${entityId}`],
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
    await page
      .getByLabel("Currency code (three uppercase letters)")
      .fill("INR");
    await page.getByLabel("Decimal places").fill("2");
    await page
      .getByRole("button", { name: "Adopt functional currency", exact: true })
      .click();
    await page.getByLabel("Account code").fill("1000");
    await page.getByLabel("Account name").fill("Synthetic bank");
    await page
      .getByRole("button", { name: "Add posting account", exact: true })
      .click();
    await page.getByLabel("Period name").fill("Transition");
    await page.getByLabel("Period starts").fill("2026-01-01");
    await page.getByLabel("Period ends").fill("2026-01-31");
    await page
      .getByRole("button", { name: "Add accounting period", exact: true })
      .click();
    await page.getByRole("tab", { name: "Reviews", exact: true }).click();
    const corrections = page.getByRole("region", {
      name: "Reviewed account corrections",
    });
    await expect(corrections).toBeVisible();
    await corrections
      .getByRole("button", { name: /Account to change/ })
      .click();
    await page.getByRole("option", { name: /1000.*Synthetic bank/ }).click();
    await corrections.getByLabel("Proposed account name").fill("Reviewed bank");
    await corrections
      .getByRole("checkbox", { name: "Account remains active" })
      .uncheck();
    await corrections
      .getByLabel("Change rationale")
      .fill("Synthetic correction before opening review");
    await corrections
      .getByLabel("Evidence reference")
      .fill("synthetic-master-evidence");
    await corrections
      .getByRole("button", { name: "Request account review", exact: true })
      .click();
    const own = page.getByRole("article").filter({ hasText: "Reviewed bank" });
    await expect(own).toContainText("Waiting for another authorised reviewer");
    await expect(
      own.getByRole("button", { name: "Approve", exact: true }),
    ).toHaveCount(0);
    await reviewPage.goto(`/finance?entity=${entityId}`);
    await reviewPage.getByRole("tab", { name: "Reviews", exact: true }).click();
    const decision = reviewPage
      .getByRole("article")
      .filter({ hasText: "Reviewed bank" });
    await decision
      .getByLabel("Decision evidence reference")
      .fill("synthetic-independent-decision");
    await decision
      .getByRole("button", { name: "Approve", exact: true })
      .click();
    await expect(decision).toContainText("Applied");
    await page.reload();
    await page.getByRole("tab", { name: "Setup", exact: true }).click();
    await expect(
      page.getByRole("region", { name: "Accounting masters" }),
    ).toContainText("Reviewed bank");
    await page.getByRole("tab", { name: "Reviews", exact: true }).click();
    const fiscal = page.getByRole("region", { name: "Fiscal-year adoption" });
    await fiscal.getByLabel("Fiscal-year name").fill("Reviewed transition");
    await fiscal.getByLabel("Fiscal year starts").fill("2026-01-01");
    await fiscal.getByLabel("Fiscal year ends").fill("2026-01-31");
    await fiscal
      .getByRole("checkbox", { name: /Transition.*2026-01-01/ })
      .check();
    await fiscal
      .getByLabel("Change rationale")
      .fill("Synthetic short transition calendar");
    await fiscal
      .getByLabel("Evidence reference")
      .fill("synthetic-calendar-evidence");
    await fiscal
      .getByRole("button", { name: "Request fiscal-year review", exact: true })
      .click();
    await reviewPage.reload();
    await reviewPage.getByRole("tab", { name: "Reviews", exact: true }).click();
    const calendar = reviewPage
      .getByRole("article")
      .filter({ hasText: "Reviewed transition" });
    await calendar
      .getByLabel("Decision evidence reference")
      .fill("synthetic-calendar-decision");
    await calendar
      .getByRole("button", { name: "Approve", exact: true })
      .click();
    await expect(calendar).toContainText("Applied");
    await page.reload();
    await page.getByRole("tab", { name: "Reviews", exact: true }).click();
    await expect(
      page.getByRole("region", { name: "Fiscal-year adoption" }),
    ).toContainText("Reviewed transition");
    await page.getByRole("tab", { name: "Setup", exact: true }).click();
    await page.getByLabel("Account code").fill("1100");
    await page.getByLabel("Account name").fill("Active bank");
    await page
      .getByRole("button", { name: "Add posting account", exact: true })
      .click();
    await page.getByLabel("Account code").fill("3000");
    await page.getByLabel("Account name").fill("Opening capital");
    await page.getByRole("button", { name: /Account classification/ }).click();
    await page.getByRole("option", { name: "Equity", exact: true }).click();
    await page
      .getByRole("button", { name: "Add posting account", exact: true })
      .click();
    await page.getByRole("tab", { name: "Journals", exact: true }).click();
    const composer = page.getByRole("region", { name: "Prepare journal" });
    async function compose(
      kind: string,
      value: string,
      date: string,
      evidence: string,
    ) {
      await composer.getByRole("button", { name: /Journal source/ }).click();
      await page.getByRole("option", { name: kind, exact: true }).click();
      await composer.getByRole("button", { name: /Posting period/ }).click();
      await page.getByRole("option", { name: /Transition/ }).click();
      await composer.getByLabel("Posting date", { exact: true }).fill(date);
      for (const [position, label] of [
        [1, /1100.*Active bank/],
        [2, /3000.*Opening capital/],
      ] as const) {
        await composer
          .getByRole("button", {
            name: new RegExp(`Account for line ${position}`),
          })
          .click();
        await page.getByRole("option", { name: label }).click();
      }
      await composer
        .getByLabel("Debit for line 1", { exact: true })
        .fill(value);
      await composer
        .getByLabel("Credit for line 2", { exact: true })
        .fill(value);
      await composer.getByLabel("Journal evidence reference").fill(evidence);
      await composer
        .getByRole("button", { name: "Prepare draft", exact: true })
        .click();
      await expect(
        page.getByRole("dialog", { name: "Journal details" }),
      ).toBeVisible();
      await expect(
        page
          .getByRole("dialog")
          .getByRole("button", { name: "Review and post", exact: true }),
      ).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
    async function post(evidence: string) {
      await reviewPage
        .getByRole("tab", { name: "Journals", exact: true })
        .click();
      await reviewPage.reload();
      await reviewPage
        .getByRole("article")
        .filter({ hasText: evidence })
        .getByRole("button", { name: "Inspect journal", exact: true })
        .click();
      const detail = reviewPage.getByRole("dialog", {
        name: "Journal details",
      });
      await detail
        .getByLabel("Review evidence reference")
        .fill(`Independent ${evidence}`);
      await detail
        .getByRole("button", { name: "Review and post", exact: true })
        .click();
      await expect(detail).toContainText("Posted");
      await detail
        .getByRole("button", { name: "Close dialog", exact: true })
        .click();
      await expect(detail).toHaveCount(0);
    }
    await compose(
      "Opening balances",
      "100.00",
      "2026-01-01",
      "synthetic-opening-ledger-evidence",
    );
    await post("synthetic-opening-ledger-evidence");
    await page.reload();
    await compose(
      "Manual journal",
      "20.00",
      "2026-01-02",
      "synthetic-manual-ledger-evidence",
    );
    await post("synthetic-manual-ledger-evidence");
    await page.reload();
    await page
      .getByRole("article")
      .filter({ hasText: "synthetic-manual-ledger-evidence" })
      .getByRole("button", { name: "Inspect journal", exact: true })
      .click();
    const reverse = page.getByRole("dialog", { name: "Journal details" });
    await reverse.getByRole("button", { name: /Reversal period/ }).click();
    await page.getByRole("option", { name: /Transition/ }).click();
    await reverse
      .getByLabel("Reversal date", { exact: true })
      .fill("2026-01-03");
    await reverse
      .getByLabel("Reversal evidence reference")
      .fill("synthetic-reversal-ledger-evidence");
    await reverse
      .getByRole("button", { name: "Prepare linked reversal", exact: true })
      .click();
    await expect(reverse).toContainText("Reversal");
    await reverse
      .getByRole("button", { name: "Close dialog", exact: true })
      .click();
    await expect(reverse).toHaveCount(0);
    await post("synthetic-reversal-ledger-evidence");
    await reviewPage
      .getByRole("tab", { name: "Balances", exact: true })
      .click();
    await reviewPage.getByLabel("As of date").fill("2026-01-31");
    await reviewPage
      .getByRole("button", { name: "View balances", exact: true })
      .click();
    await expect(
      reviewPage.getByRole("region", { name: "Posted trial balance" }),
    ).toContainText("Reviewed opening balances");
    await expect(
      reviewPage.getByRole("row").filter({ hasText: "Active bank" }),
    ).toContainText("100.00");
    await reviewPage
      .getByRole("tab", { name: "Journals", exact: true })
      .click();
    const close = reviewPage.getByRole("region", { name: "Period close" });
    await close.getByRole("button", { name: /Period to close/ }).click();
    await reviewPage.getByRole("option", { name: /Transition/ }).click();
    await close
      .getByLabel("Closing evidence reference")
      .fill("synthetic-close-evidence");
    await close
      .getByRole("button", { name: "Close period", exact: true })
      .click();
    await expect(
      reviewPage
        .getByText("No adopted open period is available.", { exact: true })
        .first(),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Balances", exact: true }).click();
    await page.getByLabel("As of date").fill("2026-01-31");
    await page
      .getByRole("button", { name: "View balances", exact: true })
      .click();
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
          path: `docs/acceptance-evidence/finance/reviewed-${width}-${mode}.png`,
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
