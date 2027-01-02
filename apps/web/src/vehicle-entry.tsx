import {
  permitCacheKey,
  permitCacheOptions,
  permitSnapshot,
  permitWriteConfirmed,
} from "./permit-cache";
import { useSetupCutoff } from "./setup-status";
import { skipToken, useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Check, Pause, Truck, X } from "lucide-react";
import {
  actOnVehicleEntry,
  readVehicleEntry,
  type ActOnVehicleEntryBody,
  type ListVehicleEntriesParams,
  type ReadVehicleEntry200,
} from "@ptw/api-client";
import { Button } from "@/components/ui/button";
import { Message } from "@/components/message";
import { PermitStatusTag } from "@/components/permit-inbox";
import { PermitInterventionActions } from "./permit-intervention-actions";
import { WorksitePhotoPreview } from "./worksite-camera";
import {
  EntryWindow,
  VehicleDocumentSummary,
  VehicleFacts,
  VehicleLinkedWork,
  type VehicleDraft,
} from "./vehicle-form";
import {
  ArrivalChecksSummary,
  ArrivalVerification,
  VehicleDeclineActions,
} from "./vehicle-arrival";
import {
  vehicleQueueHash as queueHash,
  vehicleStatus,
  vehicleTime,
} from "./vehicle-permit-summary";

import "./permit-detail.css";
import { useOfflineWork, useTrackedPermitAction } from "./offline-work";
import { draftKey, localDraftLifetime, readLocalDraft } from "./offline-store";
import { blankVehicleArrival } from "./offline-sync";
import { PermitDocumentActions } from "./permit-document-actions";
import { PermitRequesterActions } from "./permit-requester-actions";
import { PermitPauseNotice } from "./permit-frame";

const VehicleRequest = lazy(() =>
  import("./vehicle-request").then(({ VehicleRequest }) => ({ default: VehicleRequest })),
);

type Record = ReadVehicleEntry200;
type Action = ActOnVehicleEntryBody["action"];
type Queue = ListVehicleEntriesParams["queue"];
const blankDraft: VehicleDraft = {
  plantId: "",
  workIds: [],
  purpose: "",
  vehicleType: "",
  contractorId: "",
  securityId: "",
  arrival: blankVehicleArrival,
};
const queueLabel = (queue: Queue) =>
  queue === "my-requests" ? "My Requests" : queue === "my-work" ? "My Work" : "Register";
function VehicleWarnings({ record }: { record: Record }) {
  return (
    <>
      {record.linkedWorkChanged && (
        <Message kind="warning">
          Linked work changed. Review{" "}
          {record.works
            .filter((work) => work.changed)
            .map((work) => work.number)
            .join(", ") || "the linked permits"}{" "}
          before this vehicle request can proceed.
        </Message>
      )}
      {record.gateDispositionPending && (
        <Message kind="warning">This vehicle was admitted. Gate disposition is pending.</Message>
      )}
      {record.status === "held" && (
        <Message kind="warning">Vehicle entry and dependent work are on hold.</Message>
      )}
      {record.admissionBlocked && !record.workInterrupted && (
        <Message kind="warning">
          Admission is blocked. Check the entry window and all linked work permits.
        </Message>
      )}
      {record.workInterrupted && (
        <Message kind="warning">
          {record.status === "admitted"
            ? "Linked work is on hold or has ended. Follow the plant gate disposition procedure for this admitted vehicle."
            : "A linked Daily Work Permit is on hold or has ended. This vehicle permit cannot proceed."}
        </Message>
      )}
      {record.elapsed &&
        (record.status === "security" ||
          record.status === "safety" ||
          record.status === "ready") && <Message kind="warning">Entry window elapsed.</Message>}
    </>
  );
}

function LinkedWork({ record, queue }: { record: Record; queue: Queue }) {
  return (
    <VehicleLinkedWork
      works={record.works}
      zone={record.zone}
      title={(work) =>
        work.canOpen ? (
          <Link
            to="/workspace"
            hash={queueHash(queue)}
            search={{
              permit: work.id,
              revision: work.revision,
              fromVehicle: record.id,
              vehicleSubmission: record.isCurrentSubmission ? undefined : record.submission,
            }}
            className="text-primary underline underline-offset-4"
          >
            {work.number} · {work.description}
          </Link>
        ) : (
          work.number + " · " + work.description
        )
      }
    />
  );
}

function VehicleReview({
  record,
  queue,
  busy,
  send,
}: {
  record: Record;
  queue: Queue;
  busy: boolean;
  send: (action: Action, patch?: Partial<ActOnVehicleEntryBody>) => void;
}) {
  const [disposition, setDisposition] = useState("");
  const arrival = record.content?.arrival;
  const decisionLabels: Partial<{ [key in Action]: string }> = {
    verify: "Security verified",
    approve: "Safety approved",
    admit: "Entry recorded",
    reject: "Rejected",
    cancel: "Cancelled at the gate",
    requester_cancel: "Cancelled by requester",
    recall: "Recalled by requester",
    hold: "Vehicle entry placed on hold",
    disposition: "Gate disposition recorded",
  };
  return (
    <>
      <VehicleWarnings record={record} />
      <section className="permit-detail-card" aria-label="Vehicle status">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <PermitStatusTag status={vehicleStatus(record.status)} />
          {record.status === "security" && record.security && (
            <span>Assigned to {record.security}</span>
          )}
          {record.status === "safety" && record.safety && <span>Assigned to {record.safety}</span>}
        </div>
        {record.window && <EntryWindow {...record.window} zone={record.zone} />}
        <VehicleFacts
          fields={[
            ...(record.plant ? ([["Plant", record.plant]] as const) : []),
            ...(record.vehicleType
              ? ([["Vehicle or equipment", record.vehicleType]] as const)
              : []),
            ...(record.registration
              ? ([["Vehicle registration", record.registration]] as const)
              : []),
            ...(record.contractor ? ([["Contractor or carrier", record.contractor]] as const) : []),
          ]}
        />
      </section>
      <div className="vehicle-record">
        <div className="vehicle-panel">
          {record.canCancel && (
            <section className="permit-detail-card" aria-label="Security decision">
              <h2>Gate decision</h2>
              <VehicleDeclineActions
                busy={busy}
                canReject={false}
                canCancel
                send={(action, reason) => send(action, { reason })}
              />
            </section>
          )}
          {record.action === "approve" && arrival && (
            <section className="permit-detail-card" aria-label="Safety review">
              <h2>Security verification</h2>
              <VehicleFacts
                fields={[
                  ["Security officer", record.security],
                  ["Vehicle registration", arrival.registration],
                  ["Driver", arrival.driver],
                  [
                    "Vehicle and driver match",
                    arrival.checks.identity ? "Confirmed" : "Needs confirmation",
                  ],
                  [
                    "Applicable documents",
                    arrival.checks.documents ? "Verified" : "Needs verification",
                  ],
                ]}
              />
              <details className="vehicle-docs-disclosure">
                <summary>Verified documents</summary>
                <VehicleDocumentSummary arrival={arrival} />
              </details>
              <div className="vehicle-section">
                <h3>Arrival checks</h3>
                <ArrivalChecksSummary arrival={arrival} />
              </div>
              <div className="vehicle-decline-actions">
                <VehicleDeclineActions
                  busy={busy}
                  canReject
                  canCancel={false}
                  send={(action, reason) => send(action, { reason })}
                />
                <Button
                  disabled={busy || record.workInterrupted || record.linkedWorkChanged}
                  onClick={() => send("approve")}
                >
                  Approve vehicle entry
                </Button>
              </div>
            </section>
          )}
          {record.action === "admit" && arrival && (
            <section className="permit-detail-card" aria-label="Gate admission">
              <h2>Confirm admission</h2>
              <p className="font-semibold">
                {arrival.registration} · {arrival.driver}
              </p>
              <p>Confirm the vehicle and driver at the gate match the Security verification.</p>
              <Button
                className="justify-self-start"
                disabled={busy || record.workInterrupted || record.linkedWorkChanged}
                onClick={() => send("admit")}
              >
                Record admission
              </Button>
            </section>
          )}
          <section className="permit-detail-card" aria-label="Linked Daily Work Permits">
            <h2>Linked Daily Work Permits ({record.workCount})</h2>
            <LinkedWork record={record} queue={queue} />
          </section>
        </div>
        <div className="vehicle-panel">
          {!!record.decisions.length && (
            <section className="permit-detail-card" aria-label="Vehicle decisions">
              <h2>Vehicle decisions</h2>
              <ol className="permit-detail-timeline">
                {record.decisions.map((entry) => {
                  const stopped =
                    entry.action === "reject" ||
                    entry.action === "cancel" ||
                    entry.action === "requester_cancel";
                  const marker = stopped
                    ? "reject"
                    : entry.action === "hold"
                      ? "return"
                      : "approve";
                  const Icon = stopped
                    ? X
                    : entry.action === "hold"
                      ? Pause
                      : entry.action === "admit"
                        ? Truck
                        : Check;
                  return (
                    <li key={entry.action}>
                      <span className="permit-timeline-marker" data-action={marker}>
                        <Icon size={15} aria-hidden="true" />
                      </span>
                      <div className="permit-timeline-entry">
                        <strong>
                          {entry.intervention && entry.action === "cancel"
                            ? "Cancelled after approval"
                            : entry.intervention && entry.action === "reject"
                              ? "Rejected after approval"
                              : decisionLabels[entry.action]}
                        </strong>
                        <p className="dw-caption">
                          {entry.actorName}
                          {entry.intervention ? " · " + entry.intervention.roleName : ""} ·{" "}
                          <time dateTime={entry.at}>{vehicleTime(entry.at, record.zone)}</time>
                        </p>
                        {entry.reason && <p className="whitespace-pre-wrap">{entry.reason}</p>}
                        {entry.intervention?.photo && (
                          <WorksitePhotoPreview
                            label="Issue photo"
                            photo={entry.intervention.photo}
                          />
                        )}
                        {entry.intervention?.photoUnavailable && <p>Issue photo unavailable.</p>}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
          {!!record.interventionActions.length && (
            <section className="permit-detail-card" aria-label="Vehicle intervention">
              <h2>Vehicle intervention</h2>
              <PermitInterventionActions
                actions={record.interventionActions.filter((choice) => choice !== "disposition")}
                busy={busy}
                holdDescription="Place the permit on hold to block entry and pause the linked work while you document the issue."
                reasonLimit={1500}
                onSubmit={send}
              />
              {record.interventionActions.includes("disposition") && (
                <form
                  className="grid gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (disposition.trim()) send("disposition", { reason: disposition.trim() });
                  }}
                >
                  <label className="grid gap-1">
                    Gate disposition
                    <textarea
                      className="dw-control"
                      required
                      maxLength={1500}
                      value={disposition}
                      onChange={(event) => setDisposition(event.target.value)}
                    />
                  </label>
                  <Button
                    type="submit"
                    className="justify-self-start"
                    disabled={busy || !disposition.trim()}
                  >
                    Record gate disposition
                  </Button>
                </form>
              )}
            </section>
          )}
        </div>
      </div>
    </>
  );
}

export function VehicleEntryScreen({
  changed,
  id,
  submission,
  selectSubmission,
  queue,
  employeeId,
  connected = true,
  permitPaused,
  connectionFallback,
  back,
  saved,
  onDecision,
}: {
  changed?: boolean;
  id: string;
  submission?: number;
  selectSubmission: (submission?: number) => void;
  queue: Queue;
  employeeId: string;
  connected?: boolean;
  permitPaused?: boolean;
  connectionFallback?: import("react").ReactNode;
  back: () => void;
  saved: (action: "save" | "submit", id: string) => void;
  onDecision?: (action: Exclude<Action, "save" | "submit">) => void;
}) {
  const [createdId] = useState(() => crypto.randomUUID());
  const [writeError, setWriteError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingRecall, setEditingRecall] = useState(false);
  const pending = useRef<{ key: string; body: ActOnVehicleEntryBody }>(undefined);
  const track = useTrackedPermitAction();
  const offline = useOfflineWork();
  const recordId = id === "new" ? createdId : id;
  const localScope = offline?.managed && id !== "new" ? offline.scope : undefined;
  const device = useQuery({
    queryKey: ["offline-vehicle-draft", localScope, id],
    queryFn: localScope
      ? () =>
          readLocalDraft(draftKey(localScope, "vehicle", id))
            .then((row) =>
              row?.data?.kind === "vehicle" &&
              Date.now() - row.updated < localDraftLifetime &&
              (row.data.content.areaIds ?? []).every((area) => offline?.areas.includes(area))
                ? row
                : null,
            )
            .catch(() => null)
      : skipToken,
    networkMode: "always",
    staleTime: Infinity,
    gcTime: 0,
  });
  const scope = queue === "company-register" ? queue : undefined;
  const detail = useQuery({
    ...permitCacheOptions,
    queryKey: [...permitCacheKey, employeeId, "vehicle-detail", scope, id, submission],
    enabled: connected && id !== "new",
    refetchInterval: 15000,
    refetchOnMount: "always",
    refetchOnReconnect: "always",
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const startedAt = Date.now();
      const response = await readVehicleEntry(
        id,
        { scope, submission: submission?.toString() },
        { signal },
      );
      if (response.status !== 200) throw new Error(response.data.title);
      if (response.data.employeeId !== employeeId)
        throw new Error("Your workspace access changed.");
      return permitSnapshot(response.data, response.headers, startedAt);
    },
  });
  const record = detail.data?.result;
  const readError = detail.error?.message;
  const cutoff = useSetupCutoff(detail.data?.expiresAt, detail.refetch);
  const verifying =
    id !== "new" &&
    (!detail.isFetchedAfterMount || detail.isStale || detail.isPaused || cutoff || detail.isError);

  async function send(action: Action, fields: Partial<ActOnVehicleEntryBody> = {}) {
    if (busy || !connected || permitPaused || (verifying && fields.version === undefined))
      return false;
    const input = { version: record?.version ?? 0, action, ...fields };
    const key = JSON.stringify(input);
    const body =
      pending.current?.key === key
        ? pending.current.body
        : { ...input, operationId: crypto.randomUUID() };
    pending.current = { key, body };
    setBusy(true);
    setWriteError("");
    return track(
      {
        kind: "vehicle",
        id: recordId,
        operationId: body.operationId,
        action,
        revision: body.version,
      },
      () => actOnVehicleEntry(recordId, body),
    )
      .then((response) => {
        if (response && response.status !== 200) {
          setWriteError(response.data.title);
          if (response.status === 409 && id !== "new") void detail.refetch();
          return false;
        }
        if (response) permitWriteConfirmed(response.headers);
        else void detail.refetch();
        pending.current = undefined;
        if (action === "save" || action === "submit") {
          if (action === "submit") setEditingRecall(false);
          saved(action, response?.data.id ?? recordId);
          return true;
        }
        onDecision?.(action);
        if (action === "recall") setEditingRecall(true);
        setNotice(
          {
            admit: "Vehicle admission recorded.",
            approve: "Approved and sent to Security.",
            verify: "Verified and sent to Safety.",
            cancel: "Vehicle permit cancelled.",
            requester_cancel: "Vehicle permit cancelled.",
            recall: "Vehicle permit recalled.",
            reject: "Vehicle entry rejected.",
            hold: "Vehicle permit placed on hold.",
            disposition: "Gate disposition recorded.",
          }[action],
        );
        return true;
      })
      .catch((failure) => {
        setWriteError(
          failure instanceof Error ? failure.message : "Could not save the vehicle permit",
        );
        return false;
      })
      .finally(() => setBusy(false));
  }

  if (localScope && device.isPending) return <p role="status">Opening draft…</p>;
  const restored = device.data?.data?.kind === "vehicle" ? device.data.data : undefined;
  const document = record?.submission && connected && !verifying && (
    <PermitDocumentActions
      key={record.submission}
      prepare={async (purpose, preview) => {
        const [response, { deliverVehiclePermitDocument }] = await Promise.all([
          readVehicleEntry(id, { scope, submission: record.submission?.toString(), purpose }),
          import("./permit-pdf"),
        ]);
        if (response.status !== 200) throw new Error(response.data.title);
        if (response.data.employeeId !== employeeId)
          throw new Error("Your workspace access changed.");
        await deliverVehiclePermitDocument(response.data, preview);
      }}
    />
  );
  const editingRecalled = record?.status === "recalled" && editingRecall && record.content;
  if (
    id === "new" ||
    (record?.status === "draft" && record.content) ||
    editingRecalled ||
    (restored && !record && submission === undefined)
  ) {
    return (
      <Suspense fallback={<p role="status">Loading Vehicle Entry form…</p>}>
        <VehicleRequest
          initial={
            restored
              ? { ...restored.content, arrival: record?.content?.arrival ?? blankVehicleArrival }
              : (record?.content ?? blankDraft)
          }
          initialStep={restored?.step}
          verifiedArrival={record?.content?.arrival}
          restoredEdit={restored ? device.data?.edit : undefined}
          restoredLinks={restored?.linked}
          id={recordId}
          revision={
            editingRecalled ? record.version : (device.data?.revision ?? record?.version ?? 0)
          }
          connected={connected}
          permitPaused={permitPaused}
          employeeId={employeeId}
          verifying={verifying}
          busy={busy}
          error={writeError}
          backLabel={editingRecalled ? "Vehicle Entry Permit" : queueLabel(queue)}
          back={back}
          backToPermit={
            editingRecalled
              ? () => {
                  if (localScope) void device.refetch();
                  setEditingRecall(false);
                }
              : undefined
          }
          send={(action, draft, version, preserveArrival) =>
            send(action, {
              draft,
              ...(version !== undefined && { version }),
              ...(preserveArrival && { preserveArrival }),
            })
          }
        />
      </Suspense>
    );
  }

  if (!connected) return connectionFallback;

  if (!permitPaused && record?.action === "verify" && record.content) {
    return (
      <ArrivalVerification
        record={record}
        key={record.version}
        initial={record.content.arrival}
        busy={busy}
        verifyingRecord={verifying}
        error={writeError}
        backLabel={queueLabel(queue)}
        back={back}
        warnings={<VehicleWarnings record={record} />}
        document={document}
        linkedWork={<LinkedWork record={record} queue={queue} />}
        verify={(arrival) => void send("verify", { arrival })}
        decline={(action, reason) => void send(action, { reason })}
      />
    );
  }

  return (
    <main className="dw permit-detail">
      <header className="permit-detail-heading">
        <Button variant="ghost" className="permit-detail-back" onClick={back} disabled={busy}>
          <ArrowLeft data-icon="inline-start" />
          {queueLabel(queue)}
        </Button>
        {record && (
          <p>
            {record.number}
            {!record.isCurrentSubmission ? " · Earlier submission" : ""}
          </p>
        )}
        <div className="permit-detail-title-row">
          <h1>Vehicle Entry Permit</h1>
          {record && connected && !verifying && (
            <div className="permit-detail-tools">
              {document}
              {queue === "my-requests" && (
                <PermitRequesterActions
                  actions={record.requesterActions}
                  disabled={busy || permitPaused}
                  error={writeError}
                  execute={(action, reason) =>
                    send(action === "cancel" ? "requester_cancel" : "recall", { reason })
                  }
                />
              )}
            </div>
          )}
        </div>
        {record && record.status !== "draft" && <p>{record.title}</p>}
      </header>
      {permitPaused && <PermitPauseNotice />}
      {readError && (
        <div>
          <Message kind="error">{readError}</Message>
          <Button variant="outline" onClick={() => void detail.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {changed && record && (
        <p role="status">
          This vehicle permit changed since the alert. Showing its current status.
        </p>
      )}
      {writeError && <Message kind="error">{writeError}</Message>}
      {notice && <Message kind="success">{notice}</Message>}
      {record?.status === "recalled" && record.content && !verifying && !permitPaused && (
        <Button className="justify-self-start" onClick={() => setEditingRecall(true)}>
          Edit and resubmit
        </Button>
      )}
      {record && record.history.length > 1 && (
        <section className="permit-detail-card" aria-label="Submissions">
          <h2>Submissions</h2>
          <label className="grid gap-1">
            Submission to view
            <select
              className="dw-control"
              value={record.isCurrentSubmission ? "" : (submission ?? "")}
              onChange={(event) => {
                selectSubmission(event.target.value ? Number(event.target.value) : undefined);
                setNotice("");
              }}
            >
              {record.canReadCurrentSubmission && <option value="">Current submission</option>}
              {(record.canReadCurrentSubmission ? record.history.slice(1) : record.history).map(
                (entry) => (
                  <option key={entry.version} value={entry.version}>
                    {vehicleTime(entry.submittedAt, record.zone)} ·{" "}
                    {vehicleStatus(entry.status).label}
                  </option>
                ),
              )}
            </select>
          </label>
        </section>
      )}
      {record && record.status !== "draft" && (
        <VehicleReview
          key={record.version}
          record={
            permitPaused
              ? { ...record, action: undefined, canCancel: false, interventionActions: [] }
              : record
          }
          queue={queue}
          busy={busy || verifying}
          send={(action, patch) => void send(action, patch)}
        />
      )}
      {submission !== undefined && readError && !record && (
        <Button variant="outline" onClick={() => selectSubmission()}>
          Current submission
        </Button>
      )}
      {id !== "new" && !record && !readError && <p role="status">Loading Vehicle Entry Permit…</p>}
    </main>
  );
}
