import { useRefreshSetup } from "./setup-status";
import { StepActions, SaveStep, type StepProps } from "./onboarding-navigation";
import { readContractors, saveContractor, type SaveContractorBody } from "@ptw/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Message } from "@/components/message";

type Contractor = SaveContractorBody;
const key = ["company", "contractors"] as const;
const referenceTypes = {
  "vendor-code": "Vendor code",
  gstin: "GSTIN",
  "registration-number": "Registration number",
  other: "Other",
} satisfies Record<NonNullable<Contractor["referenceType"]>, string>;

function newContractor(): Contractor {
  return {
    id: crypto.randomUUID(),
    revision: 0,
    name: "",
    referenceType: null,
    referenceNumber: null,
    contactName: "",
    contactEmail: "",
    contactPhone: "",
    active: true,
  };
}

async function loadContractors({ signal }: { signal: AbortSignal }) {
  const response = await readContractors({ signal });
  if (response.status !== 200) throw new Error(response.data.title);
  return response.data.contractors;
}

export function Contractors({ reachable }: StepProps) {
  const client = useQueryClient();
  const refreshSetup = useRefreshSetup();
  const directory = useQuery({ queryKey: key, queryFn: loadContractors });
  const [baseline, setBaseline] = useState(newContractor);
  const [draft, setDraft] = useState(baseline);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  useEffect(() => heading.current?.focus(), []);

  const locked = busy || !reachable;
  const dirty = Object.keys(draft).some(
    (key) => draft[key as keyof Contractor] !== baseline[key as keyof Contractor],
  );
  const term = search.trim().toLowerCase();
  const records =
    directory.data?.filter((record) =>
      [record.name, record.referenceNumber, record.contactName].some((value) =>
        value?.toLowerCase().includes(term),
      ),
    ) ?? [];
  const validReference = Boolean(draft.referenceType) === Boolean(draft.referenceNumber?.trim());

  function mayLeave() {
    return !dirty || window.confirm("Discard unsaved contractor changes?");
  }

  function open(record: Contractor) {
    if (!mayLeave()) return;
    setBaseline(record);
    setDraft(record);
    setConflict(false);
    setError("");
    setNotice("");
    requestAnimationFrame(() => nameInput.current?.focus());
  }

  function patch(values: Partial<Contractor>) {
    setDraft((current) => ({ ...current, ...values }));
    setError("");
    setNotice("");
  }

  async function reloadRecord() {
    setBusy(true);
    try {
      const latest = await client.fetchQuery({ queryKey: key, queryFn: loadContractors });
      const record = latest.find((item) => item.id === draft.id);
      if (!record) {
        setError("The saved contractor could not be found. Choose another contractor.");
        return;
      }
      setBaseline(record);
      setDraft(record);
      setConflict(false);
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not reload the contractor.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (locked || conflict || !dirty || !draft.name.trim() || !validReference) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await client.cancelQueries({ queryKey: key });
      const result = await saveContractor(draft);
      if (result.status !== 200) {
        setError(result.data.title);
        setConflict(result.status === 409 && result.data.code === "CONTRACTOR_CHANGED");
        if (result.status === 401 || result.status === 403) void refreshSetup();
        return;
      }
      const saved = result.data;
      client.setQueryData<Contractor[]>(key, (rows) =>
        [...(rows ?? []).filter((record) => record.id !== saved.id), saved].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      );
      setBaseline(saved);
      setDraft(saved);
      setNotice(saved.name + " saved.");
      void client.invalidateQueries({ queryKey: key });
    } catch {
      setError("Save unconfirmed. Retry with the same details to check the result.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="setup-content">
        <section className="setup-task org-task">
          <h1 ref={heading} tabIndex={-1}>
            Contractors
          </h1>
          <p className="setup-intro">
            Add companies employees can select on permits. You can leave this directory empty.
          </p>
          {!directory.data &&
            (directory.error ? (
              <div className="grid gap-3">
                <Message kind="error">{directory.error.message}</Message>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => void directory.refetch()}>
                    Retry
                  </Button>
                </div>
              </div>
            ) : (
              <p role="status">Loading contractors…</p>
            ))}
          {directory.data && (
            <form
              id="step-editor"
              className="grid gap-5"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <fieldset className="grid gap-4" disabled={locked || conflict}>
                <legend className="mb-3 font-semibold">
                  {draft.revision ? "Edit contractor" : "New contractor"}
                </legend>
                <label className="grid gap-2">
                  <strong>Contractor name</strong>
                  <Input
                    ref={nameInput}
                    required
                    maxLength={160}
                    placeholder="e.g. Apex Plant Services"
                    value={draft.name}
                    onChange={(event) => patch({ name: event.target.value })}
                  />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-2 content-start">
                    <span>
                      Reference type <small>(optional)</small>
                    </span>
                    <NativeSelect
                      value={draft.referenceType ?? ""}
                      onChange={(event) => {
                        const referenceType = (event.target.value ||
                          null) as Contractor["referenceType"];
                        patch(
                          referenceType
                            ? { referenceType }
                            : { referenceType, referenceNumber: null },
                        );
                      }}
                    >
                      <option value="">None</option>
                      {Object.entries(referenceTypes).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                  <label className="grid gap-2 content-start">
                    <span>Reference number</span>
                    <Input
                      required={Boolean(draft.referenceType)}
                      disabled={!draft.referenceType}
                      maxLength={100}
                      value={draft.referenceNumber ?? ""}
                      onChange={(event) => patch({ referenceNumber: event.target.value || null })}
                    />
                  </label>
                </div>
                <section
                  className="grid gap-3 border-t border-border pt-4"
                  aria-label="Contact details"
                >
                  <h2 className="font-semibold">
                    Contact details <small className="font-normal">(optional)</small>
                  </h2>
                  <label className="grid gap-2">
                    Contact person
                    <Input
                      maxLength={120}
                      value={draft.contactName}
                      onChange={(event) => patch({ contactName: event.target.value })}
                    />
                  </label>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="grid gap-2">
                      Contact email
                      <Input
                        type="email"
                        maxLength={254}
                        value={draft.contactEmail}
                        onChange={(event) => patch({ contactEmail: event.target.value })}
                      />
                    </label>
                    <label className="grid gap-2">
                      Contact phone
                      <Input
                        type="tel"
                        maxLength={50}
                        value={draft.contactPhone}
                        onChange={(event) => patch({ contactPhone: event.target.value })}
                      />
                    </label>
                  </div>
                </section>
                <div className="grid gap-2 border-t border-border pt-4">
                  <label className="font-semibold" htmlFor="contractor-status">
                    Status
                  </label>
                  <NativeSelect
                    id="contractor-status"
                    className="max-w-56"
                    aria-describedby="contractor-status-help"
                    value={draft.active ? "active" : "inactive"}
                    onChange={(event) => patch({ active: event.target.value === "active" })}
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </NativeSelect>
                  <p className="text-sm text-muted-foreground" id="contractor-status-help">
                    {draft.active
                      ? "Available for new permit selections."
                      : "Kept in the directory and hidden from new permit selections."}
                  </p>
                </div>
              </fieldset>
            </form>
          )}
        </section>
      </div>
      {directory.data && (
        <aside className="onboarding-context org-panel" aria-label="Contractor directory">
          <div className="grid gap-4">
            <h2>Contractor directory</h2>
            <Button
              variant="outline"
              className="justify-self-start gap-2"
              disabled={locked}
              onClick={() => open(newContractor())}
            >
              <Plus /> Add contractor
            </Button>
            {directory.data.length > 0 && (
              <Input
                type="search"
                aria-label="Search contractors"
                placeholder="Search contractors"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            )}
            {!records.length && (
              <p className="text-sm text-muted-foreground">
                {directory.data.length ? "No matching contractors." : "No contractors added yet."}
              </p>
            )}
            <ul className="grid gap-1" aria-label="Saved contractors">
              {records.map((record) => (
                <li key={record.id}>
                  <button
                    type="button"
                    className="role-list-button"
                    aria-pressed={draft.id === record.id}
                    disabled={busy}
                    onClick={() => open(record)}
                  >
                    <strong>{record.name}</strong>
                    {record.referenceType && (
                      <span className="text-sm text-muted-foreground">
                        {referenceTypes[record.referenceType]} · {record.referenceNumber}
                      </span>
                    )}
                    <span className="text-sm text-muted-foreground">
                      {record.active ? "Active" : "Inactive"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      )}
      <StepActions
        notice={notice}
        error={error}
        busy={busy}
        dirty={dirty}
        canContinue={reachable && Boolean(directory.data)}
      >
        {directory.data &&
          (conflict ? (
            <Button variant="outline" disabled={locked} onClick={() => void reloadRecord()}>
              Reload saved contractor
            </Button>
          ) : (
            <SaveStep
              busy={busy}
              disabled={locked || !dirty || !draft.name.trim() || !validReference}
            >
              Save contractor
            </SaveStep>
          ))}
      </StepActions>
    </>
  );
}
