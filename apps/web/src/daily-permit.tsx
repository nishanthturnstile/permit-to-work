import type { WorkspaceSearch } from "./workspace-search";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import {
  listDailyDrafts,
  readDailyDraft,
  type ReadSetup200EmployeeWorkspace as WorkspaceAccess,
  type ReadDailyDraft200,
  type SaveDailyDraftBody as Draft,
} from "@ptw/api-client";
import { Button } from "@/components/ui/button";
import { Message } from "@/components/message";
import { blankDailyDraft } from "./daily-draft-content";
import { PermitTypePicker } from "./permit-type-picker";
import {
  DailyPermitRecords,
  type NotificationQueueOrigin,
  type QueueViewPosition,
} from "./daily-permit-records";
import { permitCacheKey, permitCacheOptions, permitSnapshot } from "./permit-cache";
import type { AlertLaunch } from "./notifications";

const loadDailyPermitEditor = () => import("./daily-permit-editor");
const DailyPermitEditor = lazy(() =>
  loadDailyPermitEditor().then(({ DailyPermitEditor }) => ({ default: DailyPermitEditor })),
);

function draftDirectoryOptions(employeeId: string) {
  return queryOptions({
    ...permitCacheOptions,
    queryKey: [...permitCacheKey, employeeId, "draft-directory"],
    staleTime: 30000,
    refetchOnReconnect: true,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const startedAt = Date.now();
      const response = await listDailyDrafts({ signal });
      if (response.status === 200 && response.data.requesterId === employeeId)
        return permitSnapshot(response.data, response.headers, startedAt);
      if (response.status === 200 || response.status === 401 || response.status === 403)
        throw new Error("Your workspace access changed. Check your connection and try again.");
      throw new Error(response.data.title);
    },
  });
}

type OpenDraft = { draft: Draft; origin?: { id: string; top: number } } & Pick<
  ReadDailyDraft200,
  "sampleChecksReplaced" | "unitNeedsSelection"
>;

export function DailyPermitWorkspace({
  queue,
  frame,
  empty,
  alertLaunch,
  reachable,
  access,
}: {
  queue: "my-requests" | "my-work" | "register";
  frame: (action: ReactNode, body: ReactNode) => ReactNode;
  empty: ReactNode;
  alertLaunch?: AlertLaunch;
  reachable: boolean;
  access: WorkspaceAccess;
}) {
  const requests = queue === "my-requests";
  const navigate = useNavigate({ from: "/workspace" });
  const search = useLocation({ select: (location) => location.search as WorkspaceSearch });
  const notificationQueue =
    search.notificationQueue === "reviews" && queue === "my-work"
      ? "reviews"
      : search.notificationQueue === "requests" && queue === "my-requests"
        ? "requests"
        : undefined;
  const notificationOrigin = useRef<NotificationQueueOrigin>(undefined);
  const draftRead = useRef<AbortController>(null);
  const queueViews = useRef(
    new Map<Parameters<typeof DailyPermitRecords>[0]["queue"], QueueViewPosition>(),
  );
  const queryClient = useQueryClient();
  const [openDraft, setOpenDraft] = useState<OpenDraft>();
  const directoryOptions = draftDirectoryOptions(access.employeeId);
  const directoryQuery = useQuery({
    ...directoryOptions,
    enabled: reachable && (requests || !!openDraft),
  });
  const directory = directoryQuery.isError ? undefined : directoryQuery.data?.result;
  const loadedAt = directoryQuery.dataUpdatedAt;
  const directoryError = directoryQuery.error?.message;
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState<{ message: string; view?: "drafts" | "progress" }>();
  const [previousQueue, setPreviousQueue] = useState(queue);
  if (previousQueue !== queue) {
    setPreviousQueue(queue);
    setOpenDraft(undefined);
    setLoading(false);
    setSaved(undefined);
  }
  useEffect(() => () => draftRead.current?.abort(), [queue]);
  const openAreaLost =
    openDraft?.draft.areaId &&
    (!access.draftAreaIds.includes(openDraft.draft.areaId) ||
      (directory && !directory.areas.some((area) => area.id === openDraft.draft.areaId)));
  if (openAreaLost) setOpenDraft(undefined);
  const open = useCallback(
    async (id: string, source?: HTMLButtonElement) => {
      const position = source ? { id: source.id, top: window.scrollY } : undefined;
      draftRead.current?.abort();
      const controller = new AbortController();
      draftRead.current = controller;
      setLoading(true);
      setError("");
      void loadDailyPermitEditor().catch(() => {});
      await readDailyDraft(id, { signal: controller.signal })
        .then((response) => {
          if (controller.signal.aborted) return;
          if (response.status === 200 && response.data.requesterId === access.employeeId) {
            const { sampleChecksReplaced, unitNeedsSelection, ...draft } = response.data;
            setOpenDraft({ draft, origin: position, sampleChecksReplaced, unitNeedsSelection });
          } else if (response.status === 200 || response.status === 403) {
            void queryClient.invalidateQueries({
              queryKey: [...permitCacheKey, access.employeeId],
            });
          } else setError(response.data.title);
        })
        .catch(() => {
          if (!controller.signal.aborted) setError("Could not reopen the draft. Try again.");
        })
        .finally(() => {
          if (draftRead.current === controller) {
            draftRead.current = null;
            if (!controller.signal.aborted) setLoading(false);
          }
        });
    },
    [access.employeeId, queryClient],
  );
  const returnedDraft = (search as { returnedDraft?: string }).returnedDraft;
  useEffect(() => {
    if (requests && reachable && returnedDraft && directory && !openDraft) {
      void navigate({ search: {}, hash: queue, replace: true }).then(() => open(returnedDraft));
    }
  }, [directory, navigate, open, openDraft, queue, reachable, requests, returnedDraft]);
  const scopedAreas =
    directory?.areas.filter((area) => access.draftAreaIds.includes(area.id)) ?? [];
  const scopedDrafts =
    directory?.drafts.filter((draft) => scopedAreas.some((area) => area.id === draft.areaId)) ?? [];
  const unavailableDrafts = directory
    ? directory.unavailableDrafts + directory.drafts.length - scopedDrafts.length
    : 0;
  const editor =
    directory && openDraft && !openAreaLost ? (
      <Suspense fallback={<p role="status">Loading Daily Work form…</p>}>
        <DailyPermitEditor
          returnLabel={requests ? "My Requests" : queue === "my-work" ? "My Work" : "Register"}
          directory={{ ...directory, areas: scopedAreas }}
          directoryLoadedAt={loadedAt}
          vehicleEntry={access.vehicleEntry}
          initial={openDraft.draft}
          sampleChecksReplaced={openDraft.sampleChecksReplaced}
          unitNeedsSelection={openDraft.unitNeedsSelection}
          connectionFallback={reachable ? undefined : frame(null, null)}
          close={(message, submitted) => {
            const view = submitted
              ? "progress"
              : openDraft.origin?.id === "permit-create-draft"
                ? "drafts"
                : undefined;
            setSaved(message ? { message, view } : undefined);
            setOpenDraft(undefined);
          }}
        />
      </Suspense>
    ) : undefined;
  function beginWork() {
    const origin = { id: "permit-create-draft", top: window.scrollY };
    draftRead.current?.abort();
    const controller = new AbortController();
    draftRead.current = controller;
    setLoading(true);
    setError("");
    void loadDailyPermitEditor().catch(() => {});
    void queryClient
      .fetchQuery(directoryOptions)
      .then(({ result }) => {
        if (controller.signal.aborted) return;
        const areas = result.areas.filter((area) => access.draftAreaIds.includes(area.id));
        if (!areas.length) {
          setError("No areas assigned for permit creation.");
          return;
        }
        const loaded =
          queryClient.getQueryState(directoryOptions.queryKey)?.dataUpdatedAt ?? Date.now();
        const now = new Date(Date.parse(result.now) + Date.now() - loaded).toISOString();
        setOpenDraft({
          draft: blankDailyDraft({ ...result, areas }, now),
          origin,
          sampleChecksReplaced: false,
          unitNeedsSelection: false,
        });
      })
      .catch((failure: Error) => {
        if (!controller.signal.aborted) setError(failure.message);
      })
      .finally(() => {
        if (draftRead.current === controller) {
          draftRead.current = null;
          if (!controller.signal.aborted) setLoading(false);
        }
      });
  }
  const createAction = !access.canCreate ? null : access.vehicleEntry ? (
    <PermitTypePicker
      disabled={!reachable || !access.draftAreaIds.length || loading}
      work={beginWork}
      vehicle={() => void navigate({ search: { ...search, vehicle: "new" }, hash: queue })}
    />
  ) : (
    <Button
      className="permit-new-request"
      id="permit-create-draft"
      disabled={!reachable || !access.draftAreaIds.length || loading}
      onClick={beginWork}
    >
      <Plus data-icon="inline-start" />
      New Permit
    </Button>
  );
  return (
    <DailyPermitRecords
      key={notificationQueue ?? queue}
      queue={queue}
      notificationQueue={notificationQueue}
      notificationOrigin={notificationOrigin}
      queueViews={queueViews}
      vehicleEntry={access.vehicleEntry}
      employeeId={access.employeeId}
      reachable={reachable}
      frame={frame}
      alertLaunch={alertLaunch}
      headingAction={createAction}
      editor={editor}
      editorOrigin={openDraft?.origin}
      editorResult={saved?.view}
      openDraft={
        requests && directory && !loading ? (id, source) => void open(id, source) : undefined
      }
      empty={!requests || (directory && scopedAreas.length > 0) ? empty : undefined}
      intro={
        <>
          {(error || (requests && directoryError)) && (
            <>
              <Message kind="error">{error || directoryError}</Message>
              <Button
                variant="outline"
                onClick={() => {
                  setError("");
                  if (requests) void directoryQuery.refetch();
                  else beginWork();
                }}
              >
                Retry
              </Button>
            </>
          )}
          {saved && <Message kind="success">{saved.message}</Message>}
          {requests && unavailableDrafts > 0 && (
            <Message kind="warning">
              {unavailableDrafts} {unavailableDrafts === 1 ? "draft needs" : "drafts need"} an
              active assignment to the original work area. Ask your administrator to restore access.
            </Message>
          )}
          {directory && !scopedAreas.length && (
            <Message kind="info">No areas assigned for permit creation.</Message>
          )}
          {requests && !directory && !error && !directoryError && (
            <p role="status">Loading drafts…</p>
          )}
        </>
      }
    />
  );
}
