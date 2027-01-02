import { permitWriteConfirmed } from "./permit-cache";
import { useTrackedPermitAction } from "./offline-work";
import { useEffect, useRef, useState } from "react";
import {
  closeDailyPermit,
  type CloseDailyPermitBody,
  type ReadDailyPermit200,
} from "@ptw/api-client";
import { Button } from "@/components/ui/button";
import { Message } from "@/components/message";

async function preparePhoto(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Photo conversion unavailable");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const photo = canvas.toDataURL("image/jpeg", 0.76).split(",")[1];
    if (!photo || photo.length > 1500000) throw new Error("Invalid completion photo");
    return photo;
  } finally {
    bitmap.close();
  }
}

export function DailyPermitClosure({
  permit,
  connected,
  permitPaused,
  onClosed,
  onRetryPhoto,
}: {
  permit: ReadDailyPermit200;
  connected: boolean;
  permitPaused?: boolean;
  onClosed: (closedAt: string, actorName: string, photo?: string) => void;
  onRetryPhoto: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [photo, setPhoto] = useState<string>();
  const [preparing, setPreparing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<CloseDailyPermitBody>();
  const track = useTrackedPermitAction();
  const [error, setError] = useState("");
  const sending = useRef(false);
  const launch = useRef<HTMLButtonElement>(null);
  const confirmation = useRef<HTMLHeadingElement>(null);
  const returning = useRef(false);

  useEffect(() => {
    if (expanded) confirmation.current?.focus();
    else if (returning.current) {
      returning.current = false;
      launch.current?.focus();
    }
  }, [expanded]);

  async function submit() {
    if (
      !connected ||
      permitPaused ||
      (!permit.canClose && !pending) ||
      sending.current ||
      preparing
    )
      return;
    sending.current = true;
    setBusy(true);
    setError("");
    const body = pending ?? { operationId: crypto.randomUUID(), photo };
    setPending(body);
    try {
      const response = await track(
        {
          kind: "daily",
          id: permit.id,
          revision: permit.revision,
          operationId: body.operationId,
          action: "close",
        },
        () => closeDailyPermit(permit.id, String(permit.revision), body),
      );
      if (!response) {
        setPending(undefined);
        onRetryPhoto();
      } else if (response.status === 200) {
        permitWriteConfirmed(response.headers);
        setPending(undefined);
        onClosed(response.data.closedAt, response.data.actorName, body.photo);
      } else {
        setError(response.data.title);
        if (response.status !== 503 || response.data.code === "EVIDENCE_UNAVAILABLE")
          setPending(undefined);
      }
    } catch {
      setError("Closure is unconfirmed. Retry to check whether it was saved.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (!connected) return null;
  // Another session or the change feed may confirm closure before this request's
  // response arrives. Retain the exact operation until its caller confirms it.
  if (permit.closure && (!pending || permitPaused)) {
    const { actorName, closedAt, photo, photoUnavailable } = permit.closure;
    const when = new Intl.DateTimeFormat("en-IN", {
      timeZone: permit.zone,
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(closedAt));
    return (
      <section
        aria-label="Closure details"
        className="dw-permit-status dw-closure permit-detail-card"
      >
        <h2>Closure details</h2>
        <p>
          Closed by <strong>{actorName}</strong> · {when} ({permit.zone})
        </p>
        {photo && (
          <img
            className="max-h-64 rounded-md"
            src={"data:image/jpeg;base64," + photo}
            alt="Completion photo"
          />
        )}
        {photoUnavailable && (
          <div className="grid justify-items-start gap-2">
            <Message kind="warning">The completion photo could not be loaded.</Message>
            <Button variant="outline" onClick={onRetryPhoto}>
              Retry completion photo
            </Button>
          </div>
        )}
      </section>
    );
  }
  if (permitPaused || (!permit.canClose && !pending)) return null;
  return (
    <section aria-label="Close permit" className="dw-permit-status dw-closure permit-detail-card">
      {!expanded ? (
        <Button ref={launch} onClick={() => setExpanded(true)}>
          Close permit
        </Button>
      ) : (
        <form
          className="dw-closure-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <h2 ref={confirmation} tabIndex={-1}>
            Confirm work is complete
          </h2>
          <p>
            Closure will be recorded against <strong>{permit.number}</strong>.
          </p>
          {!photo && !pending && (
            <label className="grid gap-1">
              Completion photo (optional)
              <input
                className="dw-control"
                type="file"
                accept="image/*"
                disabled={preparing}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  event.target.value = "";
                  setPreparing(true);
                  setError("");
                  void preparePhoto(file)
                    .then(setPhoto)
                    .catch(() => {
                      setError(
                        "That photo could not be opened. Choose another image or close without a photo.",
                      );
                    })
                    .finally(() => setPreparing(false));
                }}
              />
            </label>
          )}
          {preparing && <p role="status">Preparing photo…</p>}
          {photo && (
            <div className="grid justify-items-start gap-2">
              <img
                className="max-h-48 rounded-md"
                src={"data:image/jpeg;base64," + photo}
                alt="Selected completion photo"
              />
              <Button
                type="button"
                variant="outline"
                disabled={busy || !!pending}
                onClick={() => setPhoto(undefined)}
              >
                Remove photo
              </Button>
            </div>
          )}
          {error && <Message kind="error">{error}</Message>}
          <div className="dw-closure-actions">
            <Button
              type="button"
              variant="outline"
              disabled={busy || preparing || !!pending}
              onClick={() => {
                returning.current = true;
                setExpanded(false);
                setPhoto(undefined);
                setError("");
              }}
            >
              Cancel
            </Button>
            <Button type="submit" pending={busy} disabled={preparing} busyLabel="Closing permit…">
              {pending ? "Retry closure" : "Confirm closure"}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
