import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowLeft,
  CalendarClock,
  Check,
  Download,
  Gavel,
  History,
  MapPin,
  RotateCcw,
  Send,
  X,
} from "lucide-react";
import {
  decideDailyPermit,
  listPermitQueue,
  readDailyPermit,
  listPermitRequests,
  type DecideDailyPermitBody,
  type ListDailyPermits200,
  type ListPermitQueue200 as BrowseQueue,
  type ListDailyPermitsParams,
  type ReadDailyPermit200 as Permit,
  type ListPermitRequests200 as RequestInbox,
} from "@ptw/api-client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Message } from "@/components/message";
import { PermitInboxRow } from "@/components/permit-inbox";
import { permitStatus, permitStatusLabels as labels } from "./permit-status";
import { DailyReview } from "./daily-review";
import { dailySafety } from "./daily-safety";
import { WorksiteCamera, WorksitePhotoPreview } from "./worksite-camera";
import { PermitListFilters, type PermitFilters } from "./permit-list-filters";
import { DailyPermitClosure } from "./daily-permit-closure";
import { DailyPermitIntervention } from "./daily-permit-intervention";
import {
  VehicleEntryScreen,
  VehicleWorkStatus,
  vehicleStatus,
  vehicleActionLabel,
} from "./vehicle-entry";
import { vehicleTime } from "./vehicle-form";
import { MyRequests, type RequestType, type RequestView } from "./my-requests";
import { PermitQueueViews } from "./permit-queue-views";
import { permitCacheKey, permitCacheOptions, permitWriteConfirmed } from "./permit-cache";
import { PhoneAlertDuringWork, type AlertLaunch } from "./notifications";
import "./daily-permit.css";
import "./permit-detail.css";

type Summary = ListDailyPermits200["permits"][number];
type PermitKey = Pick<Summary, "id" | "revision">;
type QueuePosition = { id: string; top: number; afterUpdate?: number };
type Filters = PermitFilters;
const emptyFilters: Filters = {};
type BrowseView = BrowseQueue["view"];
const workViews: { view: BrowseView; label: string }[] = [
  { view: "assigned", label: "Assigned" },
  { view: "attention", label: "Needs attention" },
  { view: "reviewed", label: "Review history" },
];
const registerViews: { view: BrowseView; label: string }[] = [
  { view: "open", label: "Open permits" },
  { view: "held", label: "On hold" },
  { view: "history", label: "History" },
  { view: "all", label: "All permits" },
];
const companyViews: { view: BrowseView; label: string }[] = [
  { view: "all", label: "All submissions" },
  { view: "pending", label: "Pending" },
  { view: "open", label: "Open permits" },
  { view: "history", label: "History" },
];
type RequestCriteria = {
  q: string;
  page: number;
  permitType?: RequestType;
  view?: RequestView;
  searchView?: RequestView;
};
const firstRequestCriteria: RequestCriteria = { q: "", page: 1 };
export type QueueViewPosition = {
  criteria: RequestCriteria;
  browseView?: BrowseView;
  filters: Filters;
  page: number;
};
export type NotificationQueueOrigin = QueueViewPosition & {
  queue: ListDailyPermitsParams["queue"];
  search: Record<string, unknown>;
  hash: string;
  top: number;
  selection?: PermitKey;
};
const wideWorkspace = () => window.matchMedia("(min-width: 82rem)");
function subscribeToWorkspaceWidth(update: () => void) {
  const query = wideWorkspace();
  query.addEventListener("change", update);
  return () => query.removeEventListener("change", update);
}
const hasWideWorkspace = () => wideWorkspace().matches;
const rowId = (id: string) => "permit-row-" + id;
const reviewedRowId = ({ id, revision }: PermitKey) => `permit-reviewed-${id}-${revision}`;

type QueuePage<Result> = { result: Result; expiresAt: number };

function queuePage<Result>(result: Result, headers: Headers): QueuePage<Result> {
  const duration = Number(headers.get("x-ptw-permit-recheck-in"));
  return { result, expiresAt: duration > 0 ? Date.now() + duration : Infinity };
}

const queueCacheOptions = {
  ...permitCacheOptions,
  staleTime: (query: { state: { data?: QueuePage<unknown>; dataUpdatedAt: number } }) =>
    query.state.data ? Math.max(0, query.state.data.expiresAt - query.state.dataUpdatedAt) : 0,
  refetchOnWindowFocus: true,
  refetchOnReconnect: true,
} as const;

async function debouncePermitSearch(search: string | undefined, signal: AbortSignal) {
  if (!search?.trim()) return;
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const stop = () => {
      window.clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, 160);
    signal.addEventListener("abort", stop, { once: true });
  });
}

function focusedInboxRow() {
  const active = document.activeElement;
  return active instanceof HTMLButtonElement && active.matches(".permit-inbox-row")
    ? active.id
    : undefined;
}

function focusInboxRow(id: string) {
  const target =
    document.getElementById(id) ??
    document.querySelector<HTMLElement>(
      ".permit-queue-result-heading h2, .permit-inbox-band, .permit-main h1",
    );
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "nearest" });
}
const actionLabels = {
  approve: "Approve permit",
  return: "Return for changes",
  reject: "Reject permit",
};
const reviewLabels = { approve: "You approved", return: "You returned", reject: "You rejected" };
const outcomes: Partial<Record<Summary["status"], string>> = {
  safety: "Approved and sent to Safety.",
  approved: "Permit issued after Safety approval.",
  returned: "Returned to the requester for changes.",
  rejected: "Permit rejected.",
};

function PermitPdfButton({
  permit,
  companyRegister,
}: {
  permit: Permit;
  companyRegister: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function download() {
    setBusy(true);
    setError("");
    try {
      const [response, { downloadPermitPdf }] = await Promise.all([
        readDailyPermit(permit.id, String(permit.revision), {
          scope: companyRegister ? "company-register" : undefined,
          purpose: "pdf",
        }),
        import("./permit-pdf"),
      ]);
      if (response.status !== 200) throw new Error(response.data.title);
      if (response.data.employeeId !== permit.employeeId)
        throw new Error("Your workspace access changed.");
      await downloadPermitPdf(
        response.data,
        displayedPermitStatus(response.data, response.data.windowElapsed).label,
        labels,
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not prepare the permit PDF.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        variant="outline"
        className="permit-detail-pdf"
        aria-label={busy ? "Preparing permit PDF" : "Download PDF"}
        pending={busy}
        busyLabel="PDF"
        onClick={() => void download()}
      >
        <Download data-icon="inline-start" /> PDF
      </Button>
      {error && (
        <div className="permit-detail-export-error">
          <Message kind="error">{error}</Message>
        </div>
      )}
    </>
  );
}
function displayedPermitStatus(permit: Summary, cutoffReached: boolean) {
  if (permit.status === "approved" && permit.vehicleWorkBlocked)
    return { ...permitStatus("held"), label: "On hold · Vehicle entry" };
  return permitStatus(permit.status, permit.windowElapsed || cutoffReached);
}

function plantDate(value: string, zone: string) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: zone || undefined,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function DailyPermitRecords({
  queue,
  employeeId,
  reachable,
  verifiedAt,
  frame,
  alertLaunch,
  headingAction,
  intro,
  editor,
  editorOrigin,
  editorResult,
  empty,
  openDraft,
  vehicleEntry,
  notificationQueue,
  notificationOrigin,
  queueViews,
}: {
  queue: ListDailyPermitsParams["queue"];
  employeeId: string;
  reachable: boolean;
  verifiedAt: number;
  frame: (action: ReactNode, body: ReactNode) => ReactNode;
  alertLaunch?: AlertLaunch;
  headingAction?: ReactNode;
  intro?: ReactNode;
  editor?: ReactNode;
  editorOrigin?: QueuePosition;
  editorResult?: "drafts" | "progress";
  empty?: ReactNode;
  openDraft?: (id: string, source?: HTMLButtonElement) => void;
  vehicleEntry?: boolean;
  notificationQueue?: "reviews" | "requests";
  notificationOrigin?: RefObject<NotificationQueueOrigin | undefined>;
  queueViews?: RefObject<Map<ListDailyPermitsParams["queue"], QueueViewPosition>>;
}) {
  const companyRegister = queue === "company-register";
  const browse = queue !== "my-requests";
  const work = queue === "my-work";
  const navigate = useNavigate({ from: "/workspace" });
  const location = useLocation();
  const {
    changed,
    permit: linkedId,
    revision: linkedRevision,
    vehicle,
    fromVehicle,
    requestView: initialRequestView,
  } = location.search as {
    changed?: boolean;
    permit?: string;
    revision?: number;
    vehicle?: string;
    fromVehicle?: string;
    requestView?: RequestView;
  };
  const vehicleId = vehicleEntry ? vehicle : undefined;
  const hash = companyRegister ? "register" : queue;
  const openVehicle = (id: string) =>
    void navigate({ hash, search: { vehicle: id }, resetScroll: false });
  const wide = useSyncExternalStore(subscribeToWorkspaceWidth, hasWideWorkspace);
  const split = wide && browse;
  const recordHeading = useRef<HTMLHeadingElement>(null);
  const requestHeading = useRef<HTMLHeadingElement>(null);
  const listPosition = useRef<QueuePosition>(undefined);
  const refreshFocus = useRef<string>(undefined);
  const editorOpen = !!editor;
  const generation = useRef(0);
  const [restored] = useState(() => {
    const saved = notificationOrigin?.current;
    return !notificationQueue && saved?.queue === queue ? saved : undefined;
  });
  const [previousView] = useState(() =>
    notificationQueue ? undefined : (restored ?? queueViews?.current.get(queue)),
  );
  const [browseView, setBrowseView] = useState<BrowseView | undefined>(previousView?.browseView);
  const [criteria, setCriteria] = useState<RequestCriteria>(
    () =>
      restored?.criteria ??
      (initialRequestView
        ? { ...firstRequestCriteria, view: initialRequestView }
        : (previousView?.criteria ?? {
            ...firstRequestCriteria,
            view: notificationQueue === "requests" ? "action" : undefined,
          })),
  );
  const requestView = criteria.q.trim() ? (criteria.searchView ?? "all") : criteria.view;
  const requestType = notificationQueue ? "daily" : vehicleEntry ? criteria.permitType : undefined;
  const [requestSelection, setRequestSelection] = useState<PermitKey | undefined>(
    restored?.selection,
  );
  const [record, setRecord] = useState<Permit>();
  const [filters, setFilters] = useState<Filters>(previousView?.filters ?? emptyFilters);
  const [page, setPage] = useState(previousView?.page ?? 1);
  const [recordError, setRecordError] = useState("");
  const [recordVerified, setRecordVerified] = useState(true);
  const [previousReachable, setPreviousReachable] = useState(reachable);
  if (previousReachable !== reachable) {
    setPreviousReachable(reachable);
    if (!reachable) setRecordVerified(false);
  }
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [recordClock, setRecordClock] = useState<{ server: number; observed: number }>();
  const [checkedThrough, setCheckedThrough] = useState(0);
  const [previousEditorOpen, setPreviousEditorOpen] = useState(editorOpen);
  if (previousEditorOpen !== editorOpen) {
    setPreviousEditorOpen(editorOpen);
    if (editorOpen) {
      setRequestSelection(undefined);
      setRecord(undefined);
    } else if (editorResult && !browse) {
      setCriteria({
        ...firstRequestCriteria,
        view: editorResult === "drafts" ? "drafts" : undefined,
      });
    }
  }
  const selectedId = vehicleId
    ? undefined
    : (linkedId ?? (browse ? undefined : requestSelection?.id));
  const selectedRevision = vehicleId
    ? undefined
    : (linkedRevision ?? (browse ? undefined : requestSelection?.revision));
  const selected = !!selectedId && !!selectedRevision;
  const queryClient = useQueryClient();
  const scopeKey = [...permitCacheKey, employeeId];
  const listParams = {
    ...filters,
    permitType: notificationQueue ? "daily" : vehicleEntry ? filters.permitType : undefined,
    queue,
    view: browseView,
    page: String(page),
  } as const;
  const inboxParams = {
    view: requestView,
    q: criteria.q.trim() || undefined,
    permitType: requestType,
    page: String(criteria.page),
  } as const;
  const listQuery = useQuery({
    ...queueCacheOptions,
    queryKey: [...scopeKey, "queue", listParams],
    enabled: browse && reachable && !editorOpen && !vehicleId && (!selected || split),
    queryFn:
      queue === "my-requests"
        ? skipToken
        : async ({ signal }) => {
            await debouncePermitSearch(listParams.q, signal);
            const response = await listPermitQueue({ ...listParams, queue }, { signal });
            if (response.status !== 200) throw new Error(response.data.title);
            const data = response.data;
            if (data.employeeId !== employeeId) throw new Error("Your workspace access changed.");
            signal.throwIfAborted();
            const result = queuePage(data, response.headers);
            refreshFocus.current = focusedInboxRow();
            if (data.view !== listParams.view || data.page !== page) {
              queryClient.setQueryData(
                [...scopeKey, "queue", { ...listParams, view: data.view, page: String(data.page) }],
                result,
              );
            }
            return result;
          },
  });
  const inboxQuery = useQuery({
    ...queueCacheOptions,
    queryKey: [...scopeKey, "requests", inboxParams],
    enabled: !browse && reachable && !editorOpen && !vehicleId && !selected,
    queryFn: async ({ signal }) => {
      await debouncePermitSearch(inboxParams.q, signal);
      const response = await listPermitRequests(inboxParams, { signal });
      if (response.status !== 200) throw new Error(response.data.title);
      const data = response.data;
      if (data.employeeId !== employeeId) throw new Error("Your workspace access changed.");
      signal.throwIfAborted();
      const result = queuePage(data, response.headers);
      refreshFocus.current = focusedInboxRow();
      if (data.view !== inboxParams.view || data.page !== criteria.page) {
        queryClient.setQueryData(
          [...scopeKey, "requests", { ...inboxParams, view: data.view, page: String(data.page) }],
          result,
        );
      }
      return result;
    },
  });
  const activeQuery = browse ? listQuery : inboxQuery;
  const list = listQuery.isError ? undefined : listQuery.data?.result;
  const inbox = inboxQuery.isError ? undefined : inboxQuery.data?.result;
  const [lastList, setLastList] = useState(list);
  if (list && list !== lastList) setLastList(list);
  const listError = activeQuery.error?.message;
  const listServerTime = activeQuery.data?.result.serverTime;
  const facets = listQuery.isError ? undefined : (list ?? lastList);
  if (list && list.page !== page) {
    setBrowseView(list.view);
    setPage(list.page);
  }
  if (inbox && inbox.page !== criteria.page) {
    setCriteria({
      ...criteria,
      page: inbox.page,
      ...(inbox.view !== "all" && { view: inbox.view, searchView: inbox.view }),
    });
  }
  useLayoutEffect(() => {
    if (!notificationQueue) queueViews?.current.set(queue, { criteria, browseView, filters, page });
  }, [browseView, criteria, filters, notificationQueue, page, queue, queueViews]);
  const shownRecord =
    record?.id === selectedId && record?.revision === selectedRevision ? record : undefined;
  useLayoutEffect(() => {
    if (!notificationOrigin || notificationQueue) return;
    function remember() {
      if (!notificationOrigin) return;
      notificationOrigin.current = {
        queue,
        search: location.search,
        hash: location.hash,
        top: window.scrollY,
        criteria,
        selection: requestSelection,
        browseView,
        filters,
        page,
      };
    }
    window.addEventListener("open-notification-queue", remember);
    return () => window.removeEventListener("open-notification-queue", remember);
  }, [
    browseView,
    criteria,
    filters,
    location.hash,
    location.search,
    notificationOrigin,
    notificationQueue,
    page,
    queue,
    requestSelection,
  ]);
  useEffect(() => {
    if (
      !restored ||
      !notificationOrigin ||
      notificationOrigin.current !== restored ||
      !(selected ? shownRecord : browse ? list : inbox)
    )
      return;
    const frame = window.requestAnimationFrame(() => {
      notificationOrigin.current = undefined;
      window.scrollTo(0, restored.top);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [browse, inbox, list, notificationOrigin, restored, selected, shownRecord]);
  const queueCheckedThrough = listServerTime ? Date.parse(listServerTime) : 0;
  const cutoffReached = (permit: Summary) =>
    Date.parse(permit.finishesAt) <= Math.max(checkedThrough, queueCheckedThrough);
  const detailBoundary = shownRecord ? Date.parse(shownRecord.finishesAt) : Infinity;
  const boundary = selected && detailBoundary > checkedThrough ? detailBoundary : Infinity;
  useEffect(() => {
    if (!reachable || !recordClock || !Number.isFinite(boundary)) return;
    const delay = boundary - recordClock.server - (performance.now() - recordClock.observed);
    const timer = window.setTimeout(
      () => {
        setCheckedThrough((value) => Math.max(value, boundary));
        setRefresh((value) => value + 1);
      },
      Math.max(0, delay),
    );
    return () => window.clearTimeout(timer);
  }, [boundary, reachable, recordClock]);

  const expiresAt = activeQuery.data?.expiresAt;
  const readQueue = activeQuery.refetch;
  const queueActive = reachable && !editorOpen && !vehicleId && (!selected || split);
  useEffect(() => {
    if (
      !queueActive ||
      activeQuery.isError ||
      activeQuery.isFetching ||
      expiresAt === undefined ||
      !Number.isFinite(expiresAt)
    )
      return;
    const delay = expiresAt - Date.now();
    if (delay > 2147483647) return;
    const timer = window.setTimeout(() => void readQueue(), Math.max(0, delay + 20));
    return () => window.clearTimeout(timer);
  }, [activeQuery.isError, activeQuery.isFetching, expiresAt, queueActive, readQueue]);

  useLayoutEffect(() => {
    if (editorOpen && editorOrigin) listPosition.current = editorOrigin;
  }, [editorOpen, editorOrigin]);

  useEffect(() => {
    if (!reachable || editorOpen || !selectedId || !selectedRevision) return;
    const abort = new AbortController();
    const observed = performance.now();
    const readGeneration = generation.current;
    readDailyPermit(
      selectedId,
      String(selectedRevision),
      companyRegister ? { scope: "company-register" } : undefined,
      { signal: abort.signal },
    )
      .then((response) => {
        if (abort.signal.aborted || generation.current !== readGeneration) return;
        if (response.status === 200 && response.data.employeeId === employeeId) {
          setRecord(response.data);
          const server = Date.parse(response.data.serverTime);
          setRecordClock({ server, observed });
          setCheckedThrough((value) => Math.max(value, server));
          setRecordVerified(true);
          setRecordError("");
        } else {
          if (response.status !== 503) setRecord(undefined);
          setRecordError(
            response.status === 200 ? "Your workspace access changed." : response.data.title,
          );
        }
      })
      .catch(() => {
        if (!abort.signal.aborted && generation.current === readGeneration)
          setRecordError("Could not load the permit record.");
      });
    return () => abort.abort();
  }, [
    companyRegister,
    editorOpen,
    employeeId,
    reachable,
    refresh,
    selectedId,
    selectedRevision,
    verifiedAt,
  ]);

  const recordId = shownRecord?.id;
  const recordRevision = shownRecord?.revision;
  useEffect(() => {
    if (!recordId || recordRevision === undefined) return;
    if (!split) window.scrollTo(0, 0);
    recordHeading.current?.focus({ preventScroll: true });
  }, [recordId, recordRevision, split]);

  useLayoutEffect(() => {
    const focused = refreshFocus.current;
    refreshFocus.current = undefined;
    if (focused && document.activeElement === document.body) focusInboxRow(focused);
  }, [inbox, list]);

  useEffect(() => {
    if (editorOpen || vehicleId || !(browse ? list : inbox) || !listPosition.current) return;
    const position = listPosition.current;
    const trigger = document.getElementById(position.id);
    if (selected && !trigger?.matches(".permit-new-request")) return;
    // The destination can render cached history before the post-decision request starts.
    if (position.afterUpdate !== undefined && activeQuery.dataUpdatedAt <= position.afterUpdate)
      return;
    if (!trigger && activeQuery.isFetching) return;
    if (trigger instanceof HTMLButtonElement && trigger.disabled) return;
    const frame = window.requestAnimationFrame(() => {
      if (listPosition.current !== position) return;
      const current = document.getElementById(position.id);
      if ((trigger && !current) || (current instanceof HTMLButtonElement && current.disabled))
        return;
      window.scrollTo(0, position.top);
      focusInboxRow(position.id);
      if (!current || document.activeElement === current) listPosition.current = undefined;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    activeQuery.dataUpdatedAt,
    activeQuery.isFetching,
    browse,
    editorOpen,
    headingAction,
    inbox,
    list,
    openDraft,
    selected,
    vehicleId,
  ]);

  function select(next?: PermitKey, originId?: string) {
    if (next && next.id === selectedId && next.revision === selectedRevision) return;
    if (next && !selected)
      listPosition.current = { id: originId ?? rowId(next.id), top: window.scrollY };
    if (next && !split) window.scrollTo(0, 0);
    setRecord(undefined);
    setRecordError("");
    if (browse || linkedId) {
      void navigate({
        to: "/workspace",
        hash: companyRegister ? "register" : queue,
        search: next
          ? { permit: next.id, revision: next.revision, fromVehicle, notificationQueue }
          : { notificationQueue },
        replace: !next,
        resetScroll: false,
      });
    } else setRequestSelection(next);
  }

  function updateFilters(changes: Partial<Filters>) {
    if (
      (changes.q !== undefined && changes.q !== filters.q) ||
      ("status" in changes && changes.status !== filters.status)
    )
      setBrowseView(undefined);
    setFilters((current) => ({ ...current, ...changes }));
    setPage(1);
  }

  function chooseBrowseView(view: BrowseView) {
    if (view === (list?.view ?? browseView)) return;
    setBrowseView(view);
    setFilters((current) => (current.status ? { ...current, status: undefined } : current));
    setPage(1);
  }

  function retry() {
    setRefresh((value) => value + 1);
  }

  function permitRow(permit: Summary, group?: RequestView | "reviewed") {
    const elapsed = permit.windowElapsed || cutoffReached(permit);
    const place = [
      "Daily Work",
      permit.plant,
      permit.area,
      ...(browse ? [permit.unit, permit.spot] : []),
    ]
      .filter(Boolean)
      .join(" · ");
    const reviewed = group === "reviewed";
    const id = reviewed ? reviewedRowId(permit) : rowId(permit.id);
    const next =
      work && !reviewed
        ? elapsed || permit.coverageNeeded
          ? "Review available actions"
          : "Your review is needed"
        : group === "action"
          ? permit.canEditReturned
            ? "Edit and resubmit"
            : permit.canClose
              ? "Close if work is complete"
              : undefined
          : undefined;
    return (
      <li key={id}>
        <PermitInboxRow
          id={id}
          title={permit.description}
          place={place}
          status={displayedPermitStatus(permit, elapsed)}
          identity={permit.number}
          aria-current={
            selectedId === permit.id && selectedRevision === permit.revision ? "true" : undefined
          }
          onClick={() => {
            setNotice("");
            select(permit, id);
          }}
        >
          {next && <span className="permit-inbox-cue">{next}</span>}
          {permit.approvalsComplete && (
            <span className="permit-approvals-receipt">
              <Check aria-hidden="true" size={14} /> Area Owner and Safety approved
            </span>
          )}
          {reviewed && permit.reviewDecision && (
            <span className="permit-inbox-time permit-review-receipt">
              <strong>{reviewLabels[permit.reviewDecision.action]}</strong> ·{" "}
              {plantDate(permit.reviewDecision.at, permit.zone)}
            </span>
          )}
          {work && !reviewed && permit.status === "held" && (
            <span className="permit-inbox-cue">Intervention decision needed</span>
          )}
          {work && !reviewed && permit.status !== "held" && (
            <span className="permit-inbox-time">
              {elapsed ? "Window ended " : "Review by "}
              {localDate(permit.finish)} · Plant time
            </span>
          )}
          {permit.coverageNeeded && (
            <span className="permit-inbox-time text-warning">
              {permit.coverageNeeded === "area_owner"
                ? "Area Owner coverage needed"
                : "Safety coverage needed"}
            </span>
          )}
          {browse && queue !== "my-work" && (
            <span className="permit-inbox-time">
              {localDate(permit.start)} – {localDate(permit.finish)} ({permit.zone})
            </span>
          )}
          {browse && queue !== "my-work" && permit.contractor && (
            <span className="permit-inbox-time">{permit.contractor}</span>
          )}
          {group === "progress" &&
            permit.status === "returned" &&
            permit.canEditReturned === false && (
              <span className="permit-inbox-time text-warning">
                Editing requires access to the draft area.
              </span>
            )}
          {!browse && group === "history" && (
            <span className="permit-inbox-time">
              {plantDate(permit.updatedAt, permit.zone)} ({permit.zone})
            </span>
          )}
        </PermitInboxRow>
      </li>
    );
  }

  function updateRequests(changes: Partial<RequestCriteria>) {
    setCriteria((current) => ({ ...current, page: 1, ...changes }));
  }

  function requestRow(entry: RequestInbox["records"][number]) {
    if (entry.kind === "permit") return permitRow(entry.permit, entry.view);
    if (entry.kind === "draft") {
      const { draft } = entry;
      return (
        <li key={"draft-" + draft.id}>
          <PermitInboxRow
            id={rowId(draft.id)}
            title={draft.description.trim() || "Untitled work"}
            place={["Daily Work", draft.plant, draft.area].filter(Boolean).join(" · ")}
            status={permitStatus(draft.returned ? "returned_draft" : "draft")}
            identity={"Saved " + plantDate(draft.updated, draft.zone)}
            disabled={!openDraft}
            onClick={(event) => openDraft?.(draft.id, event.currentTarget)}
          >
            {entry.view === "action" && <span className="permit-inbox-cue">Edit and resubmit</span>}
          </PermitInboxRow>
        </li>
      );
    }
    const { vehicle } = entry;
    return (
      <li key={"vehicle-" + vehicle.id}>
        <PermitInboxRow
          id={rowId(vehicle.id)}
          title={vehicle.title.trim() || "Untitled vehicle request"}
          place={["Vehicle Entry", vehicle.plant, vehicle.registration].filter(Boolean).join(" · ")}
          status={vehicleStatus(vehicle.status)}
          identity={
            vehicle.status === "draft"
              ? "Saved " + plantDate(vehicle.updated, vehicle.zone)
              : vehicle.number
          }
          onClick={() => {
            setNotice("");
            listPosition.current = { id: rowId(vehicle.id), top: window.scrollY };
            window.scrollTo(0, 0);
            openVehicle(vehicle.id);
          }}
        >
          {vehicle.gateDispositionPending && (
            <span className="permit-inbox-cue">Gate disposition pending</span>
          )}
          {entry.view === "history" && (
            <span className="permit-inbox-time">{plantDate(vehicle.updated, vehicle.zone)}</span>
          )}
        </PermitInboxRow>
      </li>
    );
  }

  function browseRow(entry: BrowseQueue["records"][number]) {
    if (entry.kind === "permit")
      return permitRow(entry.permit, entry.view === "reviewed" ? "reviewed" : undefined);
    const { vehicle } = entry;
    const history = entry.view === "reviewed";
    const id = rowId(vehicle.id);
    const cue = vehicle.admissionBlocked
      ? "Admission blocked"
      : vehicle.action
        ? vehicleActionLabel[vehicle.action]
        : vehicle.status === "held"
          ? "Intervention decision needed"
          : vehicle.gateDispositionPending
            ? "Gate disposition pending"
            : vehicle.canCancel
              ? "Gate decision needed"
              : undefined;
    return (
      <li key={"vehicle-" + vehicle.id}>
        <PermitInboxRow
          id={id}
          title={vehicle.title}
          place={["Vehicle Entry", vehicle.plant, vehicle.registration].filter(Boolean).join(" · ")}
          status={vehicleStatus(vehicle.status)}
          identity={vehicle.number}
          onClick={() => {
            setNotice("");
            listPosition.current = { id, top: window.scrollY };
            window.scrollTo(0, 0);
            openVehicle(vehicle.id);
          }}
        >
          {!history && cue && <span className="permit-inbox-cue">{cue}</span>}
          {!work && vehicle.contractor && (
            <span className="permit-inbox-time">{vehicle.contractor}</span>
          )}
          {history && vehicle.reviewedAt && (
            <span className="permit-inbox-time">
              Acted {plantDate(vehicle.reviewedAt, vehicle.zone)}
            </span>
          )}
          {!history && vehicle.window && (
            <span className="permit-inbox-time">
              {vehicle.elapsed ? "Entry window elapsed · " : ""}
              {vehicleTime(vehicle.window.start, vehicle.zone)} –{" "}
              {vehicleTime(vehicle.window.finish, vehicle.zone)}
              {vehicle.zone ? " (" + vehicle.zone + ")" : ""}
            </span>
          )}
        </PermitInboxRow>
      </li>
    );
  }

  const listView = (
    <div className="permit-browse-list">
      {notificationQueue && (
        <Button
          variant="ghost"
          onClick={() => {
            const origin = notificationOrigin?.current;
            void navigate({
              to: "/workspace",
              hash: origin?.hash ?? hash,
              search: origin?.search ?? {},
              replace: true,
              resetScroll: false,
            });
          }}
        >
          <ArrowLeft data-icon="inline-start" />
          {notificationOrigin?.current ? "Back to previous view" : "Back to workspace"}
        </Button>
      )}
      {notice && <Message kind="success">{notice}</Message>}
      {intro}
      {listError && (
        <div className="grid justify-items-start gap-3">
          <Message kind="error">{listError}</Message>
          <Button variant="outline" onClick={() => void activeQuery.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {browse ? (
        <PermitQueueViews<BrowseView>
          result={list}
          view={browseView}
          views={work ? workViews : companyRegister ? companyViews : registerViews}
          navigationLabel={work ? "My Work views" : "Register views"}
          error={!!listError}
          heading={requestHeading}
          filtered={Object.values(filters).some(Boolean)}
          empty={empty}
          noMatches={
            work ? "No assigned reviews match these filters." : "No permits match this view."
          }
          filters={
            <PermitListFilters
              queue={queue}
              filters={filters}
              results={facets}
              update={updateFilters}
              vehicleEntry={vehicleEntry && !notificationQueue}
              vehicleSearch={vehicleEntry && !notificationQueue && filters.permitType !== "daily"}
            />
          }
          onView={chooseBrowseView}
          onPage={(next) => {
            setBrowseView(list?.view);
            setPage(next);
            requestHeading.current?.focus();
          }}
          clearFilters={() => {
            setFilters(emptyFilters);
            setBrowseView(undefined);
            setPage(1);
          }}
        >
          {list?.records.map(browseRow)}
        </PermitQueueViews>
      ) : (
        <MyRequests
          result={inbox}
          view={requestView}
          search={criteria.q}
          permitType={requestType}
          vehicleEntry={vehicleEntry && !notificationQueue}
          error={!!listError}
          heading={requestHeading}
          empty={empty}
          onView={(view) => {
            if (view !== (inbox?.view ?? requestView)) updateRequests({ view, searchView: view });
          }}
          onSearch={(q) => updateRequests({ q, searchView: undefined })}
          onType={(permitType) => updateRequests({ permitType })}
          onPage={(page) => {
            updateRequests({ page, ...(inbox?.view !== "all" && { view: inbox?.view }) });
            requestHeading.current?.focus();
          }}
          clearFilters={() =>
            updateRequests({ q: "", permitType: undefined, searchView: undefined })
          }
        >
          {inbox?.records.map(requestRow)}
        </MyRequests>
      )}
    </div>
  );

  const fullScreen = (body: ReactNode) => (
    <>
      {body}
      {alertLaunch && <PhoneAlertDuringWork launch={alertLaunch} />}
    </>
  );

  if (editor) return fullScreen(editor);
  if (vehicleId) {
    if (!reachable) return frame(null, null);
    return fullScreen(
      <VehicleEntryScreen
        key={vehicleId}
        changed={changed}
        id={vehicleId}
        queue={queue}
        employeeId={employeeId}
        back={() =>
          void navigate({
            hash,
            search: linkedId ? { permit: linkedId, revision: linkedRevision } : {},
            replace: true,
            resetScroll: false,
          })
        }
        onDecision={
          work
            ? (action) => {
                setBrowseView(action === "hold" ? "attention" : "reviewed");
                setPage(1);
                listPosition.current = { id: rowId(vehicleId), top: 0 };
              }
            : undefined
        }
        saved={(action, id) => {
          const view = action === "save" ? "drafts" : "progress";
          if (!browse) {
            setNotice(action === "save" ? "Draft saved" : "Submitted to Security.");
            if (vehicleId === "new" || action === "submit") {
              updateRequests({
                ...firstRequestCriteria,
                permitType: undefined,
                searchView: undefined,
                view,
              });
              listPosition.current = { id: rowId(id), top: 0 };
            }
          }
          void navigate({
            hash: "my-requests",
            search: browse ? { requestView: view } : {},
            replace: true,
            resetScroll: false,
          });
        }}
      />,
    );
  }
  if (selected) {
    const Container = split ? "section" : "main";
    const header = (
      <header className="permit-inbox-detail-heading permit-detail-heading">
        <Button
          variant="ghost"
          className="permit-detail-back"
          onClick={() => (fromVehicle ? openVehicle(fromVehicle) : select())}
        >
          <ArrowLeft data-icon="inline-start" />
          {fromVehicle
            ? "Vehicle Entry Permit"
            : queue === "my-work"
              ? "My Work"
              : queue === "my-requests"
                ? "My Requests"
                : "Register"}
        </Button>
        {changed && shownRecord && (
          <p role="status">This permit changed since the alert. Showing its current status.</p>
        )}
        <div className="permit-detail-title-row">
          <div className="permit-detail-title-copy">
            {shownRecord && reachable && recordVerified && !recordError && (
              <div className="permit-detail-identity">
                <strong>{shownRecord.number}</strong>
                {!shownRecord.isCurrentRevision && (
                  <Badge variant="default">Earlier submission</Badge>
                )}
              </div>
            )}
            <h1 ref={recordHeading} tabIndex={-1}>
              {shownRecord && reachable && recordVerified && !recordError
                ? shownRecord.description
                : "Daily Work Permit"}
            </h1>
          </div>
          {shownRecord && reachable && recordVerified && !recordError && (
            <PermitPdfButton
              key={shownRecord.id + ":" + shownRecord.revision}
              permit={shownRecord}
              companyRegister={companyRegister}
            />
          )}
        </div>
        {shownRecord && reachable && recordVerified && !recordError && (
          <p className="permit-detail-location">
            <MapPin size={16} aria-hidden="true" />
            <span>{[shownRecord.plant, shownRecord.area].filter(Boolean).join(" · ")}</span>
          </p>
        )}
      </header>
    );
    const connectionFallback = !reachable
      ? frame(null, null)
      : (recordError || !recordVerified) && (
          <Container className="dw" data-embedded={split || undefined}>
            {header}
            <div className="dw-group">
              {recordError ? (
                <>
                  <Message kind="error">{recordError}</Message>
                  <Button variant="outline" onClick={retry}>
                    Retry
                  </Button>
                </>
              ) : (
                <p role="status">Checking permit status…</p>
              )}
            </div>
          </Container>
        );
    const detailView = shownRecord ? (
      <PermitRecord
        key={shownRecord.id + ":" + shownRecord.revision}
        permit={shownRecord}
        header={header}
        embedded={split}
        connectionFallback={connectionFallback}
        openHistory={select}
        refreshEvidence={retry}
        cutoffReached={cutoffReached(shownRecord)}
        vehicleSection={
          vehicleEntry &&
          shownRecord.isCurrentRevision &&
          shownRecord.snapshot.content.externalVehicleRequired ? (
            <VehicleWorkStatus vehicle={shownRecord.vehicle} queue={queue} work={shownRecord} />
          ) : undefined
        }
        openReturned={openDraft}
        onIntervened={(status) => {
          window.dispatchEvent(new Event("permit-changed"));
          generation.current += 1;
          if (!browse)
            updateRequests({
              view: status === "held" ? "progress" : "history",
              searchView: status === "held" ? "progress" : "history",
            });
          setRecord((current) =>
            current?.id === shownRecord.id && current.revision === shownRecord.revision
              ? { ...current, status, canClose: false, interventionActions: [] }
              : current,
          );
          retry();
        }}
        onClosed={(closedAt, actorName, photo) => {
          window.dispatchEvent(new Event("permit-changed"));
          generation.current += 1;
          if (!browse) updateRequests({ view: "history", searchView: "history" });
          setRecord((current) =>
            current && current.id === shownRecord.id && current.revision === shownRecord.revision
              ? {
                  ...current,
                  status: "closed",
                  canClose: false,
                  closure: {
                    actorName,
                    closedAt,
                    photo,
                    photoUnavailable: false,
                  },
                }
              : current,
          );
          retry();
        }}
        onDecision={(status) => {
          const historyKey = [...scopeKey, "queue", { ...listParams, view: "reviewed", page: "1" }];
          listPosition.current = {
            id: reviewedRowId(shownRecord),
            top: 0,
            afterUpdate: queryClient.getQueryState(historyKey)?.dataUpdatedAt ?? 0,
          };
          void queryClient.invalidateQueries({ queryKey: historyKey, exact: true });
          window.dispatchEvent(new Event("permit-changed"));
          setNotice(outcomes[status] ?? "");
          generation.current += 1;
          setPage(1);
          setBrowseView("reviewed");
          select();
          retry();
        }}
      />
    ) : (
      connectionFallback || (
        <Container className="dw" data-embedded={split || undefined}>
          {header}
          <div className="dw-group">
            <p role="status">Loading permit…</p>
          </div>
        </Container>
      )
    );
    if (!split || !reachable) return fullScreen(detailView);
    return frame(
      headingAction,
      <div className="permit-browse-grid">
        {listView}
        {detailView}
      </div>,
    );
  }
  return reachable ? frame(headingAction, listView) : frame(null, null);
}

function localDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value + "Z"));
}

function workStamp(value: string) {
  const local = new Date(value + "Z");
  return {
    date: local.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "UTC" }),
    time: local.toLocaleTimeString("en-IN", { timeStyle: "short", timeZone: "UTC" }),
  };
}

function PermitRecord({
  permit,
  header,
  embedded,
  connectionFallback,
  cutoffReached,
  vehicleSection,
  openHistory,
  refreshEvidence,
  openReturned,
  onDecision,
  onIntervened,
  onClosed,
}: {
  permit: Permit;
  header: ReactNode;
  embedded: boolean;
  connectionFallback: ReactNode;
  cutoffReached: boolean;
  vehicleSection?: ReactNode;
  openHistory: (key: PermitKey) => void;
  refreshEvidence: () => void;
  openReturned?: (id: string) => void;
  onDecision: (status: Summary["status"]) => void;
  onIntervened: (status: Summary["status"]) => void;
  onClosed: (closedAt: string, actorName: string, photo?: string) => void;
}) {
  const { snapshot } = permit;
  const decisionSection = useRef<HTMLElement>(null);
  const decisionError = useRef<HTMLDivElement>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [action, setAction] = useState<"return" | "reject">();
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState<DecideDailyPermitBody>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const stage =
    permit.status === "area_owner" || permit.status === "safety" ? permit.status : undefined;

  useEffect(() => {
    function deferReload(event: Event) {
      event.preventDefault();
    }
    window.addEventListener("ptw:before-preview-reload", deferReload);
    return () => window.removeEventListener("ptw:before-preview-reload", deferReload);
  }, []);

  const canShowDecisionError = !!error && !connectionFallback;
  useEffect(() => {
    if (!canShowDecisionError) return;
    decisionError.current?.focus({ preventScroll: true });
    decisionError.current?.scrollIntoView({ block: "nearest" });
  }, [canShowDecisionError, error]);

  async function decide(choice: DecideDailyPermitBody["action"]) {
    if (busy || (!stage && !pending)) return;
    const body =
      pending ??
      (stage && {
        operationId: crypto.randomUUID(),
        stage,
        action: choice,
        reason: choice === "approve" ? "" : reason,
        photos: stage === "safety" && choice === "approve" ? photos : [],
      });
    if (!body) return;
    setBusy(true);
    setError("");
    try {
      const result = await decideDailyPermit(permit.id, String(permit.revision), body);
      if (result.status === 200) {
        permitWriteConfirmed(result.headers);
        onDecision(result.data.status);
      } else if (result.status === 503) {
        setPending(body);
        setError(result.data.title);
      } else {
        setPending(undefined);
        setError(result.data.title);
      }
    } catch {
      setPending(body);
      setError("Decision unconfirmed. Retry the same decision to check its status.");
    } finally {
      setBusy(false);
    }
  }
  const decisionAvailable = stage && permit.actions.length > 0;
  const showDecision = decisionAvailable || pending || error;
  const start = workStamp(permit.start);
  const end = workStamp(permit.finish);
  const sameDay = start.date === end.date;
  const state = displayedPermitStatus(permit, cutoffReached);
  const StateIcon = state.icon;
  const approvals = permit.decisions.filter((decision) => decision.action === "approve");
  const recordedReason = permit.decisions.find(
    (decision) =>
      (permit.status === "returned" && decision.action === "return") ||
      (permit.status === "rejected" && decision.action === "reject"),
  )?.reason;
  const Container = embedded ? "section" : "main";
  return (
    <>
      {connectionFallback}
      <Container
        className={connectionFallback ? "hidden" : "dw permit-detail"}
        data-embedded={embedded || undefined}
      >
        {!connectionFallback && (
          <>
            {header}
            <section
              className="dw-permit-status permit-detail-overview permit-detail-card"
              aria-labelledby="permit-status-heading"
            >
              <div className="permit-detail-state" data-permit-tone={state.tone}>
                <StateIcon size={20} aria-hidden="true" />
                <div>
                  <h2 id="permit-status-heading">{state.label}</h2>
                  {permit.status === "area_owner" && (
                    <p>
                      {decisionAvailable
                        ? "You’re reviewing as Area Owner."
                        : `Area Owner · ${snapshot.ownerName}`}
                    </p>
                  )}
                  {permit.status === "safety" && (
                    <p>
                      {decisionAvailable
                        ? "You’re reviewing as Safety approver."
                        : `Safety approver · ${snapshot.safetyName}`}
                    </p>
                  )}
                </div>
              </div>
              {!!approvals.length && (
                <section className="permit-detail-approvals" aria-label="Recorded approvals">
                  <ul>
                    {approvals.map((decision) => (
                      <li key={decision.stage}>
                        <Check size={16} aria-hidden="true" />
                        <div>
                          <p>
                            {decision.stage === "area_owner"
                              ? "Area Owner approved"
                              : "Safety approved"}
                          </p>
                          <strong>{decision.actorName}</strong>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <div className="permit-detail-window">
                <div className="permit-detail-window-heading">
                  <CalendarClock size={18} aria-hidden="true" />
                  <div>
                    <h3>
                      {permit.decisions.some(
                        ({ stage, action }) => stage === "safety" && action === "approve",
                      )
                        ? "Approved work window"
                        : "Requested work window"}
                    </h3>
                    <p className="dw-caption">
                      {sameDay ? `${start.date} · Plant time` : "Plant time"} ({permit.zone})
                    </p>
                  </div>
                </div>
                <dl className="dw-work-window">
                  <div>
                    <dt>Starts</dt>
                    <dd>
                      <time dateTime={permit.start}>
                        {!sameDay && <span>{start.date}</span>}
                        <strong>{start.time}</strong>
                      </time>
                    </dd>
                  </div>
                  <div>
                    <dt>Ends</dt>
                    <dd>
                      <time dateTime={permit.finish}>
                        {!sameDay && <span>{end.date}</span>}
                        <strong>{end.time}</strong>
                      </time>
                    </dd>
                  </div>
                </dl>
              </div>
              {permit.coverageNeeded && (
                <Message kind="warning">
                  {permit.coverageNeeded === "area_owner"
                    ? snapshot.ownerName
                    : snapshot.safetyName}{" "}
                  needs current {permit.coverageNeeded === "area_owner" ? "Area Owner" : "Safety"}{" "}
                  approval coverage. Ask your administrator to check the area assignment.
                </Message>
              )}
              {permit.evidenceUnavailable && (
                <>
                  <Message kind="warning">Some worksite photos could not be loaded.</Message>
                  <Button variant="outline" onClick={refreshEvidence}>
                    Retry photos
                  </Button>
                </>
              )}
              {showDecision && (
                <Button
                  variant="outline"
                  onClick={() => {
                    decisionSection.current?.focus({ preventScroll: true });
                    decisionSection.current?.scrollIntoView({ block: "start" });
                  }}
                >
                  Go to decision
                  <ArrowDown />
                </Button>
              )}
              {recordedReason && (
                <div>
                  <h3 className="font-semibold">
                    {permit.status === "returned" ? "Reason for return" : "Reason for rejection"}
                  </h3>
                  <p className="whitespace-pre-wrap">{recordedReason}</p>
                </div>
              )}
              {permit.canEditReturned && openReturned && (
                <Button onClick={() => openReturned(permit.id)}>Edit and resubmit</Button>
              )}
            </section>
            {vehicleSection}
          </>
        )}
        <DailyPermitClosure
          permit={permit}
          connected={!connectionFallback}
          onClosed={onClosed}
          onRetryPhoto={refreshEvidence}
        />
        {!connectionFallback && (
          <DailyPermitIntervention permit={permit} onRecorded={onIntervened} />
        )}
        {!connectionFallback && (
          <>
            <div className="permit-detail-body">
              <DailyReview
                content={snapshot.content}
                area={{ name: snapshot.areaName, zone: snapshot.zone }}
                requester={snapshot.requesterName}
                employee={snapshot.employeeName}
                contractor={snapshot.contractorName}
                unit={snapshot.unitName}
                photos={snapshot.content.photos ?? []}
                safety={dailySafety(snapshot.catalog, snapshot.content)}
                missing={[]}
                ppeChanged={false}
                submitted
              />
            </div>
            <section
              className="dw-review dw-permit-actions permit-detail-card"
              id="permit-approval-history"
              tabIndex={-1}
            >
              <div className="permit-detail-section-heading">
                <span className="permit-detail-section-icon">
                  <History size={18} aria-hidden="true" />
                </span>
                <h2>Approval history</h2>
              </div>
              <ol className="permit-detail-timeline">
                <li>
                  <span className="permit-timeline-marker">
                    <Send size={15} aria-hidden="true" />
                  </span>
                  <div>
                    <h3>Submitted</h3>
                    <p className="dw-caption">
                      {snapshot.requesterName} · {plantDate(permit.submittedAt, permit.zone)}
                    </p>
                  </div>
                </li>
                {permit.decisions.map((decision) => {
                  const Icon =
                    decision.action === "approve"
                      ? Check
                      : decision.action === "return"
                        ? RotateCcw
                        : X;
                  return (
                    <li key={decision.stage}>
                      <span className="permit-timeline-marker" data-action={decision.action}>
                        <Icon size={15} aria-hidden="true" />
                      </span>
                      <div className="permit-timeline-entry">
                        <h3 className="font-semibold">
                          {decision.stage === "area_owner" ? "Area Owner" : "Safety"} ·{" "}
                          {decision.action === "approve"
                            ? "Approved"
                            : decision.action === "return"
                              ? "Returned"
                              : "Rejected"}
                        </h3>
                        <p className="dw-caption">
                          {decision.actorName} · {decision.roleName} ·{" "}
                          {plantDate(decision.decidedAt, permit.zone)}
                        </p>
                        <p>{decision.statement}</p>
                        {decision.reason && (
                          <p className="whitespace-pre-wrap">{decision.reason}</p>
                        )}
                        {decision.photos.length > 0 && (
                          <div className="dw-photo-grid">
                            {decision.photos.map((photo, index) => (
                              <WorksitePhotoPreview
                                key={photo}
                                label={"Safety approval photo " + (index + 1)}
                                photo={photo}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
              {permit.history.length > 1 && (
                <details>
                  <summary className="cursor-pointer py-2">Other submissions</summary>
                  {permit.history
                    .filter((entry) => entry.revision !== permit.revision)
                    .map((revision) => (
                      <Button
                        key={revision.revision}
                        variant="ghost"
                        onClick={() => openHistory({ id: permit.id, revision: revision.revision })}
                      >
                        {labels[revision.status]} · {plantDate(revision.submittedAt, permit.zone)}
                      </Button>
                    ))}
                </details>
              )}
            </section>
          </>
        )}
        {!connectionFallback && showDecision && (
          <section
            aria-label="Permit decision"
            className="dw-review dw-permit-actions permit-detail-card permit-detail-decision"
            ref={decisionSection}
            tabIndex={-1}
          >
            <div className="permit-detail-section-heading">
              <span className="permit-detail-section-icon">
                <Gavel size={18} aria-hidden="true" />
              </span>
              <h2>Record decision</h2>
            </div>
            {pending ? (
              <Button
                pending={busy}
                busyLabel="Checking decision…"
                onClick={() => void decide(pending.action)}
              >
                Retry decision
              </Button>
            ) : (
              decisionAvailable && (
                <fieldset disabled={busy} className="min-w-0 space-y-4">
                  {action ? (
                    <>
                      <label className="grid gap-1">
                        Reason for {action === "return" ? "returning" : "rejecting"} the permit
                        <textarea
                          className="dw-control"
                          value={reason}
                          maxLength={3000}
                          required
                          onChange={(event) => setReason(event.target.value)}
                        />
                      </label>
                      <div className="dw-row flex-wrap">
                        <Button
                          variant="outline"
                          onClick={() => {
                            setAction(undefined);
                            setReason("");
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          variant={action === "reject" ? "destructive" : "default"}
                          disabled={!reason.trim() || !permit.actions.includes(action)}
                          onClick={() => void decide(action)}
                        >
                          {actionLabels[action]}
                        </Button>
                      </div>
                    </>
                  ) : (
                    <>
                      {permit.actions.includes("approve") && stage === "safety" && (
                        <>
                          <p>Capture at least one current worksite photo for Safety approval.</p>
                          <WorksiteCamera photos={photos} onChange={setPhotos} purpose="approval" />
                        </>
                      )}
                      {permit.actions.includes("approve") && (
                        <p>
                          {stage === "area_owner"
                            ? "By approving, you confirm this permit is ready for Safety review."
                            : "By approving, you confirm you reviewed the work, controls and evidence for issue."}
                        </p>
                      )}
                      <div className="dw-decision-choices">
                        {permit.actions.includes("approve") && (
                          <Button
                            pending={busy}
                            busyLabel="Recording approval…"
                            disabled={stage === "safety" && !photos.length}
                            onClick={() => void decide("approve")}
                          >
                            {actionLabels.approve}
                          </Button>
                        )}
                        {(["return", "reject"] as const)
                          .filter((choice) => permit.actions.includes(choice))
                          .map((choice) => (
                            <Button
                              key={choice}
                              variant="outline"
                              onClick={() => setAction(choice)}
                            >
                              {actionLabels[choice]}
                            </Button>
                          ))}
                      </div>
                    </>
                  )}
                </fieldset>
              )
            )}
            {error && (
              <div ref={decisionError} tabIndex={-1}>
                <Message kind="error">{error}</Message>
              </div>
            )}
          </section>
        )}
      </Container>
    </>
  );
}
