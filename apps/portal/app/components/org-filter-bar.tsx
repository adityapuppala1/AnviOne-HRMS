import type { ReactNode } from "react";
import { MagnifyingGlass } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { X } from "@phosphor-icons/react/dist/csr/X";
import { Button, Input, Select } from "@anvi/ui";

export const ORG_ALL = "__all";
export const ORG_NONE = "__none";

export type OrgManagerOption = { id: string; name: string };

export type OrgFilterable = {
  department?: string | null;
  managerId?: string | null;
  managerName?: string | null;
};

export function collectOrgOptions(items: readonly OrgFilterable[]) {
  const depts = new Set<string>();
  const mgrMap = new Map<string, string>();
  let hasUnassigned = false;

  for (const item of items) {
    if (item.department) depts.add(item.department);
    if (item.managerId && item.managerName) {
      mgrMap.set(item.managerId, item.managerName);
    } else if (item.managerId === null) {
      hasUnassigned = true;
    }
  }

  return {
    departments: Array.from(depts).sort((a, b) => a.localeCompare(b)),
    managers: Array.from(mgrMap.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    hasUnassigned,
  };
}

export function matchesOrgFilters<T extends OrgFilterable>(
  item: T,
  search: string,
  department: string,
  manager: string,
  searchFields: (item: T) => Array<string | null | undefined>,
): boolean {
  if (department && (item.department ?? "") !== department) return false;
  if (manager === ORG_NONE) {
    if (item.managerId !== null && item.managerId !== undefined) return false;
  } else if (manager && item.managerId !== manager) {
    return false;
  }
  const term = search.trim().toLowerCase();
  if (!term) return true;
  return searchFields(item).some(
    (value) => typeof value === "string" && value.toLowerCase().includes(term),
  );
}

export function OrgFilterBar({
  search,
  onSearch,
  department,
  onDepartment,
  departments,
  manager,
  onManager,
  managers,
  location = "",
  onLocation,
  locations = [],
  hasUnassignedManager = false,
  extraActive = false,
  onClearExtra,
  children,
  labels,
}: {
  search: string;
  onSearch: (value: string) => void;
  department: string;
  onDepartment: (value: string) => void;
  departments: string[];
  manager: string;
  onManager: (value: string) => void;
  managers: OrgManagerOption[];
  location?: string;
  onLocation?: (value: string) => void;
  locations?: string[];
  hasUnassignedManager?: boolean;
  extraActive?: boolean;
  onClearExtra?: () => void;
  children?: ReactNode;
  labels: {
    searchPlaceholder: string;
    searchAria: string;
    departmentAria: string;
    allDepartments: string;
    managerAria: string;
    allManagers: string;
    noManager: string;
    locationAria?: string;
    allLocations?: string;
    clear: string;
  };
}) {
  const hasActive = Boolean(
    search.trim() || department || manager || location || extraActive,
  );
  return (
    <div className="org-filter-bar">
      <Input
        aria-label={labels.searchAria}
        placeholder={labels.searchPlaceholder}
        icon={MagnifyingGlass}
        value={search}
        onChange={onSearch}
        className="org-filter-search"
        maxLength={80}
      />
      <Select
        aria-label={labels.departmentAria}
        selectedKey={department || ORG_ALL}
        onSelectionChange={(key) => {
          const next = String(key);
          onDepartment(next === ORG_ALL ? "" : next);
        }}
        className="org-filter-select"
      >
        <Select.Item id={ORG_ALL} label={labels.allDepartments} />
        {departments.map((dept) => (
          <Select.Item key={dept} id={dept} label={dept} />
        ))}
      </Select>
      <Select
        aria-label={labels.managerAria}
        selectedKey={manager || ORG_ALL}
        onSelectionChange={(key) => {
          const next = String(key);
          onManager(next === ORG_ALL ? "" : next);
        }}
        className="org-filter-select"
      >
        <Select.Item id={ORG_ALL} label={labels.allManagers} />
        {hasUnassignedManager ? (
          <Select.Item id={ORG_NONE} label={labels.noManager} />
        ) : null}
        {managers.map((mgr) => (
          <Select.Item key={mgr.id} id={mgr.id} label={mgr.name} />
        ))}
      </Select>
      {onLocation && (
        <Select
          aria-label={labels.locationAria ?? "Filter by location"}
          selectedKey={location || ORG_ALL}
          onSelectionChange={(key) => {
            const next = String(key);
            onLocation(next === ORG_ALL ? "" : next);
          }}
          className="org-filter-select"
        >
          <Select.Item
            id={ORG_ALL}
            label={labels.allLocations ?? "All locations"}
          />
          {locations.map((loc) => (
            <Select.Item key={loc} id={loc} label={loc} />
          ))}
        </Select>
      )}
      {children}
      {hasActive && (
        <Button
          variant="ghost"
          onPress={() => {
            onSearch("");
            onDepartment("");
            onManager("");
            onLocation?.("");
            onClearExtra?.();
          }}
        >
          <X size={16} weight="bold" />
          {labels.clear}
        </Button>
      )}
    </div>
  );
}
