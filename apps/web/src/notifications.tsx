import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, ChevronRight, Smartphone } from "lucide-react";
import { openNotification, readNotifications, type ReadNotifications200 } from "@ptw/api-client";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { usePhoneAlertReconciliation } from "./phone-alert-subscription";
import { permitCacheKey, permitCacheOptions, permitSnapshot } from "./permit-cache";
import { useSetupCutoff } from "./setup-status";

const PhoneAlerts = lazy(() =>
  import("./phone-alerts").then(({ PhoneAlerts }) => ({ default: PhoneAlerts })),
);

function notificationQuery(employeeId: string, pages: number) {
  return {
    ...permitCacheOptions,
    queryKey: [...permitCacheKey, employeeId, "notifications", pages],
    staleTime: 15000,
    refetchInterval: 15000,
    refetchOnWindowFocus: "always" as const,
    refetchOnReconnect: "always" as const,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const startedAt = Date.now();
      const response = await readNotifications(pages ? { pages: String(pages) } : {}, { signal });
      if (response.status !== 200 || response.data.employeeId !== employeeId)
        throw new Error("Notifications unavailable");
      const snapshot = permitSnapshot(response.data, response.headers, startedAt);
      const remaining = response.data.nextCutoff
        ? Date.parse(response.data.nextCutoff) - Date.parse(response.data.serverTime)
        : Infinity;
      return { ...snapshot, expiresAt: startedAt + Math.max(1, remaining) };
    },
  };
}

const labels: Record<string, string> = {
  vehicle_ready: "Vehicle Entry approved by Safety",
  vehicle_admitted: "Vehicle admission recorded",
  vehicle_rejected: "Vehicle Entry rejected",
  vehicle_held: "Vehicle Entry on hold",
  vehicle_revoked: "Vehicle Entry revoked",
  vehicle_cancelled: "Vehicle Entry cancelled",
  vehicle_resolved: "Gate disposition recorded",
  vehicle_linked_hold: "Linked vehicle interrupted · Check work status",
  approved: "Issued",
  returned: "Returned for changes · editing access needed",
  rejected: "Request rejected",
  held: "On hold",
  revoked: "Authorization revoked",
  cancelled: "Cancelled",
  closed: "Closed",
};

function localTime(value: string, timeZone: string) {
  return new Date(value).toLocaleString("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type Task = ReadNotifications200["tasks"][number];
export type AlertLaunch = { notice: string; automatic: boolean; clear: () => void };

export function PhoneAlertDuringWork({ launch }: { launch: AlertLaunch }) {
  const query = new URLSearchParams({ notice: launch.notice });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) launch.clear();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Phone alert</DialogTitle>
          <DialogDescription>
            Open the alert separately to keep your current permit and any unsaved work open.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={launch.clear}>
            Keep working
          </Button>
          <a
            className={buttonVariants()}
            href={`/workspace#${query}`}
            target="_blank"
            rel="noopener"
            onClick={launch.clear}
          >
            Open alert in a new tab
          </a>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Notifications({
  employeeId,
  launch,
  settings,
  onSettings,
}: {
  employeeId: string;
  launch?: AlertLaunch;
  settings: boolean;
  onSettings: (value: boolean) => void;
}) {
  const navigate = useNavigate({ from: "/workspace" });
  const [expanded, setExpanded] = useState(false);
  const [pages, setPages] = useState(1);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef<AbortController>(null);
  const tried = useRef<string>(undefined);
  const open = expanded || settings || !!launch;
  const client = useQueryClient();
  const badgeQuery = useQuery({ ...notificationQuery(employeeId, 0), enabled: !open });
  const inboxQuery = useQuery({ ...notificationQuery(employeeId, pages), enabled: open });
  const query = open ? inboxQuery : badgeQuery;
  const cutoff = useSetupCutoff(query.data?.expiresAt, query.refetch);
  const data = query.isError || query.isPaused || cutoff ? undefined : query.data?.result;
  const badge =
    data ??
    (!cutoff && !badgeQuery.isError && !badgeQuery.isPaused ? badgeQuery.data?.result : undefined);
  usePhoneAlertReconciliation(employeeId, badge?.publicKey);
  const { refetch } = query;
  useEffect(() => () => inFlight.current?.abort(), []);

  const close = useCallback(() => {
    inFlight.current?.abort();
    setBusy(false);
    launch?.clear();
    setExpanded(false);
    onSettings(false);
    setProblem("");
    setPages(1);
  }, [launch, onSettings]);
  const go = useCallback(
    (target: Pick<Task, "vehicle" | "requester" | "permit" | "revision">, changed = false) => {
      close();
      void navigate({
        hash: target.requester ? "my-requests" : "my-work",
        search: target.vehicle
          ? { vehicle: target.permit, changed: changed || undefined }
          : target.revision
            ? { permit: target.permit, revision: target.revision, changed: changed || undefined }
            : { returnedDraft: target.permit },
      });
    },
    [navigate, close],
  );
  const view = useCallback(
    async (id: string) => {
      if (inFlight.current && !inFlight.current.signal.aborted) return;
      const controller = new AbortController();
      inFlight.current = controller;
      setBusy(true);
      setProblem("");
      await openNotification(id, { signal: controller.signal })
        .then((response) => {
          if (controller.signal.aborted) return;
          if (response.status === 403 || response.status === 404) {
            launch?.clear();
            setExpanded(true);
            setProblem("This notification is unavailable.");
            return;
          }
          if (response.status !== 200 || response.data.employeeId !== employeeId) throw new Error();
          void client.invalidateQueries({
            queryKey: [...permitCacheKey, employeeId, "notifications"],
          });
          go(response.data, !response.data.current);
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setProblem("Could not verify this notification. Check your connection and try again.");
            setExpanded(true);
          }
        })
        .finally(() => {
          if (inFlight.current === controller) {
            inFlight.current = null;
            if (!controller.signal.aborted) setBusy(false);
          }
        });
    },
    [client, employeeId, go, launch],
  );
  useEffect(() => {
    if (!launch?.automatic || launch.notice === "inbox" || tried.current === launch.notice || !data)
      return;
    tried.current = launch.notice;
    void view(launch.notice);
  }, [data, launch, view]);

  const count = badge?.total;
  const title =
    count === undefined
      ? "Notifications"
      : `Notifications, ${count} open action${count === 1 ? "" : "s"}${badge?.unseen ? ", new updates" : ""}`;
  const row =
    "flex w-full items-center gap-3 border-b px-5 py-3 text-left hover:bg-muted focus-visible:bg-muted disabled:opacity-60";
  const band = "bg-muted px-5 py-2 text-sm font-semibold text-muted-foreground";
  const taskRow = (item: Task) => (
    <button key={item.permit} className={row} disabled={busy} onClick={() => go(item)}>
      <span className="grid min-w-0 flex-1 gap-0.5 wrap-anywhere">
        <strong
          className={
            ["Resolve hold", "Resolve vehicle hold", "Record gate disposition"].includes(
              item.action,
            )
              ? "text-destructive"
              : "text-foreground"
          }
        >
          {item.action}
        </strong>
        <span>
          {item.number} · {item.area}
        </span>
        {item.cutoff && (
          <span className="text-sm text-muted-foreground">
            Window ends {localTime(item.cutoff, item.zone)}
          </span>
        )}
      </span>
      <ChevronRight className="size-4 text-primary" aria-hidden="true" />
    </button>
  );
  const groupRow = (target: "reviews" | "requests", count: number, first: Task | undefined) => {
    if (count < 2) return first ? taskRow(first) : null;
    return (
      <button
        className={row}
        disabled={busy}
        onClick={() => {
          window.dispatchEvent(new Event("open-notification-queue"));
          close();
          void navigate({
            hash: target === "reviews" ? "my-work" : "my-requests",
            search: { notificationQueue: target },
          });
        }}
      >
        <span className="grid min-w-0 flex-1 gap-0.5">
          <strong>
            {count} {target === "reviews" ? "reviews" : "requests need action"}
          </strong>
          {first?.cutoff && (
            <span className="text-sm text-muted-foreground">
              Earliest window ends {localTime(first.cutoff, first.zone)}
            </span>
          )}
        </span>
        <ChevronRight className="size-4 text-primary" aria-hidden="true" />
      </button>
    );
  };
  const vehicles = data?.tasks.filter((item) => item.vehicle && item.cutoff && !item.blocked) ?? [];
  const holds =
    data?.tasks.filter((item) => !item.blocked && !item.requester && !item.cutoff) ?? [];
  const blocked = data?.tasks.filter((item) => item.blocked) ?? [];
  return (
    <Sheet open={open} onOpenChange={(value) => (value ? setExpanded(true) : close())}>
      <SheetTrigger
        render={<Button size="icon" variant="ghost" className="relative" aria-label={title} />}
      >
        <Bell aria-hidden="true" />
        {count !== undefined && count > 0 && (
          <span
            className="absolute top-0 right-0 min-w-5 rounded-full bg-primary px-1 text-xs leading-5 text-primary-foreground"
            aria-hidden="true"
          >
            {count > 99 ? "99+" : count}
          </span>
        )}
        {data?.unseen && (
          <span className="absolute bottom-2 right-2 size-2.5 rounded-full border-2 border-card bg-primary" />
        )}
        {query.isError && <span className="absolute right-1 text-destructive">!</span>}
      </SheetTrigger>
      <SheetContent className="gap-0 pb-5">
        <SheetHeader className="mb-0 px-5 py-4 pe-16">
          <SheetTitle>{settings ? "Phone alerts" : "Notifications"}</SheetTitle>
        </SheetHeader>
        {problem && (
          <p className="p-5 text-destructive" role="alert">
            {problem}
          </p>
        )}
        {query.isError || query.isPaused ? (
          <div className="grid gap-3 p-5">
            <p role="status">Notifications unavailable.</p>
            <Button variant="outline" onClick={() => void refetch()}>
              Retry
            </Button>
          </div>
        ) : !data ? (
          <p role="status" className="p-5">
            Checking notifications…
          </p>
        ) : settings ? (
          <div className="pt-5">
            <Suspense fallback={<p role="status">Loading phone settings…</p>}>
              <PhoneAlerts publicKey={data.publicKey} employeeId={employeeId} />
            </Suspense>
          </div>
        ) : (
          <>
            {launch && launch.notice !== "inbox" && (
              <Button
                className="mx-5 my-3"
                disabled={busy}
                onClick={() => void view(launch.notice)}
              >
                {busy ? "Checking notice…" : "Open permit from alert"}
              </Button>
            )}
            <section aria-label="Permit actions">
              <h3 className={band}>Needs your action · {data.total}</h3>
              {!data.total && <p className="px-5 py-4">No outstanding permit actions.</p>}
              {holds.map(taskRow)}
              {vehicles.map(taskRow)}
              {groupRow("reviews", data.reviews, data.firstReview)}
              {groupRow("requests", data.requests, data.firstRequest)}
              {blocked.length > 0 && (
                <>
                  <h3 className={band}>Blocked work</h3>
                  {blocked.map(taskRow)}
                </>
              )}
              {(holds.length + vehicles.length < data.total - data.reviews - data.requests ||
                blocked.length < data.blocked) && (
                <Button variant="ghost" className="mx-2" onClick={() => setPages((p) => p + 1)}>
                  Show more actions
                </Button>
              )}
            </section>
            <section aria-label="Recent updates">
              <h3 className={band}>Recent updates</h3>
              {!data.updates.length && (
                <p className="px-5 py-4 text-muted-foreground">No recent updates.</p>
              )}
              {data.updates.map((item) => (
                <button
                  key={item.id}
                  className={row}
                  disabled={busy}
                  onClick={() => void view(item.id)}
                >
                  <span className="grid min-w-0 flex-1 gap-0.5 wrap-anywhere">
                    <strong
                      className={
                        [
                          "held",
                          "revoked",
                          "cancelled",
                          "vehicle_held",
                          "vehicle_revoked",
                          "vehicle_cancelled",
                          "vehicle_linked_hold",
                        ].includes(item.kind)
                          ? "text-destructive"
                          : ""
                      }
                    >
                      {item.number} · {labels[item.kind]}
                    </strong>
                    <span className="text-sm text-muted-foreground">
                      {item.area} · {localTime(item.at, item.zone)}
                    </span>
                  </span>
                  {!item.seen && (
                    <span className="size-2 rounded-full bg-primary">
                      <span className="sr-only">Unread</span>
                    </span>
                  )}
                  <ChevronRight className="size-4 text-primary" aria-hidden="true" />
                </button>
              ))}
              {data.moreUpdates && (
                <Button variant="ghost" className="mx-2" onClick={() => setPages((p) => p + 1)}>
                  Show older updates
                </Button>
              )}
            </section>
            <Button
              className="mx-2 mt-3 justify-start gap-2"
              variant="ghost"
              onClick={() => onSettings(true)}
            >
              <Smartphone aria-hidden="true" /> Phone alerts
            </Button>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
