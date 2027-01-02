import { useState } from "react";
import { Download, FileText, Printer } from "lucide-react";
import { Message } from "@/components/message";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function PermitDocumentActions({
  prepare,
  disabled,
}: {
  prepare: (purpose: "pdf" | "print", preview: Window | null) => Promise<void>;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function exportDocument(purpose: "pdf" | "print") {
    if (busy || disabled) return;
    setError("");
    // Open from the user gesture, before authorization and document generation.
    const preview = purpose === "print" ? window.open("", "_blank") : null;
    if (purpose === "print" && !preview) {
      setError(
        "The browser blocked the print window. Allow pop-ups or download the PDF and print it.",
      );
      return;
    }
    if (preview) {
      preview.opener = null;
      preview.document.title = "Preparing permit";
      preview.document.body.textContent = "Preparing permit…";
    }
    setBusy(true);
    try {
      await prepare(purpose, preview);
    } catch (failure) {
      preview?.close();
      setError(
        failure instanceof Error ? failure.message : "Could not prepare the permit document.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          className={buttonVariants({ variant: "outline", className: "permit-detail-pdf" })}
          aria-busy={busy}
          disabled={busy || disabled}
        >
          <FileText aria-hidden="true" /> Document
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => void exportDocument("pdf")}>
            <Download aria-hidden="true" /> Download PDF
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void exportDocument("print")}>
            <Printer aria-hidden="true" /> Print
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {error && (
        <div className="permit-detail-export-error">
          <Message kind="error">{error}</Message>
        </div>
      )}
    </>
  );
}
