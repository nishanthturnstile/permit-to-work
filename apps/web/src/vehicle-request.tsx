import { useQuery } from "@tanstack/react-query";
import { permitCacheKey, permitCacheOptions, permitSnapshot } from "./permit-cache";
import { useMemo, useState } from "react";
import { vehicleEntryOptions } from "@ptw/api-client";
import { Message } from "@/components/message";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  EntryWindow,
  RequiredMark,
  useVehicleForm,
  useVehicleFormBlocker,
  VehicleDocuments,
  VehicleDocumentSummary,
  VehicleFacts,
  VehicleField,
  VehicleForm,
  VehicleIssues,
  VehicleLinkedWork,
  VehicleSection,
  type VehicleDraft,
  type VehicleIssue,
} from "./vehicle-form";
import { VehicleAreasPicker, VehicleWorkPicker } from "./vehicle-work-picker";
import { useDraftCheckpoint } from "./offline-work";
import { localVehicle } from "./offline-store";
import { PermitPauseNotice } from "./permit-frame";

const sections = ["Work", "Vehicle", "Security", "Review"];
const headings = [
  "Link work permits",
  "Vehicle and visit details",
  "Assign Security",
  "Review vehicle request",
];
const reviewSections = ["vehicle-review-work", "vehicle-review-visit", "vehicle-review-security"];

function vehicleOptionsQuery(employeeId: string, plantId: string) {
  return {
    ...permitCacheOptions,
    queryKey: [...permitCacheKey, employeeId, "vehicle-options", plantId],
    staleTime: 30000,
    refetchOnReconnect: true,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const response = await vehicleEntryOptions(plantId ? { plantId } : undefined, { signal });
      if (response.status === 404 && plantId) return permitSnapshot(null, response.headers);
      if (response.status !== 200) throw new Error(response.data.title);
      return permitSnapshot(response.data, response.headers);
    },
  };
}

export function VehicleRequest({
  initial,
  initialStep,
  verifiedArrival,
  restoredEdit,
  restoredLinks,
  id,
  revision,
  connected,
  permitPaused,
  employeeId,
  verifying,
  busy,
  error,
  backLabel,
  back,
  backToPermit,
  send,
}: {
  initial: VehicleDraft;
  initialStep?: number;
  verifiedArrival?: VehicleDraft["arrival"];
  restoredEdit?: string;
  restoredLinks?: { id: string; revision: number }[];
  id: string;
  revision: number;
  connected: boolean;
  permitPaused?: boolean;
  employeeId: string;
  verifying: boolean;
  busy: boolean;
  error: string;
  backLabel: string;
  back: () => void;
  backToPermit?: () => void;
  send: (
    action: "save" | "submit",
    draft: VehicleDraft,
    version?: number,
    preserveArrival?: true,
  ) => Promise<boolean>;
}) {
  const [request, setRequest] = useState(initial);
  const [original] = useState(initial);
  const arrivalChanged = request.arrival !== original.arrival;
  const draft = useMemo(
    () => (verifiedArrival && !arrivalChanged ? { ...request, arrival: verifiedArrival } : request),
    [request, verifiedArrival, arrivalChanged],
  );
  const [knownLinks, setKnownLinks] = useState(restoredLinks);
  const [pending, setPending] = useState<"save" | "submit">();
  const [localBusy, setLocalBusy] = useState(false);
  const [syncError, setSyncError] = useState("");
  const form = useVehicleForm(initialStep);
  const { step, go, returnTarget, heading: headingRef } = form;
  const plantId = draft.plantId;
  const plantQuery = useQuery({
    ...vehicleOptionsQuery(employeeId, plantId),
    enabled: connected && !!plantId,
  });
  const plantMissing = !!plantId && plantQuery.data?.result === null;
  const directory = useQuery({
    ...vehicleOptionsQuery(employeeId, ""),
    enabled: connected && (!plantId || plantMissing),
  });
  const loadError = plantMissing
    ? "The saved plant is no longer available. Select areas in an available plant."
    : (plantId ? plantQuery.error : directory.error)?.message;
  const patch = (fields: Partial<VehicleDraft>) => setRequest((value) => ({ ...value, ...fields }));
  const plantOptions =
    plantQuery.isError || !plantId ? undefined : (plantQuery.data?.result ?? undefined);
  const options = plantOptions ?? (directory.isError ? undefined : directory.data?.result);
  const works = plantOptions?.works ?? [];
  const areas = options?.areas ?? [];
  const areaIds = draft.areaIds ?? [
    ...new Set(works.filter(({ id }) => draft.workIds.includes(id)).map(({ areaId }) => areaId)),
  ];
  const eligible = works.filter(({ areaId }) => areaIds.includes(areaId));
  const selected = eligible.filter(({ id }) => draft.workIds.includes(id));
  const value = useMemo(() => ({ draft, step }), [draft, step]);
  const storage = useDraftCheckpoint({
    id,
    kind: "vehicle",
    revision,
    restoredEdit,
    value,
    serialize: ({ draft, step }) =>
      localVehicle(
        { ...draft, areaIds },
        step,
        (knownLinks ?? selected)
          .filter((link) => draft.workIds.includes(link.id))
          .map(({ id, revision }) => ({ id, revision })),
      ),
    immediate: step,
    enabled: !permitPaused,
    dirty: request !== original || step !== (initialStep ?? 0),
  });
  const canLeave = useVehicleFormBlocker(
    request !== original && (!storage.locallySaved || arrivalChanged),
    busy || localBusy,
  );
  const lockedAreas = new Set(selected.map(({ areaId }) => areaId));
  const activeAreas = areas.filter(({ id }) => areaIds.includes(id));
  const plant = options?.plants.find(({ id }) => id === draft.plantId);
  const areaUnavailable = !!options && activeAreas.length !== areaIds.length;
  const workUnavailable = !!plantOptions && selected.length !== draft.workIds.length;
  const security = plantOptions?.security.find(({ id }) => id === draft.securityId);
  const contractor = plantOptions?.contractors.find(({ id }) => id === draft.contractorId);
  const contractorUnavailable = !!plantOptions && !!draft.contractorId && !contractor;
  const zone = plant?.zone ?? undefined;
  const start = selected.map((work) => work.start).sort()[0];
  const finish = selected
    .map((work) => work.finish)
    .sort()
    .at(-1);
  const readyToSave =
    !!plantOptions &&
    !verifying &&
    !!zone &&
    !!activeAreas.length &&
    !areaUnavailable &&
    !workUnavailable;
  const issues: VehicleIssue[] = [];
  if (areaUnavailable)
    issues.push({ label: "Clear unavailable areas", step: 0, target: "vehicle-clear-areas" });
  else if (!activeAreas.length)
    issues.push({ label: "Select work areas", step: 0, target: "vehicle-areas" });
  else if (!zone)
    issues.push({ label: "Plant time zone needed", step: 0, target: "vehicle-areas" });
  if (workUnavailable)
    issues.push({
      label: "Clear unavailable work permits",
      step: 0,
      target: "vehicle-clear-works",
    });
  else if (activeAreas.length && !selected.length)
    issues.push({ label: "Link a Daily Work Permit", step: 0, target: "vehicle-works" });
  if (!draft.purpose.trim())
    issues.push({ label: "Enter the purpose of entry", step: 1, target: "vehicle-purpose" });
  if (!draft.vehicleType.trim())
    issues.push({ label: "Enter the vehicle type or equipment", step: 1, target: "vehicle-type" });
  if (contractorUnavailable)
    issues.push({
      label: "Update the contractor or carrier",
      step: 1,
      target: "vehicle-contractor",
    });
  if (!security) {
    issues.push({
      label:
        plantOptions && draft.plantId && !plantOptions.security.length
          ? "Security coverage needed"
          : "Choose the Security officer",
      step: 2,
      target: "vehicle-security",
    });
  }

  function changeAreas(ids: string[]) {
    const plantId = areas.find(({ id }) => id === ids[0])?.plantId ?? "";
    patch({
      areaIds: ids,
      plantId,
      ...(plantId !== draft.plantId && { workIds: [], securityId: "" }),
    });
  }

  async function write(action: "save" | "submit") {
    if (permitPaused) return;
    setPending(action);
    setSyncError("");
    if (!connected) {
      if (action === "save") await storage.checkpoint().catch(() => {});
      return;
    }
    setLocalBusy(true);
    try {
      let version: number | undefined;
      if (storage.available) {
        const result = await storage.sync();
        if (result && "storageUnavailable" in result) {
          version = result.revision;
        } else if (!result || result.problem || result.data) {
          setSyncError(
            result?.problem ?? "Draft saved on this device. Sync to the plant is still pending.",
          );
          return;
        } else version = result.revision;
      }
      if (await send(action, { ...draft, areaIds }, version, !arrivalChanged || undefined))
        await storage.committed().catch(() => {});
    } catch (failure) {
      setSyncError(
        failure instanceof Error
          ? failure.message
          : "Could not sync this draft. Check the plant connection and try again.",
      );
    } finally {
      setLocalBusy(false);
    }
  }

  return (
    <VehicleForm
      sections={sections}
      heading={headings[step]!}
      step={step}
      go={go}
      returnTarget={returnTarget}
      headingRef={headingRef}
      stage="Draft"
      context={plant?.name}
      backLabel={backLabel}
      back={
        backToPermit
          ? () => {
              if (canLeave()) backToPermit();
            }
          : back
      }
      busy={busy || localBusy}
      error={error || syncError}
      secondary={
        <Button
          variant="outline"
          disabled={
            busy ||
            localBusy ||
            permitPaused ||
            (connected ? !readyToSave && !storage.available : !storage.available)
          }
          pending={(busy || localBusy) && pending === "save"}
          busyLabel="Saving…"
          onClick={() => void write("save")}
        >
          Save draft
        </Button>
      }
      primary={
        <Button
          disabled={
            busy ||
            localBusy ||
            permitPaused ||
            !connected ||
            !!storage.problem ||
            !readyToSave ||
            !!issues.length
          }
          pending={(busy || localBusy) && pending === "submit"}
          busyLabel="Submitting…"
          onClick={() => void write("submit")}
        >
          Submit to Security
        </Button>
      }
    >
      {permitPaused && <PermitPauseNotice />}
      {!connected && (
        <Message kind="warning">Plant server unreachable. You can keep editing this draft.</Message>
      )}
      {storage.available && <p role="status">{storage.status}</p>}
      {storage.available && arrivalChanged && (
        <p className="dw-caption">Save online to retain the driver and document details.</p>
      )}
      {(storage.problem || storage.error) && (
        <Message kind="warning">{storage.problem ?? storage.error}</Message>
      )}
      {loadError && (
        <div className="vehicle-panel">
          <Message kind="error">{loadError}</Message>
          <Button
            variant="outline"
            className="justify-self-start"
            onClick={() => void (plantId ? plantQuery.refetch() : directory.refetch())}
          >
            Retry options
          </Button>
        </div>
      )}
      {step === 0 && (
        <div className="vehicle-panel">
          {!options && !loadError && <p role="status">Loading work areas…</p>}
          <VehicleAreasPicker
            areas={areas}
            plants={options?.plants ?? []}
            selected={areaIds}
            locked={lockedAreas}
            disabled={busy || !options || (!!draft.workIds.length && !plantOptions && !loadError)}
            change={changeAreas}
          />
          {!!activeAreas.length && (
            <p className="dw-caption">{activeAreas.map(({ name }) => name).join(" · ")}</p>
          )}
          {areaUnavailable && (
            <div className="vehicle-panel">
              <Message kind="warning">A saved area is no longer available.</Message>
              <Button
                id="vehicle-clear-areas"
                variant="outline"
                className="justify-self-start"
                onClick={() => changeAreas(activeAreas.map(({ id }) => id))}
              >
                Clear unavailable areas
              </Button>
            </div>
          )}
          {plant && !zone && (
            <Message kind="warning">Ask your administrator to set the plant time zone.</Message>
          )}
          {!!options && !areaIds.length && (
            <p className="dw-caption">
              Choose areas in one plant to see eligible work and enable draft saving.
            </p>
          )}
          {!!activeAreas.length && (
            <>
              <VehicleWorkPicker
                works={eligible}
                selected={selected.map(({ id }) => id)}
                disabled={busy || !plantOptions || workUnavailable}
                change={(workIds) => {
                  setKnownLinks(eligible.filter(({ id }) => workIds.includes(id)));
                  patch({ workIds });
                }}
              />
              {!plantOptions && !loadError && <p role="status">Loading plant options…</p>}
              {plantOptions && !eligible.length && (
                <p className="dw-caption">
                  No available Daily Work Permits in these areas have External vehicle required
                  selected.
                </p>
              )}
            </>
          )}
          {workUnavailable && (
            <div className="vehicle-panel">
              <Message kind="warning">A selected permit is no longer available.</Message>
              <Button
                id="vehicle-clear-works"
                variant="outline"
                className="justify-self-start"
                onClick={() => patch({ workIds: selected.map(({ id }) => id) })}
              >
                Clear unavailable permits
              </Button>
            </div>
          )}
          <div aria-live="polite">
            <EntryWindow start={start} finish={finish} zone={zone} explain />
          </div>
          {!!selected.length && (
            <details className="vehicle-docs-disclosure">
              <summary>View selected work ({selected.length})</summary>
              <VehicleLinkedWork works={selected} zone={zone} />
            </details>
          )}
        </div>
      )}
      {step === 1 && (
        <div className="vehicle-panel">
          <VehicleField
            id="vehicle-purpose"
            label="Purpose of entry"
            type="textarea"
            required
            value={draft.purpose}
            onChange={(purpose) => patch({ purpose })}
          />
          <VehicleField
            id="vehicle-type"
            label="Vehicle type or equipment"
            required
            value={draft.vehicleType}
            onChange={(vehicleType) => patch({ vehicleType })}
          />
          <Field>
            <FieldLabel htmlFor="vehicle-contractor">Contractor or carrier</FieldLabel>
            <NativeSelect
              id="vehicle-contractor"
              value={draft.contractorId}
              onChange={(event) => patch({ contractorId: event.target.value })}
              disabled={!plantOptions || !draft.plantId}
            >
              <NativeSelectOption value="">No contractor selected</NativeSelectOption>
              {contractorUnavailable && (
                <NativeSelectOption value={draft.contractorId}>
                  Saved contractor unavailable
                </NativeSelectOption>
              )}
              {plantOptions?.contractors.map(({ id, name }) => (
                <NativeSelectOption key={id} value={id}>
                  {name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {!draft.plantId && (
              <FieldDescription>Select work areas to look up contractors.</FieldDescription>
            )}
            {contractorUnavailable && (
              <FieldDescription>
                Choose an active contractor or clear the saved selection.
              </FieldDescription>
            )}
          </Field>
          <fieldset disabled={!connected || permitPaused || verifying}>
            <VehicleSection title="Vehicle and driver">
              <p className="dw-caption">
                Enter the details you have. Security can complete them at arrival.
              </p>
              <div className="vehicle-pair">
                <VehicleField
                  label="Vehicle registration (if known)"
                  value={draft.arrival.registration}
                  onChange={(registration) =>
                    patch({ arrival: { ...draft.arrival, registration } })
                  }
                />
                <VehicleField
                  label="Driver name (if known)"
                  value={draft.arrival.driver}
                  onChange={(driver) => patch({ arrival: { ...draft.arrival, driver } })}
                />
              </div>
            </VehicleSection>
            <details className="vehicle-docs-disclosure">
              <summary>Document details (if known)</summary>
              <VehicleDocuments arrival={draft.arrival} change={(arrival) => patch({ arrival })} />
            </details>
          </fieldset>
        </div>
      )}
      {step === 2 && (
        <div className="vehicle-panel">
          <Field>
            <FieldLabel htmlFor="vehicle-security">
              <span>
                Security officer
                <RequiredMark />
              </span>
            </FieldLabel>
            <NativeSelect
              id="vehicle-security"
              required
              aria-describedby="vehicle-security-help"
              value={security?.id ?? ""}
              onChange={(event) => patch({ securityId: event.target.value })}
              disabled={!plantOptions?.security.length}
            >
              <NativeSelectOption value="">Choose a Security officer</NativeSelectOption>
              {plantOptions?.security.map(({ id, name }) => (
                <NativeSelectOption key={id} value={id}>
                  {name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription id="vehicle-security-help">
              {plant
                ? "Gate coverage for " + plant.name + "."
                : "Select work areas to see eligible Security officers."}
            </FieldDescription>
          </Field>
          {draft.securityId && !security && plantOptions && (
            <Message kind="warning">
              The saved Security officer is no longer eligible. Choose another officer.
            </Message>
          )}
          {draft.plantId && plantOptions && !plantOptions.security.length && (
            <Message kind="warning">
              Ask your administrator to assign an eligible Security officer for this plant.
            </Message>
          )}
          <VehicleSection title="Approval route">
            <VehicleRoute security={security?.name} />
          </VehicleSection>
        </div>
      )}
      {step === 3 && (
        <>
          <div className="vehicle-panel">
            <p className="font-semibold whitespace-pre-wrap">
              {draft.purpose.trim() || "Purpose of entry missing"}
            </p>
            <EntryWindow start={start} finish={finish} zone={zone} />
            <VehicleIssues
              issues={issues}
              edit={({ step, target }) => go(step, target, reviewSections[step])}
            />
          </div>
          <div className="vehicle-review-grid">
            <div className="vehicle-panel">
              <VehicleSection
                title="Linked work"
                id={reviewSections[0]}
                edit={() => go(0, "vehicle-areas", reviewSections[0])}
              >
                {activeAreas.length > 0 && (
                  <p className="dw-caption">{activeAreas.map(({ name }) => name).join(" · ")}</p>
                )}
                <VehicleLinkedWork works={selected} zone={zone} />
              </VehicleSection>
              <VehicleSection
                title="Vehicle and driver"
                id={reviewSections[1]}
                edit={() => go(1, "vehicle-purpose", reviewSections[1])}
              >
                <VehicleFacts
                  fields={[
                    ["Vehicle or equipment", draft.vehicleType.trim() || "Missing"],
                    [
                      "Contractor or carrier",
                      contractor?.name ?? (contractorUnavailable ? "Unavailable" : "None selected"),
                    ],
                    [
                      "Vehicle registration",
                      draft.arrival.registration.trim() || "Complete at gate",
                    ],
                    ["Driver", draft.arrival.driver.trim() || "Complete at gate"],
                  ]}
                />
                <details className="vehicle-docs-disclosure">
                  <summary>Documents for Security</summary>
                  <VehicleDocumentSummary arrival={draft.arrival} draft />
                </details>
              </VehicleSection>
            </div>
            <VehicleSection
              title="Approval route"
              id={reviewSections[2]}
              edit={() => go(2, "vehicle-security", reviewSections[2])}
            >
              <VehicleRoute security={security?.name} />
            </VehicleSection>
          </div>
        </>
      )}
    </VehicleForm>
  );
}

function VehicleRoute({ security }: { security?: string }) {
  return (
    <ol className="grid list-decimal gap-2 ps-5">
      <li>
        <strong>Security verifies at arrival</strong>
        <p className="dw-caption">{security || "Security officer to be assigned"}</p>
      </li>
      <li>
        <strong>Safety reviews and approves</strong>
        <p className="dw-caption">One Safety officer with coverage for all linked work areas.</p>
      </li>
      <li>
        <strong>Security records admission</strong>
        <p className="dw-caption">
          An eligible gate officer checks the entry window and linked work permits.
        </p>
      </li>
    </ol>
  );
}
