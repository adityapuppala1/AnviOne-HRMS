import { randomUUID, createHash } from "node:crypto";
import {
  ConflictException,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import {
  scoped,
  audit,
  transaction,
  setContext,
  type PoolClient,
} from "@anvi/database";
import {
  candidateSchema,
  candidateSubmissionSchema,
  candidateDeliverySchema,
  candidateDocumentSchema,
  candidateDocumentReviewSchema,
  type CandidateDocumentCategory,
  MANDATORY_CANDIDATE_DOCUMENT_CATEGORIES,
  activationReadiness,
  localReviewSchema,
  assignedTaskListSchema,
  candidateActivationDossierSchema,
  candidateActivateSchema,
  candidateActivationResultSchema,
  type CandidateDocument,
  type candidateCreateSchema,
  type candidateQuerySchema,
  type candidateActionSchema,
  type candidateReviewSchema,
  type localReviewProposalSchema,
  type localReviewDecisionSchema,
  type candidateTaskAssignmentSchema,
  type assignedTaskUpdateSchema,
} from "@anvi/contracts";
import type { z } from "zod";
import type { Principal } from "@anvi/authz";
import { hash, opaque, type PlatformStore } from "./platform.store";
import { MailService } from "./mail.service";
import {
  buildEmployeeWelcomeEmail,
  buildCandidateInvitationEmail,
  buildDocumentRejectedEmail,
} from "./mail.templates";
import {
  buildCandidateChangesRequestedEmail,
  buildDocumentVerifiedEmail,
  buildOnboardingTaskAssignedEmail,
} from "./mail.workflow.templates";
import {
  dispatchDirectMail,
  dispatchWorkflowMail,
  isEmailNotificationsEnabled,
  lookupNotificationEmployees,
  portalLink,
} from "./mail.notifier";
import { previewKey, seal, unseal } from "./onboarding.crypto";
import { profileKeys, sealValue } from "./profile.crypto";
import {
  generateTemporaryPassword,
  hashPassword,
} from "./employee-auth.crypto";
import { buildOrderBy } from "./sort";
import { readTasks, changeTask } from "./checklist";
import { organizationUnitColumns } from "./organization.store";
import {
  MAX_DOCUMENT_BYTES,
  detectType,
  hasActivePdfContent,
  sanitizeFileName,
} from "./document.validation";
import { type UploadedFile } from "./document.store";
import {
  onboardingStarter,
  type candidateTaskCreateSchema,
  type candidateTaskUpdateSchema,
} from "@anvi/contracts";
const columns = `c.id,c.code,c.name,c.mobile,c.email,c.title,c.joined_on::text AS "joinedOn",c.state,c.version,c.invitation_expires_at AS "invitationExpiresAt",c.review_note AS "reviewNote",c.draft,d.name AS department,l.name AS location,p.name AS manager,c.employee_id AS "employeeId",c.activated_at AS "activatedAt",emp.code AS "employeeCode"`;
const joins = `candidate_case c JOIN org_unit d ON d.id=c.department_id JOIN org_unit l ON l.id=c.location_id JOIN employee e ON e.id=c.manager_id JOIN person p ON p.id=e.person_id LEFT JOIN employee emp ON emp.id=c.employee_id`;
const docColumns = `d.id, d.candidate_id AS "candidateId", d.category, d.title, d.file_name AS "fileName",
  d.content_type AS "contentType", d.size_bytes AS "sizeBytes", d.sha256, d.status, d.version,
  d.review_note AS "reviewNote", d.reviewer_label AS "reviewedBy",
  to_char(d.reviewed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "reviewedAt",
  to_char(d.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "createdAt",
  to_char(d.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "updatedAt"`;
const docReturning = `id, candidate_id AS "candidateId", category, title, file_name AS "fileName",
  content_type AS "contentType", size_bytes AS "sizeBytes", sha256, status, version,
  review_note AS "reviewNote", reviewer_label AS "reviewedBy",
  to_char(reviewed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "reviewedAt",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "updatedAt"`;
const CANDIDATE_SORT = {
  name: "lower(c.name)",
  title: "lower(c.title)",
  joinedOn: "c.joined_on",
  state: "c.state",
  createdAt: "c.created_at",
} as const;
export class OnboardingStore {
  private readonly mail: MailService;
  constructor(
    private readonly platform: PlatformStore,
    mail?: MailService,
  ) {
    this.mail = mail ?? new MailService(platform.config);
  }
  private allow(actor: Principal) {
    this.platform.require(actor, "onboarding.manage");
    return previewKey(this.platform.config);
  }
  private async record(client: PoolClient, id: string, lock = false) {
    if (
      lock &&
      !(
        await client.query(
          "SELECT id FROM candidate_case WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0]
    )
      throw new NotFoundException("This intake record is unavailable.");
    const { rows } = await client.query(
      `SELECT ${columns} FROM ${joins} WHERE c.id=$1`,
      [id],
    );
    if (!rows[0])
      throw new NotFoundException("This intake record is unavailable.");
    const row = rows[0];
    return candidateSchema.parse({
      ...row,
      invitationExpiresAt: row.invitationExpiresAt?.toISOString() ?? null,
      activatedAt: row.activatedAt?.toISOString() ?? null,
    });
  }
  async list(actor: Principal, query: z.infer<typeof candidateQuerySchema>) {
    this.allow(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      const term = `%${query.q.replace(/[\\%_]/g, "\\$&")}%`;
      const where = "c.name ILIKE $1 OR c.email ILIKE $1";
      const total = (
        await client.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM ${joins} WHERE ${where}`,
          [term],
        )
      ).rows[0]!.n;
      const order = buildOrderBy(
        CANDIDATE_SORT,
        query.sort,
        query.dir,
        "c.created_at DESC, c.id",
        "c.id",
      );
      const { rows } = await client.query(
        `SELECT ${columns} FROM ${joins} WHERE ${where} ORDER BY ${order} LIMIT 50`,
        [term],
      );
      return {
        total,
        items: rows.map((row) =>
          candidateSchema.parse({
            ...row,
            invitationExpiresAt: row.invitationExpiresAt?.toISOString() ?? null,
            activatedAt: row.activatedAt?.toISOString() ?? null,
          }),
        ),
      };
    });
  }
  async options(actor: Principal) {
    this.allow(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      const { rows } = await client.query(
        `SELECT ${organizationUnitColumns} FROM org_unit u
         WHERE u.kind IN ('department','location') AND u.active AND u.merged_into_id IS NULL
           AND u.effective_from<=leave_entity_today()
           AND (u.effective_to IS NULL OR u.effective_to>=leave_entity_today())
         ORDER BY u.name LIMIT 500`,
      );
      const managers = await client.query(
        "SELECT id,name FROM employee_directory WHERE status='active' ORDER BY name LIMIT 100",
      );
      const assignees = await client.query(
        "SELECT id,name,title FROM employee_directory WHERE status IN ('active','notice') ORDER BY name,id LIMIT 500",
      );
      return {
        departments: rows.filter((r) => r.kind === "department"),
        locations: rows.filter((r) => r.kind === "location"),
        managers: managers.rows,
        assignees: assignees.rows,
      };
    });
  }
  async readDocuments(
    client: PoolClient,
    candidateId: string,
  ): Promise<CandidateDocument[]> {
    const { rows } = await client.query(
      `SELECT ${docColumns} FROM candidate_document d
       WHERE d.candidate_id = $1 AND d.status <> 'withdrawn'
       ORDER BY d.created_at DESC, d.id`,
      [candidateId],
    );
    return rows.map((r) => candidateDocumentSchema.parse(r));
  }
  async detail(actor: Principal, id: string) {
    this.allow(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      const candidate = await this.record(client, id);
      const { rows } = await client.query(
        `SELECT version,payload,submitted_at AS "submittedAt" FROM candidate_submission WHERE candidate_id=$1 ORDER BY version DESC`,
        [id],
      );
      const tasks = await readTasks(client, id);
      const documents = await this.readDocuments(client, id);
      const reviews = await client.query(
        `SELECT id,state,version,proposed_by AS "proposedBy",proposer_label AS "proposerLabel",
         proposal_note AS "proposalNote",proposed_at AS "proposedAt",decided_by AS "decidedBy",
         decider_label AS "deciderLabel",decision_note AS "decisionNote",decided_at AS "decidedAt"
         FROM candidate_local_review WHERE candidate_id=$1 ORDER BY proposed_at DESC,id`,
        [id],
      );
      return {
        candidate,
        tasks,
        documents,
        readiness: activationReadiness(candidate.state, tasks, documents),
        localReviews: reviews.rows.map((row) =>
          localReviewSchema.parse({
            ...row,
            proposedAt: row.proposedAt.toISOString(),
            decidedAt: row.decidedAt?.toISOString() ?? null,
          }),
        ),
        submissions: rows.map((r) =>
          candidateSubmissionSchema.parse({
            ...r,
            submittedAt: r.submittedAt.toISOString(),
          }),
        ),
      };
    });
  }
  async create(
    actor: Principal,
    input: z.infer<typeof candidateCreateSchema>,
    requestId: string,
  ) {
    this.allow(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      // 1. Concurrency protection
      await client.query("SELECT pg_advisory_xact_lock(804214)");

      // 2. Normalized duplicate comparisons
      const normName = input.name.trim().toLowerCase().replace(/\s+/g, " ");
      const normEmail = input.email.trim().toLowerCase();
      const normMobile = input.mobile.trim().replace(/[\s\-()]/g, "");

      // Check existing employees
      const empConflictRes = await client.query<{
        id: string;
        code: string;
        status: string;
        name: string;
        email: string;
      }>(
        `SELECT e.id, e.code, e.status, p.name, e.email
         FROM employee e
         JOIN person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
         WHERE e.tenant_id = $1 AND e.entity_id = $2
           AND lower(trim(regexp_replace(p.name, '\\s+', ' ', 'g'))) = $3
           AND lower(trim(e.email)) = $4`,
        [actor.tenantId, actor.entityId, normName, normEmail],
      );

      for (const emp of empConflictRes.rows) {
        if (emp.status === "active" || emp.status === "notice") {
          throw new ConflictException(
            `An active employee (${emp.code} - ${emp.name}) already exists with matching name, email, and mobile number.`,
          );
        }
      }

      // Check existing candidate applications
      const candConflictRes = await client.query<{
        id: string;
        code: string;
        name: string;
        mobile: string;
        email: string;
        state: string;
      }>(
        `SELECT id, code, name, mobile, email, state
         FROM candidate_case
         WHERE tenant_id = $1 AND entity_id = $2
           AND lower(trim(regexp_replace(name, '\\s+', ' ', 'g'))) = $3`,
        [actor.tenantId, actor.entityId, normName],
      );

      for (const existingCand of candConflictRes.rows) {
        const existingEmail = existingCand.email.trim().toLowerCase();
        const existingMobile = existingCand.mobile
          ? existingCand.mobile.trim().replace(/[\s\-()]/g, "")
          : "";

        const sameEmail = existingEmail === normEmail;
        const sameMobile = existingMobile === normMobile;

        // Case 1: Same name, but different mobile or email -> allowed!
        if (!sameEmail || !sameMobile) {
          continue;
        }

        // Case 3: Same details, but previous candidate was rejected or cancelled -> allowed!
        if (
          existingCand.state === "rejected" ||
          existingCand.state === "cancelled"
        ) {
          continue;
        }

        // Active/non-rejected candidate with matching details -> block!
        throw new ConflictException(
          `An active candidate application (${existingCand.code} - ${existingCand.name}) already exists with matching name, email, and mobile number.`,
        );
      }

      const masters = await client.query(
        `SELECT id,kind FROM org_unit WHERE active AND merged_into_id IS NULL AND id=ANY($1::uuid[])
         AND effective_from<=leave_entity_today()
         AND (effective_to IS NULL OR effective_to>=leave_entity_today()) FOR SHARE`,
        [[input.departmentId, input.locationId]],
      );
      const manager = await client.query(
        "SELECT id FROM employee WHERE id=$1 AND status='active'",
        [input.managerId],
      );
      if (
        !masters.rows.some(
          (r) => r.id === input.departmentId && r.kind === "department",
        ) ||
        !masters.rows.some(
          (r) => r.id === input.locationId && r.kind === "location",
        ) ||
        !manager.rows[0]
      )
        throw new BadRequestException(
          "Choose departments and locations that are in effect in your current entity.",
        );
      const id = randomUUID();
      const codeRes = await client.query<{ code: string }>(
        "SELECT issue_candidate_code($1,$2,$3) AS code",
        [actor.tenantId, actor.entityId, id],
      );
      const code = codeRes.rows[0]?.code;
      if (!code)
        throw new Error("Failed to allocate candidate reference number.");

      await client.query(
        `INSERT INTO candidate_case(
          id,tenant_id,entity_id,code,name,mobile,email,title,department_id,location_id,manager_id,joined_on,created_by
        ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          id,
          actor.tenantId,
          actor.entityId,
          code,
          input.name,
          input.mobile.trim(),
          input.email,
          input.title,
          input.departmentId,
          input.locationId,
          input.managerId,
          input.joinedOn,
          actor.actorId,
        ],
      );
      await this.event(
        client,
        actor,
        id,
        1,
        "candidate.created",
        requestId,
        "Created synthetic intake record",
      );
      return this.record(client, id);
    });
  }
  async action(
    actor: Principal,
    id: string,
    input: z.infer<typeof candidateActionSchema>,
    requestId: string,
    action: "invite" | "revoke" | "review",
    decision?: z.infer<typeof candidateReviewSchema>["decision"],
  ) {
    const key = this.allow(actor);
    let inviteDispatch: {
      to: string;
      candidateName: string;
      invitationUrl: string;
    } | null = null;
    let changesRequestedDispatch: {
      to: string;
      candidateName: string;
      reason: string;
    } | null = null;
    const result = await scoped(this.platform.pool, actor, async (client) => {
      const before = await this.record(client, id, true);
      if (before.version !== input.version)
        throw new ConflictException(
          "This intake record changed. Reload it before saving.",
        );
      if (before.state === "cancelled")
        throw new ConflictException("This intake record is cancelled.");
      let event = "candidate.reviewed";
      if (action === "invite") {
        const recent = await client.query(
          "SELECT 1 FROM candidate_case WHERE id=$1 AND invitation_sent_at>now()-interval '60 seconds'",
          [id],
        );
        if (recent.rows[0])
          throw new ConflictException(
            "Wait one minute before sending another invitation preview.",
          );
        const token = opaque();
        const invitationUrl = `${this.platform.config.CANDIDATE_ORIGIN}/#invite=${token}`;
        await client.query(
          `UPDATE candidate_case SET invitation_hash=$2,invitation_generation=invitation_generation+1,invitation_expires_at=now()+interval '72 hours',invitation_consumed_at=NULL,invitation_sent_at=now(),otp_sent_at=NULL,otp_count=0,otp_window=now(),state=CASE WHEN state='draft' THEN 'invited' ELSE state END,version=version+1 WHERE id=$1`,
          [id, hash(token)],
        );
        await this.clearCredentials(client, id);
        await client.query(
          `INSERT INTO candidate_delivery_preview VALUES($1,'invitation',$2,now()+interval '72 hours')`,
          [
            id,
            seal(key, {
              invitationUrl,
            }),
          ],
        );
        inviteDispatch = {
          to: before.email,
          candidateName: before.name,
          invitationUrl,
        };
        event = "candidate.invited";
      } else if (action === "revoke") {
        await client.query(
          "UPDATE candidate_case SET state='cancelled',invitation_hash=NULL,invitation_expires_at=now(),version=version+1 WHERE id=$1",
          [id],
        );
        await this.clearCredentials(client, id);
        event = "candidate.revoked";
      } else {
        if (before.state !== "submitted" || !decision)
          throw new ConflictException("Only a submitted form can be reviewed.");
        await client.query(
          "UPDATE candidate_case SET state=$2,review_note=$3,version=version+1 WHERE id=$1",
          [id, decision, input.reason],
        );
        if (
          decision === "changes_requested" &&
          before.email &&
          (await isEmailNotificationsEnabled(client, actor))
        ) {
          changesRequestedDispatch = {
            to: before.email,
            candidateName: before.name,
            reason: input.reason,
          };
        }
      }
      const record = await this.record(client, id);
      await this.event(
        client,
        actor,
        id,
        record.version,
        event,
        requestId,
        input.reason,
      );
      return record;
    });

    // Dispatch candidate emails strictly AFTER transaction commits.
    if (inviteDispatch && this.mail.mode === "graph") {
      const dispatch = inviteDispatch as {
        to: string;
        candidateName: string;
        invitationUrl: string;
      };
      const rendered = buildCandidateInvitationEmail({
        candidateName: dispatch.candidateName,
        invitationUrl: dispatch.invitationUrl,
        expiresHours: 72,
      });
      await this.mail.sendMail({
        to: dispatch.to,
        ...rendered,
        category: "candidate_invitation",
        correlationId: requestId,
      });
    }

    if (changesRequestedDispatch) {
      const dispatch = changesRequestedDispatch as {
        to: string;
        candidateName: string;
        reason: string;
      };
      await dispatchDirectMail(this.mail, {
        to: dispatch.to,
        category: "candidate_changes_requested",
        rendered: buildCandidateChangesRequestedEmail({
          candidateName: dispatch.candidateName,
          reason: dispatch.reason,
          portalUrl: this.platform.config.CANDIDATE_ORIGIN,
        }),
        correlationId: requestId,
      });
    }

    return result;
  }
  async delivery(actor: Principal, id: string, requestId: string) {
    const key = this.allow(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      await this.record(client, id);
      const { rows } = await client.query(
        "SELECT ciphertext,expires_at FROM candidate_delivery_preview WHERE candidate_id=$1 AND expires_at>now()",
        [id],
      );
      let content: Record<string, unknown> = {
        previewOnly: true,
        expiresAt: null,
      };
      for (const row of rows)
        content = {
          ...content,
          ...(unseal(key, row.ciphertext) as object),
          expiresAt: row.expires_at.toISOString(),
        };
      await audit(client, actor, "candidate.delivery_previewed", id, requestId);
      return candidateDeliverySchema.parse(content);
    });
  }
  private async clearCredentials(client: PoolClient, id: string) {
    for (const table of [
      "candidate_challenge",
      "candidate_session",
      "candidate_delivery_preview",
    ])
      await client.query(`DELETE FROM ${table} WHERE candidate_id=$1`, [id]);
  }
  async startChecklist(
    actor: Principal,
    id: string,
    input: z.infer<typeof candidateActionSchema>,
    requestId: string,
  ) {
    this.allow(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      await this.checklistCase(client, id, input.version);
      if ((await readTasks(client, id)).length)
        throw new ConflictException(
          "The starter checklist can only be applied to an empty checklist.",
        );
      const ids = onboardingStarter.map(() => randomUUID());
      for (const [i, task] of onboardingStarter.entries()) {
        await client.query(
          "INSERT INTO candidate_task(id,candidate_id,label,owner,required,due_on,depends_on,template_code) SELECT $1,id,$3,$4,$5,joined_on+$6::integer,$7,'starter_v1' FROM candidate_case WHERE id=$2",
          [
            ids[i],
            id,
            task.label,
            task.owner,
            task.required,
            task.dueOffsetDays,
            task.prerequisite === null ? null : ids[task.prerequisite],
          ],
        );
      }
      await this.checklistEvent(
        client,
        actor,
        id,
        "candidate.checklist_started",
        requestId,
        input.reason,
      );
      return { changed: true };
    });
  }
  async createTask(
    actor: Principal,
    id: string,
    input: z.infer<typeof candidateTaskCreateSchema>,
    requestId: string,
  ) {
    this.allow(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      await this.checklistCase(client, id, input.caseVersion);
      const tasks = await readTasks(client, id);
      if (tasks.length >= 30)
        throw new ConflictException(
          "This checklist has reached its 30-task limit.",
        );
      if (input.dependsOn && !tasks.some((t) => t.id === input.dependsOn))
        throw new BadRequestException(
          "Choose a prerequisite from this intake.",
        );
      await client.query(
        "INSERT INTO candidate_task(id,candidate_id,label,owner,required,due_on,depends_on) SELECT $1,id,$3,$4,$5,joined_on+$6::integer,$7 FROM candidate_case WHERE id=$2",
        [
          randomUUID(),
          id,
          input.label,
          input.owner,
          input.required,
          input.dueOffsetDays,
          input.dependsOn,
        ],
      );
      await this.checklistEvent(
        client,
        actor,
        id,
        "candidate.task_created",
        requestId,
        "Added synthetic checklist task",
      );
      return { changed: true };
    });
  }
  async updateTask(
    actor: Principal,
    id: string,
    taskId: string,
    input: z.infer<typeof candidateTaskUpdateSchema>,
    requestId: string,
  ) {
    this.allow(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      await this.checklistCase(client, id, input.caseVersion);
      await changeTask(client, id, taskId, input);
      await this.checklistEvent(
        client,
        actor,
        id,
        "candidate.task_updated",
        requestId,
        input.reason,
        { taskId, state: input.state },
      );
      return { changed: true };
    });
  }
  async assignTask(
    actor: Principal,
    id: string,
    taskId: string,
    input: z.infer<typeof candidateTaskAssignmentSchema>,
    requestId: string,
  ) {
    this.allow(actor);
    const outcome = await scoped(this.platform.pool, actor, async (client) => {
      const candidateCase = await this.checklistCase(
        client,
        id,
        input.caseVersion,
      );
      const task = (await readTasks(client, id)).find(
        (item) => item.id === taskId,
      );
      if (!task)
        throw new NotFoundException("This checklist task is unavailable.");
      if (task.owner === "candidate")
        throw new BadRequestException(
          "Candidate-owned tasks cannot be assigned internally.",
        );
      const current = await client.query(
        'SELECT version,employee_id AS "employeeId" FROM candidate_task_assignment WHERE task_id=$1 FOR UPDATE',
        [taskId],
      );
      const assignment = current.rows[0];
      if ((assignment?.version ?? null) !== input.assignmentVersion)
        throw new ConflictException(
          "This assignment changed. Reload before assigning it.",
        );
      if (assignment?.employeeId === input.employeeId)
        throw new ConflictException(
          "This task is already assigned to that employee.",
        );
      try {
        if (assignment)
          await client.query(
            `UPDATE candidate_task_assignment SET employee_id=$2,version=version+1,
             assigned_by=$3,assigner_label=$4,updated_at=now() WHERE task_id=$1`,
            [taskId, input.employeeId, actor.actorId, actor.name],
          );
        else
          await client.query(
            `INSERT INTO candidate_task_assignment(task_id,employee_id,version,assigned_by,assigner_label)
             VALUES($1,$2,1,$3,$4)`,
            [taskId, input.employeeId, actor.actorId, actor.name],
          );
      } catch (error) {
        if ((error as { code?: string }).code === "23514")
          throw new ConflictException(
            "Choose an active employee in this legal entity for an internal task.",
          );
        throw error;
      }
      await this.checklistEvent(
        client,
        actor,
        id,
        "candidate.task_assigned",
        requestId,
        input.reason,
        { taskId, employeeId: input.employeeId },
      );

      let taskMail: {
        recipients: Awaited<ReturnType<typeof lookupNotificationEmployees>>;
        candidateName: string;
        taskTitle: string;
        category: string;
        dueOn: string | null;
      } | null = null;
      if (
        input.employeeId !== actor.employeeId &&
        (await isEmailNotificationsEnabled(client, actor))
      ) {
        const recipients = await lookupNotificationEmployees(client, actor, [
          input.employeeId,
        ]);
        if (recipients.length > 0) {
          taskMail = {
            recipients,
            candidateName: candidateCase.name,
            taskTitle: task.label,
            category: task.owner,
            dueOn: task.dueOn ?? null,
          };
        }
      }

      return { result: { changed: true }, taskMail };
    });

    if (outcome.taskMail) {
      const m = outcome.taskMail;
      const first = m.recipients[0]!;
      await dispatchWorkflowMail(this.mail, {
        recipients: m.recipients,
        excludeEmployeeId: actor.employeeId,
        category: "onboarding_task_assigned",
        rendered: buildOnboardingTaskAssignedEmail({
          assigneeName: first.name,
          candidateName: m.candidateName,
          taskTitle: m.taskTitle,
          category: m.category,
          dueOn: m.dueOn,
          portalUrl: portalLink(this.platform.config.APP_ORIGIN, "/onboarding"),
        }),
        correlationId: requestId,
      });
    }

    return outcome.result;
  }
  async assignedTasks(actor: Principal) {
    this.platform.require(actor, "onboarding.task.update");
    return scoped(this.platform.pool, actor, async (client) => {
      const { rows } = await client.query(
        `SELECT t.id,t.label,t.owner,t.required,t.due_on::text AS "dueOn",t.state,t.version,t.note,
         (t.depends_on IS NOT NULL AND NOT EXISTS(SELECT 1 FROM candidate_task d WHERE d.id=t.depends_on AND d.state='completed')) AS "waitingOn",
         (t.state<>'completed' AND t.due_on<(now() AT TIME ZONE 'Asia/Kolkata')::date) AS overdue,
         c.name AS "candidateName",c.title AS "candidateTitle",c.joined_on::text AS "joinedOn",
         a.version AS "assignmentVersion",a.assigned_at AS "assignedAt",a.assigner_label AS "assignerLabel"
         FROM candidate_task_assignment a JOIN candidate_task t ON t.id=a.task_id
         JOIN candidate_case c ON c.id=t.candidate_id
         WHERE c.state<>'cancelled'
         ORDER BY (t.state='completed'),t.due_on,t.id`,
      );
      return assignedTaskListSchema.parse({
        items: rows.map((row) => ({
          ...row,
          assignedAt: row.assignedAt.toISOString(),
        })),
      });
    });
  }
  async updateAssignedTask(
    actor: Principal,
    taskId: string,
    input: z.infer<typeof assignedTaskUpdateSchema>,
    requestId: string,
  ) {
    this.platform.require(actor, "onboarding.task.update");
    return scoped(this.platform.pool, actor, async (client) => {
      const assigned = await client.query(
        `SELECT t.candidate_id AS "candidateId" FROM candidate_task t
         JOIN candidate_task_assignment a ON a.task_id=t.id WHERE t.id=$1`,
        [taskId],
      );
      const candidateId = assigned.rows[0]?.candidateId as string | undefined;
      if (!candidateId)
        throw new NotFoundException("This assigned task is unavailable.");
      const candidate = await client.query(
        "SELECT id,state FROM candidate_case WHERE id=$1 FOR UPDATE",
        [candidateId],
      );
      if (!candidate.rows[0] || candidate.rows[0].state === "cancelled")
        throw new ConflictException(
          "This intake is no longer open for task changes.",
        );
      const task = (await this.assignedTaskRows(client, taskId))[0];
      if (!task)
        throw new NotFoundException("This assigned task is unavailable.");
      if (task.version !== input.taskVersion)
        throw new ConflictException(
          "This task changed. Reload before updating it.",
        );
      if (task.state === input.state)
        throw new ConflictException("This task already has that status.");
      if (input.state === "completed" && task.waitingOn)
        throw new ConflictException(
          "Complete the prerequisite before this task.",
        );
      try {
        await client.query(
          `UPDATE candidate_task SET state=$2,note=$3,version=version+1,updated_at=now()
           WHERE id=$1`,
          [taskId, input.state, input.reason],
        );
      } catch (error) {
        if ((error as { code?: string }).code === "23514")
          throw new ConflictException(
            "This change conflicts with a prerequisite or completed dependent. Ask HR for help.",
          );
        throw error;
      }
      await this.checklistEvent(
        client,
        actor,
        candidateId,
        "candidate.assigned_task_updated",
        requestId,
        input.reason,
        { taskId, state: input.state },
      );
      return { changed: true };
    });
  }
  private async assignedTaskRows(client: PoolClient, taskId?: string) {
    const result = await client.query(
      `SELECT t.id,t.state,t.version,
       (t.depends_on IS NOT NULL AND NOT EXISTS(SELECT 1 FROM candidate_task d WHERE d.id=t.depends_on AND d.state='completed')) AS "waitingOn"
       FROM candidate_task_assignment a JOIN candidate_task t ON t.id=a.task_id
       WHERE ($1::uuid IS NULL OR t.id=$1)`,
      [taskId ?? null],
    );
    return result.rows;
  }
  async proposeLocalReview(
    actor: Principal,
    id: string,
    input: z.infer<typeof localReviewProposalSchema>,
    requestId: string,
  ) {
    this.allow(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      const candidate = await this.checklistCase(client, id, input.caseVersion);
      const required = (await readTasks(client, id)).filter(
        (task) => task.required,
      );
      const documents = await this.readDocuments(client, id);
      const mandatoryVerified = MANDATORY_CANDIDATE_DOCUMENT_CATEGORIES.filter(
        (cat) =>
          documents.some(
            (doc) => doc.category === cat && doc.status === "verified",
          ),
      );
      if (
        candidate.state !== "approved" ||
        !required.length ||
        required.some((task) => task.state !== "completed") ||
        (documents.length > 0 &&
          mandatoryVerified.length !==
            MANDATORY_CANDIDATE_DOCUMENT_CATEGORIES.length)
      )
        throw new ConflictException(
          "Approve the form, complete every required task and verify all mandatory documents before requesting review.",
        );
      try {
        await client.query(
          `INSERT INTO candidate_local_review(id,candidate_id,proposed_by,proposer_label,proposal_note)
           VALUES($1,$2,$3,$4,$5)`,
          [randomUUID(), id, actor.actorId, actor.name, input.reason],
        );
      } catch (error) {
        if ((error as { code?: string }).code === "23505")
          throw new ConflictException(
            "An independent review is already pending.",
          );
        throw error;
      }
      await this.checklistEvent(
        client,
        actor,
        id,
        "candidate.local_review_proposed",
        requestId,
        input.reason,
      );
      return { changed: true };
    });
  }
  // Pending readiness reviews for the approvals inbox. The maker never checks
  // their own proposal; approval also needs complete local evidence.
  async pendingReviews(actor: Principal) {
    this.allow(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      const { rows } = await client.query<{
        id: string;
        version: number;
        caseId: string;
        caseVersion: number;
        candidateName: string;
        candidateTitle: string;
        department: string;
        proposerLabel: string;
        reason: string;
        submittedAt: string;
        proposedBy: string;
        evidenceReady: boolean;
      }>(
        `SELECT r.id, r.version, c.id AS "caseId", c.version AS "caseVersion",
           c.name AS "candidateName", c.title AS "candidateTitle", d.name AS department,
           r.proposer_label AS "proposerLabel", r.proposal_note AS reason,
           to_char(r.proposed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "submittedAt",
           r.proposed_by AS "proposedBy",
           (c.state='approved'
             AND EXISTS(SELECT 1 FROM candidate_task t WHERE t.candidate_id=c.id AND t.required)
             AND NOT EXISTS(SELECT 1 FROM candidate_task t WHERE t.candidate_id=c.id
               AND t.required AND t.state<>'completed')) AS "evidenceReady"
         FROM candidate_local_review r
         JOIN candidate_case c ON c.id=r.candidate_id
         JOIN org_unit d ON d.id=c.department_id
         WHERE r.state='pending' AND c.state<>'cancelled'
         ORDER BY r.proposed_at LIMIT 100`,
      );
      return rows.map(({ proposedBy, ...row }) => ({
        ...row,
        initials: row.candidateName
          .split(/\s+/)
          .map((part) => part[0] ?? "")
          .join("")
          .slice(0, 2)
          .toUpperCase(),
        canDecide: proposedBy !== actor.actorId,
      }));
    });
  }
  async decideLocalReview(
    actor: Principal,
    id: string,
    reviewId: string,
    input: z.infer<typeof localReviewDecisionSchema>,
    requestId: string,
  ) {
    this.allow(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      const candidate = await this.checklistCase(client, id, input.caseVersion);
      if (input.decision === "approved") {
        const required = (await readTasks(client, id)).filter(
          (task) => task.required,
        );
        if (
          candidate.state !== "approved" ||
          !required.length ||
          required.some((task) => task.state !== "completed")
        )
          throw new ConflictException(
            "Local evidence changed. Approve the form and complete every required task before deciding.",
          );
      }
      try {
        const result = await client.query(
          `UPDATE candidate_local_review SET state=$3,version=version+1,decided_by=$4,
           decider_label=$5,decision_note=$6,decided_at=now()
           WHERE id=$1 AND candidate_id=$2 AND version=$7 RETURNING id`,
          [
            reviewId,
            id,
            input.decision,
            actor.actorId,
            actor.name,
            input.reason,
            input.reviewVersion,
          ],
        );
        if (!result.rowCount)
          throw new ConflictException(
            "This review changed. Reload before deciding.",
          );
      } catch (error) {
        if ((error as { code?: string }).code === "23514")
          throw new ConflictException(
            "This decision is not allowed. Maker and checker must be different identities.",
          );
        throw error;
      }
      await this.checklistEvent(
        client,
        actor,
        id,
        input.decision === "withdrawn"
          ? "candidate.local_review_withdrawn"
          : "candidate.local_review_decided",
        requestId,
        input.reason,
        { reviewId, decision: input.decision },
      );
      return { changed: true };
    });
  }
  private async checklistCase(client: PoolClient, id: string, version: number) {
    const c = await this.record(client, id, true);
    if (c.state === "cancelled")
      throw new ConflictException("This intake is cancelled.");
    if (c.version !== version)
      throw new ConflictException(
        "This intake changed. Reload before updating the checklist.",
      );
    return c;
  }
  private async checklistEvent(
    client: PoolClient,
    actor: Principal,
    id: string,
    action: string,
    requestId: string,
    reason: string,
    details: Record<string, unknown> = {},
  ) {
    const result = await client.query(
      "UPDATE candidate_case SET version=version+1 WHERE id=$1 RETURNING version",
      [id],
    );
    await audit(client, actor, action, id, requestId, { reason, details });
    await client.query(
      "INSERT INTO outbox_event(id,tenant_id,entity_id,event_type,aggregate_id,aggregate_version) VALUES($1,$2,$3,$4,$5,$6)",
      [
        randomUUID(),
        actor.tenantId,
        actor.entityId,
        `${action}.v1`,
        id,
        result.rows[0].version,
      ],
    );
  }
  private async event(
    client: PoolClient,
    actor: Principal,
    id: string,
    version: number,
    action: string,
    requestId: string,
    reason: string,
  ) {
    await audit(client, actor, action, id, requestId, { reason });
    await client.query(
      "INSERT INTO outbox_event(id,tenant_id,entity_id,event_type,aggregate_id,aggregate_version) VALUES($1,$2,$3,$4,$5,$6)",
      [
        randomUUID(),
        actor.tenantId,
        actor.entityId,
        `${action}.v1`,
        id,
        version,
      ],
    );
  }

  async documents(actor: Principal, candidateId: string) {
    this.allow(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      await this.record(client, candidateId);
      return this.readDocuments(client, candidateId);
    });
  }

  async reviewDocument(
    actor: Principal,
    candidateId: string,
    docId: string,
    input: z.infer<typeof candidateDocumentReviewSchema>,
    requestId: string,
  ): Promise<CandidateDocument> {
    this.allow(actor);
    let rejectionMail: {
      to: string;
      recipientName: string;
      documentTitle: string;
      documentCategory: string;
      reason: string;
    } | null = null;
    let verifiedMail: {
      to: string;
      recipientName: string;
      documentLabel: string;
    } | null = null;

    const updatedDoc = await scoped(
      this.platform.pool,
      actor,
      async (client) => {
        const candidate = await this.record(client, candidateId, true);
        const { rows } = await client.query(
          `SELECT ${docColumns} FROM candidate_document d WHERE d.id=$1 AND d.candidate_id=$2 FOR UPDATE`,
          [docId, candidateId],
        );
        if (!rows[0])
          throw new NotFoundException("This document is unavailable.");
        const current = rows[0];
        if (current.version !== input.version) {
          throw new ConflictException(
            "This document changed. Reload before deciding.",
          );
        }
        if (current.status !== "pending") {
          throw new ConflictException(
            "Only a pending document can be reviewed.",
          );
        }
        if (
          input.decision === "rejected" &&
          (!input.reason || input.reason.trim().length < 10)
        ) {
          throw new BadRequestException(
            "Explain why the document is rejected.",
          );
        }

        const cleanReason =
          input.decision === "rejected" ? (input.reason?.trim() ?? null) : null;

        const { rows: updatedRows } = await client.query(
          `UPDATE candidate_document
           SET status=$3, version=version+1, reviewed_by=$4, reviewer_label=$5, review_note=$6, reviewed_at=now(), updated_at=now()
           WHERE id=$1 AND candidate_id=$2
           RETURNING ${docReturning}`,
          [
            docId,
            candidateId,
            input.decision,
            actor.actorId,
            actor.name,
            cleanReason,
          ],
        );

        await client.query(
          "UPDATE candidate_case SET version=version+1 WHERE id=$1",
          [candidateId],
        );

        await audit(
          client,
          actor,
          "candidate.document_reviewed",
          docId,
          requestId,
          {
            reason: input.reason?.trim(),
            details: {
              candidateId,
              category: current.category,
              decision: input.decision,
            },
          },
        );

        await client.query(
          `INSERT INTO outbox_event(id, tenant_id, entity_id, event_type, aggregate_id, aggregate_version)
           VALUES($1, $2, $3, 'candidate.document_reviewed.v1', $4, $5)`,
          [
            randomUUID(),
            actor.tenantId,
            actor.entityId,
            candidateId,
            candidate.version + 1,
          ],
        );

        if (input.decision === "rejected" && cleanReason) {
          rejectionMail = {
            to: candidate.email,
            recipientName: candidate.name,
            documentTitle: String(
              current.title ?? current.fileName ?? "Document",
            ),
            documentCategory: String(current.category ?? "document"),
            reason: cleanReason,
          };
        } else if (
          input.decision === "verified" &&
          candidate.email &&
          (await isEmailNotificationsEnabled(client, actor))
        ) {
          verifiedMail = {
            to: candidate.email,
            recipientName: candidate.name,
            documentLabel: String(
              current.title ?? current.fileName ?? "Document",
            ),
          };
        }

        return candidateDocumentSchema.parse(updatedRows[0]);
      },
    );

    // Notify candidate strictly AFTER DB transaction commits.
    if (rejectionMail && this.mail.mode === "graph") {
      const dispatch = rejectionMail as {
        to: string;
        recipientName: string;
        documentTitle: string;
        documentCategory: string;
        reason: string;
      };
      const rendered = buildDocumentRejectedEmail({
        recipientName: dispatch.recipientName,
        documentTitle: dispatch.documentTitle,
        documentCategory: dispatch.documentCategory,
        reason: dispatch.reason,
        portalUrl: this.platform.config.CANDIDATE_ORIGIN,
        isCandidate: true,
      });
      await this.mail.sendMail({
        to: dispatch.to,
        ...rendered,
        category: "document_rejected",
        correlationId: requestId,
      });
    }

    if (verifiedMail) {
      const dispatch = verifiedMail as {
        to: string;
        recipientName: string;
        documentLabel: string;
      };
      await dispatchDirectMail(this.mail, {
        to: dispatch.to,
        category: "document_verified",
        rendered: buildDocumentVerifiedEmail({
          recipientName: dispatch.recipientName,
          documentLabel: dispatch.documentLabel,
          portalUrl: this.platform.config.CANDIDATE_ORIGIN,
          isCandidate: true,
        }),
        correlationId: requestId,
      });
    }

    return updatedDoc;
  }

  async documentContent(
    actor: Principal,
    candidateId: string,
    docId: string,
    requestId: string,
  ): Promise<{ fileName: string; contentType: string; bytes: Buffer }> {
    this.allow(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      await this.record(client, candidateId);
      const { rows } = await client.query(
        `SELECT d.file_name AS "fileName", d.content_type AS "contentType", c.bytes
         FROM candidate_document d
         JOIN candidate_document_content c ON c.document_id = d.id
         WHERE d.id = $1 AND d.candidate_id = $2`,
        [docId, candidateId],
      );
      if (!rows[0])
        throw new NotFoundException("This document is unavailable.");
      await audit(
        client,
        actor,
        "candidate.document_downloaded",
        docId,
        requestId,
        {
          details: { candidateId },
        },
      );
      return {
        fileName: rows[0].fileName,
        contentType: rows[0].contentType,
        bytes: rows[0].bytes,
      };
    });
  }

  async replaceDocument(
    actor: Principal,
    candidateId: string,
    input: {
      category: CandidateDocumentCategory;
      title: string;
      reason: string;
    },
    file: UploadedFile | undefined,
    requestId: string,
  ): Promise<CandidateDocument> {
    this.allow(actor);
    if (!file || !file.buffer || !file.buffer.length) {
      throw new BadRequestException("A document file is required.");
    }
    if (
      file.size > MAX_DOCUMENT_BYTES ||
      file.buffer.length > MAX_DOCUMENT_BYTES
    ) {
      throw new BadRequestException("Files must be 5 MB or smaller.");
    }

    const detected = detectType(file.buffer);
    if (!detected) {
      throw new BadRequestException("Upload a PDF, PNG or JPEG file.");
    }
    if (detected === "application/pdf" && hasActivePdfContent(file.buffer)) {
      throw new BadRequestException(
        "This PDF contains active content (scripts, launch actions or embedded files) and cannot be accepted.",
      );
    }

    const sha256 = createHash("sha256").update(file.buffer).digest("hex");
    const fileName = sanitizeFileName(
      file.originalname || "document",
      detected,
    );

    return scoped(this.platform.pool, actor, async (client) => {
      const { rows: caseRows } = await client.query(
        "SELECT id, tenant_id, entity_id, state, version FROM candidate_case WHERE id=$1 FOR UPDATE",
        [candidateId],
      );
      const c = caseRows[0];
      if (!c) throw new NotFoundException("This intake record is unavailable.");
      if (c.state === "cancelled" || c.state === "rejected") {
        throw new ConflictException(
          "Cancelled or rejected intake cannot accept documents.",
        );
      }
      if (c.employee_id) {
        throw new ConflictException(
          "Activated employee intake cannot accept document replacements.",
        );
      }

      const { rows: existingRows } = await client.query(
        "SELECT id, version, status FROM candidate_document WHERE candidate_id=$1 AND category=$2 AND status IN ('pending', 'verified', 'rejected') ORDER BY created_at DESC",
        [candidateId, input.category],
      );
      const oldDoc = existingRows[0];
      const nextVersion = oldDoc ? (oldDoc.version || 1) + 1 : 1;

      if (oldDoc) {
        await client.query(
          "UPDATE candidate_document SET status='withdrawn', updated_at=now() WHERE id=$1",
          [oldDoc.id],
        );
      }

      const docId = randomUUID();
      await client.query(
        `INSERT INTO candidate_document(
          id, candidate_id, category, title, file_name, content_type, size_bytes, sha256, status, version
        ) VALUES($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9)`,
        [
          docId,
          candidateId,
          input.category,
          input.title.trim(),
          fileName,
          detected,
          file.buffer.length,
          sha256,
          nextVersion,
        ],
      );

      await client.query(
        "INSERT INTO candidate_document_content(document_id, candidate_id, bytes) VALUES($1, $2, $3)",
        [docId, candidateId, file.buffer],
      );

      await client.query(
        "UPDATE candidate_case SET version=version+1 WHERE id=$1",
        [candidateId],
      );

      await audit(
        client,
        actor,
        "candidate.document_replaced_by_hr",
        docId,
        requestId,
        {
          reason: input.reason,
          details: {
            candidateId,
            category: input.category,
            previousDocId: oldDoc?.id,
            newDocId: docId,
            version: nextVersion,
          },
        },
      );

      const { rows: newDocRows } = await client.query(
        `SELECT ${docColumns} FROM candidate_document d WHERE d.id=$1`,
        [docId],
      );
      return candidateDocumentSchema.parse(newDocRows[0]);
    });
  }

  async activationDossier(actor: Principal, candidateId: string) {
    this.allow(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      const candidateRow = await client.query(
        `SELECT c.id, c.code, c.name, c.email, c.title, c.joined_on::text AS "joinedOn", c.state, c.version,
                c.department_id AS "departmentId", d.name AS "departmentName",
                c.location_id AS "locationId", l.name AS "locationName",
                c.manager_id AS "managerId", p.name AS "managerName",
                c.employee_id AS "employeeId", c.activated_at AS "activatedAt",
                emp.code AS "employeeCode"
         FROM candidate_case c
         JOIN org_unit d ON d.id=c.department_id
         JOIN org_unit l ON l.id=c.location_id
         JOIN employee e ON e.id=c.manager_id
         JOIN person p ON p.id=e.person_id
         LEFT JOIN employee emp ON emp.id=c.employee_id
         WHERE c.id=$1`,
        [candidateId],
      );
      if (!candidateRow.rows[0])
        throw new NotFoundException("This intake record is unavailable.");
      const c = candidateRow.rows[0];

      const tasks = await readTasks(client, candidateId);
      const documents = await this.readDocuments(client, candidateId);
      const localReviews = await client.query(
        `SELECT id, state FROM candidate_local_review WHERE candidate_id=$1`,
        [candidateId],
      );

      const requiredTasks = tasks.filter((t) => t.required);
      const tasksComplete =
        requiredTasks.length > 0 &&
        requiredTasks.every((t) => t.state === "completed");
      const mandatoryDocsVerified =
        MANDATORY_CANDIDATE_DOCUMENT_CATEGORIES.every((cat) =>
          documents.some((d) => d.category === cat && d.status === "verified"),
        );
      const localReviewApproved = localReviews.rows.some(
        (r) => r.state === "approved",
      );
      const formApproved = c.state === "approved";
      const notConverted = c.employeeId === null;

      const blockers: string[] = [];
      if (!formApproved) blockers.push("Form submission is not approved.");
      if (!tasksComplete)
        blockers.push("Required onboarding tasks are incomplete.");
      if (!mandatoryDocsVerified)
        blockers.push("Mandatory candidate documents are not verified.");
      if (!localReviewApproved)
        blockers.push("Local readiness review is not approved by checker.");
      if (!notConverted) blockers.push("Candidate has already been converted.");

      const eligible = blockers.length === 0;

      // Active shift templates for Day-1 selection
      const shiftTemplates = await client.query<{
        id: string;
        code: string;
        name: string;
      }>("SELECT id, code, name FROM shf_template WHERE active ORDER BY name");

      // Suggested corporate email based on candidate name: e.g. "firstname.lastname@anvi.co"
      const nameParts = c.name
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, "")
        .split(/\s+/)
        .filter(Boolean);
      const suggestedEmail =
        nameParts.length >= 2
          ? `${nameParts[0]}.${nameParts[nameParts.length - 1]}@anvi.co`
          : `${nameParts[0] || "emp"}@anvi.co`;

      const verifiedDocuments = documents
        .filter((d) => d.status === "verified")
        .map((d) => ({
          id: d.id,
          category: d.category,
          title: d.title,
          fileName: d.fileName,
          sizeBytes: d.sizeBytes,
        }));

      return candidateActivationDossierSchema.parse({
        candidateId,
        eligible,
        blockers,
        preview: {
          code: c.code,
          name: c.name,
          title: c.title,
          suggestedEmail,
          joinedOn: c.joinedOn,
          department: { id: c.departmentId, name: c.departmentName },
          location: { id: c.locationId, name: c.locationName },
          manager: { id: c.managerId, name: c.managerName },
          verifiedDocuments,
          shiftTemplates: shiftTemplates.rows,
        },
      });
    });
  }

  async activateCandidate(
    actor: Principal,
    candidateId: string,
    input: z.infer<typeof candidateActivateSchema>,
    requestId: string,
  ) {
    this.allow(actor);

    const committed = await transaction(this.platform.pool, async (client) => {
      await setContext(client, actor);
      await client.query(
        "SELECT set_config('app.document_operation', 'intake_transfer', true)",
      );

      // 1. Lock candidate case
      const caseRes = await client.query(
        "SELECT * FROM candidate_case WHERE id = $1 FOR UPDATE",
        [candidateId],
      );
      if (!caseRes.rows[0])
        throw new NotFoundException("This intake record is unavailable.");
      const c = caseRes.rows[0];

      // 2. Idempotency check: if already activated, return existing result without sending duplicate email
      if (c.employee_id) {
        const empRes = await client.query<{ code: string }>(
          "SELECT code FROM employee WHERE id=$1",
          [c.employee_id],
        );
        const docCountRes = await client.query<{ count: string }>(
          "SELECT count(*)::int AS count FROM employee_document WHERE employee_id=$1",
          [c.employee_id],
        );
        return {
          alreadyActivated: true as const,
          result: candidateActivationResultSchema.parse({
            candidateId,
            employeeId: c.employee_id,
            employeeCode: empRes.rows[0]?.code ?? "",
            transferredDocumentsCount: Number(docCountRes.rows[0]?.count ?? 0),
            shiftAssigned: false,
            identityBound: true,
            status: "activated",
            activatedAt:
              c.activated_at?.toISOString() ?? new Date().toISOString(),
            emailDelivery: {
              status: "skipped_duplicate",
              mode: this.mail.mode,
            },
          }),
        };
      }

      // 3. Version check
      if (c.version !== input.caseVersion) {
        throw new ConflictException(
          "This intake changed. Reload before activating.",
        );
      }

      // 4. Verify Eligibility
      if (c.state !== "approved") {
        throw new ConflictException("Candidate intake form is not approved.");
      }

      const reviewRes = await client.query<{
        proposed_by: string;
        decided_by: string;
      }>(
        "SELECT proposed_by, decided_by FROM candidate_local_review WHERE candidate_id=$1 AND state='approved' ORDER BY decided_at DESC LIMIT 1",
        [candidateId],
      );
      if (!reviewRes.rowCount) {
        throw new ConflictException(
          "Local readiness review must be approved before employee activation.",
        );
      }

      const tasksIncomplete = await client.query(
        "SELECT 1 FROM candidate_task WHERE candidate_id=$1 AND required AND state<>'completed'",
        [candidateId],
      );
      if (tasksIncomplete.rowCount) {
        throw new ConflictException(
          "All required onboarding tasks must be completed.",
        );
      }

      const verifiedDocsRes = await client.query(
        `SELECT id, category, title, file_name, content_type, size_bytes, sha256,
                reviewer_label, reviewed_at
         FROM candidate_document
         WHERE candidate_id=$1 AND status='verified'`,
        [candidateId],
      );
      const verifiedCats = new Set(verifiedDocsRes.rows.map((r) => r.category));
      for (const reqCat of MANDATORY_CANDIDATE_DOCUMENT_CATEGORIES) {
        if (!verifiedCats.has(reqCat)) {
          throw new ConflictException(
            `Mandatory document '${reqCat}' is not verified.`,
          );
        }
      }

      // 5. Check if official email is already taken by another active employee
      const emailConflict = await client.query(
        "SELECT id FROM employee WHERE tenant_id=$1 AND entity_id=$2 AND lower(email)=lower($3) AND status IN ('active','notice')",
        [actor.tenantId, actor.entityId, input.officialEmail],
      );
      if (emailConflict.rowCount) {
        throw new ConflictException(
          "Official email is already assigned to another active employee.",
        );
      }

      // 6. Resolve Org Units
      const departmentId = input.departmentId ?? c.department_id;
      const locationId = input.locationId ?? c.location_id;
      const managerId = input.managerId ?? c.manager_id;
      const joinedOn = input.joinedOn ?? c.joined_on;

      const deptCheck = await client.query(
        "SELECT 1 FROM org_unit WHERE id=$1 AND entity_id=$2 AND kind='department' AND active",
        [departmentId, actor.entityId],
      );
      const locCheck = await client.query(
        "SELECT 1 FROM org_unit WHERE id=$1 AND entity_id=$2 AND kind='location' AND active",
        [locationId, actor.entityId],
      );
      const mgrCheck = await client.query(
        "SELECT 1 FROM employee WHERE id=$1 AND entity_id=$2 AND status IN ('active','notice')",
        [managerId, actor.entityId],
      );
      if (!deptCheck.rowCount || !locCheck.rowCount || !mgrCheck.rowCount) {
        throw new ConflictException(
          "Selected department, location, or manager is invalid or inactive.",
        );
      }

      // 7. Resolve or Create Person
      const existingPerson = await client.query<{ id: string }>(
        "SELECT id FROM person WHERE tenant_id=$1 AND lower(name)=lower($2) LIMIT 1",
        [actor.tenantId, c.name],
      );
      let personId: string;
      if (existingPerson.rows[0]) {
        personId = existingPerson.rows[0].id;
      } else {
        personId = randomUUID();
        const initials =
          c.name
            .split(/\s+/)
            .filter(Boolean)
            .map((n: string) => n[0]?.toUpperCase() ?? "")
            .slice(0, 3)
            .join("") || "EMP";
        await client.query(
          "INSERT INTO person(id, tenant_id, name, initials) VALUES ($1,$2,$3,$4)",
          [personId, actor.tenantId, c.name, initials],
        );
      }

      // 8. Allocate Employee Code
      const employeeId = randomUUID();
      const codeRes = await client.query<{ code: string }>(
        "SELECT issue_employee_code($1,$2,$3) AS code",
        [actor.tenantId, actor.entityId, employeeId],
      );
      const allocatedCode = codeRes.rows[0]?.code;
      if (!allocatedCode) {
        throw new Error("Failed to allocate employee code.");
      }

      // 9. Insert Employee Record
      const rawDob =
        c.draft && typeof c.draft === "object"
          ? (c.draft as Record<string, string>).dobIfDifferent ||
            (c.draft as Record<string, string>).dobAsPerSsc ||
            null
          : null;
      let dateOfBirth: string | null = null;
      if (rawDob) {
        const parsedDate = new Date(rawDob);
        if (!isNaN(parsedDate.getTime())) {
          dateOfBirth = parsedDate.toISOString().slice(0, 10);
        }
      }

      await client.query(
        `INSERT INTO employee(
           id, tenant_id, entity_id, person_id, code, title, email,
           joined_on, status, manager_id, department_id, location_id, date_of_birth
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',$9,$10,$11,$12)`,
        [
          employeeId,
          actor.tenantId,
          actor.entityId,
          personId,
          allocatedCode,
          c.title,
          input.officialEmail,
          joinedOn,
          managerId,
          departmentId,
          locationId,
          dateOfBirth,
        ],
      );

      // 10. Link Candidate Case to Employee
      await client.query(
        `UPDATE candidate_case
         SET employee_id=$2, activated_at=now(), activated_by=$3, version=version+1
         WHERE id=$1`,
        [candidateId, employeeId, actor.actorId],
      );

      // 10b. Seed Employee Profile with verified contact details from candidate intake
      try {
        const ring = profileKeys(this.platform.config);
        const draft =
          c.draft && typeof c.draft === "object"
            ? (c.draft as Record<string, string>)
            : {};
        const personalPhone = c.mobile || draft.mobile || null;
        const personalEmail = draft.emailId || c.email || null;
        const emergencyName =
          draft.fatherName || draft.spouseName || draft.motherName || null;
        const emergencyPhone =
          draft.homeNumber || draft.workNumber || draft.mobile || null;
        const emergencyRel = emergencyName
          ? draft.fatherName
            ? "Father"
            : draft.spouseName
              ? "Spouse"
              : draft.motherName
                ? "Mother"
                : "Emergency Contact"
          : null;
        const addr1 = draft.addressPresent || draft.addressPermanent || null;
        const addr2 =
          draft.addressPresent &&
          draft.addressPermanent &&
          draft.addressPresent !== draft.addressPermanent
            ? draft.addressPermanent
            : null;

        const sealCol = (col: string, val: string | null) =>
          val ? sealValue(ring, employeeId, col, val) : null;

        await client.query(
          "SELECT seed_employee_profile($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
          [
            employeeId,
            sealCol("personal_phone", personalPhone),
            sealCol("personal_email", personalEmail),
            sealCol("emergency_name", emergencyName),
            sealCol("emergency_phone", emergencyPhone),
            sealCol("emergency_relationship", emergencyRel),
            sealCol("address_line1", addr1),
            sealCol("address_line2", addr2),
            null,
            null,
          ],
        );
      } catch (profileErr) {
        console.warn(
          JSON.stringify({
            event: "onboarding.profile_seed_warning",
            employeeId,
            error:
              profileErr instanceof Error
                ? profileErr.message
                : String(profileErr),
          }),
        );
      }

      // 11. Transfer Verified Documents to employee_document & content
      const categoryMap: Record<string, string> = {
        government_id: "identity",
        proof_of_address: "identity",
        education_certificate: "education",
        previous_employment: "employment",
        bank_document: "other",
        photograph: "other",
      };

      const seenSha256 = new Set<string>();
      let transferredCount = 0;

      for (const doc of verifiedDocsRes.rows) {
        // employee_document enforces unique (tenant_id, employee_id, sha256) for active documents.
        // If candidate intake uploaded the identical file content for multiple categories,
        // transfer the document once to avoid violating employee_document_active_file constraint.
        if (seenSha256.has(doc.sha256)) {
          continue;
        }
        seenSha256.add(doc.sha256);

        const empCategory = categoryMap[doc.category] ?? "other";
        const empDocId = randomUUID();

        await client.query(
          `INSERT INTO employee_document(
             id, tenant_id, entity_id, employee_id, category, title, file_name,
             content_type, size_bytes, sha256, status, version, uploaded_by_actor,
             reviewed_by_employee, reviewer_label, review_note, reviewed_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'verified',1,$11,$12,$13,$14,$15)`,
          [
            empDocId,
            actor.tenantId,
            actor.entityId,
            employeeId,
            empCategory,
            doc.title,
            doc.file_name,
            doc.content_type,
            doc.size_bytes,
            doc.sha256,
            actor.actorId,
            actor.employeeId,
            doc.reviewer_label ?? actor.name,
            "Transferred from verified candidate intake",
            doc.reviewed_at ?? new Date(),
          ],
        );

        const contentRes = await client.query<{ bytes: Buffer }>(
          "SELECT bytes FROM candidate_document_content WHERE document_id=$1",
          [doc.id],
        );
        if (contentRes.rows[0]) {
          await client.query(
            "INSERT INTO employee_document_content(document_id, tenant_id, entity_id, bytes) VALUES ($1,$2,$3,$4)",
            [
              empDocId,
              actor.tenantId,
              actor.entityId,
              contentRes.rows[0].bytes,
            ],
          );
        }
        transferredCount++;
      }

      // 12. Day-1 Shift Assignment (if template provided)
      let shiftAssigned = false;
      if (input.shiftTemplateId) {
        const tmplRes = await client.query(
          "SELECT id, start_time, end_time, break_minutes FROM shf_template WHERE id=$1 AND entity_id=$2 AND active",
          [input.shiftTemplateId, actor.entityId],
        );
        if (tmplRes.rows[0]) {
          const tmpl = tmplRes.rows[0];
          const shiftId = randomUUID();
          await client.query(
            `INSERT INTO shf_assignment(
               id, tenant_id, entity_id, employee_id, template_id,
               work_date, source
             ) VALUES ($1, $2, $3, $4, $5, $6::date, 'assigned')`,
            [
              shiftId,
              actor.tenantId,
              actor.entityId,
              employeeId,
              tmpl.id,
              joinedOn,
            ],
          );
          shiftAssigned = true;
        }
      }

      // 13. Identity Binding & Login Credential Provisioning
      const bindingId = randomUUID();
      const subject = `emp-${allocatedCode.toLowerCase()}`;
      await client.query(
        `INSERT INTO identity_binding(id, tenant_id, entity_id, employee_id, issuer, subject, active, roles)
         VALUES ($1, $2, $3, $4, 'urn:anvione:local-demo', $5, true, ARRAY['employee'])
         ON CONFLICT (issuer, subject) DO NOTHING`,
        [bindingId, actor.tenantId, actor.entityId, employeeId, subject],
      );

      // Provision initial temporary login credential
      const rawTempPassword = generateTemporaryPassword();
      const { hash: pwHash, salt: pwSalt } = hashPassword(rawTempPassword);
      await client.query(
        `INSERT INTO employee_auth_credential(
           tenant_id, entity_id, employee_id, login_email,
           temp_password_hash, temp_password_salt, temp_password_expires_at,
           password_hash, password_salt, password_updated_at,
           status, failed_attempts
         ) VALUES ($1, $2, $3, $4, $5, $6, now() + interval '72 hours', NULL, NULL, NULL, 'first_login_pending', 0)
         ON CONFLICT (tenant_id, entity_id, employee_id) DO UPDATE
         SET login_email = EXCLUDED.login_email,
             temp_password_hash = EXCLUDED.temp_password_hash,
             temp_password_salt = EXCLUDED.temp_password_salt,
             temp_password_expires_at = EXCLUDED.temp_password_expires_at,
             password_hash = NULL,
             password_salt = NULL,
             password_updated_at = NULL,
             status = 'first_login_pending',
             failed_attempts = 0,
             locked_until = NULL,
             updated_at = now()`,
        [
          actor.tenantId,
          actor.entityId,
          employeeId,
          input.officialEmail.toLowerCase(),
          pwHash,
          pwSalt,
        ],
      );

      if (
        this.mail.mode === "preview" &&
        this.platform.config.ONBOARDING_PREVIEW_KEY
      ) {
        try {
          const key = previewKey(this.platform.config);
          const previewPayload = {
            employeeName: c.name,
            employeeCode: allocatedCode,
            officialEmail: input.officialEmail.toLowerCase(),
            temporaryPassword: rawTempPassword,
            loginUrl: `${this.platform.config.APP_ORIGIN}/login`,
            expiresAt: new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
            securityNotice:
              "This is a single-use temporary password. On first sign-in, you will be asked to choose a new password.",
          };
          await client.query(
            `INSERT INTO employee_delivery_preview(tenant_id, entity_id, employee_id, kind, ciphertext, expires_at)
             VALUES ($1, $2, $3, 'first_login_credential', $4, now() + interval '72 hours')`,
            [
              actor.tenantId,
              actor.entityId,
              employeeId,
              seal(key, previewPayload),
            ],
          );
        } catch {
          /* optional preview key */
        }
      }

      // 14. Audit and Outbox Events
      await audit(client, actor, "employee.activated", employeeId, requestId, {
        reason: input.reason,
        details: {
          candidateId,
          employeeCode: allocatedCode,
          creator: c.created_by,
          proposer: reviewRes.rows[0]?.proposed_by,
          reviewer: reviewRes.rows[0]?.decided_by,
          activator: actor.actorId,
          transferredDocs: transferredCount,
        },
      });

      await client.query(
        `INSERT INTO outbox_event(id, tenant_id, entity_id, event_type, aggregate_id, aggregate_version)
         VALUES ($1,$2,$3,'employee.activated.v1',$4,1)`,
        [randomUUID(), actor.tenantId, actor.entityId, employeeId],
      );

      return {
        alreadyActivated: false as const,
        welcomeMail: {
          employeeName: c.name as string,
          employeeCode: allocatedCode,
          officialEmail: input.officialEmail.toLowerCase(),
          personalEmail:
            typeof c.email === "string" && c.email.trim()
              ? c.email.trim().toLowerCase()
              : null,
          temporaryPassword: rawTempPassword,
        },
        result: {
          candidateId,
          employeeId,
          employeeCode: allocatedCode,
          transferredDocumentsCount: transferredCount,
          shiftAssigned,
          identityBound: true,
          status: "activated" as const,
          activatedAt: new Date().toISOString(),
        },
      };
    });

    // Idempotent retry: return committed result without sending a duplicate welcome email.
    if (committed.alreadyActivated) {
      return committed.result;
    }

    // Dispatch welcome / temporary-password email strictly AFTER the DB transaction has committed.
    // Send to both the newly assigned @anvi.co corporate email and the candidate's personal email
    // so the new joiner receives their portal link, new @anvi.co email ID, and temporary password immediately.
    const rendered = buildEmployeeWelcomeEmail({
      employeeName: committed.welcomeMail.employeeName,
      employeeCode: committed.welcomeMail.employeeCode,
      officialEmail: committed.welcomeMail.officialEmail,
      temporaryPassword: committed.welcomeMail.temporaryPassword,
      loginUrl: `${this.platform.config.APP_ORIGIN}/login`,
      expiresHours: 72,
    });
    const recipients = [committed.welcomeMail.officialEmail];
    if (
      committed.welcomeMail.personalEmail &&
      committed.welcomeMail.personalEmail !==
        committed.welcomeMail.officialEmail
    ) {
      recipients.push(committed.welcomeMail.personalEmail);
    }
    const delivery = await this.mail.sendMail({
      to: recipients,
      ...rendered,
      category: "employee_welcome",
      correlationId: requestId,
    });

    if (!delivery.delivered) {
      await scoped(this.platform.pool, actor, async (client) => {
        await audit(
          client,
          actor,
          "employee.welcome_email_failed",
          committed.result.employeeId,
          requestId,
          {
            details: {
              employeeCode: committed.result.employeeCode,
              errorCode: delivery.errorCode,
            },
          },
        );
      });
      return candidateActivationResultSchema.parse({
        ...committed.result,
        emailDelivery: {
          status: "failed",
          mode: "graph",
          errorCode: delivery.errorCode,
          errorMessage: delivery.errorMessage,
        },
      });
    }

    return candidateActivationResultSchema.parse({
      ...committed.result,
      emailDelivery: {
        status: delivery.mode === "graph" ? "sent" : "preview",
        mode: delivery.mode,
      },
    });
  }
}
