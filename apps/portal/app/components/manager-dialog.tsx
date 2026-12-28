import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Button,
  DialogPanel,
  ErrorState,
  LoadingState,
  Select,
  TextArea,
} from "@anvi/ui";
import {
  directorySchema,
  employeeManagerSchema,
  employeeManagerUpdateSchema,
  type Employee,
  type EmployeeDetail,
} from "@anvi/contracts";
import { api, ApiError } from "../lib/api";
import { useWorkspace } from "../routes/workspace";
import "../routes/organization.css";

const NONE = "__none__";
const DIRECTORY_PAGE_SIZE = 50;

function useActiveManagers() {
  return useQuery({
    queryKey: ["directory", "all-managers"],
    queryFn: async ({ signal }) => {
      const first = await api(
        `/employees?limit=${DIRECTORY_PAGE_SIZE}&page=1&sort=name&dir=asc`,
        directorySchema,
        { signal },
      );
      const items: Employee[] = [...first.items];
      for (let page = 2; page <= first.pages; page++) {
        const next = await api(
          `/employees?limit=${DIRECTORY_PAGE_SIZE}&page=${page}&sort=name&dir=asc`,
          directorySchema,
          { signal },
        );
        items.push(...next.items);
      }
      return items;
    },
  });
}

export function ManagerDialog({
  employee,
  onClose,
  onSaved,
}: {
  employee: EmployeeDetail;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { me } = useWorkspace();
  const queryClient = useQueryClient();
  const directory = useActiveManagers();
  const [managerId, setManagerId] = useState<string>(
    employee.manager?.id ?? NONE,
  );
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const candidates = (directory.data ?? []).filter(
    (item) => item.id !== employee.id,
  );
  if (
    employee.manager &&
    employee.manager.id !== employee.id &&
    !candidates.some((c) => c.id === employee.manager!.id)
  ) {
    candidates.unshift({
      id: employee.manager.id,
      code: employee.manager.code,
      name: employee.manager.name,
      title: employee.manager.title,
      department: "",
      location: "",
      email: employee.manager.email,
      joinedOn: employee.joinedOn,
      status: "active",
      initials: employee.manager.initials,
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const parsed = employeeManagerUpdateSchema.safeParse({
      managerId: managerId === NONE ? null : managerId,
      reason,
    });
    if (!parsed.success) {
      setError(
        parsed.error.issues[0]?.message ?? "Check the reason and try again.",
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const saved = await api(
        `/people/${employee.id}/manager`,
        employeeManagerSchema,
        {
          method: "PUT",
          headers: { "X-CSRF-Token": me.csrfToken },
          body: JSON.stringify(parsed.data),
        },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["employee"] }),
        queryClient.invalidateQueries({ queryKey: ["directory"] }),
        queryClient.invalidateQueries({ queryKey: ["org-chart"] }),
      ]);
      onSaved(
        saved.changed
          ? "Reporting manager updated."
          : "No reporting manager change needed.",
      );
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.message
          : "Could not save the reporting manager.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogPanel
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      title={`Reporting manager · ${employee.name}`}
      className="classify-modal"
    >
      {directory.error ? (
        <ErrorState
          message="Could not load employees."
          onRetry={() => void directory.refetch()}
        />
      ) : directory.isPending ? (
        <LoadingState />
      ) : (
        <form className="unit-form" onSubmit={(e) => void submit(e)}>
          <p className="unit-form-intro">
            Assign or clear the direct reporting manager for approvals and team
            oversight.
          </p>
          <Select
            label="Reporting Manager"
            placeholder="Select a manager"
            selectedKey={managerId}
            onSelectionChange={(key) => setManagerId(String(key ?? NONE))}
            isDisabled={busy}
          >
            {[
              <Select.Item key={NONE} id={NONE} label="No reporting manager" />,
              ...candidates.map((person) => (
                <Select.Item
                  key={person.id}
                  id={person.id}
                  label={person.name}
                  supportingText={
                    [person.code, person.department]
                      .filter(Boolean)
                      .join(" · ") || person.title
                  }
                />
              )),
            ]}
          </Select>
          <TextArea
            label="Reason for change"
            value={reason}
            onChange={setReason}
            isRequired
            hideRequiredIndicator
            minLength={6}
            maxLength={300}
            isDisabled={busy}
          />
          {error && (
            <p role="alert" className="inline-error">
              {error}
            </p>
          )}
          <div className="unit-form-actions">
            <Button variant="secondary" isDisabled={busy} onPress={onClose}>
              Cancel
            </Button>
            <Button type="submit" isDisabled={busy}>
              {busy ? "Saving…" : "Save manager"}
            </Button>
          </div>
        </form>
      )}
    </DialogPanel>
  );
}
