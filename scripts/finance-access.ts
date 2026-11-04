import { readFile, stat } from "node:fs/promises";
import pg from "pg";
import { z } from "zod";
import { financeAccessRequestSchema } from "../packages/contracts/src/index";

// Input is private JSON on stdin/file, never identity details in command arguments.
const decisionSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    operation: z.literal("request"),
    request: financeAccessRequestSchema,
  }),
  z.strictObject({
    operation: z.literal("review"),
    requestId: z.uuid(),
    approve: z.boolean(),
  }),
  z.strictObject({ operation: z.literal("inspect"), requestId: z.uuid() }),
  z.strictObject({
    operation: z.literal("revoke"),
    membershipId: z.uuid(),
    version: z.number().int().positive(),
    requestId: z.uuid(),
  }),
]);
async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--help") {
    console.log(
      "pnpm finance:access [--file PRIVATE_JSON_PATH] [--apply]\nDefault: validate only. Separate FINANCE_OPERATOR_DATABASE_URL / FINANCE_REVIEWER_DATABASE_URL. See docs/runbooks/finance-access.md.",
    );
    return;
  }
  let file: string | undefined;
  let apply = false;
  for (let index = 0; index < args.length; index++) {
    if (args[index] === "--apply" && !apply) apply = true;
    else if (args[index] === "--file" && !file && args[index + 1])
      file = args[++index];
    else throw new Error("Invalid arguments");
  }
  const max = 16384;
  let raw: string;
  if (file) {
    if ((await stat(file)).size > max) throw new Error("Input limit exceeded");
    raw = await readFile(file, "utf8");
  } else {
    if (process.stdin.isTTY) throw new Error("Provide private JSON input");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > max) throw new Error("Input limit exceeded");
      chunks.push(bytes);
    }
    raw = Buffer.concat(chunks).toString("utf8");
  }
  if (Buffer.byteLength(raw) > max) throw new Error("Input limit exceeded");
  const input = decisionSchema.parse(JSON.parse(raw));
  if (!apply) {
    console.log(
      JSON.stringify({
        operation: input.operation,
        validated: true,
        applied: false,
      }),
    );
    return;
  }
  const key =
    input.operation === "request"
      ? "FINANCE_OPERATOR_DATABASE_URL"
      : "FINANCE_REVIEWER_DATABASE_URL";
  const connectionString = process.env[key];
  const url = new URL(connectionString ?? "");
  const requiredUser =
    input.operation === "request"
      ? "anvione_finance_operator"
      : "anvione_finance_reviewer";
  if (decodeURIComponent(url.username) !== requiredUser)
    throw new Error("Dedicated connection required");
  const syntheticLocal =
    process.env.NODE_ENV === "development" &&
    process.env.AUTH_MODE === "demo" &&
    url.hostname === "127.0.0.1" &&
    url.port === "55432" &&
    url.pathname === "/anvione";
  if (!syntheticLocal && url.searchParams.get("sslmode") !== "verify-full")
    throw new Error("Certificate-validated database TLS required");
  if (
    input.operation === "request" &&
    process.env.NODE_ENV === "production" &&
    input.request.issuer !== process.env.OIDC_ISSUER
  )
    throw new Error("Issuer must match configured OIDC issuer");
  const client = new pg.Client({
    connectionString,
    application_name: `anvione-finance-${input.operation}`,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  try {
    await client.connect();
    let result;
    if (input.operation === "request") {
      const r = input.request;
      result = await client.query(
        "SELECT request_finance_access($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS result",
        [
          r.requestId,
          r.tenantId,
          r.entityId,
          r.issuer,
          r.subject,
          r.displayName,
          r.role,
          r.actions,
          r.expiresAt,
          r.identityEvidence,
          r.approvalEvidence,
        ],
      );
    } else if (input.operation === "review")
      result = await client.query(
        "SELECT review_finance_access($1,$2) AS result",
        [input.requestId, input.approve],
      );
    else if (input.operation === "revoke")
      result = await client.query(
        "SELECT revoke_finance_access($1,$2,$3) AS result",
        [input.membershipId, input.version, input.requestId],
      );
    else
      result = await client.query(
        "SELECT inspect_finance_access($1) AS result",
        [input.requestId],
      );
    console.log(
      JSON.stringify({
        operation: input.operation,
        applied: true,
        result: result.rows[0]?.result,
      }),
    );
  } finally {
    await client.end();
  }
}
main().catch(() => {
  // DB/Zod errors may embed private evidence, issuer/subject or credentials.
  console.error(
    JSON.stringify({
      event: "finance.access_failed",
      message:
        "Operation rejected. Check private input, approved scope and dedicated connection.",
    }),
  );
  process.exitCode = 1;
});
