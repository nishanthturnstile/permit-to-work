import { useBlocker, useLocation, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Plus } from "lucide-react";
import {
  createDraftContractor,
  listDailyDrafts,
  readDailyDraft,
  saveDailyDraft,
  submitDailyPermit,
  type ListDailyDrafts200 as Directory,
  type ReadSetup200EmployeeWorkspace as WorkspaceAccess,
  type ReadDailyDraft200,
  type SaveDailyDraftBody as Draft,
} from "@ptw/api-client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { PermitTypePicker } from "./vehicle-entry";
import { Message } from "@/components/message";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { WorksiteCamera } from "./worksite-camera";
import { dailySafety, SafetyEditor, SafetyReview } from "./daily-safety";
import { DailyReview, type MissingField } from "./daily-review";
import { DailyPermitRecords } from "./daily-permit-records";
import { RequiredLabel } from "./daily-required-label";
import "./daily-permit.css";

type Area = Directory["areas"][number];
type Content = Draft["content"];
type Write = { draft: Draft; submissionId?: string };
type OpenDraft = { draft: Draft; origin?: { id: string; top: number } } & Pick<
  ReadDailyDraft200,
  "sampleChecksReplaced" | "unitNeedsSelection"
>;
const clearSiteEvidence: Partial<Content> = {
  photo: "",
  photos: [],
  answers: [],
  workingHeightM: undefined,
  evidenceSite: undefined,
  ppeConfirmation: undefined,
};
const steps = ["People and location", "Job and crew", "Activities and safety", "Review draft"];
const locationName = (area: Area) => area.plant + " / " + area.name;
function plantTime(now: string, zone: string) {
  const local = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(new Date(now))
    .replace(" ", "T");
  const today = local.slice(0, 10);
  const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
  const start = new Date(Math.ceil(Date.parse(local + "Z") / 1800000) * 1800000)
    .toISOString()
    .slice(0, 16);
  return { local, days: [today, tomorrow], start, finish: suggestFinish(start, [today, tomorrow]) };
}
function suggestFinish(start: string, days: string[]) {
  return days.flatMap((day) => [day + "T06:00", day + "T18:00"]).find((time) => time > start) ?? "";
}
function ppeFor(catalog: Directory["safetyCatalog"], content: Content) {
  const ids = new Set([
    ...catalog.base.ppe,
    ...catalog.activities
      .filter((activity) => content.activities.includes(activity.id))
      .flatMap((activity) => activity.ppe),
    ...(content.optionalPpe ?? []),
  ]);
  return {
    ids: [...ids].sort(),
    other: (content.otherPpe ?? "").trim(),
    crew: content.workers.map((worker) => worker.name.trim()).filter(Boolean),
  };
}
function confirmsPpe(content: Content) {
  return content.answers.some((answer) => answer.id === "gen_ppe_issued" && answer.value === "Yes");
}
function worker(name = "") {
  return { id: crypto.randomUUID(), name, insurer: "", policy: "", expiry: "" };
}
function blank(directory: Directory, now: string): Draft {
  const area = directory.areas.length === 1 ? directory.areas[0] : undefined;
  const time = area && plantTime(now, area.zone);
  return {
    id: crypto.randomUUID(),
    revision: 0,
    areaId: area?.id ?? "",
    requesterId: directory.requesterId,
    content: {
      employeeId: "",
      contractorId: "",
      spot: "",
      unitId: "",
      photo: "",
      description: "",
      tools: "",
      asset: "",
      risk: "",
      workers: [worker()],
      activities: [],
      answers: [],
      catalog: directory.safetyCatalog.version,
      step: 0,
      start: time?.start ?? "",
      finish: time?.finish ?? "",
      finishOverridden: false,
    },
  };
}

export function DailyPermitWorkspace({
  queue,
  frame,
  empty,
  reachable,
  access,
  verifiedAt,
}: {
  queue: "my-requests" | "my-work" | "register";
  frame: (action: ReactNode, body: ReactNode) => ReactNode;
  empty: ReactNode;
  reachable: boolean;
  access: WorkspaceAccess;
  verifiedAt: number;
}) {
  const requests = queue === "my-requests";
  const needsDirectory = requests || access.canCreate;
  const navigate = useNavigate({ from: "/workspace" });
  const search = useLocation().search;
  const draftRead = useRef<AbortController>(null);
  const [loadedAt, setLoadedAt] = useState(Date.now);
  const [directory, setDirectory] = useState<Directory>();
  const [openDraft, setOpenDraft] = useState<OpenDraft>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [previousQueue, setPreviousQueue] = useState(queue);
  if (previousQueue !== queue) {
    setPreviousQueue(queue);
    setOpenDraft(undefined);
    setLoading(false);
    setSaved("");
  }
  useEffect(() => () => draftRead.current?.abort(), [queue]);
  useEffect(() => {
    if (!reachable || !needsDirectory) return;
    let cancelled = false;
    listDailyDrafts()
      .then((response) => {
        if (cancelled) return;
        if (response.status === 200 && response.data.requesterId === access.employeeId) {
          const directory = response.data;
          setLoadedAt(Date.now());
          setDirectory(directory);
          setOpenDraft((open) =>
            open?.draft.areaId && !directory.areas.some((area) => area.id === open.draft.areaId)
              ? undefined
              : open,
          );
          setError("");
        } else if (response.status === 200 || response.status === 401 || response.status === 403) {
          setDirectory(undefined);
          setOpenDraft(undefined);
          setError("Your workspace access changed. Check your connection and try again.");
        } else setError(response.data.title);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load your drafts.");
      });
    return () => {
      cancelled = true;
    };
  }, [access.employeeId, needsDirectory, refresh, reachable, verifiedAt]);
  const openAreaLost =
    openDraft?.draft.areaId && !access.draftAreaIds.includes(openDraft.draft.areaId);
  const open = useCallback(
    async (id: string, source?: HTMLButtonElement) => {
      const position = source ? { id: source.id, top: window.scrollY } : undefined;
      draftRead.current?.abort();
      const controller = new AbortController();
      draftRead.current = controller;
      setLoading(true);
      setError("");
      try {
        const response = await readDailyDraft(id, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 200 && response.data.requesterId === access.employeeId) {
          const { sampleChecksReplaced, unitNeedsSelection, ...draft } = response.data;
          setOpenDraft({ draft, origin: position, sampleChecksReplaced, unitNeedsSelection });
        } else if (response.status === 200 || response.status === 403) {
          setRefresh((value) => value + 1);
        } else setError(response.data.title);
      } catch {
        if (!controller.signal.aborted) setError("Could not reopen the draft. Try again.");
      } finally {
        if (draftRead.current === controller) {
          draftRead.current = null;
          if (!controller.signal.aborted) setLoading(false);
        }
      }
    },
    [access.employeeId],
  );
  const scopedAreas =
    directory?.areas.filter((area) => access.draftAreaIds.includes(area.id)) ?? [];
  const scopedDrafts =
    directory?.drafts.filter((draft) => scopedAreas.some((area) => area.id === draft.areaId)) ?? [];
  const unavailableDrafts = directory
    ? directory.unavailableDrafts + directory.drafts.length - scopedDrafts.length
    : 0;
  const editor =
    directory && openDraft && !openAreaLost ? (
      <Editor
        returnLabel={requests ? "My Requests" : queue === "my-work" ? "My Work" : "Register"}
        directory={{ ...directory, areas: scopedAreas }}
        directoryLoadedAt={loadedAt}
        vehicleEntry={access.vehicleEntry}
        initial={openDraft.draft}
        sampleChecksReplaced={openDraft.sampleChecksReplaced}
        unitNeedsSelection={openDraft.unitNeedsSelection}
        onContractorCreated={(contractor) =>
          setDirectory(
            (current) =>
              current && {
                ...current,
                contractors: [
                  ...current.contractors.filter(({ id }) => id !== contractor.id),
                  contractor,
                ].sort((a, b) => a.name.localeCompare(b.name)),
              },
          )
        }
        connectionFallback={reachable ? undefined : frame(null, null)}
        close={(success) => {
          setSaved(success);
          setOpenDraft(undefined);
          setDirectory(undefined);
          setRefresh((n) => n + 1);
        }}
      />
    ) : undefined;
  const beginWork = () => {
    if (!directory) return;
    const now = new Date(Date.parse(directory.now) + Date.now() - loadedAt).toISOString();
    setOpenDraft({
      draft: blank({ ...directory, areas: scopedAreas }, now),
      origin: { id: "permit-create-draft", top: window.scrollY },
      sampleChecksReplaced: false,
      unitNeedsSelection: false,
    });
  };
  const createAction = !access.canCreate ? null : access.vehicleEntry ? (
    <PermitTypePicker
      disabled={!directory || !scopedAreas.length || loading}
      work={beginWork}
      vehicle={() => void navigate({ search: { ...search, vehicle: "new" }, hash: queue })}
    />
  ) : (
    <Button
      className="permit-new-request"
      id="permit-create-draft"
      disabled={!directory || !scopedAreas.length || loading}
      onClick={beginWork}
    >
      <Plus data-icon="inline-start" />
      New Permit
    </Button>
  );
  return (
    <DailyPermitRecords
      key={queue}
      queue={queue}
      canReview={access.canReview}
      vehicleEntry={access.vehicleEntry}
      employeeId={access.employeeId}
      reachable={reachable}
      verifiedAt={verifiedAt}
      frame={frame}
      headingAction={createAction}
      editor={editor}
      editorOrigin={openDraft?.origin}
      openDraft={
        requests && directory && !loading ? (id, source) => void open(id, source) : undefined
      }
      empty={!requests || (directory && scopedAreas.length > 0) ? empty : undefined}
      intro={
        <>
          {needsDirectory && error && (
            <>
              <Message kind="error">{error}</Message>
              <Button variant="outline" onClick={() => setRefresh((n) => n + 1)}>
                Retry
              </Button>
            </>
          )}
          {saved && <Message kind="success">{saved}</Message>}
          {requests && unavailableDrafts > 0 && (
            <Message kind="warning">
              {unavailableDrafts} {unavailableDrafts === 1 ? "draft needs" : "drafts need"} an
              active assignment to the original work area. Ask your administrator to restore access.
            </Message>
          )}
          {directory && !scopedAreas.length && (
            <Message kind="info">No areas assigned for permit creation.</Message>
          )}
          {requests && !directory && !error && <p role="status">Loading drafts…</p>}
        </>
      }
    />
  );
}

function EmployeeLookup({
  employees,
  employeeId,
  adHocName,
  disabled,
  onChange,
}: {
  employees: Directory["employees"];
  employeeId: string;
  adHocName: string;
  disabled: boolean;
  onChange: (employeeId: string, adHocName?: string) => void;
}) {
  const employee = employees.find((entry) => entry.id === employeeId);
  const [addingName, setAddingName] = useState(Boolean(adHocName));
  if (addingName)
    return (
      <div className="dw-employee-lookup">
        <label htmlFor="dw-employee">
          <RequiredLabel>Assigned person’s name</RequiredLabel>
        </label>
        <input
          id="dw-employee"
          required
          disabled={disabled}
          maxLength={200}
          value={adHocName}
          onChange={(event) => onChange("", event.target.value)}
        />
        <p className="dw-caption">This name is saved with this permit.</p>
        {!disabled && (
          <Button
            variant="ghost"
            className="justify-self-start"
            onClick={() => {
              onChange("");
              setAddingName(false);
            }}
          >
            Search employee directory
          </Button>
        )}
      </div>
    );
  return (
    <div className="dw-employee-lookup">
      <label htmlFor="dw-employee">
        <RequiredLabel>Employee assigned to the work</RequiredLabel>
      </label>
      <Combobox
        items={employees}
        value={employee ?? null}
        disabled={disabled}
        itemToStringLabel={(entry) => entry.name}
        itemToStringValue={(entry) => entry.id}
        filter={(entry, query) =>
          `${entry.name} ${entry.unit} ${entry.email}`
            .toLowerCase()
            .includes(query.trim().toLowerCase())
        }
        onValueChange={(entry) => onChange(entry?.id ?? "")}
      >
        <ComboboxInput
          id="dw-employee"
          aria-required="true"
          placeholder="Search by name, email or unit"
          showClear
        />
        <ComboboxContent>
          <ComboboxEmpty>No matching employees</ComboboxEmpty>
          <ComboboxList>
            {(entry: Directory["employees"][number]) => (
              <ComboboxItem value={entry} key={entry.id}>
                <span className="grid min-w-0 wrap-anywhere">
                  <span>{entry.name}</span>
                  {entry.unit && <small className="font-medium">{entry.unit}</small>}
                  <small className="text-muted-foreground">{entry.email}</small>
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {!disabled && (
        <Button
          variant="ghost"
          className="justify-self-start"
          onClick={() => {
            onChange("");
            setAddingName(true);
          }}
        >
          Add a name for this permit
        </Button>
      )}
    </div>
  );
}

function ContractorLookup({
  contractors,
  contractorId,
  areaId,
  disabled,
  onChange,
  onCreated,
}: {
  contractors: Directory["contractors"];
  contractorId: string;
  areaId: string;
  disabled: boolean;
  onChange: (id: string) => void;
  onCreated: (contractor: Directory["contractors"][number]) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [vendorCode, setVendorCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function create() {
    setBusy(true);
    setError("");
    try {
      const result = await createDraftContractor({ areaId, name, vendorCode });
      if (result.status === 200) {
        onCreated(result.data);
        setAdding(false);
        setName("");
        setVendorCode("");
        return;
      }
      setError(result.data.title);
    } catch {
      setError("Could not save the contractor. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="dw-employee-lookup">
      <label htmlFor="dw-contractor">Contractor (optional)</label>
      <Combobox
        items={contractors}
        value={contractors.find(({ id }) => id === contractorId) ?? null}
        itemToStringLabel={(entry) => entry.name}
        itemToStringValue={(entry) => entry.id}
        disabled={disabled || busy}
        onValueChange={(entry) => onChange(entry?.id ?? "")}
      >
        <ComboboxInput id="dw-contractor" placeholder="Search by name or vendor code" showClear />
        <ComboboxContent>
          <ComboboxEmpty>No matching contractors</ComboboxEmpty>
          <ComboboxList>
            {(entry: Directory["contractors"][number]) => (
              <ComboboxItem key={entry.id} value={entry}>
                {entry.name}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {!disabled &&
        areaId &&
        (adding ? (
          <fieldset disabled={busy} className="grid min-w-0 gap-2">
            <legend className="font-semibold">New contractor</legend>
            <label>
              Contractor name
              <input
                value={name}
                maxLength={160}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label>
              Vendor code (optional)
              <input
                value={vendorCode}
                maxLength={100}
                onChange={(event) => setVendorCode(event.target.value)}
              />
            </label>
            {error && <Message kind="error">{error}</Message>}
            <div className="dw-row flex-wrap">
              <Button
                disabled={!name.trim()}
                pending={busy}
                busyLabel="Saving contractor…"
                onClick={() => void create()}
              >
                Save contractor
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setAdding(false);
                  setError("");
                }}
              >
                Cancel
              </Button>
            </div>
          </fieldset>
        ) : (
          <Button variant="ghost" className="justify-self-start" onClick={() => setAdding(true)}>
            Add contractor
          </Button>
        ))}
    </div>
  );
}

// A mobile keyboard can resize the visual viewport without resizing the page.
function keepFieldVisible() {
  const field = document.activeElement;
  if (!(field instanceof HTMLElement) || !field.matches(".dw-fields :is(input, select, textarea)"))
    return;
  const viewport = window.visualViewport;
  if (viewport && viewport.scale !== 1) return;
  const bounds = field.getBoundingClientRect();
  const top = viewport?.offsetTop ?? 0;
  const nav = document.querySelector(".dw nav")?.getBoundingClientRect();
  const footer = document.querySelector(".dw footer")?.getBoundingClientRect();
  const start = Math.max(top, nav && nav.width > window.innerWidth / 2 ? nav.bottom : 0) + 8;
  const end = Math.min(top + (viewport?.height ?? window.innerHeight), footer?.top ?? Infinity) - 8;
  if (bounds.bottom > end || bounds.top < start) {
    window.scrollBy(0, bounds.top - start - Math.max(0, (end - start - bounds.height) / 2));
  }
}

function Editor({
  returnLabel,
  directory,
  directoryLoadedAt,
  initial,
  sampleChecksReplaced,
  unitNeedsSelection,
  onContractorCreated,
  close,
  connectionFallback,
  vehicleEntry,
}: {
  returnLabel: string;
  directory: Directory;
  directoryLoadedAt: number;
  initial: Draft;
  sampleChecksReplaced: boolean;
  unitNeedsSelection: boolean;
  onContractorCreated: (contractor: Directory["contractors"][number]) => void;
  close: (message: string) => void;
  connectionFallback?: ReactNode;
  vehicleEntry?: boolean;
}) {
  const [draft, setDraft] = useState(initial);
  const [viewStep, setViewStep] = useState<number>();
  const [busy, setBusy] = useState<"save" | "submit">();
  const [pendingWrite, setPendingWrite] = useState<Write>();
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [validationStep, setValidationStep] = useState<number>();
  const [targetId, setTargetId] = useState<string>();
  const [returnSection, setReturnSection] = useState<string>();
  const [ppeChanged, setPpeChanged] = useState(false);
  const [unitMoved, setUnitMoved] = useState(unitNeedsSelection);
  const [clock, setClock] = useState(Date.now);
  const elapsed = Math.max(0, clock - directoryLoadedAt);
  const current = new Date(Date.parse(directory.now) + elapsed).toISOString();
  const { content: c, areaId } = draft;
  const area = directory.areas.find((a) => a.id === areaId);
  const time = plantTime(current, area?.zone ?? "UTC");
  const employee = directory.employees.find((item) => item.id === c.employeeId);
  const contractor = directory.contractors.find((item) => item.id === c.contractorId);
  const unit = area?.units.find((item) => item.id === c.unitId);
  const readOnly = draft.revision > 0 && !!area && !area.editable;
  const step = readOnly ? (viewStep ?? c.step) : c.step;
  const locked = busy || !!pendingWrite || readOnly;
  const manualFinish =
    c.finishOverridden ??
    (!!initial.content.finish &&
      initial.content.finish !==
        suggestFinish(initial.content.start, [initial.content.finish.slice(0, 10)]));
  const catalog = directory.safetyCatalog;
  const safety = dailySafety(catalog, c);
  const validWindow =
    [c.start, c.finish].every(
      (value) => value.length === 16 && time.days.includes(value.slice(0, 10)),
    ) &&
    c.finish > c.start &&
    c.finish > time.local;
  const photos = [...(c.photo ? [c.photo] : []), ...(c.photos ?? [])];
  const missing: MissingField[] = [];
  if (!employee && !c.adHocEmployeeName?.trim())
    missing.push({ step: 0, label: "Assigned person", target: "dw-employee" });
  if (c.contractorId && !contractor)
    missing.push({
      step: 0,
      label: "Choose an available contractor or clear the selection",
      target: "dw-contractor",
    });
  if (!area) missing.push({ step: 0, label: "Area", target: "dw-area" });
  if (!unit) missing.push({ step: 0, label: "Work unit", target: "dw-unit" });
  if (!photos.length) missing.push({ step: 0, label: "Worksite photo", target: "dw-camera-title" });
  if (!c.description.trim())
    missing.push({ step: 1, label: "Work description", target: "dw-description" });
  if (!validWindow)
    missing.push({ step: 1, label: "Valid start and finish date and time", target: "dw-window" });
  if (!c.workers.some((worker) => worker.name.trim()))
    missing.push({ step: 1, label: "At least one worker", target: "dw-first-worker" });
  const unnamedWorker = c.workers.find(
    (worker) => !worker.name.trim() && (worker.insurer || worker.policy || worker.expiry),
  );
  if (unnamedWorker)
    missing.push({
      step: 1,
      label: "Add a name for the worker with insurance details",
      target: c.workers[0] === unnamedWorker ? "dw-first-worker" : "dw-worker-" + unnamedWorker.id,
    });
  const missingOnStep =
    validationStep === step
      ? missing.filter((field) => field.step === step).map((field) => field.label)
      : [];
  const complete = !missing.length && !safety.issues.length && !safety.heightIssue;
  const ownerReady = !!area?.ownerCovered && area.ownerId !== c.employeeId;
  const safetyReady = !!area?.safetyId && area.safetyId !== c.employeeId;
  const showSubmit =
    step === 3 && complete && !readOnly && directory.submissionEnabled && !!area?.canSubmit;
  function patch(change: Partial<Content>) {
    const content = { ...c, ...change };
    if (
      change.unitId !== undefined ||
      change.spot !== undefined ||
      change.answers?.some((answer) => answer.id === "gen_ppe_issued")
    )
      setPpeChanged(false);
    if (confirmsPpe(content)) {
      const current = ppeFor(catalog, content);
      if (!confirmsPpe(c)) content.ppeConfirmation = current;
      else if (JSON.stringify(current) !== JSON.stringify(c.ppeConfirmation)) {
        setPpeChanged(true);
        content.answers = content.answers.filter((answer) => answer.id !== "gen_ppe_issued");
        delete content.ppeConfirmation;
      }
    } else delete content.ppeConfirmation;
    if (
      areaId &&
      (content.photo ||
        content.photos?.length ||
        content.answers.length ||
        content.workingHeightM !== undefined)
    ) {
      content.evidenceSite = {
        areaId,
        unitId: content.unitId,
        spot: content.spot.trim(),
      };
    } else delete content.evidenceSite;
    setDraft({ ...draft, content });
  }
  const siteEvidence = !!photos.length || c.answers.length > 0 || c.workingHeightM !== undefined;
  function goTo(index: number) {
    const first = missing.find((field) => field.step < index);
    setError("");
    if (!readOnly && index > step && first) {
      setValidationStep(first.step);
      setTargetId(first.target);
      patch({ step: first.step });
      return;
    }
    setValidationStep(undefined);
    setTargetId(index === 3 && editing ? returnSection : undefined);
    setEditing(false);
    if (readOnly) setViewStep(index);
    else patch({ step: index });
  }
  const unitUnavailable = !!area && !!c.unitId && !unit;
  if (unitUnavailable) {
    setUnitMoved(true);
    setDraft((prev) => ({
      ...prev,
      content: { ...prev.content, ...clearSiteEvidence, unitId: "", spot: "" },
    }));
  }
  function confirmSiteChange(location: string) {
    return (
      !siteEvidence ||
      confirm(
        `Changing ${location} clears the site photo, safety answers and working height. Continue?`,
      )
    );
  }
  function chooseArea(id: string) {
    setPpeChanged(false);
    const next = directory.areas.find((a) => a.id === id);
    if (!next) return;
    if (!confirmSiteChange("area")) return;
    const schedule = plantTime(current, next.zone);
    setDraft({
      ...draft,
      areaId: id,
      content: {
        ...c,
        unitId: "",
        spot: "",
        ...clearSiteEvidence,
        start: schedule.start,
        finish: schedule.finish,
        finishOverridden: false,
      },
    });
    setError("");
  }
  useEffect(() => {
    function deferReload(event: Event) {
      event.preventDefault();
    }
    window.addEventListener("ptw:before-preview-reload", deferReload);
    window.visualViewport?.addEventListener("resize", keepFieldVisible);
    document.addEventListener("focusin", keepFieldVisible);
    const timer = setInterval(() => setClock(Date.now()), 30000);
    return () => {
      clearInterval(timer);
      window.visualViewport?.removeEventListener("resize", keepFieldVisible);
      document.removeEventListener("focusin", keepFieldVisible);
      window.removeEventListener("ptw:before-preview-reload", deferReload);
    };
  }, []);
  const connectionInterrupted = connectionFallback !== undefined;
  useEffect(() => {
    if (connectionInterrupted) return;
    const target = targetId ? document.getElementById(targetId) : null;
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center" });
      return;
    }
    window.scrollTo(0, 0);
    document.getElementById("dw-title")?.focus({ preventScroll: true });
  }, [step, connectionInterrupted, targetId]);
  useBlocker({
    disabled: !busy && draft === initial,
    shouldBlockFn: () => !!busy || !window.confirm("Leave without saving this draft?"),
  });
  async function write(submit = false) {
    if (busy || (readOnly && !pendingWrite)) return;
    if (!pendingWrite && !area) {
      setError("Choose an area before saving.");
      patch({ step: 0 });
      return;
    }
    if (!pendingWrite && unitMoved && !unit) {
      setError("Choose the current work unit before saving this draft.");
      patch({ step: 0 });
      return;
    }
    const request = pendingWrite ?? {
      draft: { ...draft, content: { ...c, finishOverridden: manualFinish } },
      submissionId: submit ? crypto.randomUUID() : undefined,
    };
    const submissionId = request.submissionId;
    const unconfirmed = submissionId
      ? "Submission unconfirmed. Retry the same submission to check its status."
      : "Save unconfirmed. Retry to check the same save.";
    setBusy(submissionId ? "submit" : "save");
    setError("");
    try {
      const response = submissionId
        ? await submitDailyPermit({ submissionId, draft: request.draft })
        : await saveDailyDraft(request.draft);
      if (response.status === 200)
        close(submissionId ? "Permit submitted to the Area Owner." : "Draft saved");
      else if (response.status === 503) {
        setPendingWrite(request);
        setError(response.data.title + " " + unconfirmed);
      } else {
        setPendingWrite(undefined);
        setError(response.data.title);
      }
    } catch {
      setPendingWrite(request);
      setError(unconfirmed);
    } finally {
      setBusy(undefined);
    }
  }
  function select(
    label: string,
    value: string,
    choices: { id: string; name: string }[],
    change: (id: string) => void,
    {
      id,
      placeholder = "Choose…",
      required = false,
    }: {
      id?: string;
      placeholder?: string;
      required?: boolean;
    } = {},
  ) {
    return (
      <label>
        {required ? <RequiredLabel>{label}</RequiredLabel> : label}
        <select id={id} required={required} value={value} onChange={(e) => change(e.target.value)}>
          <option value="" disabled={label === "Area"}>
            {placeholder}
          </option>
          {choices.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
    );
  }
  function schedule(key: "start" | "finish") {
    const date = c[key].slice(0, 10);
    const value = c[key].slice(11);
    function change(next: string, explicitFinish = false) {
      if (key === "start") {
        const selectedFinishDate = c.finish.slice(0, 10);
        const suggestedOnSelectedDate = time.days.includes(selectedFinishDate)
          ? suggestFinish(next, [selectedFinishDate])
          : "";
        patch({
          start: next,
          finish: manualFinish
            ? c.finish
            : suggestedOnSelectedDate || suggestFinish(next, time.days),
        });
      } else patch({ finish: next, finishOverridden: explicitFinish || manualFinish });
    }
    return (
      <div className="dw-pair">
        {select(
          key === "start" ? "Start date" : "Finish date",
          date,
          time.days.map((id, i) => ({
            id,
            name: (i ? "Tomorrow" : "Today") + " · " + id.slice(8) + "/" + id.slice(5, 7),
          })),
          (day) =>
            change(
              day +
                "T" +
                (key === "finish" && !manualFinish
                  ? suggestFinish(c.start, [day]).slice(11)
                  : value),
            ),
          { id: "dw-" + key + "-date", required: true },
        )}
        <label>
          <RequiredLabel>{key === "start" ? "Start time" : "Finish time"}</RequiredLabel>
          <input
            type="time"
            required
            value={value}
            onChange={(e) =>
              change((date || c.start.slice(0, 10)) + "T" + e.target.value, key === "finish")
            }
          />
        </label>
      </div>
    );
  }
  function edit(step: number, id?: string) {
    setEditing(true);
    setReturnSection(id === "dw-camera-title" ? "dw-review-photos" : "dw-review-" + step);
    setTargetId(id);
    setValidationStep(undefined);
    setError("");
    patch({ step });
  }
  function back() {
    setTargetId(editing ? returnSection : undefined);
    setValidationStep(undefined);
    setError("");
    if (editing) {
      patch({ step: 3 });
      setEditing(false);
    } else if (step) {
      if (readOnly) setViewStep(step - 1);
      else patch({ step: step - 1 });
    } else if (draft === initial || confirm("Leave without saving your changes?")) close("");
  }
  if (connectionInterrupted) return connectionFallback;
  if (areaId && !area) {
    return (
      <main className="dw">
        <header>
          <h1>Daily Work Permit</h1>
        </header>
        <Message kind="warning">
          Your work-area access changed. Return to {returnLabel} to continue.
        </Message>
        <Button variant="outline" onClick={() => close("")}>
          {returnLabel}
        </Button>
      </main>
    );
  }
  return (
    <main className="dw dw-editor">
      <header>
        <div className="dw-row">
          <Button variant="ghost" onClick={back} disabled={!!busy}>
            <ArrowLeft data-icon="inline-start" />
            {editing ? "Review" : step ? "Back" : returnLabel}
          </Button>
          <span>Draft · {step + 1} of 4</span>
        </div>
        <h1 id="dw-title" tabIndex={-1}>
          Daily Work Permit
        </h1>
        {area && <p>{locationName(area)}</p>}
      </header>
      <nav aria-label="Draft sections">
        {steps.map((name, index) => (
          <button
            key={name}
            type="button"
            disabled={!!busy || !!pendingWrite}
            aria-current={index === step ? "step" : undefined}
            onClick={() => {
              goTo(index);
            }}
          >
            {["Location", "Job & crew", "Safety", "Review"][index]}
          </button>
        ))}
      </nav>
      <fieldset
        disabled={!!busy || !!pendingWrite || (readOnly && step === 1)}
        className="dw-fields"
      >
        {readOnly && (
          <div className="dw-catalog-note">
            <Message kind="info">
              You can view this draft. Editing requires an Edit draft assignment for this area.
            </Message>
          </div>
        )}
        {unitMoved && (
          <div className="dw-catalog-note">
            <Message kind="warning">
              The saved work unit moved to another area. Choose the current work unit and update the
              site evidence.
            </Message>
          </div>
        )}
        {sampleChecksReplaced && (step === 2 || step === 3) && (
          <div className="dw-catalog-note">
            <Message kind="info">
              This draft used sample checks. Complete the updated safety checklist before
              submitting.
            </Message>
          </div>
        )}
        {step === 3 &&
          complete &&
          !readOnly &&
          (!directory.submissionEnabled || !area?.canSubmit || !ownerReady || !safetyReady) && (
            <div className="dw-catalog-note">
              <Message kind="warning">
                {!directory.submissionEnabled
                  ? "The Daily Work Permit approval profile needs to be enabled for this installation."
                  : !area?.canSubmit
                    ? "Ask your administrator for Submit permit permission in this area."
                    : "Ask your administrator to assign an independent " +
                      (!ownerReady && !safetyReady
                        ? "Area Owner and Safety approver"
                        : !ownerReady
                          ? "Area Owner"
                          : "Safety approver") +
                      " before submitting."}
              </Message>
            </div>
          )}
        <div className={"dw-body dw-step-" + step}>
          <h2 className={step >= 2 ? "sr-only" : undefined}>{steps[step]}</h2>
          {step === 0 && (
            <>
              <fieldset disabled={readOnly} className="dw-group min-w-0">
                <p className="dw-caption">
                  Requested by{" "}
                  <span className="font-medium text-foreground">{directory.requester}</span>
                </p>
                <EmployeeLookup
                  employees={directory.employees}
                  employeeId={c.employeeId}
                  adHocName={c.adHocEmployeeName ?? ""}
                  disabled={!!locked}
                  onChange={(employeeId, adHocEmployeeName) =>
                    patch({ employeeId, adHocEmployeeName })
                  }
                />
                <ContractorLookup
                  key={areaId}
                  contractors={directory.contractors}
                  contractorId={c.contractorId}
                  areaId={areaId}
                  disabled={!!locked}
                  onChange={(contractorId) => patch({ contractorId })}
                  onCreated={(contractor) => {
                    onContractorCreated(contractor);
                    setDraft((current) => ({
                      ...current,
                      content: { ...current.content, contractorId: contractor.id },
                    }));
                  }}
                />
                {(directory.areas.length > 1 || !area) &&
                  select(
                    "Area",
                    areaId,
                    directory.areas.map((a) => ({ id: a.id, name: locationName(a) })),
                    chooseArea,
                    { id: "dw-area", placeholder: "Choose work area", required: true },
                  )}
                {area && (
                  <>
                    <p className="dw-caption">Area owner · {area.owner || "Coverage needed"}</p>
                    {!area.units.length && (
                      <Message kind="warning">No work units are mapped to this area.</Message>
                    )}
                    {select(
                      "Work unit",
                      c.unitId,
                      area.units,
                      (unitId) => {
                        if (confirmSiteChange("unit"))
                          patch({ unitId, spot: "", ...clearSiteEvidence });
                      },
                      { id: "dw-unit", placeholder: "Choose work unit", required: true },
                    )}
                    <label>
                      Exact location
                      <input
                        maxLength={3000}
                        placeholder="Bay, line or worksite"
                        value={c.spot}
                        onChange={(e) => {
                          const spot = e.target.value;
                          if (spot.trim() === c.spot.trim()) patch({ spot });
                          else if (confirmSiteChange("the exact location")) {
                            patch({ spot, ...clearSiteEvidence });
                          }
                        }}
                      />
                    </label>
                  </>
                )}
              </fieldset>
              {area && (
                <WorksiteCamera
                  key={JSON.stringify([area.id, c.unitId, c.spot.trim()])}
                  photos={photos}
                  onChange={readOnly ? undefined : (photos) => patch({ photo: "", photos })}
                />
              )}
            </>
          )}
          {step === 1 && (
            <>
              <div className="dw-group">
                <label>
                  <RequiredLabel>Work description</RequiredLabel>
                  <textarea
                    id="dw-description"
                    required
                    rows={2}
                    maxLength={3000}
                    value={c.description}
                    onChange={(e) => patch({ description: e.target.value })}
                  />
                </label>
                <label>
                  Tools and equipment (optional)
                  <textarea
                    rows={2}
                    maxLength={3000}
                    value={c.tools}
                    onChange={(e) => patch({ tools: e.target.value })}
                  />
                </label>
                {vehicleEntry && (
                  <Field orientation="horizontal">
                    <Checkbox
                      id="dw-external-vehicle"
                      checked={c.externalVehicleRequired ?? false}
                      onCheckedChange={(externalVehicleRequired) =>
                        patch({ externalVehicleRequired })
                      }
                    />
                    <FieldLabel htmlFor="dw-external-vehicle">External vehicle required</FieldLabel>
                  </Field>
                )}
              </div>
              <div className="dw-group dw-job-crew">
                {area ? (
                  <>
                    <div className="dw-row" id="dw-window" tabIndex={-1}>
                      <h2>Work window</h2>
                      <p className="dw-caption">Plant time · {area.zone}</p>
                    </div>
                    {schedule("start")}
                    {schedule("finish")}
                    {!validWindow && (
                      <Message kind="warning">
                        Choose today or tomorrow. Finish must be after the start and still ahead of
                        plant time.
                      </Message>
                    )}
                  </>
                ) : (
                  <p>Choose an area to set work times.</p>
                )}
                <h2>Workers · {c.workers.filter((w) => w.name.trim()).length} of 10</h2>
                {c.workers.length > 1 && (
                  <p>
                    <RequiredLabel>At least one worker name is required</RequiredLabel>
                  </p>
                )}
                {c.workers.map((w, index) => {
                  const label = `Worker ${index + 1} name`;
                  function update(field: keyof typeof w, value: string) {
                    patch({
                      workers: c.workers.map((row) =>
                        row.id === w.id ? { ...row, [field]: value } : row,
                      ),
                    });
                  }
                  return (
                    <section key={w.id} className="dw-worker">
                      <label>
                        {c.workers.length === 1 ? <RequiredLabel>{label}</RequiredLabel> : label}
                        <input
                          id={index === 0 ? "dw-first-worker" : "dw-worker-" + w.id}
                          required={c.workers.length === 1}
                          maxLength={200}
                          value={w.name}
                          onChange={(e) => update("name", e.target.value)}
                        />
                      </label>
                      <details>
                        <summary>Insurance details (optional)</summary>
                        <label>
                          Insurance company
                          <input
                            value={w.insurer}
                            maxLength={200}
                            onChange={(e) => update("insurer", e.target.value)}
                          />
                        </label>
                        <label>
                          Policy number
                          <input
                            value={w.policy}
                            maxLength={200}
                            onChange={(e) => update("policy", e.target.value)}
                          />
                        </label>
                        <label>
                          Valid until
                          <input
                            type="date"
                            value={w.expiry}
                            onChange={(e) => update("expiry", e.target.value)}
                          />
                        </label>
                      </details>
                      {c.workers.length > 1 && (
                        <Button
                          variant="ghost"
                          onClick={() =>
                            patch({ workers: c.workers.filter((row) => row.id !== w.id) })
                          }
                        >
                          Remove worker {index + 1}
                        </Button>
                      )}
                    </section>
                  );
                })}
                {c.workers.length < 10 && (
                  <Button
                    variant="outline"
                    onClick={() => patch({ workers: [...c.workers, worker()] })}
                  >
                    <Plus />
                    Add worker
                  </Button>
                )}
              </div>
              <details className="dw-additional-job">
                <summary>
                  Additional job details (optional)
                  <small>
                    {[c.asset && "Asset", c.risk && "Risk reference"].filter(Boolean).join(" · ")}
                  </small>
                </summary>
                <label>
                  Affected asset
                  <input
                    maxLength={200}
                    value={c.asset}
                    onChange={(e) => patch({ asset: e.target.value })}
                  />
                </label>
                <label>
                  Risk assessment reference
                  <input
                    maxLength={200}
                    value={c.risk}
                    onChange={(e) => patch({ risk: e.target.value })}
                  />
                </label>
              </details>
            </>
          )}
          {step === 2 &&
            (readOnly ? (
              <div className="dw-review-main">
                <SafetyReview safety={safety} content={c} />
              </div>
            ) : (
              <SafetyEditor
                catalog={catalog}
                content={c}
                safety={safety}
                patch={patch}
                initialTarget={targetId}
                ppeChanged={ppeChanged}
              />
            ))}
          {step === 3 && (
            <DailyReview
              content={c}
              area={area}
              employee={employee?.name ?? c.adHocEmployeeName}
              requester={directory.requester}
              contractor={contractor?.name}
              unit={unit?.name}
              photos={photos}
              safety={safety}
              missing={missing}
              edit={readOnly ? undefined : edit}
              ppeChanged={ppeChanged}
            />
          )}
        </div>
      </fieldset>
      <footer>
        {error ? (
          <Message kind="error">{error}</Message>
        ) : (
          missingOnStep.length > 0 && (
            <p role="alert" className="dw-navigation-alert">
              Complete {missingOnStep.join(", ")} before continuing.
            </p>
          )
        )}
        <div className="dw-row">
          {(!readOnly || pendingWrite) && !pendingWrite?.submissionId && (
            <Button
              pending={busy === "save"}
              disabled={busy === "submit"}
              busyLabel="Saving…"
              variant={step === 3 && !showSubmit ? "default" : "outline"}
              onClick={() => void write()}
            >
              {pendingWrite ? "Retry save" : "Save draft"}
            </Button>
          )}
          {((showSubmit && !pendingWrite) || pendingWrite?.submissionId) && (
            <Button
              pending={busy === "submit"}
              busyLabel="Submitting…"
              disabled={busy === "save" || (!pendingWrite && (!ownerReady || !safetyReady))}
              onClick={() => void write(true)}
            >
              {pendingWrite?.submissionId ? "Retry submission" : "Submit permit"}
            </Button>
          )}
          {step < 3 && (
            <Button
              disabled={!!busy || !!pendingWrite}
              onClick={() => {
                goTo(editing ? 3 : step + 1);
              }}
            >
              {editing || step === 2 ? "Review draft" : "Continue"}
              <ArrowRight data-icon="inline-end" />
            </Button>
          )}
        </div>
      </footer>
    </main>
  );
}
