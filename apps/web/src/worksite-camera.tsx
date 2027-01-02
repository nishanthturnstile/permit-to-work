import { useEffect, useRef, useState } from "react";
import { Camera, ZoomIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Message } from "@/components/message";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { RequiredLabel } from "./daily-required-label";

const photoSlots = ["first", "second", "third"];

export function WorksitePhotoPreview({
  photo,
  label,
  onError,
}: {
  photo: string;
  label: string;
  onError?: () => void;
}) {
  const src = "data:image/jpeg;base64," + photo;
  return (
    <Dialog>
      <DialogTrigger className="dw-photo-trigger" aria-label={`View ${label.toLowerCase()}`}>
        <img alt={label} src={src} onError={onError} />
        <span className="dw-photo-zoom" aria-hidden="true">
          <ZoomIn size={16} />
        </span>
      </DialogTrigger>
      <DialogContent className="dw-photo-viewer">
        <DialogTitle className="pr-10 text-base">{label}</DialogTitle>
        <img src={src} alt={label} />
      </DialogContent>
    </Dialog>
  );
}

export function WorksiteCamera({
  photos,
  onChange,
  purpose = "request",
}: {
  photos: string[];
  onChange?: (photos: string[]) => void;
  purpose?: "request" | "approval" | "intervention";
}) {
  const title = {
    request: "Worksite photos",
    approval: "Safety approval photos",
    intervention: "Issue photo",
  }[purpose];
  const titleId = purpose === "request" ? "dw-camera-title" : `dw-${purpose}-camera-title`;
  const limit = purpose === "intervention" ? 1 : photoSlots.length;
  const requirementId = titleId + "-requirement";
  const video = useRef<HTMLVideoElement>(null);
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const capturing = open && !!onChange;
  useEffect(() => {
    if (!capturing) return;
    let closed = false;
    let stream: MediaStream | undefined;
    async function start() {
      try {
        const camera = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (closed || !video.current) {
          camera.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = camera;
        video.current.srcObject = camera;
        await video.current.play();
      } catch {
        if (!closed) {
          setError(
            "Camera unavailable. Allow camera access and try again." +
              (purpose === "request" ? " You can save the draft without a photo." : ""),
          );
          setOpen(false);
        }
      }
    }
    void start();
    return () => {
      closed = true;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [purpose, capturing]);
  function capture() {
    const frame = video.current;
    if (!onChange || !frame?.videoWidth || frame.readyState < 2) return;
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1200 / Math.max(frame.videoWidth, frame.videoHeight));
    canvas.width = Math.round(frame.videoWidth * scale);
    canvas.height = Math.round(frame.videoHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) {
      setError("Capture failed. Try again.");
      return;
    }
    context.drawImage(frame, 0, 0, canvas.width, canvas.height);
    const image = canvas.toDataURL("image/jpeg", 0.76).split(",")[1];
    if (!image) {
      setError("Capture failed. Try again.");
      return;
    }
    onChange([...photos, image]);
    setError("");
    setOpen(false);
  }
  return (
    <div
      className="dw-camera"
      role="group"
      aria-labelledby={titleId}
      aria-describedby={requirementId}
    >
      <strong id={titleId} tabIndex={-1}>
        <RequiredLabel>
          {title} · {photos.length} of {limit}
        </RequiredLabel>
      </strong>
      <p id={requirementId} className="sr-only">
        {purpose === "approval"
          ? "At least one Safety approval photo is required."
          : purpose === "intervention"
            ? "Capture one photo of the issue."
            : "At least one worksite photo is required."}
      </p>
      {photos.length > 0 && (
        <div className="dw-photo-grid">
          {photos.slice(0, limit).map((photo, index) => (
            <div key={photoSlots[index]} className="dw-photo">
              <WorksitePhotoPreview
                photo={photo}
                label={purpose === "intervention" ? "Issue photo" : `Worksite photo ${index + 1}`}
                onError={() =>
                  setError("A saved photo could not be opened. Remove it and capture it again.")
                }
              />
              {onChange && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove photo ${index + 1}`}
                  onClick={() => onChange(photos.filter((_, i) => i !== index))}
                >
                  Remove
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      {capturing ? (
        <>
          <video ref={video} muted playsInline autoPlay onPlaying={() => setReady(true)} />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={!ready} onClick={capture}>
              Capture photo
            </Button>
          </div>
        </>
      ) : (
        onChange &&
        photos.length < limit && (
          <Button
            variant="outline"
            onClick={() => {
              setError("");
              setReady(false);
              setOpen(true);
            }}
          >
            <Camera data-icon="inline-start" />
            Take photo
          </Button>
        )
      )}
      {error && <Message kind="error">{error}</Message>}
    </div>
  );
}
