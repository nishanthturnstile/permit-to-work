import { useRef, useState, type ReactNode } from "react";
import type { ReadVehicleEntry200 } from "@ptw/api-client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  EntryWindow,
  useVehicleForm,
  useVehicleFormBlocker,
  VehicleDocuments,
  VehicleDocumentSummary,
  VehicleFacts,
  VehicleField,
  VehicleForm,
  VehicleIssues,
  VehicleSection,
  type VehicleArrival,
  type VehicleIssue,
} from "./vehicle-form";
import { VehicleCheckRow } from "./vehicle-work-picker";

const sections = ["Identity", "Documents", "Checks", "Review"];
const headings = [
  "Vehicle and driver",
  "Verify documents",
  "Arrival checks",
  "Review arrival verification",
];
const reviewSections = [
  "vehicle-review-identity",
  "vehicle-review-documents",
  "vehicle-review-checks",
];
const checkLabels = {
  identity: "Vehicle and driver match",
  documents: "Applicable documents verified",
  condition: "Vehicle condition verified",
  lifting: "Lifting or rigging applies",
  capacity: "Capacity check passed",
};
type Decline = "reject" | "cancel";

function validWeight(value: string) {
  return /^\d+(\.\d+)?$/.test(value.trim()) && Number.isFinite(Number(value)) && Number(value) > 0;
}

function arrivalIssues(
  value: VehicleArrival,
  window?: ReadVehicleEntry200["window"],
  zone?: string,
) {
  const issues: VehicleIssue[] = [];
  const endDay =
    window &&
    new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short" }).format(
      new Date(Date.parse(window.finish) - 1),
    );
  const checkDate = (key: "licenceUntil" | "insuranceUntil" | "pollutionUntil", label: string) => {
    const date = value[key];
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date
    )
      issues.push({ label: "Enter " + label + " validity", step: 1, target: "vehicle-" + key });
    else if (endDay && date < endDay)
      issues.push({
        label: label + " must cover the entry window",
        step: 1,
        target: "vehicle-" + key,
      });
  };
  if (!value.registration.trim())
    issues.push({
      label: "Enter the vehicle registration",
      step: 0,
      target: "vehicle-registration",
    });
  if (!value.driver.trim())
    issues.push({ label: "Enter the driver name", step: 0, target: "vehicle-driver" });
  if (!value.checks.identity)
    issues.push({
      label: "Confirm the vehicle and driver match",
      step: 0,
      target: "vehicle-check-identity",
    });
  if (!value.registrationRecord.trim())
    issues.push({
      label: "Enter the registration document reference",
      step: 1,
      target: "vehicle-registrationRecord",
    });
  if (!value.licence.trim())
    issues.push({
      label: "Enter the driving licence reference",
      step: 1,
      target: "vehicle-licence",
    });
  checkDate("licenceUntil", "Driving licence");
  if (!value.insurance.trim())
    issues.push({ label: "Enter the insurance reference", step: 1, target: "vehicle-insurance" });
  checkDate("insuranceUntil", "Insurance");
  if (value.pollution || value.pollutionUntil) {
    if (!value.pollution.trim())
      issues.push({ label: "Enter the PUC reference", step: 1, target: "vehicle-pollution" });
    checkDate("pollutionUntil", "PUC");
  }
  if (!value.checks.documents)
    issues.push({
      label: "Confirm applicable documents were verified",
      step: 1,
      target: "vehicle-check-documents",
    });
  if (!value.checks.condition)
    issues.push({ label: "Confirm vehicle condition", step: 2, target: "vehicle-check-condition" });
  if (value.checks.lifting) {
    if (!validWeight(value.load))
      issues.push({ label: "Enter the planned load in kg", step: 2, target: "vehicle-load" });
    if (!validWeight(value.rating))
      issues.push({ label: "Enter the equipment rating in kg", step: 2, target: "vehicle-rating" });
    else if (validWeight(value.load) && Number(value.rating) <= Number(value.load))
      issues.push({
        label: "Equipment rating must exceed the planned load",
        step: 2,
        target: "vehicle-rating",
      });
    if (!value.checks.capacity)
      issues.push({
        label: "Confirm the capacity check",
        step: 2,
        target: "vehicle-check-capacity",
      });
  }
  return issues;
}

export function ArrivalVerification({
  record,
  initial,
  busy,
  verifyingRecord,
  error,
  backLabel,
  back,
  warnings,
  document,
  linkedWork,
  verify,
  decline,
}: {
  record: ReadVehicleEntry200;
  initial: VehicleArrival;
  busy: boolean;
  verifyingRecord: boolean;
  error: string;
  backLabel: string;
  back: () => void;
  warnings: ReactNode;
  document?: ReactNode;
  linkedWork: ReactNode;
  verify: (arrival: VehicleArrival) => void;
  decline: (action: Decline, reason: string) => void;
}) {
  const [arrival, setArrival] = useState(() =>
    record.liftingRequired ? { ...initial, checks: { ...initial.checks, lifting: true } } : initial,
  );
  const [original] = useState(arrival);
  const form = useVehicleForm();
  useVehicleFormBlocker(arrival !== original, busy);
  const { step, go, returnTarget, heading: headingRef } = form;
  const issues = arrivalIssues(arrival, record.window, record.zone);
  const [verifying, setVerifying] = useState(false);

  function check(key: keyof VehicleArrival["checks"]) {
    return (
      <VehicleCheckRow
        id={"vehicle-check-" + key}
        label={checkLabels[key]}
        checked={arrival.checks[key]}
        disabled={busy}
        change={(value) =>
          setArrival({
            ...arrival,
            checks: {
              ...arrival.checks,
              [key]: value,
              ...(key === "lifting" && { capacity: false }),
            },
          })
        }
      />
    );
  }

  return (
    <VehicleForm
      sections={sections}
      heading={headings[step]!}
      step={step}
      go={go}
      returnTarget={returnTarget}
      headingRef={headingRef}
      stage="Arrival verification"
      context={[record.number, record.plant].filter(Boolean).join(" · ")}
      backLabel={backLabel}
      back={back}
      busy={busy}
      error={error}
      secondary={
        <VehicleDeclineActions
          busy={busy || verifyingRecord}
          canReject
          canCancel={record.canCancel}
          send={(action, reason) => {
            setVerifying(false);
            decline(action, reason);
          }}
        />
      }
      primary={
        <Button
          disabled={
            busy ||
            verifyingRecord ||
            record.workInterrupted ||
            record.linkedWorkChanged ||
            !!issues.length
          }
          pending={busy && verifying}
          busyLabel="Verifying…"
          onClick={() => {
            setVerifying(true);
            verify(arrival);
          }}
        >
          Verify and send to Safety
        </Button>
      }
    >
      {warnings}
      {step === 0 && document && <div className="permit-detail-tools">{document}</div>}
      {(step === 0 || step === 3) && (
        <div className="vehicle-panel">
          <p className="font-semibold whitespace-pre-wrap">{record.title}</p>
          <EntryWindow {...record.window} zone={record.zone} />
        </div>
      )}
      {step === 0 && (
        <div className="vehicle-panel">
          {record.contractor && <p className="dw-caption">Contractor · {record.contractor}</p>}
          <div className="vehicle-pair">
            <VehicleField
              id="vehicle-registration"
              label="Vehicle registration"
              value={arrival.registration}
              required
              onChange={(registration) =>
                setArrival({
                  ...arrival,
                  registration,
                  checks: {
                    ...arrival.checks,
                    identity: false,
                    documents: false,
                    condition: false,
                    capacity: false,
                  },
                })
              }
            />
            <VehicleField
              id="vehicle-driver"
              label="Driver name"
              value={arrival.driver}
              required
              onChange={(driver) =>
                setArrival({
                  ...arrival,
                  driver,
                  checks: { ...arrival.checks, identity: false, documents: false },
                })
              }
            />
          </div>
          {check("identity")}
          <details className="vehicle-docs-disclosure">
            <summary>Linked Daily Work Permits ({record.workCount})</summary>
            {linkedWork}
          </details>
        </div>
      )}
      {step === 1 && (
        <div className="vehicle-panel">
          <p className="dw-caption">
            Document validity must cover the entry window. Enter the PUC reference and date when
            applicable.
          </p>
          <VehicleDocuments
            arrival={arrival}
            verify
            change={(value) =>
              setArrival({ ...value, checks: { ...value.checks, documents: false } })
            }
          />
          {check("documents")}
        </div>
      )}
      {step === 2 && (
        <div className="vehicle-checklist">
          <p className="dw-caption">Starter checklist for the local preview.</p>
          {check("condition")}
          <VehicleSection title="Lifting and rigging">
            {record.liftingRequired ? (
              <p className="dw-caption">The linked work requires lifting or rigging checks.</p>
            ) : (
              check("lifting")
            )}
            {arrival.checks.lifting && (
              <>
                <div className="vehicle-pair">
                  <VehicleField
                    id="vehicle-load"
                    label="Planned load (kg)"
                    type="decimal"
                    required
                    value={arrival.load}
                    onChange={(load) =>
                      setArrival({
                        ...arrival,
                        load,
                        checks: { ...arrival.checks, capacity: false },
                      })
                    }
                  />
                  <VehicleField
                    id="vehicle-rating"
                    label="Documented equipment rating (kg)"
                    type="decimal"
                    required
                    value={arrival.rating}
                    onChange={(rating) =>
                      setArrival({
                        ...arrival,
                        rating,
                        checks: { ...arrival.checks, capacity: false },
                      })
                    }
                  />
                </div>
                {check("capacity")}
              </>
            )}
          </VehicleSection>
          <VehicleField
            label="Verification notes (optional)"
            type="textarea"
            value={arrival.notes}
            onChange={(notes) => setArrival({ ...arrival, notes })}
          />
        </div>
      )}
      {step === 3 && (
        <>
          <VehicleIssues
            issues={issues}
            edit={({ step, target }) => go(step, target, reviewSections[step])}
          />
          <div className="vehicle-review-grid">
            <div className="vehicle-panel">
              <VehicleSection
                title="Vehicle and driver"
                id={reviewSections[0]}
                edit={() => go(0, "vehicle-registration", reviewSections[0])}
              >
                <VehicleFacts
                  fields={[
                    ["Registration", arrival.registration || "Missing"],
                    ["Driver", arrival.driver || "Missing"],
                    [
                      "Identity match",
                      arrival.checks.identity ? "Confirmed" : "Needs confirmation",
                    ],
                  ]}
                />
              </VehicleSection>
              <VehicleSection
                title="Applicable documents"
                id={reviewSections[1]}
                edit={() => go(1, "vehicle-registrationRecord", reviewSections[1])}
              >
                <VehicleDocumentSummary arrival={arrival} />
                <p className="dw-caption">
                  {arrival.checks.documents ? "Documents verified" : "Documents need verification"}
                </p>
              </VehicleSection>
            </div>
            <div className="vehicle-panel">
              <VehicleSection
                title="Arrival checks"
                id={reviewSections[2]}
                edit={() => go(2, "vehicle-check-condition", reviewSections[2])}
              >
                <ArrivalChecksSummary arrival={arrival} />
              </VehicleSection>
              <VehicleSection title={`Linked Daily Work Permits (${record.workCount})`}>
                {linkedWork}
              </VehicleSection>
            </div>
          </div>
        </>
      )}
    </VehicleForm>
  );
}

export function ArrivalChecksSummary({ arrival }: { arrival: VehicleArrival }) {
  return (
    <VehicleFacts
      fields={[
        ["Vehicle condition", arrival.checks.condition ? "Verified" : "Needs verification"],
        ["Lifting and rigging", arrival.checks.lifting ? "Applies" : "Not applicable"],
        ...(arrival.checks.lifting
          ? ([
              ["Planned load", arrival.load ? arrival.load + " kg" : "Missing"],
              ["Equipment rating", arrival.rating ? arrival.rating + " kg" : "Missing"],
              ["Capacity check", arrival.checks.capacity ? "Confirmed" : "Needs confirmation"],
            ] as const)
          : []),
        ...(arrival.notes.trim()
          ? ([
              [
                "Notes",
                <span key="notes" className="whitespace-pre-wrap">
                  {arrival.notes}
                </span>,
              ],
            ] as const)
          : []),
      ]}
    />
  );
}

export function VehicleDeclineActions({
  busy,
  canReject,
  canCancel,
  send,
}: {
  busy: boolean;
  canReject: boolean;
  canCancel: boolean;
  send: (action: Decline, reason: string) => void;
}) {
  const [action, setAction] = useState<Decline>();
  const [reasons, setReasons] = useState({ reject: "", cancel: "" });
  const trigger = useRef<HTMLElement>(null);
  const cancel = action === "cancel";
  const reason = action ? reasons[action] : "";

  return (
    <div className="vehicle-decline-actions">
      {canReject && (
        <Button
          variant="outline"
          disabled={busy}
          onClick={(event) => {
            trigger.current = event.currentTarget;
            setAction("reject");
          }}
        >
          Reject vehicle entry
        </Button>
      )}
      {canCancel && (
        <Button
          variant="outline"
          disabled={busy}
          onClick={(event) => {
            trigger.current = event.currentTarget;
            setAction("cancel");
          }}
        >
          Cancel vehicle permit
        </Button>
      )}
      <Dialog
        open={!!action}
        onOpenChange={(open) => {
          if (!open) setAction(undefined);
        }}
      >
        <DialogContent finalFocus={trigger}>
          <DialogHeader>
            <DialogTitle>{cancel ? "Cancel vehicle permit" : "Reject vehicle entry"}</DialogTitle>
            <DialogDescription>Record why the vehicle permit cannot proceed.</DialogDescription>
          </DialogHeader>
          <VehicleField
            label={cancel ? "Reason for cancellation" : "Reason for rejection"}
            value={reason}
            required
            type="textarea"
            onChange={(value) => {
              if (action) setReasons({ ...reasons, [action]: value });
            }}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setAction(undefined)}>
              Back
            </Button>
            <Button
              variant="destructive"
              disabled={busy || !reason.trim()}
              onClick={() => {
                if (!action) return;
                setAction(undefined);
                send(action, reason.trim());
              }}
            >
              {cancel ? "Confirm cancellation" : "Confirm rejection"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
