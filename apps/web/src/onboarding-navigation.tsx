import { useBlocker, useLocation, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Save } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Message } from "@/components/message";

const steps = [
  { id: "company", label: "Company details" },
  { id: "levels", label: "Hierarchy levels" },
  { id: "structure", label: "Organization structure" },
  { id: "roles", label: "Roles and permissions" },
  { id: "users", label: "Users" },
  { id: "areas", label: "Areas" },
  { id: "assignments", label: "Employee assignments" },
  { id: "contractors", label: "Contractors" },
  { id: "review", label: "Review and handoff" },
] as const;

export type StepProps = { reachable: boolean };

export function useSetupStep() {
  const hash = useLocation({ select: (location) => location.hash });
  const index = Math.max(
    0,
    steps.findIndex((step) => step.id === hash),
  );
  const navigate = useNavigate();
  function openStep(id: string) {
    if (steps[index]!.id === id) return;
    void navigate({ to: "/onboarding", hash: id === "company" ? "" : id, replace: true });
  }
  return { step: steps[index]!.id, index, openStep };
}

export function OnboardingSteps() {
  const { step, index, openStep } = useSetupStep();
  return (
    <aside className="onboarding-steps" aria-label="Company onboarding steps">
      <nav aria-label="Company setup">
        <div className="onboarding-rail-title">
          <h2>Company setup</h2>
          <span>
            Step {index + 1} of {steps.length}
          </span>
        </div>
        <ol>
          {steps.map(({ id, label }, i) => (
            <li key={id}>
              <button
                type="button"
                aria-current={step === id ? "step" : undefined}
                onClick={() => openStep(id)}
              >
                <span aria-hidden="true">{i + 1}</span>
                {label}
              </button>
            </li>
          ))}
        </ol>
        <NativeSelect
          aria-label="Go to setup step"
          value={step}
          onChange={(e) => openStep(e.target.value)}
        >
          {steps.map(({ id, label }, i) => (
            <option key={id} value={id}>
              {i + 1}. {label}
            </option>
          ))}
        </NativeSelect>
      </nav>
    </aside>
  );
}

type ActionProps = {
  busy?: boolean;
  dirty?: boolean;
  canContinue?: boolean;
  children?: ReactNode;
  hint?: string;
  notice?: string;
  error?: string;
};

export function StepActions({
  busy = false,
  dirty = false,
  canContinue = true,
  children,
  hint,
  notice,
  error,
}: ActionProps) {
  const { index, openStep } = useSetupStep();
  const previous = steps[index - 1];
  const next = steps[index + 1];
  useBlocker({
    disabled: !busy && !dirty,
    shouldBlockFn: () => busy || !window.confirm("Discard unsaved changes and leave this step?"),
  });
  return (
    <footer aria-label="Step actions" className="step-actions">
      {previous && (
        <Button
          variant="ghost"
          disabled={busy}
          aria-label={"Back to " + previous.label.toLowerCase()}
          onClick={() => openStep(previous.id)}
        >
          <ArrowLeft /> Back
        </Button>
      )}
      <div className="step-feedback">
        {error ? (
          <Message kind="error">{error}</Message>
        ) : (
          !busy &&
          (notice ? (
            <Message kind="success">{notice}</Message>
          ) : (
            (hint || dirty) && (
              <span role="status" className="step-hint">
                {hint || "Unsaved changes"}
              </span>
            )
          ))
        )}
      </div>
      <div className="step-controls">
        {children}
        {next && (
          <Button disabled={busy || !canContinue || dirty} onClick={() => openStep(next.id)}>
            Continue to {next.label.toLowerCase()} <ArrowRight />
          </Button>
        )}
      </div>
    </footer>
  );
}

export function SaveStep({
  busy,
  disabled,
  children,
}: {
  busy: boolean;
  disabled: boolean;
  children: ReactNode;
}) {
  return (
    <Button
      variant="outline"
      type="submit"
      form="step-editor"
      pending={busy}
      busyLabel="Saving…"
      disabled={disabled}
    >
      <Save /> {children}
    </Button>
  );
}

export function StepUnavailable({ error, retry }: { error?: Error | null; retry: () => void }) {
  const { index, openStep } = useSetupStep();
  return (
    <>
      <div className="setup-content">
        <section className="setup-task org-task">
          <h1>{steps[index]!.label}</h1>
          {error ? (
            <>
              <Message kind="error">{error.message}</Message>
              <div className="flex flex-wrap gap-3">
                <Button variant="outline" onClick={retry}>
                  Retry
                </Button>
                {index > 1 && (
                  <Button variant="outline" onClick={() => openStep("review")}>
                    Check setup requirements
                  </Button>
                )}
              </div>
            </>
          ) : (
            <p role="status">Loading…</p>
          )}
        </section>
      </div>
      <StepActions canContinue={false} />
    </>
  );
}
