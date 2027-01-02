import { useState } from "react";
import { Button } from "@/components/ui/button";
import { WorksiteCamera } from "./worksite-camera";

type Action = "hold" | "reject" | "cancel";
type Evidence = { reason: string; photo?: string };

export function PermitInterventionActions({
  actions,
  busy,
  holdDescription,
  reasonLimit,
  onSubmit,
}: {
  actions: readonly Action[];
  busy: boolean;
  holdDescription: string;
  reasonLimit: number;
  onSubmit: (action: Action, evidence?: Evidence) => void;
}) {
  const [decision, setDecision] = useState<"reject" | "cancel">();
  const [reason, setReason] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  if (actions.includes("hold")) {
    return (
      <>
        <p>{holdDescription}</p>
        <Button
          variant="destructive"
          className="justify-self-start"
          disabled={busy}
          onClick={() => onSubmit("hold")}
        >
          Place permit on hold
        </Button>
      </>
    );
  }
  if (decision && actions.includes(decision)) {
    return (
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <label className="grid gap-1">
          {decision === "reject" ? "Reason for rejection" : "Reason for cancellation"}
          <textarea
            className="dw-control"
            required
            maxLength={reasonLimit}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        <WorksiteCamera photos={photos} onChange={setPhotos} purpose="intervention" />
        <div className="dw-row flex-wrap">
          <Button variant="outline" onClick={() => setDecision(undefined)}>
            Back
          </Button>
          <Button
            variant="destructive"
            disabled={!reason.trim() || !photos.length}
            onClick={() => onSubmit(decision, { reason: reason.trim(), photo: photos[0] })}
          >
            {decision === "reject" ? "Confirm rejection" : "Confirm cancellation"}
          </Button>
        </div>
      </fieldset>
    );
  }
  if (!actions.length) return null;
  return (
    <div className="dw-row flex-wrap">
      {actions.includes("reject") && (
        <Button variant="outline" disabled={busy} onClick={() => setDecision("reject")}>
          Reject issued permit
        </Button>
      )}
      {actions.includes("cancel") && (
        <Button variant="outline" disabled={busy} onClick={() => setDecision("cancel")}>
          Cancel issued permit
        </Button>
      )}
    </div>
  );
}
