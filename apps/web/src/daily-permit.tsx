import type { WorkspaceSearch } from "./workspace-search";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import {
  listDailyDrafts,
  readDailyDraft,
  readVehicleEntry,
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
import { ManagedDraftEnrollment, useOfflineWork } from "./offline-work";
import {
  changeLocal,
  dailyPayload,
  draftKey,
  readLocalDraft,
  resolveLocalConflict,
  type LocalDraft,
} from "./offline-store";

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

type OpenDraft = {
  draft: Draft;
  origin?: { id: string; top: number };
  restoredEdit?: string;
} & Pick<ReadDailyDraft200, "sampleChecksReplaced" | "unitNeedsSelection">;

function draftLabel(draft: LocalDraft) {
  const data = draft.data;
  if (data?.kind === "daily") return data.content.description.trim() || data.content.spot.trim();
  return data?.content.purpose.trim() ?? "";
}

function DraftConflict({
  draft,
  connected,
  canResolve,
}: {
  draft: LocalDraft;
  connected: boolean;
  canResolve: boolean;
}) {
  const [plant, setPlant] = useState<{
    revision?: number;
    description: string;
    details: string;
    copy?: boolean;
  }>();
  const [error, setError] = useState("");
  const [resolving, setResolving] = useState(false);
  if (!draft.problem || !draft.conflict) return null;
  return (
    <details
      onToggle={(event) => {
        if (!event.currentTarget.open || !connected) return;
        setPlant(undefined);
        setError("");
        void (draft.kind === "daily" ? readDailyDraft(draft.id) : readVehicleEntry(draft.id))
          .then((result) => {
            if (result.status !== 200) {
              if (result.status === 409 && result.data.code === "ALREADY_SUBMITTED")
                setPlant({
                  description: "Already submitted",
                  details: result.data.title,
                  copy: true,
                });
              else setError(result.data.title);
              return;
            }
            const data = result.data;
            if ("revision" in data)
              setPlant({
                revision: data.revision,
                description: data.content.description || data.content.spot,
                details: `Work window ${data.content.start} to ${data.content.finish}. ${data.content.photos?.length ?? 0} worksite photos.`,
              });
            else {
              const editable = data.status === "draft" || data.status === "recalled";
              setPlant({
                revision: data.requester && editable ? data.version : undefined,
                description: data.title || data.content?.purpose || "",
                details: `Status ${data.status}. ${data.workCount} linked Daily Work permits.`,
                copy: data.requester && !editable,
              });
            }
          })
          .catch(() => setError("Could not open the plant version."));
      }}
    >
      <summary>Compare with plant version</summary>
      <p>
        Device version {draft.revision || "new"} · {draftLabel(draft) || "Untitled"}
      </p>
      {plant && (
        <>
          <p>
            Plant {plant.revision !== undefined ? `version ${plant.revision} · ` : "· "}
            {plant.description || "Untitled"}
          </p>
          <p>{plant.details}</p>
          {canResolve && (plant.copy || plant.revision !== undefined) && (
            <Button
              variant="outline"
              disabled={resolving}
              onClick={() => {
                if (
                  !window.confirm(
                    plant.copy
                      ? "Keep these device edits in a new draft? Any submitted record will stay available."
                      : "Use the device version to replace the plant draft version shown above?",
                  )
                )
                  return;
                setResolving(true);
                void resolveLocalConflict(draft, plant.revision)
                  .then((saved) => {
                    if (!saved) setError("This device draft changed. Reopen the comparison.");
                  })
                  .catch(() => setError("Could not save the resolution on this device."))
                  .finally(() => setResolving(false));
              }}
            >
              {plant.copy ? "Copy device edits into a new draft" : "Use device version"}
            </Button>
          )}
        </>
      )}
      {error && <Message kind="warning">{error}</Message>}
      {!connected && <p>Connect to the plant server to view the current version.</p>}
    </details>
  );
}

export function DailyPermitWorkspace({
  queue,
  frame,
  empty,
  alertLaunch,
  reachable,
  permitPaused,
  access,
}: {
  queue: "my-requests" | "my-work" | "register";
  frame: (action: ReactNode, body: ReactNode) => ReactNode;
  empty: ReactNode;
  alertLaunch?: AlertLaunch;
  reachable: boolean;
  permitPaused?: boolean;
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
  const offline = useOfflineWork();
  const localScope = offline?.managed ? offline.scope : undefined;
  const workingOffline = !!offline?.workingOffline;
  const [openDraft, setOpenDraft] = useState<OpenDraft>();
  const directoryOptions = draftDirectoryOptions(access.employeeId);
  const directoryQuery = useQuery({
    ...directoryOptions,
    enabled: reachable && (requests || !!openDraft),
  });
  const directory =
    directoryQuery.isError && !workingOffline && !openDraft
      ? undefined
      : directoryQuery.data?.result;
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
  if (openAreaLost) {
    setOpenDraft(undefined);
    setError("Your assignment to this work area changed. This draft is no longer available here.");
  }
  const open = useCallback(
    async (id: string, source?: HTMLButtonElement) => {
      const position = source ? { id: source.id, top: window.scrollY } : undefined;
      draftRead.current?.abort();
      const controller = new AbortController();
      draftRead.current = controller;
      setLoading(true);
      setError("");
      void loadDailyPermitEditor().catch(() => {});
      await (async () => {
        const local = localScope
          ? await readLocalDraft(draftKey(localScope, "daily", id)).catch(() => undefined)
          : undefined;
        if (
          local?.data?.kind === "daily" &&
          (!local.data.areaId || access.draftAreaIds.includes(local.data.areaId))
        ) {
          const draft = await dailyPayload(local.data, {
            id,
            revision: local.revision,
            requesterId: access.employeeId,
          });
          if (!controller.signal.aborted)
            setOpenDraft({
              draft,
              origin: position,
              restoredEdit: local.edit,
              sampleChecksReplaced: false,
              unitNeedsSelection: false,
            });
          return;
        }
        if (!reachable) throw new Error("Connect to the plant server to reopen this draft.");
        const response = await readDailyDraft(id, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 200 && response.data.requesterId === access.employeeId) {
          const { sampleChecksReplaced, unitNeedsSelection, ...draft } = response.data;
          setOpenDraft({ draft, origin: position, sampleChecksReplaced, unitNeedsSelection });
        } else if (response.status === 200 || response.status === 403) {
          void queryClient.invalidateQueries({
            queryKey: [...permitCacheKey, access.employeeId],
          });
        } else setError(response.data.title);
      })()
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
    [access.draftAreaIds, access.employeeId, localScope, queryClient, reachable],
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
          key={openDraft.draft.id}
          returnLabel={requests ? "My Requests" : queue === "my-work" ? "My Work" : "Register"}
          directory={{ ...directory, areas: scopedAreas }}
          directoryLoadedAt={loadedAt}
          vehicleEntry={access.vehicleEntry}
          initial={openDraft.draft}
          restoredEdit={openDraft.restoredEdit}
          connected={reachable && !permitPaused}
          sampleChecksReplaced={openDraft.sampleChecksReplaced}
          unitNeedsSelection={openDraft.unitNeedsSelection}
          connectionFallback={
            (reachable && !permitPaused) || workingOffline ? undefined : frame(null, null)
          }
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
    if (workingOffline && directory && scopedAreas.length) {
      setOpenDraft({
        draft: blankDailyDraft(
          { ...directory, areas: scopedAreas },
          new Date(Date.parse(directory.now) + Date.now() - loadedAt).toISOString(),
        ),
        origin,
        sampleChecksReplaced: false,
        unitNeedsSelection: false,
      });
      return;
    }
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
      disabled={
        permitPaused ||
        (!reachable && !(workingOffline && directory)) ||
        !access.draftAreaIds.length ||
        loading
      }
      work={beginWork}
      vehicle={() => void navigate({ search: { ...search, vehicle: "new" }, hash: queue })}
    />
  ) : (
    <Button
      className="permit-new-request"
      id="permit-create-draft"
      disabled={
        permitPaused ||
        (!reachable && !(workingOffline && directory)) ||
        !access.draftAreaIds.length ||
        loading
      }
      onClick={beginWork}
    >
      <Plus data-icon="inline-start" />
      New Permit
    </Button>
  );
  useEffect(() => {
    if (!localScope || !reachable) return;
    void loadDailyPermitEditor().catch(() => {});
    if (access.vehicleEntry) {
      void import("./vehicle-entry").catch(() => {});
      void import("./vehicle-request").catch(() => {});
    }
  }, [access.vehicleEntry, localScope, reachable]);

  const localDrafts =
    requests && localScope && (reachable || workingOffline) ? (
      <div className="grid gap-2">
        <ManagedDraftEnrollment />
        {offline?.drafts
          .filter((record) => record.kind === "daily" || access.vehicleEntry)
          .map((record) => (
            <div className="flex flex-wrap items-center gap-2" key={record.key}>
              <Button
                variant="outline"
                disabled={permitPaused}
                onClick={() => {
                  if (record.kind === "daily") void open(record.id);
                  else void navigate({ search: { vehicle: record.id }, hash: queue });
                }}
              >
                {record.kind === "daily" ? "Daily Work draft" : "Vehicle Entry draft"}
                {draftLabel(record) ? ` · ${draftLabel(record)}` : ""} ·{" "}
                {record.problem ? "Needs review" : "Saved on this device"}
              </Button>
              {record.problem && <span>{record.problem}</span>}
              <DraftConflict
                key={record.revision}
                draft={record}
                connected={reachable}
                canResolve={reachable && !permitPaused}
              />
              {record.problem && !permitPaused && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    if (
                      window.confirm(
                        "Discard the local edits? Any version already saved at the plant will still be available.",
                      )
                    ) {
                      void changeLocal("drafts", record.key, (previous) =>
                        previous?.edit === record.edit ? undefined : previous,
                      ).catch(() => setError("Could not remove this device copy."));
                    }
                  }}
                >
                  Use plant version
                </Button>
              )}
            </div>
          ))}
      </div>
    ) : requests && reachable ? (
      <ManagedDraftEnrollment />
    ) : null;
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
      permitPaused={permitPaused}
      frame={frame}
      alertLaunch={alertLaunch}
      headingAction={createAction}
      offlineIntro={localDrafts}
      editor={editor}
      editorOrigin={openDraft?.origin}
      editorResult={saved?.view}
      openDraft={
        requests && directory && !loading && !permitPaused
          ? (id, source) => void open(id, source)
          : undefined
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
