import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import type { Principal } from "@anvi/authz";
import { scoped } from "@anvi/database";
import {
  chatChannelSchema,
  chatMessageSchema,
  colleagueItemSchema,
  type ChatChannel,
  type ChatMessage,
  type ColleagueItem,
  type CreateChannelInput,
} from "@anvi/contracts";
import type { PlatformStore } from "./platform.store";

export class ChatStore {
  constructor(private readonly platform: PlatformStore) {}

  private requireEmployeeId(actor: Principal): string {
    if (!actor.employeeId) {
      throw new ForbiddenException(
        "An active employee profile is required to use team chat.",
      );
    }
    return actor.employeeId;
  }

  async listChannels(actor: Principal): Promise<ChatChannel[]> {
    const employeeId = this.requireEmployeeId(actor);

    return scoped(this.platform.pool, actor, async (client) => {
      // 1. Fetch public channels, department channels for employee, and direct channels where employee is a member
      const channelsRes = await client.query<{
        id: string;
        name: string;
        channelType: "public" | "department" | "direct";
        description: string | null;
        updatedAt: string;
      }>(
        `SELECT
           c.id,
           c.name,
           c.channel_type AS "channelType",
           c.description,
           to_char(c.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt"
         FROM chat_channel c
         WHERE
           c.channel_type = 'public'
           OR (
             c.channel_type = 'department'
             AND (
               c.department_id IS NULL
               OR c.department_id = (SELECT department_id FROM employee WHERE id = $1)
             )
           )
           OR (
             c.channel_type = 'direct'
             AND EXISTS (
               SELECT 1 FROM chat_member cm
               WHERE cm.channel_id = c.id AND cm.employee_id = $1
             )
           )
         ORDER BY c.updated_at DESC`,
        [employeeId],
      );

      const channels: ChatChannel[] = [];

      for (const row of channelsRes.rows) {
        // Unread message count
        const unreadRes = await client.query<{ count: string }>(
          `SELECT count(*)::text AS count
           FROM chat_message m
           WHERE m.channel_id = $1
             AND m.sender_id != $2
             AND m.created_at > COALESCE(
               (SELECT last_read_at FROM chat_member WHERE channel_id = $1 AND employee_id = $2),
               '1970-01-01'::timestamptz
             )`,
          [row.id, employeeId],
        );
        const unreadCount = Number.parseInt(unreadRes.rows[0]?.count ?? "0", 10);

        // Last message
        const lastMsgRes = await client.query<{
          message: string;
          senderName: string;
          createdAt: string;
        }>(
          `SELECT
             m.message,
             p.name AS "senderName",
             to_char(m.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
           FROM chat_message m
           JOIN employee e ON e.id = m.sender_id
           JOIN person p ON p.id = e.person_id
           WHERE m.channel_id = $1
           ORDER BY m.created_at DESC
           LIMIT 1`,
          [row.id],
        );

        let displayName = row.name;
        let otherMember: ChatChannel["otherMember"] = undefined;

        if (row.channelType === "direct") {
          const otherRes = await client.query<{
            employeeId: string;
            name: string;
            initials: string;
            jobTitle: string | null;
          }>(
            `SELECT
               e.id AS "employeeId",
               p.name,
               p.initials,
               e.title AS "jobTitle"
             FROM chat_member cm
             JOIN employee e ON e.id = cm.employee_id
             JOIN person p ON p.id = e.person_id
             WHERE cm.channel_id = $1 AND cm.employee_id != $2
             LIMIT 1`,
            [row.id, employeeId],
          );

          if (otherRes.rows[0]) {
            displayName = otherRes.rows[0].name;
            otherMember = {
              employeeId: otherRes.rows[0].employeeId,
              name: otherRes.rows[0].name,
              initials: otherRes.rows[0].initials,
              jobTitle: otherRes.rows[0].jobTitle,
            };
          }
        }

        const channelData = {
          id: row.id,
          name: displayName,
          channelType: row.channelType,
          description: row.description,
          unreadCount,
          lastMessage: lastMsgRes.rows[0]
            ? {
                message: lastMsgRes.rows[0].message,
                senderName: lastMsgRes.rows[0].senderName,
                createdAt: lastMsgRes.rows[0].createdAt,
              }
            : null,
          otherMember,
        };

        channels.push(chatChannelSchema.parse(channelData));
      }

      return channels;
    });
  }

  async getMessages(
    actor: Principal,
    channelId: string,
    limit = 100,
  ): Promise<ChatMessage[]> {
    const employeeId = this.requireEmployeeId(actor);

    return scoped(this.platform.pool, actor, async (client) => {
      // Check channel exists and access
      const chanRes = await client.query<{
        id: string;
        channelType: "public" | "department" | "direct";
      }>(
        "SELECT id, channel_type AS \"channelType\" FROM chat_channel WHERE id = $1",
        [channelId],
      );

      const chan = chanRes.rows[0];
      if (!chan) throw new NotFoundException("Channel not found.");

      if (chan.channelType === "direct") {
        const memberCheck = await client.query(
          "SELECT 1 FROM chat_member WHERE channel_id = $1 AND employee_id = $2",
          [channelId, employeeId],
        );
        if (!memberCheck.rows.length) {
          throw new ForbiddenException("Access denied to this direct message.");
        }
      }

      const msgRes = await client.query<{
        id: string;
        channelId: string;
        senderId: string;
        senderName: string;
        senderInitials: string;
        senderJobTitle: string | null;
        message: string;
        createdAt: string;
        isMine: boolean;
      }>(
        `SELECT
           m.id,
           m.channel_id AS "channelId",
           m.sender_id AS "senderId",
           p.name AS "senderName",
           p.initials AS "senderInitials",
           e.title AS "senderJobTitle",
           m.message,
           to_char(m.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
           (m.sender_id = $2) AS "isMine"
         FROM chat_message m
         JOIN employee e ON e.id = m.sender_id
         JOIN person p ON p.id = e.person_id
         WHERE m.channel_id = $1
         ORDER BY m.created_at ASC
         LIMIT $3`,
        [channelId, employeeId, limit],
      );

      // Auto update last_read_at for reader
      await client.query(
        `INSERT INTO chat_member (channel_id, employee_id, tenant_id, entity_id, last_read_at, joined_at)
         VALUES ($1, $2, (SELECT tenant_id FROM employee WHERE id = $2), (SELECT entity_id FROM employee WHERE id = $2), now(), now())
         ON CONFLICT (channel_id, employee_id)
         DO UPDATE SET last_read_at = now()`,
        [channelId, employeeId],
      );

      return msgRes.rows.map((row) => chatMessageSchema.parse(row));
    });
  }

  async sendMessage(
    actor: Principal,
    channelId: string,
    message: string,
  ): Promise<ChatMessage> {
    const employeeId = this.requireEmployeeId(actor);
    const trimmed = message.trim();
    if (!trimmed) throw new BadRequestException("Message cannot be empty.");

    return scoped(this.platform.pool, actor, async (client) => {
      // Verify channel access
      const chanRes = await client.query<{
        id: string;
        tenantId: string;
        entityId: string;
        channelType: string;
      }>(
        `SELECT id, tenant_id AS "tenantId", entity_id AS "entityId", channel_type AS "channelType"
         FROM chat_channel WHERE id = $1`,
        [channelId],
      );
      const chan = chanRes.rows[0];
      if (!chan) throw new NotFoundException("Channel not found.");

      if (chan.channelType === "direct") {
        const isMem = await client.query(
          "SELECT 1 FROM chat_member WHERE channel_id = $1 AND employee_id = $2",
          [channelId, employeeId],
        );
        if (!isMem.rows.length) {
          throw new ForbiddenException("Cannot send message to this channel.");
        }
      }

      const msgId = randomUUID();
      const insertRes = await client.query<{
        id: string;
        createdAt: string;
      }>(
        `INSERT INTO chat_message (id, channel_id, tenant_id, entity_id, sender_id, message, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, now())
         RETURNING id, to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"`,
        [msgId, channelId, chan.tenantId, chan.entityId, employeeId, trimmed],
      );

      // Touch channel updated_at
      await client.query(
        "UPDATE chat_channel SET updated_at = now(), version = version + 1 WHERE id = $1",
        [channelId],
      );

      // Upsert sender member record
      await client.query(
        `INSERT INTO chat_member (channel_id, employee_id, tenant_id, entity_id, last_read_at, joined_at)
         VALUES ($1, $2, $3, $4, now(), now())
         ON CONFLICT (channel_id, employee_id)
         DO UPDATE SET last_read_at = now()`,
        [channelId, employeeId, chan.tenantId, chan.entityId],
      );

      // Sender details
      const senderRes = await client.query<{
        name: string;
        initials: string;
        jobTitle: string | null;
      }>(
        `SELECT p.name, p.initials, e.title AS "jobTitle"
         FROM employee e
         JOIN person p ON p.id = e.person_id
         WHERE e.id = $1`,
        [employeeId],
      );
      const s = senderRes.rows[0]!;

      return chatMessageSchema.parse({
        id: insertRes.rows[0]!.id,
        channelId,
        senderId: employeeId,
        senderName: s.name,
        senderInitials: s.initials,
        senderJobTitle: s.jobTitle,
        message: trimmed,
        createdAt: insertRes.rows[0]!.createdAt,
        isMine: true,
      });
    });
  }

  async markChannelRead(actor: Principal, channelId: string): Promise<void> {
    const employeeId = this.requireEmployeeId(actor);
    await scoped(this.platform.pool, actor, async (client) => {
      await client.query(
        `INSERT INTO chat_member (channel_id, employee_id, tenant_id, entity_id, last_read_at, joined_at)
         VALUES ($1, $2, (SELECT tenant_id FROM employee WHERE id = $2), (SELECT entity_id FROM employee WHERE id = $2), now(), now())
         ON CONFLICT (channel_id, employee_id)
         DO UPDATE SET last_read_at = now()`,
        [channelId, employeeId],
      );
    });
  }

  async createDirectChannel(
    actor: Principal,
    recipientEmployeeId: string,
  ): Promise<ChatChannel> {
    const employeeId = this.requireEmployeeId(actor);
    if (employeeId === recipientEmployeeId) {
      throw new BadRequestException("You cannot start a direct message with yourself.");
    }

    return scoped(this.platform.pool, actor, async (client) => {
      // Check if recipient exists in active employees
      const recRes = await client.query<{
        id: string;
        name: string;
        initials: string;
        jobTitle: string | null;
        tenantId: string;
        entityId: string;
      }>(
        `SELECT e.id, p.name, p.initials, e.title AS "jobTitle", e.tenant_id AS "tenantId", e.entity_id AS "entityId"
         FROM employee e
         JOIN person p ON p.id = e.person_id
         WHERE e.id = $1 AND e.status = 'active'`,
        [recipientEmployeeId],
      );
      const recipient = recRes.rows[0];
      if (!recipient) throw new NotFoundException("Colleague not found.");

      // Check if direct channel already exists
      const existing = await client.query<{ id: string }>(
        `SELECT c.id
         FROM chat_channel c
         WHERE c.channel_type = 'direct'
           AND EXISTS (SELECT 1 FROM chat_member m WHERE m.channel_id = c.id AND m.employee_id = $1)
           AND EXISTS (SELECT 1 FROM chat_member m WHERE m.channel_id = c.id AND m.employee_id = $2)
         LIMIT 1`,
        [employeeId, recipientEmployeeId],
      );

      if (existing.rows[0]) {
        return chatChannelSchema.parse({
          id: existing.rows[0].id,
          name: recipient.name,
          channelType: "direct",
          description: null,
          unreadCount: 0,
          lastMessage: null,
          otherMember: {
            employeeId: recipient.id,
            name: recipient.name,
            initials: recipient.initials,
            jobTitle: recipient.jobTitle,
          },
        });
      }

      // Create new direct channel
      const channelId = randomUUID();
      await client.query(
        `INSERT INTO chat_channel (id, tenant_id, entity_id, name, channel_type, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, 'direct', 'direct', $4, now(), now())`,
        [channelId, recipient.tenantId, recipient.entityId, employeeId],
      );

      // Insert both members
      await client.query(
        `INSERT INTO chat_member (channel_id, employee_id, tenant_id, entity_id, last_read_at, joined_at)
         VALUES
           ($1, $2, $3, $4, now(), now()),
           ($1, $5, $3, $4, now(), now())`,
        [channelId, employeeId, recipient.tenantId, recipient.entityId, recipientEmployeeId],
      );

      return chatChannelSchema.parse({
        id: channelId,
        name: recipient.name,
        channelType: "direct",
        description: null,
        unreadCount: 0,
        lastMessage: null,
        otherMember: {
          employeeId: recipient.id,
          name: recipient.name,
          initials: recipient.initials,
          jobTitle: recipient.jobTitle,
        },
      });
    });
  }

  async createChannel(
    actor: Principal,
    input: CreateChannelInput,
  ): Promise<ChatChannel> {
    const employeeId = this.requireEmployeeId(actor);
    return scoped(this.platform.pool, actor, async (client) => {
      const channelId = randomUUID();
      const empRes = await client.query<{ tenantId: string; entityId: string }>(
        "SELECT tenant_id AS \"tenantId\", entity_id AS \"entityId\" FROM employee WHERE id = $1",
        [employeeId],
      );
      const emp = empRes.rows[0]!;

      await client.query(
        `INSERT INTO chat_channel (id, tenant_id, entity_id, name, channel_type, department_id, description, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), now())`,
        [
          channelId,
          emp.tenantId,
          emp.entityId,
          input.name,
          input.channelType,
          input.departmentId ?? null,
          input.description ?? null,
          employeeId,
        ],
      );

      await client.query(
        `INSERT INTO chat_member (channel_id, employee_id, tenant_id, entity_id, last_read_at, joined_at)
         VALUES ($1, $2, $3, $4, now(), now())`,
        [channelId, employeeId, emp.tenantId, emp.entityId],
      );

      return chatChannelSchema.parse({
        id: channelId,
        name: input.name,
        channelType: input.channelType,
        description: input.description ?? null,
        unreadCount: 0,
        lastMessage: null,
      });
    });
  }

  async listColleagues(actor: Principal): Promise<ColleagueItem[]> {
    const employeeId = actor.employeeId ?? null;

    return scoped(this.platform.pool, actor, async (client) => {
      const res = await client.query<{
        id: string;
        name: string;
        initials: string;
        jobTitle: string | null;
        department: string | null;
      }>(
        `SELECT
           e.id,
           p.name,
           p.initials,
           e.title AS "jobTitle",
           d.name AS "department"
         FROM employee e
         JOIN person p ON p.id = e.person_id
         LEFT JOIN org_unit d ON d.id = e.department_id AND d.kind = 'department'
         WHERE e.status = 'active'
           AND ($1::uuid IS NULL OR e.id != $1::uuid)
         ORDER BY p.name ASC`,
        [employeeId],
      );

      return res.rows.map((row) => colleagueItemSchema.parse(row));
    });
  }
}
