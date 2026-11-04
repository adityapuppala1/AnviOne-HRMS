import { useQuery } from "@tanstack/react-query";
import {
  financeWorkspaceSchema,
  financeReadinessSchema,
} from "@anvi/contracts";
import { api } from "./api";

export function useFinanceWorkspace(
  enabled: boolean,
  actorId: string,
  role: string,
) {
  return useQuery({
    queryKey: ["finance", actorId, role, "workspace"],
    enabled,
    staleTime: 0,
    refetchInterval: 30000,
    queryFn: ({ signal }) =>
      api("/finance/workspace", financeWorkspaceSchema, { signal }),
  });
}
export function useFinanceReadiness(
  entityId: string | null,
  actorId: string,
  role: string,
) {
  return useQuery({
    queryKey: ["finance", actorId, role, entityId, "readiness"],
    enabled: Boolean(entityId),
    staleTime: 0,
    refetchInterval: 30000,
    queryFn: ({ signal }) =>
      api(`/finance/entities/${entityId}/readiness`, financeReadinessSchema, {
        signal,
      }),
  });
}
