import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowLeft,
  CalendarClock,
  Check,
  ChevronRight,
  ClipboardList,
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
  listDailyPermits,
  readDailyPermit,
  readRequestInbox,
  type DecideDailyPermitBody,
  type ListDailyPermits200,
  type ListDailyPermitsParams,
  type ReadDailyPermit200 as Permit,
  type ReadRequestInbox200 as RequestInbox,
} from "@ptw/api-client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Message } from "@/components/message";
import {
  PermitInboxEmpty,
  PermitInboxRow,
  PermitInboxSection,
  PermitReviewHistory,
  PermitStatusTag,
} from "@/components/permit-inbox";
import { permitStatus, permitStatusLabels as labels } from "./permit-status";
import { DailyReview } from "./daily-review";
import { dailySafety } from "./daily-safety";
import { WorksiteCamera, WorksitePhotoPreview } from "./worksite-camera";
import { PermitListFilters, type PermitFilters } from "./permit-list-filters";
import { DailyPermitClosure } from "./daily-permit-closure";
import { VehicleEntryScreen, VehicleQueue, VehicleWorkStatus } from "./vehicle-entry";
import "./daily-permit.css";
import "./permit-detail.css";

type Summary = ListDailyPermits200["permits"][number];
type PermitKey = Pick<Summary, "id" | "revision">;
type QueuePosition = { id: string; top: number };
type Filters = PermitFilters;
const registerDefaults: Filters = { status: "open" };
const emptyFilters: Filters = {};
const requestGroups = ["action", "progress", "history"] as const;
type RequestGroup = (typeof requestGroups)[number];
const firstRequestPages = { action: 1, progress: 1, history: 1 };
const wideWorkspace = () => window.matchMedia("(min-width: 82rem)");
function subscribeToWorkspaceWidth(update: () => void) {
  const query = wideWorkspace();
  query.addEventListener("change", update);
  return () => query.removeEventListener("change", update);
}
const hasWideWorkspace = () => wideWorkspace().matches;
const rowId = (id: string) => "permit-row-" + id;
const reviewedRowId = ({ id, revision }: PermitKey) => `permit-reviewed-${id}-${revision}`;

function focusedInboxRow() {
  const active = document.activeElement;
  return active instanceof HTMLButtonElement && active.matches(".permit-inbox-row")
    ? active.id
    : undefined;
}

function focusInboxRow(id: string) {
  const target =
    document.getElementById(id) ??
    document.querySelector<HTMLElement>(".permit-inbox-band, .permit-main h1");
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
        statusText(response.data, response.data.windowElapsed),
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
function statusText(permit: Summary, cutoffReached: boolean) {
  return permitStatus(permit.status, permit.windowElapsed || cutoffReached).label;
}

function plantDate(value: string, zone: string) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: zone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function PermitPages({
  label,
  shownPage,
  hasMore,
  requestedPage,
  onPage,
  total,
  size,
}: {
  label: string;
  shownPage: number;
  hasMore: boolean;
  requestedPage: number;
  onPage: (next: number) => void;
  total?: number;
  size?: number;
}) {
  if (shownPage === 1 && !hasMore) return null;
  const pageLabel =
    size && total
      ? `${(shownPage - 1) * size + 1}–${Math.min(total, shownPage * size)} of ${total}`
      : `Page ${shownPage}`;
  return (
    <nav aria-label={label} className="permit-list-pages permit-inbox-pages">
      <Button
        variant="outline"
        disabled={shownPage === 1 || requestedPage !== shownPage}
        onClick={() => onPage(shownPage - 1)}
      >
        Previous
      </Button>
      <span aria-live="polite">{pageLabel}</span>
      <Button
        variant="outline"
        disabled={!hasMore || requestedPage !== shownPage}
        onClick={() => onPage(shownPage + 1)}
      >
        Next
      </Button>
    </nav>
  );
}

export function DailyPermitRecords({
  queue,
  employeeId,
  reachable,
  verifiedAt,
  frame,
  headingAction,
  intro,
  editor,
  editorOrigin,
  empty,
  openDraft,
  canReview,
  vehicleEntry,
}: {
  queue: ListDailyPermitsParams["queue"];
  employeeId: string;
  reachable: boolean;
  verifiedAt: number;
  frame: (action: ReactNode, body: ReactNode) => ReactNode;
  headingAction?: ReactNode;
  intro?: ReactNode;
  editor?: ReactNode;
  editorOrigin?: QueuePosition;
  empty?: ReactNode;
  openDraft?: (id: string, source?: HTMLButtonElement) => void;
  canReview?: boolean;
  vehicleEntry?: boolean;
}) {
  const companyRegister = queue === "company-register";
  const browse = queue !== "my-requests";
  const defaults = queue === "register" ? registerDefaults : emptyFilters;
  const navigate = useNavigate({ from: "/workspace" });
  const {
    permit: linkedId,
    revision: linkedRevision,
    vehicle,
    fromVehicle,
  } = useLocation().search as {
    permit?: string;
    revision?: number;
    vehicle?: string;
    fromVehicle?: string;
  };
  const vehicleId = vehicleEntry ? vehicle : undefined;
  const hash = companyRegister ? "register" : queue;
  const openVehicle = (id: string) => void navigate({ hash, search: { vehicle: id } });
  const wide = useSyncExternalStore(subscribeToWorkspaceWidth, hasWideWorkspace);
  const split = wide && browse;
  const recordHeading = useRef<HTMLHeadingElement>(null);
  const assignedHeading = useRef<HTMLHeadingElement>(null);
  const reviewHistoryHeading = useRef<HTMLElement>(null);
  const listPosition = useRef<QueuePosition>(undefined);
  const refreshFocus = useRef<string>(undefined);
  const editorOpen = !!editor;
  const generation = useRef(0);
  const [list, setList] = useState<ListDailyPermits200>();
  const showReviewHistory = queue === "my-work" && !!canReview;
  const [reviewPage, setReviewPage] = useState(1);
  const [reviewHistoryOpen, setReviewHistoryOpen] = useState<boolean>();
  const [inbox, setInbox] = useState<RequestInbox>();
  const [requestPages, setRequestPages] = useState(firstRequestPages);
  const [historyOpen, setHistoryOpen] = useState<boolean>();
  const [facets, setFacets] = useState<ListDailyPermits200>();
  const [requestSelection, setRequestSelection] = useState<PermitKey>();
  const [record, setRecord] = useState<Permit>();
  const [filters, setFilters] = useState<Filters>(defaults);
  const [appliedFilters, setAppliedFilters] = useState<Filters>(defaults);
  const { permitType, ...vehicleFilters } = appliedFilters;
  const browseVehicles = vehicleEntry && permitType !== "daily";
  const vehiclesOnly = !!vehicleEntry && permitType === "vehicle";
  const [page, setPage] = useState(1);
  const [listError, setListError] = useState("");
  const [recordError, setRecordError] = useState("");
  const [recordVerified, setRecordVerified] = useState(true);
  const [previousReachable, setPreviousReachable] = useState(reachable);
  if (previousReachable !== reachable) {
    setPreviousReachable(reachable);
    if (!reachable) setRecordVerified(false);
  }
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [clock, setClock] = useState<{ server: number; observed: number }>();
  const [checkedThrough, setCheckedThrough] = useState(0);
  const [previousEditorOpen, setPreviousEditorOpen] = useState(editorOpen);
  if (previousEditorOpen !== editorOpen) {
    setPreviousEditorOpen(editorOpen);
    if (editorOpen) {
      setRequestSelection(undefined);
      setRecord(undefined);
      setInbox(undefined);
    }
  }
  const selectedId = vehicleId
    ? undefined
    : (linkedId ?? (browse ? undefined : requestSelection?.id));
  const selectedRevision = vehicleId
    ? undefined
    : (linkedRevision ?? (browse ? undefined : requestSelection?.revision));
  const selected = !!selectedId && !!selectedRevision;
  const shownRecord =
    record?.id === selectedId && record?.revision === selectedRevision ? record : undefined;
  const cutoffReached = (permit: Summary) => Date.parse(permit.finishesAt) <= checkedThrough;
  const timeCandidates = [
    ...(list?.permits ?? []),
    ...(inbox?.action.records.flatMap((row) => (row.kind === "permit" ? [row.permit] : [])) ?? []),
    ...(inbox?.progress.permits ?? []),
    ...(inbox?.history.permits ?? []),
    ...(shownRecord ? [shownRecord] : []),
  ]
    .filter(({ status }) => status === "approved" || status === "area_owner" || status === "safety")
    .map(({ finishesAt }) => Date.parse(finishesAt))
    .filter((time) => time > checkedThrough);
  const boundary = Math.min(...timeCandidates);
  useEffect(() => {
    if (!reachable || !clock || !Number.isFinite(boundary)) return;
    const delay = boundary - clock.server - (performance.now() - clock.observed);
    const timer = window.setTimeout(
      () => {
        setCheckedThrough((value) => Math.max(value, boundary));
        setRefresh((value) => value + 1);
      },
      Math.max(0, delay),
    );
    return () => window.clearTimeout(timer);
  }, [boundary, clock, reachable]);

  useEffect(() => {
    if (!clock || !reachable) return;
    function onVisible() {
      if (document.visibilityState !== "visible" || !clock) return;
      const estimate = clock.server + (performance.now() - clock.observed);
      setCheckedThrough((value) => Math.max(value, estimate));
      setRefresh((value) => value + 1);
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [clock, reachable]);

  useEffect(() => {
    if (filters === appliedFilters) return;
    const timer = window.setTimeout(() => {
      setList(undefined);
      setAppliedFilters(filters);
      setPage(1);
      setReviewPage(1);
      setReviewHistoryOpen(undefined);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [appliedFilters, filters]);

  useEffect(() => {
    if (!browse || !reachable || editorOpen || (selected && !split)) return;
    const abort = new AbortController();
    const observed = performance.now();
    const readGeneration = generation.current;
    const { permitType: _, ...dailyFilters } = appliedFilters;
    listDailyPermits(
      {
        queue,
        page: String(page),
        reviewPage: showReviewHistory ? String(reviewPage) : undefined,
        ...dailyFilters,
      },
      { signal: abort.signal },
    )
      .then((response) => {
        if (abort.signal.aborted || generation.current !== readGeneration) return;
        if (response.status === 200 && response.data.employeeId === employeeId) {
          const focused = focusedInboxRow();
          const moved =
            focused && !response.data.permits.some((permit) => rowId(permit.id) === focused)
              ? response.data.reviewHistory?.permits.find((permit) => rowId(permit.id) === focused)
              : undefined;
          if (moved) setReviewHistoryOpen(true);
          refreshFocus.current = moved ? reviewedRowId(moved) : focused;
          setList(response.data);
          if (response.data.page && response.data.page !== page) setPage(response.data.page);
          if (response.data.reviewHistory && response.data.reviewHistory.page !== reviewPage)
            setReviewPage(response.data.reviewHistory.page);
          if (response.data.permits[0]) {
            const server = Date.parse(response.data.permits[0].serverTime);
            setClock({ server, observed });
            setCheckedThrough((value) => Math.max(value, server));
          }
          setFacets(response.data);
          setListError("");
          setFilters((current) => {
            const plantMissing =
              current.plantId &&
              !response.data.plants.some((plant) => plant.id === current.plantId);
            const areaMissing =
              current.areaId && !response.data.areas.some((area) => area.id === current.areaId);
            if (plantMissing) return { ...current, plantId: undefined, areaId: undefined };
            if (areaMissing) return { ...current, areaId: undefined };
            return current;
          });
        } else {
          setList(undefined);
          if (response.status === 200 || response.status === 401 || response.status === 403)
            setFacets(undefined);
          setListError(
            response.status === 200 ? "Your workspace access changed." : response.data.title,
          );
        }
      })
      .catch(() => {
        if (!abort.signal.aborted && generation.current === readGeneration) {
          setList(undefined);
          setListError("Could not load the permit records.");
        }
      });
    return () => abort.abort();
  }, [
    appliedFilters,
    browse,
    editorOpen,
    employeeId,
    page,
    queue,
    reachable,
    refresh,
    reviewPage,
    selected,
    showReviewHistory,
    split,
    verifiedAt,
  ]);

  useLayoutEffect(() => {
    if (editorOpen && editorOrigin) listPosition.current = editorOrigin;
  }, [editorOpen, editorOrigin]);

  useEffect(() => {
    if (browse || !reachable || selected || editorOpen) return;
    const abort = new AbortController();
    const observed = performance.now();
    const readGeneration = generation.current;
    readRequestInbox(
      {
        action: String(requestPages.action),
        progress: String(requestPages.progress),
        history: String(requestPages.history),
      },
      { signal: abort.signal },
    )
      .then((response) => {
        if (abort.signal.aborted || generation.current !== readGeneration) return;
        if (response.status !== 200) throw new Error(response.data.title);
        if (response.data.employeeId !== employeeId)
          throw new Error("Your workspace access changed.");
        const data = response.data;
        const focused = focusedInboxRow();
        refreshFocus.current = focused;
        if (focused && data.history.permits.some((permit) => rowId(permit.id) === focused)) {
          setHistoryOpen(true);
        }
        setInbox(data);
        setListError("");
        if (requestGroups.some((group) => requestPages[group] !== data[group].page)) {
          setRequestPages({
            action: data.action.page,
            progress: data.progress.page,
            history: data.history.page,
          });
        }
        const server = Date.parse(data.serverTime);
        setClock({ server, observed });
        setCheckedThrough((value) => Math.max(value, server));
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted || generation.current !== readGeneration) return;
        setInbox(undefined);
        setListError(error instanceof Error ? error.message : "Could not load the permit records.");
      });
    return () => abort.abort();
  }, [browse, editorOpen, employeeId, reachable, refresh, requestPages, selected, verifiedAt]);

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
          setClock({ server, observed });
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
    if (editorOpen || !(browse ? list : inbox) || !listPosition.current) return;
    const position = listPosition.current;
    const trigger = document.getElementById(position.id);
    if (selected && !trigger?.matches(".permit-new-request")) return;
    if (trigger instanceof HTMLButtonElement && trigger.disabled) return;
    const frame = window.requestAnimationFrame(() => {
      listPosition.current = undefined;
      window.scrollTo(0, position.top);
      focusInboxRow(position.id);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [browse, editorOpen, headingAction, inbox, list, openDraft, selected]);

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
        search: next ? { permit: next.id, revision: next.revision, fromVehicle } : {},
        replace: !next,
        resetScroll: false,
      });
    } else setRequestSelection(next);
  }

  function updateFilters(changes: Partial<Filters>) {
    setFilters((current) => ({ ...current, ...changes }));
  }

  function retry() {
    setRefresh((value) => value + 1);
  }
  const filtered = Object.entries(appliedFilters).some(
    ([key, value]) => value && value !== defaults[key as keyof Filters],
  );
  function permitRow(permit: Summary, group?: RequestGroup | "reviewed") {
    const elapsed = permit.windowElapsed || cutoffReached(permit);
    const place = [permit.plant, permit.area, permit.unit, permit.spot].filter(Boolean).join(" / ");
    const reviewed = group === "reviewed";
    const id = reviewed ? reviewedRowId(permit) : rowId(permit.id);
    const next =
      queue === "my-work" && !reviewed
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
      <li key={permit.id}>
        <PermitInboxRow
          id={id}
          title={permit.description}
          place={place}
          status={permitStatus(permit.status, elapsed)}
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
          {queue === "my-work" && !reviewed && (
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
          {!browse && group === "progress" && permit.status === "approved" && !elapsed && (
            <span className="permit-inbox-time">
              {localDate(permit.start)} – {localDate(permit.finish)} ({permit.zone})
            </span>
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

  function groupPages(group: RequestGroup, label: string) {
    const data = inbox?.[group];
    if (!data || (data.page === 1 && !data.hasMore)) return null;
    const shownPage = data.page;
    return (
      <nav aria-label={label + " result pages"} className="permit-list-pages permit-inbox-pages">
        <Button
          variant="outline"
          disabled={shownPage === 1 || shownPage !== requestPages[group]}
          onClick={() => setRequestPages({ ...requestPages, [group]: shownPage - 1 })}
        >
          Previous
        </Button>
        <span aria-live="polite">Page {shownPage}</span>
        <Button
          variant="outline"
          disabled={!data.hasMore || shownPage !== requestPages[group]}
          onClick={() => setRequestPages({ ...requestPages, [group]: shownPage + 1 })}
        >
          Next
        </Button>
      </nav>
    );
  }

  function draftRow(draft: RequestInbox["drafts"][number], actionable: boolean) {
    const status = permitStatus(draft.returned ? "returned_draft" : "draft");
    return (
      <li key={draft.id}>
        <button
          id={rowId(draft.id)}
          type="button"
          className="permit-inbox-row dw-draft-row"
          data-permit-tone={status.tone}
          disabled={!openDraft}
          onClick={(event) => openDraft?.(draft.id, event.currentTarget)}
        >
          <span className="permit-inbox-copy">
            <strong className="permit-inbox-title">
              {draft.description.trim() || "Untitled work"}
            </strong>
            <span className="permit-inbox-place">
              {draft.plant} / {draft.area}
            </span>
            <span className="permit-inbox-meta">
              <PermitStatusTag status={status} />
              <span className="permit-inbox-time dw-draft-time">
                Saved <time dateTime={draft.updated}>{plantDate(draft.updated, draft.zone)}</time> (
                {draft.zone})
              </span>
              {actionable && <span className="permit-inbox-cue">Edit and resubmit</span>}
            </span>
          </span>
          <ChevronRight aria-hidden />
        </button>
      </li>
    );
  }

  const action = inbox?.action;
  const progress = inbox?.progress;
  const history = inbox?.history;
  const hasPriority = !!action?.records.length;
  const hasDrafts = !!inbox?.drafts.length;
  const hasProgress = !!progress?.permits.length;
  const hasHistory = !!history?.permits.length;
  const historyExpanded = historyOpen ?? (!hasPriority && !hasProgress && !hasDrafts);
  const attention = list?.permits.filter(
    (permit) => permit.coverageNeeded || permit.windowElapsed || cutoffReached(permit),
  );
  const assigned = list?.permits.filter((permit) => !attention?.includes(permit));
  const reviewHistory = list?.reviewHistory;
  const historyVisible =
    reviewHistoryOpen ?? (!!reviewHistory?.permits.length && (!list?.permits.length || filtered));
  function jumpToReviewHistory() {
    setReviewHistoryOpen(true);
    reviewHistoryHeading.current?.focus({ preventScroll: true });
    reviewHistoryHeading.current?.scrollIntoView({ block: "start" });
  }
  const listView = (
    <div className="permit-browse-list">
      {notice && <Message kind="success">{notice}</Message>}
      {intro}
      {browse && (
        <PermitListFilters
          queue={queue}
          filters={filters}
          results={facets}
          update={updateFilters}
          vehicleEntry={vehicleEntry}
          vehicleSearch={browseVehicles}
        />
      )}
      {browseVehicles && (
        <VehicleQueue
          key={JSON.stringify(appliedFilters)}
          query={{ queue, ...vehicleFilters }}
          employeeId={employeeId}
          verifiedAt={verifiedAt}
          open={openVehicle}
          showEmpty={vehiclesOnly}
        />
      )}
      {!vehiclesOnly && (
        <>
          {listError && (
            <div className="grid justify-items-start gap-3">
              <Message kind="error">{listError}</Message>
              <Button variant="outline" onClick={retry}>
                Retry
              </Button>
            </div>
          )}
          {queue === "my-work" && list && (
            <div className="permit-assigned-heading">
              <h2 ref={assignedHeading} tabIndex={-1} id="assigned-reviews-title">
                Assigned reviews {list.total !== undefined && <span>{list.total}</span>}
              </h2>
              {!!reviewHistory?.total && !!list.permits.length && (
                <Button variant="ghost" size="sm" onClick={jumpToReviewHistory}>
                  Review history <ArrowDown data-icon="inline-end" />
                </Button>
              )}
            </div>
          )}
          {browse ? (
            list?.permits.length ? (
              <div className="permit-inbox">
                {queue === "my-work" ? (
                  <section aria-label="Assigned reviews">
                    {!!assigned?.length && (
                      <ul className="permit-inbox-list">
                        {assigned.map((permit) => permitRow(permit))}
                      </ul>
                    )}
                    {!!attention?.length && (
                      <PermitInboxSection title="Needs attention">
                        {attention.map((permit) => permitRow(permit))}
                      </PermitInboxSection>
                    )}
                  </section>
                ) : (
                  <PermitInboxSection title="Permit results">
                    {list.permits.map((permit) => permitRow(permit))}
                  </PermitInboxSection>
                )}
              </div>
            ) : list ? (
              filtered || page > 1 ? (
                <div className="grid justify-items-start gap-2">
                  <p role="status">
                    {queue === "my-work"
                      ? "No assigned reviews match these filters."
                      : "No permits match this view."}
                  </p>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setFilters(defaults);
                      setPage(1);
                    }}
                  >
                    Clear filters
                  </Button>
                </div>
              ) : reviewHistory?.permits.length ? (
                <p className="permit-work-clear">
                  <Check aria-hidden="true" size={16} /> No reviews waiting for you
                </p>
              ) : queue === "register" && list.areas.length > 0 ? (
                <PermitInboxEmpty
                  icon={ClipboardList}
                  title="No open permits"
                  description="Open Filters and choose All issued to see earlier permits."
                />
              ) : (
                empty
              )
            ) : (
              !listError && <p role="status">Loading permit records…</p>
            )
          ) : (
            <div className="permit-inbox">
              {hasPriority && (
                <>
                  <PermitInboxSection title="Needs your action" count={action?.total} priority>
                    {action?.records.map((row) =>
                      row.kind === "draft"
                        ? draftRow(row.draft, true)
                        : permitRow(row.permit, "action"),
                    )}
                  </PermitInboxSection>
                  {groupPages("action", "Needs your action")}
                </>
              )}
              {hasProgress && (
                <>
                  <PermitInboxSection title="In progress" count={progress?.total}>
                    {progress?.permits.map((permit) => permitRow(permit, "progress"))}
                  </PermitInboxSection>
                  {groupPages("progress", "In progress")}
                </>
              )}
              {hasDrafts && (
                <PermitInboxSection
                  title="Drafts"
                  count={inbox?.drafts.length}
                  beforeRows={
                    <div className="dw-draft-columns" aria-hidden="true">
                      <span className="permit-inbox-copy">
                        <span>Permit</span>
                        <span>Work area</span>
                        <span>Last saved · Plant time</span>
                      </span>
                    </div>
                  }
                >
                  {inbox?.drafts.map((draft) => draftRow(draft, false))}
                </PermitInboxSection>
              )}
              {hasHistory && (
                <details
                  open={historyExpanded}
                  onToggle={(event) => setHistoryOpen(event.currentTarget.open)}
                >
                  <summary className="permit-inbox-band">
                    History
                    <span className="permit-inbox-count">{history?.total}</span>
                    <ChevronRight aria-hidden />
                  </summary>
                  <ul className="permit-inbox-list">
                    {history?.permits.map((permit) => permitRow(permit, "history"))}
                  </ul>
                  {groupPages("history", "History")}
                </details>
              )}
              {!inbox && !listError && (
                <p className="permit-inbox-feedback" role="status">
                  Loading permit records…
                </p>
              )}
              {inbox && !hasPriority && !hasProgress && !hasDrafts && !hasHistory && (
                <div className="permit-inbox-feedback">{empty}</div>
              )}
            </div>
          )}
          {list && (
            <PermitPages
              label={queue === "my-work" ? "Assigned review pages" : "Permit results pages"}
              shownPage={list.page ?? page}
              hasMore={list.hasMore}
              requestedPage={page}
              onPage={(next) => {
                if (queue === "my-work") {
                  assignedHeading.current?.focus({ preventScroll: true });
                  assignedHeading.current?.scrollIntoView({ block: "start" });
                } else setList(undefined);
                setPage(next);
              }}
              total={list.total}
              size={list.pageSize}
            />
          )}
          {reviewHistory && (
            <PermitReviewHistory
              open={historyVisible}
              count={reviewHistory.total}
              summaryRef={reviewHistoryHeading}
              onToggle={(event) => {
                if (event.currentTarget.open !== historyVisible)
                  setReviewHistoryOpen(event.currentTarget.open);
              }}
            >
              {reviewHistory.permits.length ? (
                <ul className="permit-inbox-list">
                  {reviewHistory.permits.map((permit) => permitRow(permit, "reviewed"))}
                </ul>
              ) : (
                <p
                  className="permit-inbox-feedback py-3 text-sm text-muted-foreground"
                  role="status"
                >
                  {filtered
                    ? "No past reviews match these filters."
                    : "Your recorded decisions will appear here."}
                </p>
              )}
              <PermitPages
                label="Review history pages"
                shownPage={reviewHistory.page}
                hasMore={reviewHistory.hasMore}
                requestedPage={reviewPage}
                onPage={(next) => {
                  setReviewPage(next);
                  jumpToReviewHistory();
                }}
                total={reviewHistory.total}
                size={list?.pageSize}
              />
            </PermitReviewHistory>
          )}
        </>
      )}
    </div>
  );

  if (editor) return editor;
  if (vehicleId) {
    if (!reachable) return frame(null, null);
    return (
      <VehicleEntryScreen
        key={vehicleId}
        id={vehicleId}
        queue={queue}
        employeeId={employeeId}
        back={() =>
          void navigate({
            hash,
            search: linkedId ? { permit: linkedId, revision: linkedRevision } : {},
            replace: true,
          })
        }
        saved={() => void navigate({ hash: "my-requests", search: {}, replace: true })}
      />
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
        onClosed={(closedAt, actorName, photo) => {
          generation.current += 1;
          setList(undefined);
          setInbox(undefined);
          setRequestPages((current) => ({ ...current, history: 1 }));
          setHistoryOpen(true);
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
          setNotice(outcomes[status] ?? "");
          generation.current += 1;
          setReviewPage(1);
          setReviewHistoryOpen(true);
          setList(undefined);
          listPosition.current = { id: reviewedRowId(shownRecord), top: 0 };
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
    if (!split || !reachable) return detailView;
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
      if (result.status === 200) onDecision(result.data.status);
      else if (result.status === 503) {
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
  const state = permitStatus(permit.status, permit.windowElapsed || cutoffReached);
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
                      {["approved", "legacy_hold", "closed"].includes(permit.status)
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
                          <WorksiteCamera photos={photos} onChange={setPhotos} approval />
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
