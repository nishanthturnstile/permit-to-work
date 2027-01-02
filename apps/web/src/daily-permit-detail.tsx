import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, CalendarClock, Check, Gavel, History, RotateCcw, Send, X } from "lucide-react";
import {
  actOnDailyRequest,
  decideDailyPermit,
  type ActOnDailyRequestBody,
  readDailyPermit,
  type DecideDailyPermitBody,
  type ReadDailyPermit200 as Permit,
} from "@ptw/api-client";
import { Button } from "@/components/ui/button";
import { Message } from "@/components/message";
import { permitStatusLabels as labels } from "./permit-status";
import { displayedPermitStatus, plantDate } from "./daily-permit-presentation";
import { DailyReview } from "./daily-review";
import { dailySafety } from "./daily-safety";
import { WorksiteCamera, WorksitePhotoPreview } from "./worksite-camera";
import { DailyPermitClosure } from "./daily-permit-closure";
import { DailyPermitIntervention } from "./daily-permit-intervention";
import { permitWriteConfirmed } from "./permit-cache";
import { useTrackedPermitAction } from "./offline-work";
import { PermitDocumentActions } from "./permit-document-actions";
import { PermitRequesterActions } from "./permit-requester-actions";
import { PermitPauseNotice } from "./permit-frame";
import "./permit-detail.css";

type PermitKey = Pick<Permit, "id" | "revision">;

const actionLabels = {
  approve: "Approve permit",
  return: "Return for changes",
  reject: "Reject permit",
};
export function DailyPermitDocument({
  permit,
  companyRegister,
}: {
  permit: Permit;
  companyRegister: boolean;
}) {
  return (
    <PermitDocumentActions
      prepare={async (purpose, preview) => {
        const [response, { deliverDailyPermitDocument }] = await Promise.all([
          readDailyPermit(permit.id, String(permit.revision), {
            scope: companyRegister ? "company-register" : undefined,
            purpose,
          }),
          import("./permit-pdf"),
        ]);
        if (response.status !== 200) throw new Error(response.data.title);
        if (response.data.employeeId !== permit.employeeId)
          throw new Error("Your workspace access changed.");
        await deliverDailyPermitDocument(
          response.data,
          displayedPermitStatus(response.data, response.data.windowElapsed).label,
          labels,
          preview,
        );
      }}
    />
  );
}

export function DailyRequesterActions({
  permit,
  disabled,
  refresh,
  onRecorded,
}: {
  permit: Permit;
  disabled: boolean;
  refresh: () => void;
  onRecorded: (action: ActOnDailyRequestBody["action"]) => void;
}) {
  const [error, setError] = useState("");
  const pending = useRef<ActOnDailyRequestBody>(undefined);
  const track = useTrackedPermitAction();

  async function execute(action: ActOnDailyRequestBody["action"], reason: string) {
    const body =
      pending.current?.action === action && pending.current.reason === reason
        ? pending.current
        : { action, reason, operationId: crypto.randomUUID() };
    pending.current = body;
    setError("");
    try {
      const response = await track(
        {
          kind: "daily",
          id: permit.id,
          revision: permit.revision,
          operationId: body.operationId,
          action,
        },
        () => actOnDailyRequest(permit.id, String(permit.revision), body),
      );
      if (response && response.status !== 200) {
        if (response.status < 500) pending.current = undefined;
        if (response.status === 409) refresh();
        setError(response.data.title);
        return false;
      }
      pending.current = undefined;
      if (response) permitWriteConfirmed(response.headers);
      onRecorded(action);
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not record the permit action.");
      return false;
    }
  }

  return (
    <PermitRequesterActions
      actions={permit.requesterActions}
      disabled={disabled}
      execute={execute}
      error={error}
    />
  );
}
function workStamp(value: string) {
  const local = new Date(value + "Z");
  return {
    date: local.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "UTC" }),
    time: local.toLocaleTimeString("en-IN", { timeStyle: "short", timeZone: "UTC" }),
  };
}

export function PermitRecord({
  permit,
  header,
  embedded,
  connectionFallback,
  permitPaused,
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
  permitPaused?: boolean;
  cutoffReached: boolean;
  vehicleSection?: ReactNode;
  openHistory: (key: PermitKey) => void;
  refreshEvidence: () => void;
  openReturned?: (id: string) => void;
  onDecision: (status: Permit["status"]) => void;
  onIntervened: (status: Permit["status"]) => void;
  onClosed: (closedAt: string, actorName: string, photo?: string) => void;
}) {
  const { snapshot } = permit;
  const decisionSection = useRef<HTMLElement>(null);
  const decisionError = useRef<HTMLDivElement>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [action, setAction] = useState<"return" | "reject">();
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState<DecideDailyPermitBody>();
  const track = useTrackedPermitAction();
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
    if (permitPaused || busy || (!stage && !pending)) return;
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
    await track(
      {
        kind: "daily",
        id: permit.id,
        revision: permit.revision,
        operationId: body.operationId,
        action: body.action,
      },
      () => decideDailyPermit(permit.id, String(permit.revision), body),
    )
      .then((result) => {
        if (!result) {
          setPending(undefined);
          refreshEvidence();
        } else if (result.status === 200) {
          permitWriteConfirmed(result.headers);
          onDecision(result.data.status);
        } else if (result.status === 503) {
          setPending(body);
          setError(result.data.title);
        } else {
          setPending(undefined);
          setError(result.data.title);
        }
      })
      .catch(() => {
        setPending(body);
        setError("Decision unconfirmed. Retry the same decision to check its status.");
      })
      .finally(() => setBusy(false));
  }
  const decisionAvailable = stage && permit.actions.length > 0;
  const showDecision = !permitPaused && (decisionAvailable || pending || error);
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
            {permitPaused && <PermitPauseNotice />}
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
              {!permitPaused && permit.canEditReturned && openReturned && (
                <Button onClick={() => openReturned(permit.id)}>Edit and resubmit</Button>
              )}
            </section>
            {vehicleSection}
          </>
        )}
        <DailyPermitClosure
          permit={permit}
          connected={!connectionFallback}
          permitPaused={permitPaused}
          onClosed={onClosed}
          onRetryPhoto={refreshEvidence}
        />
        <DailyPermitIntervention
          permit={permit}
          connected={!connectionFallback}
          permitPaused={permitPaused}
          onRefresh={refreshEvidence}
          onRecorded={onIntervened}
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
                <h2>Permit history</h2>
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
                {permit.requesterHistory.map((event) => {
                  const Icon = event.action === "recall" ? RotateCcw : X;
                  return (
                    <li key={event.action}>
                      <span
                        className="permit-timeline-marker"
                        data-action={event.action === "recall" ? "return" : "reject"}
                      >
                        <Icon size={15} aria-hidden="true" />
                      </span>
                      <div>
                        <h3>
                          {event.action === "recall"
                            ? "Recalled by requester"
                            : "Cancelled by requester"}
                        </h3>
                        <p className="dw-caption">
                          {event.actorName} · {plantDate(event.decidedAt, permit.zone)}
                        </p>
                        {event.reason && <p className="whitespace-pre-wrap">{event.reason}</p>}
                      </div>
                    </li>
                  );
                })}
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
