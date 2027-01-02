import type { WorkspaceSearch } from "./workspace-search";
import {
  lazy,
  Suspense,
  useCallback,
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
import { ArrowLeft, Check, MapPin } from "lucide-react";
import {
  listPermitQueue,
  readDailyPermit,
  listPermitRequests,
  type ListDailyPermits200,
  type ListPermitQueue200 as BrowseQueue,
  type ListDailyPermitsParams,
  type ListPermitRequests200 as RequestInbox,
} from "@ptw/api-client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Message } from "@/components/message";
import { PermitInboxRow } from "@/components/permit-inbox";
import { permitStatus } from "./permit-status";
import { displayedPermitStatus, localDate, plantDate } from "./daily-permit-presentation";
import { PermitListFilters, type PermitFilters } from "./permit-list-filters";
import {
  VehicleWorkStatus,
  vehicleStatus,
  vehicleActionLabel,
  vehicleTime,
} from "./vehicle-permit-summary";
import { MyRequests, type RequestType, type RequestView } from "./my-requests";
import { PermitQueueViews } from "./permit-queue-views";
import { permitCacheKey, permitCacheOptions, permitSnapshot } from "./permit-cache";
import { PhoneAlertDuringWork, type AlertLaunch } from "./notifications";
import { useSetupCutoff } from "./setup-status";
import { useOfflineWork } from "./offline-work";
import "./daily-permit.css";

const DailyPermitDocument = lazy(() =>
  import("./daily-permit-detail").then(({ DailyPermitDocument }) => ({
    default: DailyPermitDocument,
  })),
);
const DailyRequesterActions = lazy(() =>
  import("./daily-permit-detail").then(({ DailyRequesterActions }) => ({
    default: DailyRequesterActions,
  })),
);
const PermitRecord = lazy(() =>
  import("./daily-permit-detail").then(({ PermitRecord }) => ({ default: PermitRecord })),
);
const VehicleEntryScreen = lazy(() =>
  import("./vehicle-entry").then(({ VehicleEntryScreen }) => ({ default: VehicleEntryScreen })),
);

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

type QueuePage<Result> = ReturnType<typeof permitSnapshot<Result>>;

class PermitReadError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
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
const reviewLabels = { approve: "You approved", return: "You returned", reject: "You rejected" };
const outcomes: Partial<Record<Summary["status"], string>> = {
  safety: "Approved and sent to Safety.",
  approved: "Permit issued after Safety approval.",
  returned: "Returned to the requester for changes.",
  rejected: "Permit rejected.",
};

export function DailyPermitRecords({
  queue,
  employeeId,
  reachable,
  permitPaused,
  frame,
  alertLaunch,
  headingAction,
  intro,
  offlineIntro,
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
  permitPaused?: boolean;
  frame: (action: ReactNode, body: ReactNode) => ReactNode;
  alertLaunch?: AlertLaunch;
  headingAction?: ReactNode;
  intro?: ReactNode;
  offlineIntro?: ReactNode;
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
  const routeSearch = useLocation({ select: (location) => location.search as WorkspaceSearch });
  const routeHash = useLocation({ select: (location) => location.hash });
  const {
    changed,
    permit: linkedId,
    revision: linkedRevision,
    vehicle,
    vehicleSubmission,
    fromVehicle,
    requestView: initialRequestView,
  } = routeSearch as {
    changed?: boolean;
    permit?: string;
    revision?: number;
    vehicle?: string;
    vehicleSubmission?: number;
    fromVehicle?: string;
    requestView?: RequestView;
  };
  const vehicleId = vehicleEntry ? vehicle : undefined;
  const offline = useOfflineWork();
  const hash = companyRegister ? "register" : queue;
  const openVehicle = (id: string, submission?: number) =>
    void navigate({
      hash,
      search: { vehicle: id, vehicleSubmission: submission },
      resetScroll: false,
    });
  const wide = useSyncExternalStore(subscribeToWorkspaceWidth, hasWideWorkspace);
  const split = wide && browse;
  const requestHeading = useRef<HTMLHeadingElement>(null);
  const listPosition = useRef<QueuePosition>(undefined);
  const refreshFocus = useRef<string>(undefined);
  const editorOpen = !!editor;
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
  const [filters, setFilters] = useState<Filters>(previousView?.filters ?? emptyFilters);
  const [page, setPage] = useState(previousView?.page ?? 1);
  const [notice, setNotice] = useState("");
  const [previousEditorOpen, setPreviousEditorOpen] = useState(editorOpen);
  if (previousEditorOpen !== editorOpen) {
    setPreviousEditorOpen(editorOpen);
    if (editorOpen) {
      setRequestSelection(undefined);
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
            const startedAt = Date.now();
            const response = await listPermitQueue({ ...listParams, queue }, { signal });
            if (response.status !== 200) throw new Error(response.data.title);
            const data = response.data;
            if (data.employeeId !== employeeId) throw new Error("Your workspace access changed.");
            signal.throwIfAborted();
            const result = permitSnapshot(data, response.headers, startedAt);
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
      const startedAt = Date.now();
      const response = await listPermitRequests(inboxParams, { signal });
      if (response.status !== 200) throw new Error(response.data.title);
      const data = response.data;
      if (data.employeeId !== employeeId) throw new Error("Your workspace access changed.");
      signal.throwIfAborted();
      const result = permitSnapshot(data, response.headers, startedAt);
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
  const detailKey = [
    ...scopeKey,
    "daily-detail",
    queue === "company-register",
    selectedId,
    selectedRevision,
  ];
  const detailQuery = useQuery({
    ...permitCacheOptions,
    queryKey: detailKey,
    enabled: reachable && !editorOpen && selected,
    refetchInterval: 15000,
    refetchOnMount: "always",
    refetchOnReconnect: "always",
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const startedAt = Date.now();
      const response = await readDailyPermit(
        selectedId!,
        String(selectedRevision),
        companyRegister ? { scope: "company-register" } : undefined,
        { signal },
      );
      if (response.status !== 200) throw new PermitReadError(response.data.title, response.status);
      if (response.data.employeeId !== employeeId)
        throw new PermitReadError("Your workspace access changed.", 403);
      const snapshot = permitSnapshot(response.data, response.headers, startedAt);
      const remaining = Date.parse(response.data.finishesAt) - Date.parse(response.data.serverTime);
      return {
        ...snapshot,
        expiresAt:
          remaining > 0 ? Math.min(snapshot.expiresAt, startedAt + remaining) : snapshot.expiresAt,
      };
    },
  });
  const refusedRecord =
    detailQuery.error instanceof PermitReadError && detailQuery.error.status < 500;
  const shownRecord = refusedRecord ? undefined : detailQuery.data?.result;
  const refreshDetail = detailQuery.refetch;
  useEffect(() => {
    if (reachable && !editorOpen && selectedId && selectedRevision)
      void refreshDetail({ cancelRefetch: false });
  }, [companyRegister, editorOpen, reachable, refreshDetail, selectedId, selectedRevision]);
  const detailCutoff = useSetupCutoff(detailQuery.data?.expiresAt, detailQuery.refetch);
  const recordVerified =
    reachable &&
    detailQuery.isFetchedAfterMount &&
    !detailQuery.isStale &&
    !detailQuery.isPaused &&
    !detailCutoff;
  const recordError = detailQuery.error?.message;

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
  useLayoutEffect(() => {
    if (!notificationOrigin || notificationQueue) return;
    function remember() {
      if (!notificationOrigin) return;
      notificationOrigin.current = {
        queue,
        search: routeSearch,
        hash: routeHash,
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
    routeHash,
    routeSearch,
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
    Date.parse(permit.finishesAt) <= queueCheckedThrough ||
    (shownRecord?.id === permit.id &&
      shownRecord.revision === permit.revision &&
      (detailCutoff || shownRecord.windowElapsed));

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

  const recordId = shownRecord?.id;
  const recordRevision = shownRecord?.revision;
  const focusRecordHeading = useCallback(
    (heading: HTMLHeadingElement | null) => {
      if (!heading || !recordId || recordRevision === undefined) return;
      if (!split) window.scrollTo(0, 0);
      heading.focus({ preventScroll: true });
    },
    [recordId, recordRevision, split],
  );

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
    void detailQuery.refetch();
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
          {vehicle.status === "recalled" && (
            <span className="permit-inbox-cue">Edit and resubmit</span>
          )}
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
    const id = history
      ? reviewedRowId({ id: vehicle.id, revision: vehicle.reviewedSubmission ?? 0 })
      : rowId(vehicle.id);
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
      <li key={id}>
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
            openVehicle(vehicle.id, history ? vehicle.reviewedSubmission : undefined);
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
      {offlineIntro}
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
      <Suspense fallback={<p role="status">Loading permit…</p>}>{body}</Suspense>
      {alertLaunch && <PhoneAlertDuringWork launch={alertLaunch} />}
    </>
  );

  if (editor) return fullScreen(editor);
  if (vehicleId) {
    if (!reachable && !offline?.workingOffline) return frame(null, null);
    return fullScreen(
      <VehicleEntryScreen
        key={vehicleId}
        changed={changed}
        id={vehicleId}
        submission={vehicleSubmission}
        selectSubmission={(submission) =>
          void navigate({
            hash,
            search: { ...routeSearch, vehicleSubmission: submission },
            replace: true,
            resetScroll: false,
          })
        }
        queue={queue}
        employeeId={employeeId}
        connected={reachable}
        permitPaused={permitPaused}
        connectionFallback={frame(null, null)}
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
          onClick={() => (fromVehicle ? openVehicle(fromVehicle, vehicleSubmission) : select())}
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
            <h1 ref={focusRecordHeading} tabIndex={-1}>
              {shownRecord && reachable && recordVerified && !recordError
                ? shownRecord.description
                : "Daily Work Permit"}
            </h1>
          </div>
          {shownRecord && reachable && recordVerified && !recordError && (
            <div className="permit-detail-tools">
              <DailyPermitDocument
                key={shownRecord.id + ":" + shownRecord.revision}
                permit={shownRecord}
                companyRegister={companyRegister}
              />
              {!browse && (
                <DailyRequesterActions
                  key={shownRecord.id + ":" + shownRecord.revision}
                  permit={shownRecord}
                  disabled={!!permitPaused}
                  refresh={retry}
                  onRecorded={(action) => {
                    const view = action === "recall" ? "action" : "history";
                    updateRequests({ view, searchView: view });
                    if (action === "recall" && openDraft) openDraft(shownRecord.id);
                    else retry();
                  }}
                />
              )}
            </div>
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
        permitPaused={permitPaused}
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
          if (!browse)
            updateRequests({
              view: status === "held" ? "progress" : "history",
              searchView: status === "held" ? "progress" : "history",
            });
        }}
        onClosed={() => {
          if (!browse) updateRequests({ view: "history", searchView: "history" });
        }}
        onDecision={(status) => {
          const historyKey = [...scopeKey, "queue", { ...listParams, view: "reviewed", page: "1" }];
          listPosition.current = {
            id: reviewedRowId(shownRecord),
            top: 0,
            afterUpdate: queryClient.getQueryState(historyKey)?.dataUpdatedAt ?? 0,
          };
          void queryClient.invalidateQueries({ queryKey: historyKey, exact: true });
          setNotice(outcomes[status] ?? "");
          setPage(1);
          setBrowseView("reviewed");
          select();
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
        <Suspense fallback={<p role="status">Loading permit…</p>}>{detailView}</Suspense>
      </div>,
    );
  }
  return reachable
    ? frame(headingAction, listView)
    : offline?.workingOffline
      ? frame(headingAction, offlineIntro)
      : frame(null, null);
}
