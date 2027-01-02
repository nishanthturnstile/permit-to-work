import { useState } from "react";
import { Ellipsis, RotateCcw, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Message } from "@/components/message";

type RequesterAction = "recall" | "cancel";

export function PermitRequesterActions({
  actions,
  execute,
  disabled,
  error,
}: {
  actions: RequesterAction[];
  execute: (action: RequesterAction, reason: string) => Promise<boolean>;
  disabled?: boolean;
  error: string;
}) {
  const [choice, setChoice] = useState<RequesterAction>();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const cancelling = choice === "cancel";
  if (!actions.length && !choice) return null;

  function choose(action: RequesterAction) {
    setReason("");
    setAttempted(false);
    setChoice(action);
  }

  async function confirm() {
    if (!choice || busy || disabled || !actions.includes(choice) || (cancelling && !reason.trim()))
      return;
    setBusy(true);
    setAttempted(true);
    try {
      if (await execute(choice, reason.trim())) setChoice(undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {actions.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            className={buttonVariants({ variant: "outline", size: "icon" })}
            aria-label="More actions"
            disabled={disabled || busy}
          >
            <Ellipsis aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {actions.includes("recall") && (
              <DropdownMenuItem onClick={() => choose("recall")}>
                <RotateCcw aria-hidden="true" /> Recall Permit
              </DropdownMenuItem>
            )}
            {actions.includes("cancel") && (
              <DropdownMenuItem variant="destructive" onClick={() => choose("cancel")}>
                <X aria-hidden="true" /> Cancel Permit
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Dialog
        open={!!choice}
        onOpenChange={(open) => {
          if (!open && !busy) setChoice(undefined);
        }}
      >
        <DialogContent showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>{cancelling ? "Cancel permit?" : "Recall permit?"}</DialogTitle>
            <DialogDescription>
              {cancelling
                ? "This ends the request and moves it to History."
                : "This removes the request from review so you can edit and resubmit it under the same permit number."}
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void confirm();
            }}
          >
            <label className="grid gap-1">
              {cancelling ? "Reason for cancellation" : "Recall note (optional)"}
              <textarea
                className="dw-control"
                value={reason}
                maxLength={1500}
                required={cancelling}
                disabled={busy}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            {attempted && error && <Message kind="error">{error}</Message>}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setChoice(undefined)}
              >
                Go back
              </Button>
              <Button
                type="submit"
                variant={cancelling ? "destructive" : "default"}
                pending={busy}
                disabled={
                  disabled || !choice || !actions.includes(choice) || (cancelling && !reason.trim())
                }
              >
                {cancelling ? "Confirm cancellation" : "Recall and edit"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
