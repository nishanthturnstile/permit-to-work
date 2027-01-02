import { downloadActivationRequest, importLicense } from "@ptw/api-client";
import { useState, type FormEvent } from "react";
import { Message } from "@/components/message";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { licenseMessages, Panel, Term } from "./setup-panel";
import { errorText, rejected, type SetupState } from "./setup-status";

export function Activate({
  state,
  onDone,
  reachable,
}: {
  state: SetupState;
  onDone: () => Promise<unknown>;
  reachable: boolean;
}) {
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const [downloading, setDownloading] = useState(false);
  async function download() {
    setFailure("");
    setNotice("");
    setDownloading(true);
    try {
      const result = await downloadActivationRequest();
      if (result.status !== 200) throw rejected(result.data, "Could not download the request");
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(result.data, null, 2)], { type: "application/json" }),
      );
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "activation-request.json";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice("Activation request downloaded.");
    } catch (error) {
      setFailure(errorText(error, "Could not download the request"));
    } finally {
      setDownloading(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !reachable) return;
    setFailure("");
    setNotice("");
    if (!file || file.size === 0 || file.size > 16000) {
      setFailure("Choose a non-empty signed license file up to 16 KB.");
      return;
    }
    setBusy(true);
    try {
      const result = await importLicense({ signed: (await file.text()).trim() });
      if (result.status !== 200) throw rejected(result.data, "The license file was not accepted");
      setNotice(
        result.data.result === "applied"
          ? "License installed."
          : "The license file is already installed.",
      );
      await onDone();
    } catch (error) {
      setFailure(errorText(error, "Could not confirm the license import"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={state.stage === "restricted" ? "Access restricted" : "Activate installation"}>
      {state.stage === "restricted" && state.license && (
        <Message kind="warning">{licenseMessages[state.license.status]}</Message>
      )}
      <Term license={state.license} verified={reachable} />
      <div className="grid justify-items-start gap-3">
        <p className="setup-intro">
          Send the installation request to your license provider, then import the signed response
          you receive.
        </p>
        <div className="setup-actions">
          <Button
            type="button"
            variant="outline"
            disabled={!reachable}
            pending={downloading}
            busyLabel="Downloading…"
            onClick={() => void download()}
          >
            Download activation request
          </Button>
        </div>
      </div>
      <form
        className="grid min-w-0 gap-4 border-t border-border pt-5"
        onSubmit={(event) => void submit(event)}
      >
        <p role="status" className="sr-only">
          {busy ? "Importing license…" : downloading ? "Downloading activation request…" : ""}
        </p>
        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel htmlFor="license-file">Signed license file</FieldLabel>
            <Input
              id="license-file"
              className="setup-license-file file:mr-2 file:font-semibold file:text-primary"
              data-file-selected={Boolean(file)}
              type="file"
              disabled={busy}
              onChange={(event) => {
                setFile(event.target.files?.[0]);
                setFailure("");
                setNotice("");
              }}
              required
            />
            {file && (
              <p aria-hidden="true" className="text-sm wrap-anywhere text-muted-foreground">
                {file.name}
              </p>
            )}
          </Field>
        </FieldGroup>
        <div className="setup-actions">
          <Button type="submit" disabled={!reachable} pending={busy} busyLabel="Importing…">
            Import license
          </Button>
        </div>
      </form>
      {failure && <Message kind="error">{failure}</Message>}
      {notice && <Message kind="success">{notice}</Message>}
    </Panel>
  );
}
