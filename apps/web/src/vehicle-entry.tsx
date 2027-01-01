import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useBlocker } from "@tanstack/react-router";
import { ArrowLeft, ClipboardCheck, FilePenLine, Plus, Truck } from "lucide-react";
import {
  actOnVehicleEntry,
  listVehicleEntries,
  readVehicleEntry,
  vehicleEntryOptions,
  type ActOnVehicleEntryBody,
  type ListVehicleEntries200,
  type ListVehicleEntriesParams,
  type ReadVehicleEntry200,
  type VehicleEntryOptions200,
} from "@ptw/api-client";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Message } from "@/components/message";
import {
  PermitInboxRow,
  PermitInboxSection,
  PermitReviewHistory,
  PermitStatusTag,
} from "@/components/permit-inbox";
import { permitStatus } from "./permit-status";
import { VehicleAreasPicker, VehicleCheckRow, VehicleWorkPicker } from "./vehicle-work-picker";

type Draft = NonNullable<ActOnVehicleEntryBody["draft"]>;
type Arrival = Draft["arrival"];
type Record = ReadVehicleEntry200;
type Action = ActOnVehicleEntryBody["action"];
type Queue = ListVehicleEntriesParams["queue"];
type Status = Record["status"];
const emptyArrival: Arrival = {
  registration: "",
  driver: "",
  licence: "",
  licenceUntil: "",
  registrationRecord: "",
  insurance: "",
  insuranceUntil: "",
  pollution: "",
  pollutionUntil: "",
  load: "",
  rating: "",
  notes: "",
  checks: { identity: false, documents: false, condition: false, lifting: false, capacity: false },
};
const blankDraft: Draft = {
  plantId: "",
  workIds: [],
  purpose: "",
  vehicleType: "",
  contractorId: "",
  securityId: "",
  arrival: emptyArrival,
};
const actionLabels = {
  verify: "Verify arriving vehicle",
  approve: "Review Vehicle Entry",
  admit: "Record admission",
} as const;
const queueLabel = (queue: Queue) =>
  queue === "my-requests" ? "My Requests" : queue === "my-work" ? "My Work" : "Register";
const queueHash = (queue: Queue) => (queue === "company-register" ? "register" : queue);

export function vehicleStatus(status: Status) {
  switch (status) {
    case "draft":
      return permitStatus("draft");
    case "security":
      return { ...permitStatus("area_owner"), label: "Awaiting Security" };
    case "safety":
      return permitStatus("safety");
    case "ready":
      return { ...permitStatus("approved"), label: "Ready for entry", icon: ClipboardCheck };
    case "admitted":
      return { ...permitStatus("approved"), label: "Admitted", icon: Truck };
    case "rejected":
      return permitStatus("rejected");
  }
}

function when(value: string, zone?: string) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: zone || undefined,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function PermitTypePicker({
  disabled,
  work,
  vehicle,
}: {
  disabled: boolean;
  work: () => void;
  vehicle: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button id="permit-create-draft" className="permit-new-request" disabled={disabled} />
        }
      >
        <Plus data-icon="inline-start" /> New Permit
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New Permit</DialogTitle>
          <DialogDescription>Choose the permit you need.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setOpen(false);
              work();
            }}
          >
            <FilePenLine data-icon="inline-start" /> Daily Work Permit
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setOpen(false);
              vehicle();
            }}
          >
            <Truck data-icon="inline-start" /> Vehicle Entry Permit
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function VehicleQueue({
  query,
  employeeId,
  verifiedAt,
  open,
  showEmpty,
}: {
  query: ListVehicleEntriesParams;
  employeeId: string;
  verifiedAt: number;
  open: (id: string) => void;
  showEmpty?: boolean;
}) {
  const [result, setResult] = useState<ListVehicleEntries200>();
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const { queue, q, plantId, areaId, contractor, status, from, through } = query;
  useEffect(() => {
    const controller = new AbortController();
    listVehicleEntries(
      { queue, q, plantId, areaId, contractor, status, from, through, page: String(page) },
      { signal: controller.signal },
    )
      .then((response) => {
        if (controller.signal.aborted) return;
        if (response.status === 200 && response.data.employeeId === employeeId) {
          setResult(response.data);
          setError("");
        } else {
          throw new Error(
            response.status === 200 ? "Your workspace access changed." : response.data.title,
          );
        }
      })
      .catch((failure: Error) => {
        if (!controller.signal.aborted) {
          setError(failure.message);
          setResult(undefined);
        }
      });
    return () => controller.abort();
  }, [
    queue,
    q,
    plantId,
    areaId,
    contractor,
    status,
    from,
    through,
    page,
    employeeId,
    retry,
    verifiedAt,
  ]);
  if (error)
    return (
      <div className="grid justify-items-start gap-2">
        <Message kind="error">{error}</Message>
        <Button size="sm" variant="outline" onClick={() => setRetry(retry + 1)}>
          Retry vehicle permits
        </Button>
      </div>
    );
  if (!result) return showEmpty ? <p role="status">Loading vehicle permits…</p> : null;
  if (!result.rows.length && !result.history.length && page === 1)
    return showEmpty ? <p role="status">No Vehicle Entry Permits match this view.</p> : null;
  const row = (entry: ListVehicleEntries200["rows"][number]) => (
    <li key={entry.id}>
      <PermitInboxRow
        title={entry.title}
        place={[entry.registration, entry.plant].filter(Boolean).join(" · ")}
        status={vehicleStatus(entry.status)}
        identity={entry.number}
        onClick={() => open(entry.id)}
      >
        <span className="permit-inbox-time">
          {entry.workCount} linked {entry.workCount === 1 ? "permit" : "permits"}
        </span>
        {entry.action && <span className="permit-inbox-next">{actionLabels[entry.action]}</span>}
        {entry.window && (
          <span className="permit-inbox-time">
            {when(entry.window.start, entry.zone)} – {when(entry.window.finish, entry.zone)}
          </span>
        )}
      </PermitInboxRow>
    </li>
  );
  return (
    <div className="permit-inbox">
      {!!result.rows.length && (
        <PermitInboxSection
          title={queue === "my-work" ? "Vehicle actions" : "Vehicle Entry Permits"}
        >
          {result.rows.map(row)}
        </PermitInboxSection>
      )}
      {!!result.history.length && (
        <PermitReviewHistory>
          <ul className="permit-inbox-list" aria-label="Vehicle review history">
            {result.history.map(row)}
          </ul>
        </PermitReviewHistory>
      )}
      {(page > 1 || result.hasMore) && (
        <nav aria-label="Vehicle permit pages" className="flex flex-wrap gap-2 py-2">
          <Button
            size="sm"
            variant="outline"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!result.hasMore}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}

function Control({
  label,
  value,
  onChange,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "date";
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        type={type}
        value={value}
        maxLength={200}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

function VehicleEditor({
  initial,
  busy,
  send,
}: {
  initial: Draft;
  busy: boolean;
  send: (action: "save" | "submit", draft: Draft) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [loaded, setLoaded] = useState<{ plantId: string; options: VehicleEntryOptions200 }>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const dirty = draft !== initial;
  useBlocker({
    shouldBlockFn: () => dirty && !busy && !window.confirm("Leave without saving changes?"),
    enableBeforeUnload: dirty && !busy,
  });
  useEffect(() => {
    const abort = new AbortController();
    vehicleEntryOptions(draft.plantId ? { plantId: draft.plantId } : undefined, {
      signal: abort.signal,
    })
      .then((response) => {
        if (abort.signal.aborted) return;
        if (response.status !== 200) throw new Error(response.data.title);
        setLoaded({ plantId: draft.plantId, options: response.data });
        setError("");
      })
      .catch((failure: Error) => {
        if (!abort.signal.aborted) setError(failure.message);
      });
    return () => abort.abort();
  }, [draft.plantId, retry]);
  const patch = (fields: Partial<Draft>) => setDraft((value) => ({ ...value, ...fields }));
  const options = loaded?.options;
  const plantOptions = loaded?.plantId === draft.plantId ? options : undefined;
  const works = plantOptions?.works ?? [];
  const selected = works.filter(({ id }) => draft.workIds.includes(id));
  const areas = options?.areas ?? [];
  const lockedAreas = new Set(selected.map(({ areaId }) => areaId));
  const areaIds = draft.areaIds ?? [...lockedAreas];
  const activeAreas = areas.filter(({ id }) => areaIds.includes(id));
  const areaUnavailable = !!options && activeAreas.length !== areaIds.length;
  const workUnavailable = !!plantOptions && selected.length !== draft.workIds.length;
  const eligible = works.filter(({ areaId }) => areaIds.includes(areaId));
  const changeAreas = (ids: string[]) => {
    const plantId = areas.find(({ id }) => id === ids[0])?.plantId ?? "";
    patch({
      areaIds: ids,
      plantId,
      ...(plantId !== draft.plantId && { workIds: [], securityId: "" }),
    });
  };
  const readyToSave =
    !!plantOptions && !!activeAreas.length && !areaUnavailable && !workUnavailable;
  const start = selected.map(({ start }) => start).sort()[0];
  const finish = selected
    .map(({ finish }) => finish)
    .sort()
    .at(-1);
  const zone = options?.plants.find(({ id }) => id === draft.plantId)?.zone ?? undefined;
  return (
    <div className="grid gap-4">
      {error && (
        <div>
          <Message kind="error">{error}</Message>
          <Button variant="outline" onClick={() => setRetry(retry + 1)}>
            Retry options
          </Button>
        </div>
      )}
      <FieldSet disabled={busy}>
        <FieldLegend>Link work permits</FieldLegend>
        <FieldGroup>
          <VehicleAreasPicker
            areas={areas}
            plants={options?.plants ?? []}
            selected={areaIds}
            locked={lockedAreas}
            disabled={busy || !options || (!!draft.workIds.length && !plantOptions)}
            change={changeAreas}
          />
          {areaUnavailable && (
            <Message kind="warning">
              An area is no longer available.{" "}
              <Button
                size="sm"
                variant="outline"
                onClick={() => changeAreas(activeAreas.map(({ id }) => id))}
              >
                Clear unavailable areas
              </Button>
            </Message>
          )}
          {!!activeAreas.length && (
            <>
              <VehicleWorkPicker
                works={eligible}
                selected={selected.map(({ id }) => id)}
                disabled={busy || !plantOptions}
                change={(workIds) => patch({ workIds })}
              />
              <div className="rounded-md bg-muted p-3" aria-live="polite">
                <strong>Entry window</strong>
                <p>
                  {start && finish
                    ? when(start, zone) + " – " + when(finish, zone)
                    : "Select work permits to calculate the window."}
                </p>
              </div>
            </>
          )}
          {workUnavailable && (
            <Message kind="warning">
              A selected permit is no longer available.{" "}
              <Button
                size="sm"
                variant="outline"
                onClick={() => patch({ workIds: selected.map(({ id }) => id) })}
              >
                Clear unavailable permits
              </Button>
            </Message>
          )}
        </FieldGroup>
      </FieldSet>
      <FieldSet disabled={busy}>
        <FieldLegend>Vehicle and visit details</FieldLegend>
        <FieldGroup>
          <Control
            label="Purpose of entry"
            value={draft.purpose}
            onChange={(purpose) => patch({ purpose })}
          />
          <Control
            label="Vehicle type or equipment"
            value={draft.vehicleType}
            onChange={(vehicleType) => patch({ vehicleType })}
          />
          <Field>
            <FieldLabel htmlFor="vehicle-contractor">Contractor or carrier</FieldLabel>
            <NativeSelect
              id="vehicle-contractor"
              value={draft.contractorId}
              onChange={(event) => patch({ contractorId: event.target.value })}
            >
              <NativeSelectOption value="">No contractor selected</NativeSelectOption>
              {plantOptions?.contractors.map((item) => (
                <NativeSelectOption key={item.id} value={item.id}>
                  {item.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Control
            label="Vehicle registration (if known)"
            value={draft.arrival.registration}
            onChange={(registration) => patch({ arrival: { ...draft.arrival, registration } })}
          />
          <Control
            label="Driver name (if known)"
            value={draft.arrival.driver}
            onChange={(driver) => patch({ arrival: { ...draft.arrival, driver } })}
          />
          <details>
            <summary className="cursor-pointer py-2 font-semibold">
              Document details (if known)
            </summary>
            <FieldGroup>
              {arrivalFields.slice(2).map(([key, label, type]) => (
                <Control
                  key={key}
                  label={label}
                  type={type}
                  value={draft.arrival[key]}
                  onChange={(entry) => patch({ arrival: { ...draft.arrival, [key]: entry } })}
                />
              ))}
            </FieldGroup>
          </details>
          <Field>
            <FieldLabel htmlFor="vehicle-security">Security officer</FieldLabel>
            <NativeSelect
              id="vehicle-security"
              value={draft.securityId}
              onChange={(event) => patch({ securityId: event.target.value })}
            >
              <NativeSelectOption value="">Choose a Security officer</NativeSelectOption>
              {plantOptions?.security.map((item) => (
                <NativeSelectOption key={item.id} value={item.id}>
                  {item.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>
              Security completes the arrival checks before Safety reviews the permit.
            </FieldDescription>
          </Field>
        </FieldGroup>
      </FieldSet>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={busy || !readyToSave}
          onClick={() => send("save", { ...draft, areaIds })}
        >
          Save draft
        </Button>
        <Button
          disabled={
            busy ||
            !readyToSave ||
            !selected.length ||
            !draft.purpose.trim() ||
            !draft.vehicleType.trim() ||
            !draft.securityId
          }
          onClick={() => send("submit", { ...draft, areaIds })}
        >
          Submit to Security
        </Button>
      </div>
    </div>
  );
}

const arrivalFields = [
  ["registration", "Vehicle registration"],
  ["driver", "Driver name"],
  ["licence", "Driving licence reference"],
  ["licenceUntil", "Driving licence valid until", "date"],
  ["registrationRecord", "Vehicle registration document"],
  ["insurance", "Insurance reference"],
  ["insuranceUntil", "Insurance valid until", "date"],
  ["pollution", "PUC reference (if applicable)"],
  ["pollutionUntil", "PUC valid until", "date"],
] as const;

function ArrivalForm({
  value,
  change,
  busy,
  liftingRequired,
}: {
  value: Arrival;
  change: (value: Arrival) => void;
  busy: boolean;
  liftingRequired: boolean;
}) {
  const checks = value.checks;
  const check = (key: keyof Arrival["checks"], label: string) => (
    <VehicleCheckRow
      label={label}
      checked={checks[key]}
      change={(checked) => change({ ...value, checks: { ...checks, [key]: checked } })}
    />
  );
  return (
    <FieldSet disabled={busy}>
      <FieldLegend>Arrival verification</FieldLegend>
      <FieldGroup>
        {arrivalFields.map(([key, label, type]) => (
          <Control
            key={key}
            label={label}
            type={type}
            value={value[key]}
            onChange={(entry) => change({ ...value, [key]: entry })}
          />
        ))}
        <FieldDescription>Starter checklist for the local preview.</FieldDescription>
        {check("identity", "Vehicle and driver match")}
        {check("documents", "Applicable documents verified")}
        {check("condition", "Vehicle condition verified")}
        {liftingRequired ? (
          <FieldDescription>Lifting or rigging is required by the linked work.</FieldDescription>
        ) : (
          check("lifting", "Lifting or rigging applies")
        )}
        {checks.lifting && (
          <>
            <Control
              label="Planned load (kg)"
              value={value.load}
              onChange={(load) => change({ ...value, load })}
            />
            <Control
              label="Documented equipment rating (kg)"
              value={value.rating}
              onChange={(rating) => change({ ...value, rating })}
            />
            {check("capacity", "Capacity check passed")}
          </>
        )}
        <Control
          label="Verification notes (optional)"
          value={value.notes}
          onChange={(notes) => change({ ...value, notes })}
        />
      </FieldGroup>
    </FieldSet>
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
  const [arrival, setArrival] = useState(() => {
    const input = record.content?.arrival ?? emptyArrival;
    return record.liftingRequired
      ? { ...input, checks: { ...input.checks, lifting: true } }
      : input;
  });
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const decisionLabels: Partial<{ [key in Action]: string }> = {
    verify: "Security verified",
    approve: "Safety approved",
    admit: "Entry recorded",
    reject: "Rejected",
  };
  return (
    <div className="grid gap-4">
      <section className="permit-detail-card grid gap-2" aria-label="Vehicle status">
        <div>
          <PermitStatusTag status={vehicleStatus(record.status)} />
        </div>
        {record.elapsed && record.status !== "admitted" && (
          <Message kind="warning">Entry window elapsed.</Message>
        )}
        {record.window && (
          <p>
            <strong>Entry window</strong>
            <br />
            {when(record.window.start, record.zone)} – {when(record.window.finish, record.zone)}
          </p>
        )}
        {record.plant && <p>{record.plant}</p>}
        {record.registration && <p>Vehicle · {record.registration}</p>}
        {record.contractor && <p>Contractor · {record.contractor}</p>}
        {record.status === "security" && record.security && <p>Assigned to {record.security}</p>}
        {record.status === "safety" && record.safety && <p>Assigned to {record.safety}</p>}
      </section>
      <section className="permit-detail-card grid gap-2" aria-label="Linked Daily Work Permits">
        <h2>Linked Daily Work Permits · {record.workCount}</h2>
        {record.works.map((work) => (
          <div key={work.id} className="grid gap-1 border-b pb-2 last:border-b-0">
            {work.canOpen ? (
              <Link
                to="/workspace"
                hash={queueHash(queue)}
                search={{ permit: work.id, revision: work.revision, fromVehicle: record.id }}
                className="font-semibold text-primary underline underline-offset-4"
              >
                {work.number} · {work.description}
              </Link>
            ) : (
              <strong>
                {work.number} · {work.description}
              </strong>
            )}
            <span>
              {work.area} · {permitStatus(work.status).label}
            </span>
            <span className="text-sm text-muted-foreground">
              {when(work.start, record.zone)} – {when(work.finish, record.zone)}
            </span>
          </div>
        ))}
      </section>
      {!!record.decisions.length && (
        <section className="permit-detail-card grid gap-2" aria-label="Vehicle decisions">
          <h2>Vehicle decisions</h2>
          {record.decisions.map((entry) => (
            <div key={entry.action}>
              <strong>{decisionLabels[entry.action]}</strong>
              <p>
                {entry.actorName} · {when(entry.at, record.zone)}
              </p>
              {entry.reason && <p>{entry.reason}</p>}
            </div>
          ))}
        </section>
      )}
      {record.action && (
        <section className="permit-detail-card grid gap-3" aria-label="Vehicle action">
          {record.action === "verify" && (
            <ArrivalForm
              value={arrival}
              change={setArrival}
              busy={busy}
              liftingRequired={record.liftingRequired}
            />
          )}
          {record.action === "approve" && (
            <div>
              <h2>Security verification</h2>
              <p>
                {arrival.driver} · {arrival.registration}
              </p>
              <p>Vehicle, driver and applicable documents verified.</p>
              <details>
                <summary className="cursor-pointer py-2 font-semibold">Verified documents</summary>
                <dl className="grid gap-1">
                  {arrivalFields
                    .slice(2)
                    .filter(([key]) => arrival[key])
                    .map(([key, label]) => (
                      <div key={key} className="flex flex-wrap gap-x-2">
                        <dt className="font-semibold">{label}</dt>
                        <dd>{arrival[key]}</dd>
                      </div>
                    ))}
                </dl>
              </details>
              {arrival.checks.lifting && (
                <p>
                  Capacity check passed · Planned load {arrival.load} kg · Rated {arrival.rating} kg
                </p>
              )}
              {arrival.notes && <p>{arrival.notes}</p>}
            </div>
          )}
          {record.action === "admit" && (
            <div>
              <h2>Confirm admission</h2>
              <p>
                {arrival.registration} · {arrival.driver}
              </p>
              <p>Confirm the vehicle and driver at the gate match the Security verification.</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              onClick={() => {
                if (record.action === "verify") send("verify", { arrival });
                if (record.action === "approve") send("approve");
                if (record.action === "admit") send("admit");
              }}
            >
              {record.action === "verify"
                ? "Verify and send to Safety"
                : record.action === "approve"
                  ? "Approve vehicle entry"
                  : "Record admission"}
            </Button>
            {record.action !== "admit" && (
              <Button variant="outline" disabled={busy} onClick={() => setRejecting(!rejecting)}>
                Reject vehicle entry
              </Button>
            )}
          </div>
          {rejecting && (
            <FieldGroup>
              <Control label="Reason for rejection" value={reason} onChange={setReason} />
              <Button
                variant="destructive"
                disabled={busy || !reason.trim()}
                onClick={() => send("reject", { reason })}
              >
                Confirm rejection
              </Button>
            </FieldGroup>
          )}
        </section>
      )}
    </div>
  );
}

export function VehicleEntryScreen({
  id,
  queue,
  employeeId,
  back,
  saved,
}: {
  id: string;
  queue: Queue;
  employeeId: string;
  back: () => void;
  saved: () => void;
}) {
  const createdId = useMemo(() => crypto.randomUUID(), []);
  const [record, setRecord] = useState<Record>();
  const [readError, setReadError] = useState("");
  const [writeError, setWriteError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ key: string; body: ActOnVehicleEntryBody }>(undefined);
  useEffect(() => {
    if (id === "new") return;
    const abort = new AbortController();
    readVehicleEntry(
      id,
      { scope: queue === "company-register" ? queue : undefined },
      { signal: abort.signal },
    )
      .then((response) => {
        if (abort.signal.aborted) return;
        if (response.status !== 200) throw new Error(response.data.title);
        if (response.data.employeeId !== employeeId)
          throw new Error("Your workspace access changed.");
        setRecord(response.data);
        setReadError("");
      })
      .catch((failure: Error) => {
        if (!abort.signal.aborted) {
          setRecord(undefined);
          setReadError(failure.message);
        }
      });
    return () => abort.abort();
  }, [id, queue, employeeId, retry]);

  async function send(action: Action, fields: Partial<ActOnVehicleEntryBody> = {}) {
    if (busy) return;
    const input = { version: record?.version ?? 0, action, ...fields };
    const key = JSON.stringify(input);
    const body =
      pending.current?.key === key
        ? pending.current.body
        : { ...input, operationId: crypto.randomUUID() };
    pending.current = { key, body };
    setBusy(true);
    setWriteError("");
    try {
      const response = await actOnVehicleEntry(id === "new" ? createdId : id, body);
      if (response.status !== 200) throw new Error(response.data.title);
      pending.current = undefined;
      if (action === "save" || action === "submit") {
        saved();
        return;
      }
      setNotice(
        action === "admit"
          ? "Vehicle admission recorded."
          : action === "approve"
            ? "Approved and sent to Security."
            : action === "verify"
              ? "Verified and sent to Safety."
              : "Vehicle entry rejected.",
      );
      setRetry((value) => value + 1);
    } catch (failure) {
      setWriteError(
        failure instanceof Error ? failure.message : "Could not save the vehicle permit",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="dw permit-detail">
      <header className="permit-detail-heading">
        <Button variant="ghost" className="permit-detail-back" onClick={back} disabled={busy}>
          <ArrowLeft data-icon="inline-start" />
          {queueLabel(queue)}
        </Button>
        {record && <p>{record.number}</p>}
        <h1>Vehicle Entry Permit</h1>
        {record && record.status !== "draft" && <p>{record.title}</p>}
      </header>
      {readError && (
        <div>
          <Message kind="error">{readError}</Message>
          <Button variant="outline" onClick={() => setRetry(retry + 1)}>
            Retry
          </Button>
        </div>
      )}
      {writeError && <Message kind="error">{writeError}</Message>}
      {notice && <Message kind="success">{notice}</Message>}
      {(id === "new" || (record?.status === "draft" && record.content)) && (
        <VehicleEditor
          initial={record?.content ?? blankDraft}
          busy={busy}
          send={(action, draft) => void send(action, { draft })}
        />
      )}
      {record && record.status !== "draft" && (
        <VehicleReview
          key={record.version}
          record={record}
          queue={queue}
          busy={busy}
          send={(action, patch) => void send(action, patch)}
        />
      )}
      {id !== "new" && !record && !readError && <p role="status">Loading Vehicle Entry Permit…</p>}
    </main>
  );
}

export function VehicleWorkStatus({
  vehicle,
  queue,
  work,
}: {
  vehicle: NonNullable<import("@ptw/api-client").ReadDailyPermit200["vehicle"]> | undefined;
  queue: Queue;
  work: { id: string; revision: number };
}) {
  return (
    <section className="permit-detail-card grid gap-2" aria-label="Vehicle entry">
      <h2>Vehicle entry</h2>
      {vehicle ? (
        <>
          <div>
            <PermitStatusTag status={vehicleStatus(vehicle.status)} />
          </div>
          <Link
            to="/workspace"
            hash={queueHash(queue)}
            search={{ vehicle: vehicle.id, permit: work.id, revision: work.revision }}
            className={buttonVariants({ variant: "outline", className: "justify-self-start" })}
          >
            <Truck data-icon="inline-start" /> Open {vehicle.number}
          </Link>
        </>
      ) : (
        <p>Vehicle permit needed</p>
      )}
    </section>
  );
}
