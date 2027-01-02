import { PermitWorkspace } from "./permit-workspace";
import { EmployeeWorkspace, employeeHomeTab } from "./employee-workspace";
import { clearPhoneAlerts } from "./phone-alerts";
import { OnboardingSteps, StepActions, SaveStep, useSetupStep } from "./onboarding-navigation";
import { InstallationSteps } from "@/components/installation-steps";
import { AccountMenu } from "@/components/account-menu";
import { AcceptHandoff, CompanyReview } from "./company-handoff";
import { Contractors } from "./contractors";
import { EmployeeAssignments } from "./employee-assignments";
import { Areas } from "./areas";
import { Users } from "./users";
import { Roles } from "./roles";
import { Structure } from "./structure";
import { Hierarchy } from "./hierarchy";
import { TextField } from "@/components/text-field";
import {
  downloadActivationRequest,
  importLicense,
  readCompanySettings,
  readReadiness,
  readSettingsOperation,
  readSetup,
  saveCompanySettings,
} from "@ptw/api-client";
import { zodResolver } from "@hookform/resolvers/zod";
import { onlineManager, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { createAuthClient } from "better-auth/react";
import { twoFactorClient } from "better-auth/client/plugins";
import { permitCacheKey, usePermitCacheSync } from "./permit-cache";
import { QRCodeSVG } from "qrcode.react";
import { Message } from "@/components/message";
import { Help } from "@/components/help";
import { Wordmark } from "@/components/wordmark";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";

const auth = createAuthClient({ plugins: [twoFactorClient()] });
const subscribeToConnection = (notify: () => void) => onlineManager.subscribe(notify);
const connectionIsOnline = () => onlineManager.isOnline();
type SetupState = Extract<Awaited<ReturnType<typeof readSetup>>, { status: 200 }>["data"];
type LicenseStatus = NonNullable<SetupState["license"]>["status"];

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

function rejected(data: unknown, fallback: string) {
  return new Error(
    data && typeof data === "object" && "title" in data && typeof data.title === "string"
      ? data.title
      : fallback,
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [title]);
  return (
    <section className="setup-task" aria-labelledby="setup-title">
      <h1 id="setup-title" ref={heading} tabIndex={-1}>
        {title}
      </h1>
      {children}
    </section>
  );
}

const signInSchema = z.object({
  email: z.email("Enter your company email"),
  password: z.string().min(1, "Enter your password"),
});

function SignIn({
  onDone,
  onChallenge,
  supportContact,
}: {
  onDone: () => Promise<unknown>;
  onChallenge: () => void;
  supportContact?: SetupState["supportContact"];
}) {
  const form = useForm({ resolver: zodResolver(signInSchema), shouldFocusError: false });
  const [failure, setFailure] = useState("");
  const summary = useRef<HTMLDivElement>(null);
  const focusedSummary = useRef(0);
  const [summaryRequest, setSummaryRequest] = useState(0);
  const { email, password } = form.formState.errors;
  const showSummary = summaryRequest > 0 && Boolean(email && password);
  useEffect(() => {
    if (!summaryRequest) focusedSummary.current = 0;
    if (showSummary && summaryRequest !== focusedSummary.current && summary.current) {
      summary.current.focus();
      focusedSummary.current = summaryRequest;
    }
  }, [showSummary, summaryRequest]);
  return (
    <Panel title="Sign in">
      <p className="setup-intro">Use your company email and password.</p>
      <form
        className="grid min-w-0 gap-4"
        noValidate
        onSubmit={form.handleSubmit(
          async (values) => {
            setSummaryRequest(0);
            setFailure("");
            try {
              const response = await auth.signIn.email(values);
              if (response.error)
                throw new Error(
                  response.error.status === 429
                    ? "Too many attempts. Wait before trying again."
                    : "Check your email and password.",
                );
              form.reset();
              if (
                response.data &&
                "twoFactorRedirect" in response.data &&
                response.data.twoFactorRedirect
              )
                onChallenge();
              else await onDone();
            } catch (error) {
              setFailure(errorText(error, "Could not sign in. Check your connection."));
            }
          },
          (errors) => {
            setFailure("");
            if (errors.email && errors.password) setSummaryRequest((request) => request + 1);
            else {
              setSummaryRequest(0);
              form.setFocus(errors.email ? "email" : "password");
            }
          },
        )}
      >
        {showSummary && (
          <Alert
            ref={summary}
            variant="destructive"
            role="group"
            aria-label="Check your sign-in details"
            tabIndex={-1}
          >
            <p className="font-semibold">Check your sign-in details</p>
            <ul className="list-disc ps-5 underline underline-offset-2">
              <li>
                <a href="#email">{email?.message}</a>
              </li>
              <li>
                <a href="#password">{password?.message}</a>
              </li>
            </ul>
          </Alert>
        )}
        <FieldGroup className="gap-4">
          <TextField
            label="Email"
            error={form.formState.errors.email?.message}
            id="email"
            type="email"
            autoComplete="username"
            {...form.register("email")}
          />
          <TextField
            label="Password"
            error={form.formState.errors.password?.message}
            id="password"
            type="password"
            autoComplete="current-password"
            {...form.register("password")}
          />
        </FieldGroup>
        {failure && <Message kind="error">{failure}</Message>}
        <div className="setup-actions">
          <Button type="submit" pending={form.formState.isSubmitting} busyLabel="Signing in…">
            Sign in
          </Button>
        </div>
      </form>
      <Help label="Can't sign in?">
        <p>Contact plant IT for help with your account.</p>
        {supportContact && (
          <p>
            Your company administrator is {supportContact.name}.{" "}
            <a className="underline wrap-anywhere" href={"mailto:" + supportContact.email}>
              {supportContact.email}
            </a>
          </p>
        )}
      </Help>
    </Panel>
  );
}

const totpSchema = z.object({ code: z.string().regex(/^\d{6}$/, "Enter a six-digit code") });
function CodeForm({ onDone }: { onDone: () => Promise<unknown> }) {
  const form = useForm({ resolver: zodResolver(totpSchema) });
  const [failure, setFailure] = useState("");
  return (
    <form
      className="grid min-w-0 gap-4"
      noValidate
      onSubmit={form.handleSubmit(async ({ code }) => {
        setFailure("");
        try {
          const { error } = await auth.twoFactor.verifyTotp({ code, trustDevice: false });
          if (error)
            throw new Error(
              error.status === 429
                ? "Too many attempts. Wait before trying again."
                : "The code could not be verified. Try the current code or sign in again.",
            );
          await onDone();
        } catch (error) {
          setFailure(errorText(error, "Could not verify the code"));
        }
      })}
    >
      <FieldGroup className="gap-4">
        <TextField
          label="Authenticator code"
          error={form.formState.errors.code?.message}
          id="authenticator-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          className="font-mono"
          maxLength={6}
          {...form.register("code")}
        />
      </FieldGroup>
      {failure && <Message kind="error">{failure}</Message>}
      <div className="setup-actions">
        <Button type="submit" pending={form.formState.isSubmitting} busyLabel="Verifying…">
          Verify code
        </Button>
      </div>
    </form>
  );
}

const enrollmentSchema = z.object({ password: z.string().min(1, "Enter your password") });
function Enroll({ onDone }: { onDone: () => Promise<unknown> }) {
  const form = useForm({ resolver: zodResolver(enrollmentSchema) });
  const [uri, setUri] = useState("");
  const [failure, setFailure] = useState("");
  return (
    <Panel title="Set up an authenticator">
      {uri ? (
        <>
          <p className="setup-intro">
            Scan this code with your authenticator app, then enter its six-digit code.
          </p>
          <QRCodeSVG
            className="setup-qr"
            value={uri}
            size={176}
            marginSize={4}
            title="Authenticator setup QR code"
          />
          <Help label="Enter the setup key instead">
            <code className="wrap-anywhere">{new URL(uri).searchParams.get("secret")}</code>
          </Help>
          <CodeForm onDone={onDone} />
        </>
      ) : (
        <>
          <p className="setup-intro">
            Confirm your password to generate an offline authenticator setup code.
          </p>
          <form
            className="grid min-w-0 gap-4"
            noValidate
            onSubmit={form.handleSubmit(async ({ password }) => {
              setFailure("");
              try {
                const result = await auth.twoFactor.enable({ password });
                if (
                  result.error ||
                  !result.data ||
                  !("totpURI" in result.data) ||
                  !result.data.totpURI
                ) {
                  throw new Error("Could not start enrollment. Check your password.");
                }
                form.reset();
                setUri(result.data.totpURI);
              } catch (error) {
                setFailure(errorText(error, "Could not start enrollment"));
              }
            })}
          >
            <FieldGroup className="gap-4">
              <TextField
                label="Confirm password"
                error={form.formState.errors.password?.message}
                id="confirm-password"
                type="password"
                autoComplete="current-password"
                {...form.register("password")}
              />
            </FieldGroup>
            {failure && <Message kind="error">{failure}</Message>}
            <div className="setup-actions">
              <Button
                type="submit"
                pending={form.formState.isSubmitting}
                busyLabel="Preparing setup…"
              >
                Show setup code
              </Button>
            </div>
          </form>
        </>
      )}
    </Panel>
  );
}

const licenseMessages: Record<LicenseStatus, string> = {
  active: "License active",
  expired: "The license has expired. Contact plant IT.",
  future: "The license term has not started.",
  "clock-untrusted": "Ask plant IT to check the server clock before continuing.",
  "not-installed": "No license has been installed.",
};

function Term({
  license,
  verified = true,
}: {
  license: SetupState["license"];
  verified?: boolean;
}) {
  if (!license?.startsAt || !license.endsAt) return null;
  const utc = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "UTC",
  });
  return (
    <dl className="setup-term" data-active={verified && license.status === "active"}>
      <dt>{verified ? licenseMessages[license.status] : "License status unverified"}</dt>
      <dd>
        <span>
          From <time dateTime={license.startsAt}>{utc.format(new Date(license.startsAt))} UTC</time>
        </span>
        <span>
          Until <time dateTime={license.endsAt}>{utc.format(new Date(license.endsAt))} UTC</time>
        </span>
      </dd>
    </dl>
  );
}

function Activate({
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
  const settingsQuery = useQuery({
    queryKey: ["company"],
    queryFn: async () => {
      const result = await readCompanySettings();
      if (result.status !== 200) throw rejected(result.data, "Could not load company settings");
      return result.data;
    },
  });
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
    queryClient.setQueryData(["company"], result);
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
        if (result.status === 401 || result.status === 403)
          await queryClient.invalidateQueries({ queryKey: ["setup"] });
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
        if (response.status === 401 || response.status === 403)
          await queryClient.invalidateQueries({ queryKey: ["setup"] });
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

function OnboardingTask({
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

function validNotice(value: unknown) {
  return typeof value === "string" &&
    (value === "inbox" || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value))
    ? value
    : undefined;
}

export function Setup() {
  const [launch, setLaunch] = useState(() => {
    const url = new URL(window.location.href);
    const notice = validNotice(
      new URLSearchParams(url.hash.slice(1)).get("notice") ?? url.searchParams.get("notice"),
    );
    return notice ? { notice, automatic: true } : undefined;
  });
  const clearLaunch = useCallback(() => setLaunch(undefined), []);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.data?.type !== "open-permit-notice") return;
      const notice = validNotice(event.data.notice);
      if (notice) {
        setLaunch({ notice, automatic: false });
        event.ports[0]?.postMessage("received");
      }
    };
    navigator.serviceWorker?.addEventListener("message", receive);
    return () => navigator.serviceWorker?.removeEventListener("message", receive);
  }, []);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const path = useLocation({ select: (location) => location.pathname });
  const [challenge, setChallenge] = useState(false);
  const [authFailure, setAuthFailure] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [pointer, setPointer] = useState(false);
  const [motionDestination, setMotionDestination] = useState<"activate" | "company">();
  const online = useSyncExternalStore(subscribeToConnection, connectionIsOnline);
  const state = useQuery({
    queryKey: ["setup"],
    refetchInterval: 15000,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    queryFn: async () => {
      const readiness = await readReadiness();
      if (readiness.status !== 200) throw new Error("The plant server is not ready.");
      const result = await readSetup();
      if (result.status !== 200)
        throw rejected(result.data, "The setup status could not be confirmed");
      return result.data;
    },
  });

  const stage = challenge ? "challenge" : state.data?.stage;
  const unverified = !online || state.isError || state.isPaused;
  const account = unverified || challenge ? undefined : state.data?.account;
  const activeStep =
    stage === "company" ? 2 : stage === "activate" || stage === "restricted" ? 1 : 0;
  useEffect(() => {
    if (stage && stage !== "company") {
      queryClient.removeQueries({ queryKey: ["company"] });
    }
  }, [stage, queryClient]);
  const companyAdminId = stage === "company" ? state.data?.companyAdminId : undefined;
  const clientAdmin = !!companyAdminId;
  const employeeAccess = stage === "member" ? state.data?.employeeWorkspace : undefined;
  usePermitCacheSync(
    employeeAccess?.employeeId ?? companyAdminId,
    clientAdmin,
    path === "/workspace" && !unverified,
  );
  const employeeHome = employeeAccess && employeeHomeTab(employeeAccess).id;
  const providerSetup = challenge ? undefined : state.data?.providerSetup;
  const employeeIdentity = useRef<string>(undefined);
  useEffect(() => {
    if (!employeeAccess) return;
    if (employeeIdentity.current && employeeIdentity.current !== employeeAccess.employeeId)
      clearLaunch();
    employeeIdentity.current = employeeAccess.employeeId;
  }, [employeeAccess, clearLaunch]);
  useEffect(() => {
    if (!stage || unverified) return;
    if (stage === "company" && path === "/onboarding") return;
    const destination =
      clientAdmin || employeeHome ? "/workspace" : stage === "company" ? "/onboarding" : "/";
    if (path !== destination)
      void navigate({
        to: destination,
        hash:
          employeeHome ||
          (destination === "/onboarding" && providerSetup?.handoffPending ? "review" : ""),
        replace: true,
      });
  }, [navigate, path, stage, unverified, clientAdmin, employeeHome, providerSetup?.handoffPending]);

  async function advance(destination: "activate" | "company") {
    setMotionDestination(pointer ? destination : undefined);
    const result = await state.refetch();
    if (result.data?.stage !== destination) setMotionDestination(undefined);
  }

  async function signedOut() {
    if (signingOut) return;
    setSigningOut(true);
    setMotionDestination(undefined);
    setAuthFailure("");
    try {
      const result = await auth.signOut();
      if (result.error) throw new Error("Sign-out could not be confirmed. Try again.");
      clearLaunch();
      void clearPhoneAlerts().catch(() => {});
      setChallenge(false);
      queryClient.removeQueries({ queryKey: ["company"] });
      queryClient.removeQueries({ queryKey: permitCacheKey });
      queryClient.setQueryData(["setup"], { stage: "sign-in" });
      await state.refetch();
    } catch (error) {
      setAuthFailure(errorText(error, "Could not sign out"));
    } finally {
      setSigningOut(false);
    }
  }

  if (path === "/workspace" && (clientAdmin || employeeAccess)) {
    const workspaceProps = {
      account,
      reachable: !unverified,
      authError: authFailure,
      signingOut,
      onSignOut: () => void signedOut(),
      onCheckConnection: () => void state.refetch(),
    };
    return employeeAccess ? (
      <EmployeeWorkspace
        key={employeeAccess.employeeId}
        {...workspaceProps}
        alertLaunch={launch ? { ...launch, clear: clearLaunch } : undefined}
        access={employeeAccess}
        verifiedAt={state.dataUpdatedAt}
      />
    ) : (
      <PermitWorkspace
        key={companyAdminId}
        {...workspaceProps}
        employeeId={companyAdminId!}
        verifiedAt={state.dataUpdatedAt}
        vehicleEntry={state.data?.vehicleEntry}
      />
    );
  }

  return (
    <>
      <header className="masthead" data-onboarding={stage === "company" || undefined}>
        <div className="masthead-inner">
          <div className="setup-identity">
            <Wordmark />
            {providerSetup && (
              <div className="setup-account" aria-label="Provider setup account">
                <span>Thaarei Ventures · Super Admin</span>
                <span>{providerSetup.clientName}</span>
              </div>
            )}
          </div>
          {clientAdmin && (
            <Link
              to="/workspace"
              className={buttonVariants({ variant: "outline", className: "setup-dashboard-link" })}
            >
              Back to dashboard
            </Link>
          )}
          {stage && !["bootstrap", "sign-in", "challenge"].includes(stage) && (
            <AccountMenu
              account={account}
              role={providerSetup ? "Super Admin" : clientAdmin ? "Company Admin" : undefined}
              signingOut={signingOut}
              onSignOut={() => void signedOut()}
            />
          )}
        </div>
      </header>
      <main
        className="setup"
        data-onboarding={stage === "company" || undefined}
        onPointerDownCapture={() => setPointer(true)}
        onKeyDownCapture={() => {
          setPointer(false);
          setMotionDestination(undefined);
        }}
      >
        <div className="setup-sheet">
          {stage === "company" ? (
            <OnboardingSteps />
          ) : stage === "bootstrap" ||
            stage === "enroll" ||
            stage === "activate" ||
            stage === "restricted" ? (
            <InstallationSteps
              current={activeStep}
              track={Boolean(!unverified && motionDestination && stage === motionDestination)}
            />
          ) : null}
          <div className={stage === "company" ? "levels-feedback" : "setup-content"}>
            {(authFailure || unverified) && (
              <div className="setup-feedback">
                {authFailure && <Message kind="error">{authFailure}</Message>}
                {unverified && state.data && (
                  <Message kind="warning">
                    Plant server unreachable or not ready. Status unverified. Last confirmed{" "}
                    {new Date(state.dataUpdatedAt).toLocaleTimeString()}.
                  </Message>
                )}
                {unverified && (
                  <Button type="button" variant="outline" onClick={() => void state.refetch()}>
                    Check connection
                  </Button>
                )}
              </div>
            )}
            {!stage &&
              (state.isPending ? (
                <Panel title="Connecting">
                  <p role="status">Checking the plant server…</p>
                </Panel>
              ) : (
                <Panel title="Plant server unavailable">
                  <p>Check your connection or ask plant IT to check the installation.</p>
                </Panel>
              ))}
            {stage === "bootstrap" && (
              <Panel title="Provision the installation">
                <p className="setup-intro">
                  Thaarei Ventures and plant IT use the local bootstrap command to create the named
                  Super Admin account for this installation.
                </p>
                <div className="setup-actions">
                  <Button type="button" onClick={() => void state.refetch()}>
                    Check setup status
                  </Button>
                </div>
              </Panel>
            )}
            {stage === "sign-in" && (
              <SignIn
                onDone={state.refetch}
                onChallenge={() => setChallenge(true)}
                supportContact={state.data?.supportContact}
              />
            )}
            {stage === "enroll" && <Enroll onDone={() => advance("activate")} />}
            {stage === "member" && (
              <Panel title="Account ready">
                <p>
                  Your sign-in is set up. Contact your administrator about your permit area
                  assignments.
                </p>
              </Panel>
            )}
            {stage === "handoff" && (
              <AcceptHandoff
                reachable={!unverified}
                onAccepted={async () => {
                  queryClient.removeQueries({ queryKey: ["company"] });
                  const result = await state.refetch();
                  if (result.data?.onboardingComplete) {
                    await navigate({ to: "/workspace", replace: true });
                  }
                }}
              />
            )}
            {stage === "member-restricted" && (
              <Panel title="Access restricted">
                <p>An active license and trusted plant clock are required. Contact plant IT.</p>
              </Panel>
            )}
            {stage === "unauthorized" && (
              <Panel title="Administration unavailable">
                <p className="setup-intro">
                  This account is not assigned to installation administration. Contact plant IT.
                </p>
              </Panel>
            )}
            {(stage === "challenge" || stage === "verify") && (
              <Panel title="Verify your authenticator">
                <p className="setup-intro">Enter the six-digit code from your authenticator app.</p>
                <CodeForm
                  onDone={async () => {
                    setChallenge(false);
                    await state.refetch();
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  className="justify-self-start"
                  pending={signingOut}
                  busyLabel="Signing out…"
                  onClick={() => void signedOut()}
                >
                  Back to sign in
                </Button>
              </Panel>
            )}
            {(stage === "activate" || stage === "restricted") && state.data && (
              <Activate
                state={state.data}
                reachable={!unverified}
                onDone={() => advance("company")}
              />
            )}
          </div>
          {stage === "company" && (
            <OnboardingTask reachable={!unverified} license={state.data?.license} />
          )}
        </div>
      </main>
    </>
  );
}
