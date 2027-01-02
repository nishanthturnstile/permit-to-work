import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

export const permitCacheKey = ["permit-workspace"] as const;

export const permitCacheOptions = {
  staleTime: Infinity,
  gcTime: 20 * 60 * 1000,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
} as const;

const receiptEvent = "permit-write-confirmed";

export function permitWriteConfirmed(headers: Headers) {
  window.dispatchEvent(
    new CustomEvent(receiptEvent, { detail: headers.get("x-ptw-permit-change") }),
  );
}

type Revision = { revision: string; accessRevision: string };
type FeedState = { scope: string; last?: Revision; seen: Set<string> };

export function usePermitCacheSync(
  employeeId?: string,
  companyRegister = false,
  reachable = false,
) {
  const queryClient = useQueryClient();
  const feed = useRef<FeedState>(undefined);
  const scope = employeeId ? (companyRegister ? "company:" : "employee:") + employeeId : "";

  useEffect(() => {
    if (!feed.current || feed.current.scope !== scope) {
      const oldEmployee = feed.current?.scope.split(":")[1];
      if (oldEmployee) queryClient.removeQueries({ queryKey: [...permitCacheKey, oldEmployee] });
      feed.current = { scope, seen: new Set() };
    }
    if (!employeeId || !reachable) return;
    const state = feed.current;
    const queryKey = [...permitCacheKey, employeeId];
    const invalidate = () => void queryClient.invalidateQueries({ queryKey });
    let stream: EventSource | undefined;
    let retry: number | undefined;
    let fallback: number | undefined;

    function refreshOnce(revision?: string) {
      if (revision && state.seen.has(revision)) return;
      if (revision) {
        const oldest = state.seen.values().next().value;
        if (state.seen.size >= 128 && oldest) state.seen.delete(oldest);
        state.seen.add(revision);
      }
      void queryClient.cancelQueries({ queryKey }).then(invalidate);
    }

    function onReceipt(event: Event) {
      if (event instanceof CustomEvent && typeof event.detail === "string")
        refreshOnce(event.detail);
      else refreshOnce();
    }

    function startFallback() {
      fallback ??= window.setInterval(invalidate, 15000);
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
        if (previous && previous.accessRevision !== next.accessRevision) {
          void queryClient.invalidateQueries({ queryKey: ["setup"] });
          refreshOnce(next.revision);
        } else if (previous?.revision !== next.revision) {
          // Reconcile requests that finished before the first subscription was ready.
          if (
            previous ||
            queryClient.getQueriesData({ queryKey }).some(([, data]) => data !== undefined)
          )
            refreshOnce(next.revision);
          else state.seen.add(next.revision);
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
      window.removeEventListener(receiptEvent, onReceipt);
      window.clearTimeout(retry);
      window.clearInterval(fallback);
      stream?.close();
    };
  }, [companyRegister, employeeId, queryClient, reachable, scope]);
}
