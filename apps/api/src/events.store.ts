import { randomUUID } from "node:crypto";
import { NotFoundException } from "@nestjs/common";
import { scopeFor, type Principal } from "@anvi/authz";
import { scoped } from "@anvi/database";
import {
  eventsFeedSchema,
  companyEventInputSchema,
  type EventsFeed,
  type CelebrationItem,
  type CompanyEventInput,
} from "@anvi/contracts";
import type { PlatformStore } from "./platform.store";

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return s[(v - 20) % 10] || s[v] || s[0]!;
}

function formatDayMonth(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function calculateNextOccurrence(
  todayIso: string,
  eventIso: string,
): { dateIso: string; daysUntil: number; yearDiff: number } | null {
  const today = new Date(`${todayIso}T00:00:00Z`);
  const eventDate = new Date(`${eventIso}T00:00:00Z`);
  const currentYear = today.getUTCFullYear();
  const eventMonth = eventDate.getUTCMonth();
  const eventDay = eventDate.getUTCDate();

  let target = new Date(Date.UTC(currentYear, eventMonth, eventDay));
  // If target has already passed in current year (by at least 1 day), check next year
  const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);
  if (diffDays < 0) {
    target = new Date(Date.UTC(currentYear + 1, eventMonth, eventDay));
  }

  const daysUntil = Math.round((target.getTime() - today.getTime()) / 86400000);
  const targetIso = target.toISOString().slice(0, 10);
  const yearDiff = target.getUTCFullYear() - eventDate.getUTCFullYear();

  return { dateIso: targetIso, daysUntil, yearDiff };
}

export class EventsStore {
  constructor(private readonly platform: PlatformStore) {}

  async feed(actor: Principal, daysWindow = 45): Promise<EventsFeed> {
    return scoped(this.platform.pool, actor, async (client) => {
      const todayRes = await client.query<{ today: string }>(
        "SELECT to_char(current_date, 'YYYY-MM-DD') AS today",
      );
      const today = todayRes.rows[0]!.today;
      const canManage = Boolean(scopeFor(actor, "organization.write"));

      const items: CelebrationItem[] = [];
      let totalBirthdays = 0;
      let totalAnniversaries = 0;
      let totalHolidays = 0;
      let totalEvents = 0;

      // 1. Employees: Birthdays and Work Anniversaries
      const empRes = await client.query<{
        id: string;
        name: string;
        initials: string;
        department: string | null;
        joinedOn: string;
        dateOfBirth: string | null;
      }>(
        `SELECT e.id, d.name, d.initials, d.department,
           to_char(e.joined_on, 'YYYY-MM-DD') AS "joinedOn",
           to_char(e.date_of_birth, 'YYYY-MM-DD') AS "dateOfBirth"
         FROM employee e
         JOIN employee_directory d ON d.id = e.id
         WHERE e.status = 'active'`,
      );

      for (const emp of empRes.rows) {
        // Work Anniversary
        if (emp.joinedOn) {
          const occ = calculateNextOccurrence(today, emp.joinedOn);
          if (occ && occ.daysUntil >= 0 && occ.daysUntil <= daysWindow && occ.yearDiff > 0) {
            totalAnniversaries++;
            items.push({
              id: `anniversary-${emp.id}-${occ.dateIso}`,
              kind: "anniversary",
              title: `${occ.yearDiff}${ordinal(occ.yearDiff)} Work Anniversary`,
              personName: emp.name,
              personInitials: emp.initials,
              department: emp.department,
              date: occ.dateIso,
              dayMonth: formatDayMonth(occ.dateIso),
              years: occ.yearDiff,
              isToday: occ.daysUntil === 0,
              daysUntil: occ.daysUntil,
              location: null,
              description: null,
              startTime: null,
              endTime: null,
              canManage: false,
            });
          }
        }

        // Birthday
        if (emp.dateOfBirth) {
          const occ = calculateNextOccurrence(today, emp.dateOfBirth);
          if (occ && occ.daysUntil >= 0 && occ.daysUntil <= daysWindow) {
            totalBirthdays++;
            items.push({
              id: `birthday-${emp.id}-${occ.dateIso}`,
              kind: "birthday",
              title: `${emp.name}'s Birthday`,
              personName: emp.name,
              personInitials: emp.initials,
              department: emp.department,
              date: occ.dateIso,
              dayMonth: formatDayMonth(occ.dateIso),
              years: null,
              isToday: occ.daysUntil === 0,
              daysUntil: occ.daysUntil,
              location: null,
              description: null,
              startTime: null,
              endTime: null,
              canManage: false,
            });
          }
        }
      }

      // 2. Holidays
      const holRes = await client.query<{
        id: string;
        name: string;
        date: string;
      }>(
        `SELECT h.id, h.name, to_char(h.holiday_date, 'YYYY-MM-DD') AS date
         FROM holiday h
         WHERE h.active AND h.holiday_date >= current_date
           AND h.holiday_date <= current_date + ($1 || ' days')::interval
         ORDER BY h.holiday_date`,
        [daysWindow],
      );

      for (const hol of holRes.rows) {
        const daysUntil = Math.round(
          (new Date(`${hol.date}T00:00:00Z`).getTime() -
            new Date(`${today}T00:00:00Z`).getTime()) /
            86400000,
        );
        totalHolidays++;
        items.push({
          id: `holiday-${hol.id}`,
          kind: "holiday",
          title: hol.name,
          personName: null,
          personInitials: null,
          department: null,
          date: hol.date,
          dayMonth: formatDayMonth(hol.date),
          years: null,
          isToday: daysUntil === 0,
          daysUntil,
          location: null,
          description: null,
          startTime: null,
          endTime: null,
          canManage: false,
        });
      }

      // 3. Company Events
      const evtRes = await client.query<{
        id: string;
        title: string;
        eventType: string;
        date: string;
        startTime: string | null;
        endTime: string | null;
        location: string | null;
        description: string | null;
      }>(
        `SELECT id, title, event_type AS "eventType",
           to_char(event_date, 'YYYY-MM-DD') AS date,
           to_char(start_time, 'HH24:MI') AS "startTime",
           to_char(end_time, 'HH24:MI') AS "endTime",
           location, description
         FROM company_event
         WHERE event_date >= current_date
           AND event_date <= current_date + ($1 || ' days')::interval
         ORDER BY event_date, start_time`,
        [daysWindow],
      );

      for (const evt of evtRes.rows) {
        const daysUntil = Math.round(
          (new Date(`${evt.date}T00:00:00Z`).getTime() -
            new Date(`${today}T00:00:00Z`).getTime()) /
            86400000,
        );
        totalEvents++;
        items.push({
          id: evt.id,
          kind: "company_event",
          title: evt.title,
          personName: null,
          personInitials: null,
          department: null,
          date: evt.date,
          dayMonth: formatDayMonth(evt.date),
          years: null,
          isToday: daysUntil === 0,
          daysUntil,
          location: evt.location,
          description: evt.description,
          startTime: evt.startTime,
          endTime: evt.endTime,
          canManage,
        });
      }

      // Sort chronologically by daysUntil ASC, then title
      items.sort((a, b) => a.daysUntil - b.daysUntil || a.title.localeCompare(b.title));

      return eventsFeedSchema.parse({
        today,
        items,
        totalBirthdays,
        totalAnniversaries,
        totalHolidays,
        totalEvents,
      });
    });
  }

  async createEvent(actor: Principal, input: CompanyEventInput): Promise<{ id: string }> {
    this.platform.require(actor, "organization.write");
    const parsed = companyEventInputSchema.parse(input);
    const id = randomUUID();

    return scoped(this.platform.pool, actor, async (client) => {
      let createdBy: string | null = null;
      if (actor.employeeId) {
        const check = await client.query(
          "SELECT 1 FROM employee WHERE id = $1 AND tenant_id = $2 AND entity_id = $3",
          [actor.employeeId, actor.tenantId, actor.entityId],
        );
        if (check.rowCount && check.rowCount > 0) {
          createdBy = actor.employeeId;
        }
      }

      await client.query(
        `INSERT INTO company_event (
           id, tenant_id, entity_id, title, event_type, event_date,
           start_time, end_time, location, description, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          id,
          actor.tenantId,
          actor.entityId,
          parsed.title,
          parsed.eventType,
          parsed.eventDate,
          parsed.startTime ?? null,
          parsed.endTime ?? null,
          parsed.location ?? null,
          parsed.description ?? null,
          createdBy,
        ],
      );
      return { id };
    });
  }

  async deleteEvent(actor: Principal, eventId: string): Promise<void> {
    this.platform.require(actor, "organization.write");
    return scoped(this.platform.pool, actor, async (client) => {
      const res = await client.query(
        "DELETE FROM company_event WHERE id=$1 AND tenant_id=$2 AND entity_id=$3",
        [eventId, actor.tenantId, actor.entityId],
      );
      if (res.rowCount === 0) {
        throw new NotFoundException("Event not found or already deleted.");
      }
    });
  }
}
