import { test, expect } from "./support/test";
import { loginAs } from "./support/personas";
import { randomUUID } from "node:crypto";
import pg from "pg";
import AxeBuilder from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";
test.use({ actionTimeout: 15000 });

test("Finance: private supporting files, independent review and withdrawal", async ({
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
            "documents.read",
            "documents.upload",
            "documents.review",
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

    await page.goto(`/finance?entity=${entityId}`);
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
    const upload = detail.getByRole("form", {
      name: "Upload supporting document",
    });
    await upload.getByLabel("Document title").fill("Synthetic tax certificate");
    await upload.getByLabel("Evidence file").setInputFiles({
      name: "synthetic-tax.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\nSynthetic tax evidence\n%%EOF"),
    });
    await upload
      .getByRole("button", { name: "Upload evidence", exact: true })
      .click();
    await expect(
      detail.getByText(
        "File recorded. Independent evidence review is required.",
        { exact: true },
      ),
    ).toBeVisible();
    const evidenceCard = detail
      .getByRole("article")
      .filter({ hasText: "Synthetic tax certificate" });
    await expect(
      evidenceCard.getByRole("button", {
        name: "Accept as evidence",
        exact: true,
      }),
    ).toHaveCount(0);
    const downloading = page.waitForEvent("download");
    await evidenceCard
      .getByRole("link", { name: "Download attachment", exact: true })
      .click();
    const downloaded = await downloading;
    expect(downloaded.suggestedFilename()).toBe("synthetic-tax.pdf");
    await reviewPage.reload();
    await reviewPage
      .getByRole("region", { name: "Reviewed beneficiary register" })
      .getByRole("button", { name: "Inspect beneficiary", exact: true })
      .click();
    const reviewDetail = reviewPage.getByRole("dialog", {
      name: "Beneficiary profile",
      exact: true,
    });
    const reviewDoc = reviewDetail
      .getByRole("article")
      .filter({ hasText: "Synthetic tax certificate" });
    await reviewDoc
      .getByLabel("Evidence decision reference")
      .fill("Synthetic independent document review");
    await reviewDoc
      .getByRole("button", { name: "Accept as evidence", exact: true })
      .click();
    await expect(reviewDoc).toContainText("Accepted as evidence");
    await page.reload();
    await expect(evidenceCard).toContainText("Accepted as evidence");
    await reviewDetail
      .getByRole("button", { name: "Propose profile changes", exact: true })
      .click();
    const correction = reviewPage.getByRole("form", {
      name: "Propose profile changes",
    });
    await correction
      .getByLabel("Display name")
      .fill("Revised evidence supplier");
    await correction
      .getByLabel("Reason for beneficiary change")
      .fill("Synthetic evidence profile update");
    await correction
      .getByLabel("Beneficiary evidence reference")
      .fill("Synthetic newer profile evidence");
    await correction
      .getByRole("button", { name: "Send for independent review", exact: true })
      .click();
    await expect(
      reviewPage.getByText(
        "Proposal recorded. Another authorised identity must review it.",
        { exact: true },
      ),
    ).toBeVisible();
    const party = new URL(page.url()).searchParams.get("beneficiary")!;
    const proposals = await (
      await page.request.get(
        `/api/v1/finance/entities/${entityId}/beneficiary-proposals?beneficiaryId=${party}`,
      )
    ).json();
    const pending = proposals.items.find(
      (p: { evidenceReference: string }) =>
        p.evidenceReference === "Synthetic newer profile evidence",
    );
    expect(pending).toBeTruthy();
    const me = await (await page.request.get("/api/v1/me")).json();
    expect(
      (
        await page.request.post(
          `/api/v1/finance/entities/${entityId}/beneficiary-proposals/${pending.id}/decision`,
          {
            headers: {
              Origin: "http://127.0.0.1:5173",
              "X-CSRF-Token": me.csrfToken,
            },
            data: {
              expectedVersion: pending.version,
              approve: true,
              evidenceReference: "Synthetic independent newer profile",
            },
          },
        )
      ).ok(),
    ).toBe(true);
    await expect(evidenceCard).toContainText("Beneficiary profile changed", {
      timeout: 45000,
    });
    await evidenceCard
      .getByLabel("Evidence decision reference")
      .fill("Synthetic withdrawal reason");
    await evidenceCard
      .getByRole("button", { name: "Withdraw evidence", exact: true })
      .click();
    await expect(evidenceCard).toContainText("Withdrawn");
    await expect(evidenceCard).toContainText(
      "Synthetic independent document review",
    );
    await mkdir("docs/acceptance-evidence/finance", { recursive: true });
    for (const mode of ["light", "dark"] as const) {
      if (mode === "dark") {
        await detail
          .getByRole("button", { name: "Close dialog", exact: true })
          .click();
        await expect(detail).toHaveCount(0);
        await page
          .getByRole("button", { name: "Use dark theme", exact: true })
          .click();
        await register
          .getByRole("button", { name: "Inspect beneficiary", exact: true })
          .click();
      }
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        await evidenceCard.evaluate((node) =>
          node.scrollIntoView({ block: "start" }),
        );
        await expect(
          evidenceCard.getByRole("heading", {
            name: "Synthetic tax certificate",
            exact: true,
          }),
        ).toBeInViewport();
        expect(
          await evidenceCard
            .locator("dd")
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
          path: `docs/acceptance-evidence/finance/evidence-${width}-${mode}.png`,
          fullPage: false,
        });
        if (width === 390) {
          await evidenceCard
            .getByRole("link", { name: "Download attachment", exact: true })
            .scrollIntoViewIfNeeded();
          await expect(
            evidenceCard.getByText(/Synthetic independent document review/),
          ).toBeInViewport();
          await page.screenshot({
            path: `docs/acceptance-evidence/finance/evidence-${width}-${mode}-history.png`,
            fullPage: false,
          });
        }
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
