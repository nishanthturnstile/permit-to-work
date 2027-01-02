import { permitWriteConfirmed } from "./permit-cache";
import { useTrackedPermitAction } from "./offline-work";
import { useRef, useState } from "react";
import {
  interveneDailyPermit,
  type InterveneDailyPermitBody,
  type ReadDailyPermit200,
} from "@ptw/api-client";
import { Button } from "@/components/ui/button";
import { Message } from "@/components/message";
import { interventionLabels } from "./permit-status";
import { WorksitePhotoPreview } from "./worksite-camera";
import { PermitInterventionActions } from "./permit-intervention-actions";

type Action = InterveneDailyPermitBody["action"];

export function DailyPermitIntervention({
  permit,
  connected,
  permitPaused,
  onRecorded,
  onRefresh,
}: {
  permit: ReadDailyPermit200;
  connected: boolean;
  permitPaused?: boolean;
  onRecorded: (status: ReadDailyPermit200["status"]) => void;
  onRefresh: () => void;
}) {
  const [pending, setPending] = useState<InterveneDailyPermitBody>();
  const track = useTrackedPermitAction();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const actions = permitPaused ? [] : permit.interventionActions;
  const when = new Intl.DateTimeFormat("en-IN", {
    timeZone: permit.zone,
    dateStyle: "medium",
    timeStyle: "short",
  });

  async function send(
    choice: Action,
    evidence?: Pick<InterveneDailyPermitBody, "reason" | "photo">,
  ) {
    if (!connected || permitPaused || sending.current) return;
    const body = pending ?? {
      operationId: crypto.randomUUID(),
      action: choice,
      ...evidence,
    };
    sending.current = true;
    setPending(body);
    setBusy(true);
    setError("");
    try {
      const response = await track(
        {
          kind: "daily",
          id: permit.id,
          revision: permit.revision,
          operationId: body.operationId,
          action: body.action,
        },
        () => interveneDailyPermit(permit.id, String(permit.revision), body),
      );
      if (!response) {
        setPending(undefined);
        onRefresh();
      } else if (response.status === 200) {
        permitWriteConfirmed(response.headers);
        setPending(undefined);
        onRecorded(response.data.status);
      } else {
        setError(response.data.title);
        if (response.status !== 503 || response.data.code === "EVIDENCE_UNAVAILABLE")
          setPending(undefined);
      }
    } catch {
      setError("The decision is unconfirmed. Retry to check whether it was recorded.");
    } finally {
      setBusy(false);
      sending.current = false;
    }
  }

  if (!connected || (!actions.length && !permit.interventions.length && !pending)) return null;
  return (
    <section className="permit-detail-card grid gap-3" aria-label="Work intervention">
      <h2>Work intervention</h2>
      {(permit.status === "held" ||
        permit.status === "revoked" ||
        permit.status === "cancelled") && (
        <Message kind="warning">
          {permit.status === "held"
            ? "Work authority is on hold. Follow the plant stop-work procedure."
            : "This permit no longer authorizes work. Arrange hand-back for any work already started."}
        </Message>
      )}
      {permit.interventions.map((event) => (
        <div key={event.action} className="grid gap-1">
          <h3 className="font-semibold">{interventionLabels[event.action]}</h3>
          <p className="dw-caption">
            {event.actorName} · {event.roleName} · {when.format(new Date(event.decidedAt))}
          </p>
          {event.reason && <p className="whitespace-pre-wrap">{event.reason}</p>}
          {event.photos[0] && <WorksitePhotoPreview label="Issue photo" photo={event.photos[0]} />}
          {event.photoUnavailable && <p>Issue photo unavailable.</p>}
        </div>
      ))}
      {error && <Message kind="error">{error}</Message>}
      <PermitInterventionActions
        key={permit.status}
        actions={actions}
        busy={busy || !!pending}
        reasonLimit={3000}
        holdDescription="Place the permit on hold to stop work authority while you document the issue."
        onSubmit={(choice, evidence) => void send(choice, evidence)}
      />
      {pending && !permitPaused && (
        <Button
          className="justify-self-start"
          pending={busy}
          onClick={() => void send(pending.action)}
        >
          Retry intervention
        </Button>
      )}
    </section>
  );
}
