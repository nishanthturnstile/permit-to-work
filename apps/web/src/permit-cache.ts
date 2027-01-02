import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { setupKey } from "./setup-status";

export const permitCacheKey = ["permit-workspace"] as const;

export const permitCacheOptions = {
  staleTime: Infinity,
  gcTime: 20 * 60 * 1000,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
} as const;

export function permitSnapshot<Result>(result: Result, headers: Headers, startedAt = Date.now()) {
  const duration = Number(headers.get("x-ptw-permit-recheck-in"));
  return {
    result,
    permitRevision: headers.get("x-ptw-permit-read-revision"),
    expiresAt: duration > 0 ? startedAt + duration : Infinity,
  };
}

function snapshotRevision(data: unknown) {
  return typeof data === "object" && data !== null && "permitRevision" in data
    ? data.permitRevision
    : undefined;
}

const receiptEvent = "permit-write-confirmed";

export function permitWriteConfirmed(headers: Headers) {
  window.dispatchEvent(
    new CustomEvent(receiptEvent, { detail: headers.get("x-ptw-permit-change") }),
  );
}

type Revision = { revision: string; accessRevision: string };
type FeedState = { client: QueryClient; scope: string; last?: Revision; seen: Set<string> };

export function usePermitCacheSync(
  queryClient: QueryClient,
  setupClient: QueryClient,
  employeeId?: string,
  companyRegister = false,
  reachable = false,
) {
  const feed = useRef<FeedState>(undefined);
  const scope = employeeId ? (companyRegister ? "company:" : "employee:") + employeeId : "";

  useEffect(() => {
    if (feed.current?.client !== queryClient || feed.current.scope !== scope)
      feed.current = { client: queryClient, scope, seen: new Set() };
    if (!employeeId || !reachable) return;

    const state = feed.current;
    const queryKey = [...permitCacheKey, employeeId];
    const cache = queryClient.getQueryCache();
    const joiningReads = new Set<string>();
    let stream: EventSource | undefined;
    let retry: number | undefined;
    let fallback: number | undefined;
    let refresh: number | undefined;
    let active = true;

    function refreshOnce(revision?: string) {
      if (revision && state.seen.has(revision)) return;
      if (revision) {
        const oldest = state.seen.values().next().value;
        if (state.seen.size >= 128 && oldest) state.seen.delete(oldest);
        state.seen.add(revision);
      }
      void queryClient.cancelQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey, refetchType: "none" });
      if (refresh === undefined) {
        refresh = window.setTimeout(() => {
          refresh = undefined;
          if (active) void queryClient.invalidateQueries({ queryKey });
        }, 25);
      }
    }

    const unsubscribe = cache.subscribe((event) => {
      if (event.type !== "updated" || event.query.state.fetchStatus !== "idle") return;
      if (!joiningReads.delete(event.query.queryHash) || event.action.type !== "success") return;
      const { query } = event;
      if (snapshotRevision(query.state.data) !== state.last?.revision) {
        queueMicrotask(() => {
          if (active) void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true });
        });
      }
    });

    function onReceipt(event: Event) {
      if (event instanceof CustomEvent && typeof event.detail === "string")
        refreshOnce(event.detail);
      else refreshOnce();
    }

    function startFallback() {
      if (fallback !== undefined) return;
      fallback = window.setInterval(() => {
        if (document.visibilityState === "visible") refreshOnce();
      }, 15000);
    }

    function connect() {
      if (typeof EventSource === "undefined") return;
      const current = new EventSource(
        "/api/permit-changes" + (companyRegister ? "?scope=company-register" : ""),
      );
      stream = current;
      current.onmessage = (event) => {
        const next = JSON.parse(event.data) as Revision;
        window.clearInterval(fallback);
        fallback = undefined;
        const previous = state.last;
        state.last = next;
        if (!previous) {
          // Compare the server revision captured before each read with the first feed message.
          // In-flight reads are reconciled when they finish, so the handshake need not cancel them.
          void queryClient.invalidateQueries({
            queryKey,
            predicate: (query) => {
              if (query.state.fetchStatus !== "idle") {
                joiningReads.add(query.queryHash);
                return false;
              }
              return (
                query.state.data !== undefined &&
                snapshotRevision(query.state.data) !== next.revision
              );
            },
          });
        } else if (previous.accessRevision !== next.accessRevision) {
          void setupClient.invalidateQueries({ queryKey: setupKey });
          refreshOnce(next.revision);
        } else if (previous.revision !== next.revision) {
          joiningReads.clear();
          refreshOnce(next.revision);
        }
      };
      current.onerror = () => {
        startFallback();
        if (current.readyState === EventSource.CLOSED) retry = window.setTimeout(connect, 3000);
      };
    }

    window.addEventListener(receiptEvent, onReceipt);
    startFallback();
    connect();
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener(receiptEvent, onReceipt);
      window.clearTimeout(retry);
      window.clearTimeout(refresh);
      window.clearInterval(fallback);
      stream?.close();
    };
  }, [companyRegister, employeeId, queryClient, reachable, scope, setupClient]);
}
