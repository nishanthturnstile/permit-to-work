import { vehicleTime } from "./vehicle-permit-summary";
import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from "react";
import { useBlocker } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, CalendarClock } from "lucide-react";
import type { ActOnVehicleEntryBody, VehicleEntryOptions200 } from "@ptw/api-client";
import { Message } from "@/components/message";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PermitStatusTag } from "@/components/permit-inbox";
import { permitStatus } from "./permit-status";
import "./vehicle-form.css";

export type VehicleDraft = NonNullable<ActOnVehicleEntryBody["draft"]>;
export type VehicleArrival = VehicleDraft["arrival"];
export type VehicleIssue = { label: string; step: number; target: string };

export function useVehicleFormBlocker(dirty: boolean, busy: boolean) {
  const canLeave = () => !dirty || busy || window.confirm("Leave without saving changes?");
  useBlocker({
    shouldBlockFn: () => !canLeave(),
    enableBeforeUnload: dirty && !busy,
  });

  useEffect(() => {
    if (!dirty) return;
    function deferReload(event: Event) {
      event.preventDefault();
    }
    window.addEventListener("ptw:before-preview-reload", deferReload);
    return () => window.removeEventListener("ptw:before-preview-reload", deferReload);
  }, [dirty]);

  return canLeave;
}

export function useVehicleForm(initialStep = 0) {
  const [location, setLocation] = useState({ step: initialStep, target: "" });
  const [returnTarget, setReturnTarget] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    const control = document.getElementById(location.target);
    const target =
      control && !control.matches(":disabled,[aria-disabled=true]") ? control : heading.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }, [location]);

  function go(step: number, target = "", returnTo = "") {
    moved.current = true;
    setLocation({ step, target });
    setReturnTarget(returnTo);
  }

  return { step: location.step, heading, go, returnTarget };
}

export function VehicleForm({
  sections,
  step,
  go,
  returnTarget,
  headingRef,
  heading,
  stage,
  context,
  backLabel,
  back,
  busy,
  error,
  secondary,
  primary,
  children,
}: {
  sections: readonly string[];
  step: number;
  go: ReturnType<typeof useVehicleForm>["go"];
  returnTarget: string;
  headingRef: Ref<HTMLHeadingElement>;
  heading: string;
  stage: string;
  context?: string;
  backLabel: string;
  back: () => void;
  busy: boolean;
  error?: string;
  secondary: ReactNode;
  primary: ReactNode;
  children: ReactNode;
}) {
  const review = sections.length - 1;
  const continueTo = returnTarget ? review : step + 1;
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    function keepFieldVisible() {
      const field = document.activeElement;
      if (
        !(field instanceof HTMLElement) ||
        !root.current?.contains(field) ||
        !field.closest(".vehicle-form-body")
      )
        return;
      const viewport = window.visualViewport;
      if (viewport && viewport.scale !== 1) return;
      const bounds = field.getBoundingClientRect();
      const nav = root.current.querySelector("nav")?.getBoundingClientRect();
      const footer = root.current.querySelector("footer")?.getBoundingClientRect();
      const top = viewport?.offsetTop ?? 0;
      const start = Math.max(top, nav && nav.width > window.innerWidth / 2 ? nav.bottom : 0) + 8;
      const end =
        Math.min(top + (viewport?.height ?? window.innerHeight), footer?.top ?? Infinity) - 8;
      if (bounds.bottom > end || bounds.top < start) {
        window.scrollBy(0, bounds.top - start - Math.max(0, (end - start - bounds.height) / 2));
      }
    }

    window.visualViewport?.addEventListener("resize", keepFieldVisible);
    document.addEventListener("focusin", keepFieldVisible);
    return () => {
      window.visualViewport?.removeEventListener("resize", keepFieldVisible);
      document.removeEventListener("focusin", keepFieldVisible);
    };
  }, []);

  return (
    <main className="dw dw-editor vehicle-form" ref={root}>
      <header>
        <div className="dw-row">
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (returnTarget) go(review, returnTarget);
              else if (step > 0) go(step - 1);
              else back();
            }}
          >
            <ArrowLeft data-icon="inline-start" />
            {returnTarget ? "Review" : step ? "Back" : backLabel}
          </Button>
          <p>
            {stage} · {step + 1} of {sections.length}
          </p>
        </div>
        <h1>Vehicle Entry Permit</h1>
        {context && <p>{context}</p>}
      </header>
      <nav aria-label={stage + " sections"}>
        {sections.map((section, index) => (
          <button
            key={section}
            type="button"
            disabled={busy}
            aria-current={index === step ? "step" : undefined}
            onClick={() => go(index)}
          >
            {section}
          </button>
        ))}
      </nav>
      <fieldset disabled={busy} className="dw-fields vehicle-form-body">
        <h2 ref={headingRef} tabIndex={-1}>
          {heading}
        </h2>
        {children}
      </fieldset>
      <footer>
        {error && <Message kind="error">{error}</Message>}
        <div className="dw-row vehicle-form-actions">
          {secondary}
          {step < review ? (
            <Button disabled={busy} onClick={() => go(continueTo, returnTarget)}>
              {continueTo === review ? "Review" : "Continue"}
              <ArrowRight data-icon="inline-end" />
            </Button>
          ) : (
            primary
          )}
        </div>
      </footer>
    </main>
  );
}

export function VehicleField({
  id,
  label,
  value,
  onChange,
  type = "text",
  required,
  help,
}: {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "date" | "decimal" | "textarea";
  required?: boolean;
  help?: string;
}) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const props = {
    id: fieldId,
    value,
    required,
    "aria-describedby": help ? fieldId + "-help" : undefined,
    maxLength: type === "textarea" ? 1500 : 200,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(event.target.value),
  };
  return (
    <Field>
      <FieldLabel htmlFor={fieldId}>
        <span>
          {label}
          {required && <RequiredMark />}
        </span>
      </FieldLabel>
      {type === "textarea" ? (
        <Textarea {...props} rows={3} />
      ) : (
        <Input
          {...props}
          type={type === "date" ? "date" : "text"}
          inputMode={type === "decimal" ? "decimal" : undefined}
        />
      )}
      {help && (
        <p className="dw-caption" id={fieldId + "-help"}>
          {help}
        </p>
      )}
    </Field>
  );
}

export function RequiredMark() {
  return (
    <span className="text-destructive" aria-hidden="true">
      {" "}
      *
    </span>
  );
}

export function VehicleFacts({ fields }: { fields: ReadonlyArray<readonly [string, ReactNode]> }) {
  return (
    <dl className="permit-detail-facts">
      {fields.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function EntryWindow({
  start,
  finish,
  zone,
  explain,
}: {
  start?: string;
  finish?: string;
  zone?: string;
  explain?: boolean;
}) {
  return (
    <div className="vehicle-window" aria-label="Entry window" role="group">
      <div className="vehicle-window-heading">
        <CalendarClock size={19} aria-hidden="true" />
        <strong>Entry window</strong>
      </div>
      {start && finish ? (
        <dl>
          <div>
            <dt>Opens</dt>
            <dd>
              <time dateTime={start}>{vehicleTime(start, zone)}</time>
            </dd>
          </div>
          <div>
            <dt>Closes</dt>
            <dd>
              <time dateTime={finish}>{vehicleTime(finish, zone)}</time>
            </dd>
          </div>
        </dl>
      ) : (
        <p>Select work permits to calculate the window.</p>
      )}
      {start && finish && zone && <p className="dw-caption">Plant time · {zone}</p>}
      {explain && start && finish && (
        <p className="dw-caption">From the earliest work start to the latest work finish.</p>
      )}
    </div>
  );
}

type Work = VehicleEntryOptions200["works"][number];

export function VehicleLinkedWork<T extends Work>({
  works,
  zone,
  title,
}: {
  works: T[];
  zone?: string;
  title?: (work: T) => ReactNode;
}) {
  if (!works.length) return <p className="dw-caption">No linked permits to show.</p>;
  return (
    <ul className="vehicle-linked-work" aria-label="Linked Daily Work Permits">
      {works.map((work) => (
        <li key={work.id}>
          <strong>{title ? title(work) : work.number + " · " + work.description}</strong>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{work.area}</span>
            <PermitStatusTag status={permitStatus(work.status)} />
          </div>
          <span className="dw-caption">
            {vehicleTime(work.start, zone)} – {vehicleTime(work.finish, zone)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function VehicleIssues({
  issues,
  edit,
}: {
  issues: VehicleIssue[];
  edit: (issue: VehicleIssue) => void;
}) {
  if (!issues.length) return null;
  return (
    <section className="vehicle-attention" aria-labelledby="vehicle-attention-title">
      <h3 id="vehicle-attention-title">Needs attention</h3>
      <ul>
        {issues.map((issue) => (
          <li key={issue.target}>
            <Button variant="ghost" onClick={() => edit(issue)}>
              {issue.label}
              <ArrowRight data-icon="inline-end" />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function VehicleSection({
  title,
  id,
  edit,
  children,
}: {
  title: string;
  id?: string;
  edit?: () => void;
  children: ReactNode;
}) {
  return (
    <section className="vehicle-section" id={id} tabIndex={id ? -1 : undefined}>
      <div className="dw-row">
        <h3>{title}</h3>
        {edit && (
          <Button variant="ghost" aria-label={"Edit " + title} onClick={edit}>
            Edit
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}

export const vehicleDocuments = [
  { label: "Vehicle registration document", reference: "registrationRecord" },
  { label: "Driving licence", reference: "licence", validUntil: "licenceUntil" },
  { label: "Insurance", reference: "insurance", validUntil: "insuranceUntil" },
  { label: "PUC (if applicable)", reference: "pollution", validUntil: "pollutionUntil" },
] as const;

export function VehicleDocuments({
  arrival,
  change,
  verify = false,
}: {
  arrival: VehicleArrival;
  change: (value: VehicleArrival) => void;
  verify?: boolean;
}) {
  return (
    <div className="vehicle-document-fields">
      {vehicleDocuments.map(({ label, reference, ...document }) => {
        const validUntil = "validUntil" in document ? document.validUntil : undefined;
        const required =
          verify && (reference !== "pollution" || !!(arrival.pollution || arrival.pollutionUntil));
        return (
          <fieldset key={reference} className="vehicle-document">
            <legend>{label}</legend>
            <div className={validUntil ? "vehicle-pair" : undefined}>
              <VehicleField
                id={"vehicle-" + reference}
                label={validUntil ? label + " reference" : "Registration document reference"}
                required={required}
                value={arrival[reference]}
                onChange={(value) => change({ ...arrival, [reference]: value })}
              />
              {validUntil && (
                <VehicleField
                  id={"vehicle-" + validUntil}
                  label={label + " valid until"}
                  type="date"
                  required={required}
                  value={arrival[validUntil]}
                  onChange={(value) => change({ ...arrival, [validUntil]: value })}
                />
              )}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

export function VehicleDocumentSummary({
  arrival,
  draft,
}: {
  arrival: VehicleArrival;
  draft?: boolean;
}) {
  return (
    <VehicleFacts
      fields={vehicleDocuments.map(({ label, reference, ...document }) => {
        const expiry = "validUntil" in document ? arrival[document.validUntil] : "";
        const value = arrival[reference].trim();
        return [
          label,
          <>
            {value ||
              (draft && reference !== "pollution" ? "Complete at gate" : "No reference entered")}
            {expiry && <span className="block dw-caption">Valid until {expiry}</span>}
            {draft &&
              "validUntil" in document &&
              !expiry &&
              (reference !== "pollution" || value) && (
                <span className="block dw-caption">Validity to complete at gate</span>
              )}
          </>,
        ];
      })}
    />
  );
}
