import { readSetup, type ReadSetup200, type ReadSetup200EmployeeWorkspace } from "@ptw/api-client";
import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";

export type SetupState = ReadSetup200;
export const setupKey = ["setup"] as const;
export const SetupQueryClient = createContext<QueryClient | null>(null);
export const sessionChangeChannel = "ptw-session-change";

export function useRefreshSetup() {
  const client = useContext(SetupQueryClient);
  return () => client?.invalidateQueries({ queryKey: setupKey });
}

export function privateScope(state?: SetupState) {
  if (!state?.account) return { viewer: "", draftAreas: [], key: "" };
  const access = state.employeeWorkspace;
  const viewer = JSON.stringify([
    state.account.email,
    state.stage,
    state.companyAdminId,
    state.vehicleEntry,
    access?.employeeId,
    access?.storageScope,
    access?.canReview,
    access?.canCreate,
    access?.vehicleEntry,
  ]);
  const draftAreas = access?.draftAreaIds.toSorted() ?? [];
  return { viewer, draftAreas, key: JSON.stringify([viewer, draftAreas]) };
}

export function useSetupCutoff(deadline: number | undefined, refresh: () => unknown) {
  const [expired, setExpired] = useState<number>();
  useEffect(() => {
    if (deadline === undefined || deadline === expired) return;
    const delay = deadline - Date.now();
    if (delay > 2147483647) return;
    const timer = window.setTimeout(
      () => {
        setExpired(deadline);
        void refresh();
      },
      Math.max(0, delay),
    );
    return () => window.clearTimeout(timer);
  }, [deadline, expired, refresh]);
  return deadline !== undefined && deadline === expired;
}

export function employeeHomeTab(access: ReadSetup200EmployeeWorkspace) {
  return access.canCreate && !access.canReview ? "my-requests" : "my-work";
}

export function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function rejected(data: unknown, fallback: string) {
  return new Error(
    data && typeof data === "object" && "title" in data && typeof data.title === "string"
      ? data.title
      : fallback,
  );
}

export const setupQueryOptions = queryOptions({
  queryKey: setupKey,
  queryFn: async ({ signal }) => {
    const startedAt = Date.now();
    const verifiedSince = performance.now();
    const result = await readSetup({
      signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
    });
    if (result.status === 503) throw new Error("The plant server is not ready.");
    if (result.status !== 200)
      throw rejected(result.data, "The setup status could not be confirmed");
    const duration = Number(result.headers.get("x-ptw-access-recheck-in"));
    return {
      ...result.data,
      verifiedSince,
      accessDeadline: duration > 0 ? startedAt + duration : undefined,
    };
  },
  refetchOnMount: false,
  refetchOnWindowFocus: "always",
  refetchOnReconnect: false,
  refetchInterval: 15000,
});
