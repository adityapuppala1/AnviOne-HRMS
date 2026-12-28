import type { Principal } from "@anvi/authz";
import type { PoolClient } from "@anvi/database";
import type { MailCategory, MailService } from "./mail.service";
import type { RenderedEmail } from "./mail.templates";
import { readRuntimeSettings } from "./settings.store";

export interface RecipientContact {
  employeeId: string;
  name: string;
  email: string;
}

export async function isEmailNotificationsEnabled(
  client: PoolClient,
  actor: Pick<Principal, "tenantId" | "entityId">,
): Promise<boolean> {
  try {
    const runtime = await readRuntimeSettings(
      client,
      actor.tenantId,
      actor.entityId,
    );
    return runtime.emailNotificationsEnabled;
  } catch {
    // Fail open to enabled if a legacy isolated schema query doesn't expose settings.
    return true;
  }
}

export async function lookupNotificationEmployees(
  client: PoolClient,
  actor: Pick<Principal, "tenantId" | "entityId">,
  employeeIds: Array<string | null | undefined>,
): Promise<RecipientContact[]> {
  const uniqueIds = Array.from(
    new Set(employeeIds.filter((id): id is string => Boolean(id && id.trim()))),
  );
  if (uniqueIds.length === 0) return [];
  const { rows } = await client.query<RecipientContact>(
    `SELECT employee_id AS "employeeId", name, email
     FROM resolve_notification_employees($1, $2, $3::uuid[])`,
    [actor.tenantId, actor.entityId, uniqueIds],
  );
  return rows;
}

export async function lookupRoleNotificationRecipients(
  client: PoolClient,
  actor: Pick<Principal, "tenantId" | "entityId">,
  roles: string[],
): Promise<RecipientContact[]> {
  if (roles.length === 0) return [];
  const { rows } = await client.query<RecipientContact>(
    `SELECT employee_id AS "employeeId", name, email
     FROM resolve_role_notification_recipients($1, $2, $3::text[])`,
    [actor.tenantId, actor.entityId, roles],
  );
  return rows;
}

export async function lookupEntityActiveEmployeeEmails(
  client: PoolClient,
  actor: Pick<Principal, "tenantId" | "entityId">,
): Promise<RecipientContact[]> {
  const { rows } = await client.query<RecipientContact>(
    `SELECT employee_id AS "employeeId", name, email
     FROM resolve_entity_active_employee_emails($1, $2)`,
    [actor.tenantId, actor.entityId],
  );
  return rows;
}

export function portalLink(baseOrigin: string, path: string): string {
  const cleanBase = baseOrigin.replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${cleanBase}${cleanPath}`;
}

export async function dispatchWorkflowMail(
  mail: MailService | undefined,
  options: {
    recipients: RecipientContact[];
    excludeEmployeeId?: string;
    category: MailCategory;
    rendered: RenderedEmail;
    correlationId?: string;
  },
): Promise<void> {
  if (!mail) return;

  const seen = new Set<string>();
  const to: string[] = [];
  for (const r of options.recipients) {
    if (
      options.excludeEmployeeId &&
      r.employeeId === options.excludeEmployeeId
    ) {
      continue;
    }
    const clean = r.email.trim();
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      to.push(clean);
    }
  }
  if (to.length === 0) return;

  try {
    await mail.sendMail({
      to,
      ...options.rendered,
      category: options.category,
      correlationId: options.correlationId,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "mail.dispatch_error",
        category: options.category,
        correlationId: options.correlationId ?? null,
        message: error instanceof Error ? error.message : "unknown_error",
      }),
    );
  }
}

export async function dispatchDirectMail(
  mail: MailService | undefined,
  options: {
    to: string | string[];
    category: MailCategory;
    rendered: RenderedEmail;
    correlationId?: string;
  },
): Promise<void> {
  if (!mail) return;
  const raw = Array.isArray(options.to) ? options.to : [options.to];
  const recipients = raw.map((x) => x.trim()).filter(Boolean);
  if (recipients.length === 0) return;
  try {
    await mail.sendMail({
      to: recipients,
      ...options.rendered,
      category: options.category,
      correlationId: options.correlationId,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "mail.dispatch_error",
        category: options.category,
        correlationId: options.correlationId ?? null,
        message: error instanceof Error ? error.message : "unknown_error",
      }),
    );
  }
}
