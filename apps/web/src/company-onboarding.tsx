import { companySettingsQuery } from "./company-queries";
import { readCompanySettings, readSettingsOperation, saveCompanySettings } from "@ptw/api-client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Message } from "@/components/message";
import { TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { SaveStep, StepActions, useSetupStep } from "./onboarding-navigation";
import { Panel, Term } from "./setup-panel";
import { errorText, rejected, useRefreshSetup, type SetupState } from "./setup-status";

const Areas = lazy(() => import("./areas").then(({ Areas }) => ({ default: Areas })));
const CompanyReview = lazy(() =>
  import("./company-handoff").then(({ CompanyReview }) => ({ default: CompanyReview })),
);
const Contractors = lazy(() =>
  import("./contractors").then(({ Contractors }) => ({ default: Contractors })),
);
const EmployeeAssignments = lazy(() =>
  import("./employee-assignments").then(({ EmployeeAssignments }) => ({
    default: EmployeeAssignments,
  })),
);
const Hierarchy = lazy(() =>
  import("./hierarchy").then(({ Hierarchy }) => ({ default: Hierarchy })),
);
const Roles = lazy(() => import("./roles").then(({ Roles }) => ({ default: Roles })));
const Structure = lazy(() =>
  import("./structure").then(({ Structure }) => ({ default: Structure })),
);
const Users = lazy(() => import("./users").then(({ Users }) => ({ default: Users })));

const settingsValidator = z.object({
  displayName: z.string().trim().min(1, "Enter a company display name").max(120),
  legalName: z.string().trim().max(180),
  parentCompany: z.string().trim().max(180),
  businessAddress: z.string().trim().max(500),
  mainContact: z.string().trim().max(180),
});
type Save = Parameters<typeof saveCompanySettings>[0];
type CompanySettings = Extract<
  Awaited<ReturnType<typeof readCompanySettings>>,
  { status: 200 }
>["data"];

function companyFields(settings?: CompanySettings) {
  return {
    displayName: settings?.displayName ?? "",
    legalName: settings?.onboarding?.legalName ?? "",
    parentCompany: settings?.onboarding?.parentCompany ?? "",
    businessAddress: settings?.onboarding?.businessAddress ?? "",
    mainContact: settings?.onboarding?.mainContact ?? "",
  };
}

function Company({ reachable, license }: { reachable: boolean; license: SetupState["license"] }) {
  const queryClient = useQueryClient();
  const refreshSetup = useRefreshSetup();
  const settingsQuery = useQuery({ ...companySettingsQuery, enabled: reachable });
  const form = useForm({
    resolver: zodResolver(settingsValidator),
    defaultValues: companyFields(),
  });
  const [warning, setWarning] = useState("");
  const [confirmed, setConfirmed] = useState("");
  const [pending, setPending] = useState<Save>();
  const [canRetry, setCanRetry] = useState(false);
  const [operation, setOperation] = useState<"save" | "check">();
  const { reset } = form;
  const displayNamePreview = useWatch({ control: form.control, name: "displayName" });
  const hasEdits = form.formState.isDirty;
  const onboarding = settingsQuery.data?.onboarding;
  const saved = onboarding?.saved === true;
  const locked = Boolean(pending || operation) || !reachable;
  const fieldOptions = { onChange: () => setConfirmed("") };

  useEffect(() => {
    if (settingsQuery.data && !hasEdits) reset(companyFields(settingsQuery.data));
  }, [settingsQuery.data, hasEdits, reset]);

  function accept(result: CompanySettings) {
    queryClient.setQueryData(companySettingsQuery.queryKey, result);
    void queryClient.invalidateQueries({ queryKey: ["company", "review"] });
    reset(companyFields(result));
    setPending(undefined);
    setCanRetry(false);
    setWarning("");
    setConfirmed(result.onboarding ? "Company details saved." : "Company settings saved.");
  }

  async function save(attempt: Save) {
    if (operation || !reachable) return;
    setOperation("save");
    setWarning("");
    setConfirmed("");
    setCanRetry(false);
    try {
      const result = await saveCompanySettings(attempt);
      if (result.status === 200) accept(result.data);
      else if (result.status >= 500) {
        setPending(attempt);
        setWarning("The save could not be confirmed. Check whether it was saved before retrying.");
      } else {
        setPending(undefined);
        setWarning(rejected(result.data, "Settings were not saved").message);
        if (result.status === 401 || result.status === 403) await refreshSetup();
      }
    } catch {
      setPending(attempt);
      setWarning("The save could not be confirmed. Check whether it was saved before retrying.");
    } finally {
      setOperation(undefined);
    }
  }

  async function check(attempt: Save) {
    if (operation || !reachable) return;
    setOperation("check");
    try {
      const response = await readSettingsOperation(attempt.operationId);
      if (response.status === 200) accept(response.data);
      else if (response.status === 404) {
        setCanRetry(true);
        setWarning("No saved result was found. You can retry this save.");
      } else {
        setWarning(rejected(response.data, "Could not check the last save").message);
        if (response.status === 401 || response.status === 403) await refreshSetup();
      }
    } catch {
      setWarning("The plant server did not confirm the previous save.");
    } finally {
      setOperation(undefined);
    }
  }

  return (
    <>
      <div className="setup-content">
        <Panel title="Company details">
          {settingsQuery.isPending && <p role="status">Loading company details…</p>}
          {settingsQuery.isError && (
            <Message kind="error">
              {errorText(settingsQuery.error, "Company settings are unavailable.")}
            </Message>
          )}
          {settingsQuery.data && (
            <>
              <p className="setup-intro">
                Confirm the company name used on permits and in the workspace.
              </p>
              {!onboarding && (
                <Message kind="info">
                  A provider setup administrator can complete onboarding. You can still update the
                  display name.
                </Message>
              )}
              <form
                id="step-editor"
                className="grid min-w-0 gap-4"
                noValidate
                onSubmit={form.handleSubmit(({ displayName, ...details }) =>
                  save({
                    displayName,
                    operationId: crypto.randomUUID(),
                    ...(onboarding && { onboarding: details }),
                  }),
                )}
              >
                <p role="status" className="sr-only">
                  {operation === "save"
                    ? "Saving company settings…"
                    : operation === "check"
                      ? "Checking whether changes were saved…"
                      : ""}
                </p>
                <FieldGroup className="gap-4">
                  <TextField
                    label="Company display name"
                    error={form.formState.errors.displayName?.message}
                    id="display-name"
                    {...form.register("displayName", fieldOptions)}
                    maxLength={120}
                    readOnly={locked}
                  />
                  {onboarding && (
                    <>
                      <div className="onboarding-contact">
                        <TextField
                          label="Legal name (optional)"
                          {...form.register("legalName", fieldOptions)}
                          maxLength={180}
                          readOnly={locked}
                        />
                        <TextField
                          label="Parent company (optional)"
                          {...form.register("parentCompany", fieldOptions)}
                          maxLength={180}
                          readOnly={locked}
                        />
                      </div>
                      <TextField
                        label="Main contact (optional)"
                        {...form.register("mainContact", fieldOptions)}
                        maxLength={180}
                        readOnly={locked}
                      />
                      <Field>
                        <FieldLabel htmlFor="business-address">
                          Business address (optional)
                        </FieldLabel>
                        <Textarea
                          id="business-address"
                          {...form.register("businessAddress", fieldOptions)}
                          maxLength={500}
                          readOnly={locked}
                          rows={2}
                        />
                      </Field>
                    </>
                  )}
                </FieldGroup>
                {warning && <Message kind="warning">{warning}</Message>}
                {saved && !hasEdits && !confirmed && reachable && (
                  <p className="onboarding-saved">
                    Company details saved. You can return to this setup after signing out.
                  </p>
                )}
              </form>
            </>
          )}
        </Panel>
      </div>
      <aside className="onboarding-context" aria-label="Onboarding context">
        <h2>Installation</h2>
        <Term license={license} verified={reachable} />
        <div className="onboarding-next">
          <h2>Company name on permits</h2>
          <p className="font-semibold wrap-anywhere">
            {displayNamePreview?.trim() || "Enter a display name"}
          </p>
        </div>
      </aside>
      <StepActions
        notice={confirmed}
        busy={Boolean(operation)}
        dirty={hasEdits || Boolean(pending)}
        hint={
          pending
            ? "Save unconfirmed"
            : !saved && onboarding && !hasEdits
              ? "Save these details to continue"
              : undefined
        }
        canContinue={saved && !locked}
      >
        {settingsQuery.data && (
          <>
            {pending ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!reachable || operation === "save"}
                  pending={operation === "check"}
                  busyLabel="Checking…"
                  onClick={() => void check(pending)}
                >
                  Check whether saved
                </Button>
                {canRetry && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!reachable || operation === "check"}
                    pending={operation === "save"}
                    busyLabel="Saving…"
                    onClick={() => void save(pending)}
                  >
                    Retry save
                  </Button>
                )}
              </>
            ) : (
              <SaveStep
                busy={operation === "save"}
                disabled={!reachable || (!hasEdits && (!onboarding || saved))}
              >
                {onboarding ? "Save company details" : "Save changes"}
              </SaveStep>
            )}
          </>
        )}
      </StepActions>
    </>
  );
}

export function OnboardingTask({
  reachable,
  license,
}: {
  reachable: boolean;
  license: SetupState["license"];
}) {
  const { step, openStep } = useSetupStep();
  const [assignmentScope, setAssignmentScope] = useState<{ plantId: string; areaId?: string }>();
  switch (step) {
    case "company":
      return <Company reachable={reachable} license={license} />;
    case "levels":
      return <Hierarchy reachable={reachable} />;
    case "structure":
      return <Structure reachable={reachable} />;
    case "roles":
      return <Roles reachable={reachable} />;
    case "users":
      return <Users reachable={reachable} />;
    case "areas":
      return <Areas reachable={reachable} onScopeChange={setAssignmentScope} />;
    case "assignments":
      return <EmployeeAssignments reachable={reachable} initial={assignmentScope} />;
    case "contractors":
      return <Contractors reachable={reachable} />;
    case "review":
      return (
        <CompanyReview
          reachable={reachable}
          openStep={openStep}
          openArea={(plantId, areaId) => {
            setAssignmentScope({ plantId, areaId });
            openStep("assignments");
          }}
        />
      );
  }
}
