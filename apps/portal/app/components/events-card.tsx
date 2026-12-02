import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { Cake } from "@phosphor-icons/react/dist/csr/Cake";
import { CalendarBlank } from "@phosphor-icons/react/dist/csr/CalendarBlank";
import { Medal } from "@phosphor-icons/react/dist/csr/Medal";
import { Sun } from "@phosphor-icons/react/dist/csr/Sun";
import { Sparkle } from "@phosphor-icons/react/dist/csr/Sparkle";
import { Plus } from "@phosphor-icons/react/dist/csr/Plus";
import { Trash } from "@phosphor-icons/react/dist/csr/Trash";
import { MapPin } from "@phosphor-icons/react/dist/csr/MapPin";
import { Clock } from "@phosphor-icons/react/dist/csr/Clock";
import {
  Avatar,
  Button,
  DialogPanel,
  EmptyBlock,
  Input,
  RangeInput,
  Select,
  TextArea,
} from "@anvi/ui";
import type { CelebrationItem, CompanyEventInput, Me } from "@anvi/contracts";
import { api, useEvents } from "../lib/api";
import "./events-card.css";

type FilterTab = "all" | "birthday" | "anniversary" | "holiday" | "company_event";

export function EventsCard({
  me,
  compact = false,
  viewAllTo = "/calendar",
}: {
  me: Me;
  compact?: boolean;
  viewAllTo?: string | null;
}) {
  const { data, isLoading } = useEvents(compact ? 30 : 60);
  const client = useQueryClient();
  const [filter, setFilter] = useState<FilterTab>("all");
  const [addingEvent, setAddingEvent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const thirtyDaysAgo = useMemo(() => {
    const base = new Date();
    base.setUTCDate(base.getUTCDate() - 30);
    return base.toISOString().slice(0, 10);
  }, []);

  const canManage = me.permissions.includes("organization.write");
  const items = data?.items ?? [];

  const filtered = items.filter((item) => {
    if (filter === "all") return true;
    return item.kind === filter;
  });

  async function handleCreateEvent(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const form = e.currentTarget;
    const fd = new FormData(form);

    const rawStart = String(fd.get("startTime") ?? "").trim();
    const rawEnd = String(fd.get("endTime") ?? "").trim();

    const input: CompanyEventInput = {
      title: String(fd.get("title") ?? "").trim(),
      eventType: (String(fd.get("eventType") ?? "celebration") as CompanyEventInput["eventType"]),
      eventDate: String(fd.get("eventDate") ?? "").trim(),
      startTime: rawStart ? rawStart.slice(0, 5) : undefined,
      endTime: rawEnd ? rawEnd.slice(0, 5) : undefined,
      location: String(fd.get("location") ?? "").trim() || undefined,
      description: String(fd.get("description") ?? "").trim() || undefined,
    };

    if (input.eventDate && input.eventDate < thirtyDaysAgo) {
      setError("Event date must be within the last 30 days or in the future.");
      setSaving(false);
      return;
    }

    try {
      await api("/events", z.strictObject({ id: z.string() }), {
        method: "POST",
        headers: { "X-CSRF-Token": me.csrfToken },
        body: JSON.stringify(input),
      });
      setAddingEvent(false);
      await client.invalidateQueries({ queryKey: ["events"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create event.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteEvent(id: string) {
    if (!confirm("Are you sure you want to remove this event?")) return;
    try {
      await api(`/events/${id}`, z.unknown(), {
        method: "DELETE",
        headers: { "X-CSRF-Token": me.csrfToken },
      });
      await client.invalidateQueries({ queryKey: ["events"] });
    } catch (err) {
      alert(err instanceof Error ? err.message : "Could not delete event.");
    }
  }

  return (
    <section className="panel events-panel" aria-labelledby="events-heading">
      <div className="panel-heading events-header">
        <div className="events-heading-group">
          <span className="events-heading-icon" aria-hidden="true">
            <Sparkle size={17} weight="fill" />
          </span>
          <div>
            <h2 id="events-heading" className="events-title">
              Upcoming Events &amp; Celebrations
            </h2>
            <p className="events-subtitle">
              Birthdays, work anniversaries, company milestones, and public holidays.
            </p>
          </div>
        </div>
        <div className="events-header-actions">
          {viewAllTo && (
            <Link className="events-view-link" to={viewAllTo}>
              View all events <ArrowRight size={15} aria-hidden="true" />
            </Link>
          )}
          {canManage && (
            <Button className="events-add-btn" onPress={() => setAddingEvent(true)}>
              <Plus size={15} weight="bold" aria-hidden="true" />
              Add Event
            </Button>
          )}
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="events-tabs" role="tablist">
        {[
          { id: "all", label: `All (${items.length})` },
          { id: "birthday", label: `Birthdays (${data?.totalBirthdays ?? 0})` },
          { id: "anniversary", label: `Anniversaries (${data?.totalAnniversaries ?? 0})` },
          { id: "holiday", label: `Holidays (${data?.totalHolidays ?? 0})` },
          { id: "company_event", label: `Company Events (${data?.totalEvents ?? 0})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={filter === tab.id}
            className={`events-tab ${filter === tab.id ? "active" : ""}`}
            onClick={() => setFilter(tab.id as FilterTab)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Events List */}
      {isLoading ? (
        <div className="events-loading">Loading celebrations…</div>
      ) : filtered.length === 0 ? (
        <div className="events-empty">
          <EmptyBlock
            icon={Sparkle}
            title="No upcoming events"
            description="No celebrations or events found in this period."
          />
        </div>
      ) : (
        <div className="events-grid">
          {filtered.map((item) => (
            <EventRow
              key={item.id}
              item={item}
              onDelete={item.canManage ? () => handleDeleteEvent(item.id) : undefined}
            />
          ))}
        </div>
      )}

      {/* Add Event Dialog (HR Only) */}
      <DialogPanel
        open={addingEvent}
        onOpenChange={(open) => {
          if (!open) {
            setAddingEvent(false);
            setError("");
          }
        }}
        title="Schedule Company Event / Celebration"
      >
        <form className="leave-form" onSubmit={(e) => void handleCreateEvent(e)}>
          <p className="candidate-small">
            Schedule an event, celebration or team gathering visible to all employees in the organization.
          </p>

          <Input
            label="Event Title *"
            name="title"
            isRequired
            hideRequiredIndicator
            placeholder="e.g. Q4 Town Hall & Celebration"
            maxLength={120}
          />

          <Select label="Event Type *" name="eventType" isRequired defaultSelectedKey="celebration">
            <Select.Item id="celebration" label="Celebration / Party" />
            <Select.Item id="town_hall" label="Town Hall / All Hands" />
            <Select.Item id="cultural" label="Festival / Cultural Event" />
            <Select.Item id="training" label="Workshop / Learning Session" />
            <Select.Item id="wellness" label="Health & Wellness" />
            <Select.Item id="other" label="Other Event" />
          </Select>

          <div className="intake-form-grid">
            <RangeInput
              label="Event Date *"
              name="eventDate"
              type="date"
              isRequired
              hideRequiredIndicator
              min={thirtyDaysAgo}
            />
            <Input label="Start Time (optional)" name="startTime" type="time" />
          </div>

          <Input
            label="Location / Meeting Link (optional)"
            name="location"
            placeholder="e.g. 4th Floor Cafeteria or Main Conference Room"
            maxLength={120}
          />

          <TextArea
            label="Description (optional)"
            name="description"
            placeholder="Brief details about the celebration, agenda, or dress code..."
            maxLength={500}
            rows={3}
          />

          {error && (
            <p role="alert" className="inline-error">
              {error}
            </p>
          )}

          <div className="leave-actions">
            <Button
              variant="secondary"
              isDisabled={saving}
              onPress={() => setAddingEvent(false)}
            >
              Cancel
            </Button>
            <Button type="submit" isDisabled={saving}>
              {saving ? "Scheduling…" : "Schedule Event"}
            </Button>
          </div>
        </form>
      </DialogPanel>
    </section>
  );
}

function EventRow({
  item,
  onDelete,
}: {
  item: CelebrationItem;
  onDelete?: () => void;
}) {
  const isBday = item.kind === "birthday";
  const isAnniv = item.kind === "anniversary";
  const isHol = item.kind === "holiday";

  const timingBadge = item.isToday
    ? "Today 🎉"
    : item.daysUntil === 1
      ? "Tomorrow"
      : `In ${item.daysUntil} days`;

  return (
    <div className={`event-card event-${item.kind} ${item.isToday ? "event-today" : ""}`}>
      <div className="event-icon-box">
        {isBday ? (
          <span className="event-kind-icon icon-birthday" aria-hidden="true">
            <Cake size={22} weight="duotone" />
          </span>
        ) : isAnniv ? (
          <span className="event-kind-icon icon-anniversary" aria-hidden="true">
            <Medal size={22} weight="duotone" />
          </span>
        ) : isHol ? (
          <span className="event-kind-icon icon-holiday" aria-hidden="true">
            <Sun size={22} weight="duotone" />
          </span>
        ) : (
          <span className="event-kind-icon icon-company-event" aria-hidden="true">
            <Sparkle size={22} weight="duotone" />
          </span>
        )}
      </div>

      <div className="event-body">
        <div className="event-heading-row">
          <strong className="event-item-title">{item.title}</strong>
          <span className={`event-timing-pill ${item.isToday ? "is-today" : ""}`}>
            {timingBadge}
          </span>
        </div>

        <div className="event-meta">
          {item.personName && (
            <span className="event-person-meta">
              {item.personInitials && <Avatar initials={item.personInitials} size="small" />}
              <span>{item.personName}</span>
              {item.department && <span> · {item.department}</span>}
            </span>
          )}
          {item.location && (
            <span className="event-location-meta">
              <MapPin size={14} aria-hidden="true" />
              {item.location}
            </span>
          )}
          {item.startTime && (
            <span className="event-time-meta">
              <Clock size={14} aria-hidden="true" />
              {item.startTime}
              {item.endTime ? ` - ${item.endTime}` : ""}
            </span>
          )}
        </div>

        {item.description && <p className="event-description">{item.description}</p>}

        <div className="event-footer">
          <span className="event-date-chip">
            <CalendarBlank size={14} weight="duotone" aria-hidden="true" />
            {item.dayMonth}
          </span>
          {onDelete && (
            <button
              type="button"
              className="event-delete-btn"
              onClick={onDelete}
              title="Delete event"
              aria-label={`Delete event ${item.title}`}
            >
              <Trash size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
