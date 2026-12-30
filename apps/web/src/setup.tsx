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
import { createAuthClient } from "better-auth/react";
import { twoFactorClient } from "better-auth/client/plugins";
import { QRCodeSVG } from "qrcode.react";
import { Check, ChevronDown, CircleAlert, Info, TriangleAlert } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useForm } from "react-hook-form";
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

const messageStyles = {
  error: { icon: CircleAlert, variant: "destructive", role: "alert" },
  warning: { icon: TriangleAlert, variant: "warning", role: "alert" },
  success: { icon: Check, variant: "success", role: "status" },
  info: { icon: Info, variant: "default", role: "status" },
} as const;

function Message({
  children,
  kind,
  animate = false,
}: {
  children: ReactNode;
  kind: keyof typeof messageStyles;
  animate?: boolean;
}) {
  const { icon: Icon, variant, role } = messageStyles[kind];
  return (
    <Alert variant={variant} role={role}>
      <Icon
        aria-hidden="true"
        className={kind === "success" ? "setup-confirmation-icon" : undefined}
        data-enter={animate}
      />
      <span>{children}</span>
    </Alert>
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

function Help({ label, children }: { label: string; children: ReactNode }) {
  const [pointer, setPointer] = useState(false);
  return (
    <Collapsible className="setup-disclosure" data-pointer={pointer}>
      <CollapsibleTrigger
        render={<Button type="button" variant="ghost" />}
        onPointerDown={() => setPointer(true)}
        onKeyDown={() => setPointer(false)}
      >
        <span>{label}</span>
        <ChevronDown data-icon="inline-end" aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent className="setup-disclosure-content">{children}</CollapsibleContent>
    </Collapsible>
  );
}

const signInSchema = z.object({
  email: z.email("Enter your administrator email"),
  password: z.string().min(1, "Enter your password"),
});

function SignIn({
  onDone,
  onChallenge,
}: {
  onDone: () => Promise<unknown>;
  onChallenge: () => void;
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
      <p className="setup-intro">
        Use your named administrator account to set up this installation.
      </p>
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
          <Field data-invalid={Boolean(form.formState.errors.email)}>
            <FieldLabel htmlFor="email">Administrator email</FieldLabel>
            <Input
              id="email"
              type="email"
              autoComplete="username"
              {...form.register("email")}
              aria-invalid={Boolean(form.formState.errors.email)}
              aria-describedby={form.formState.errors.email ? "email-error" : undefined}
            />
            <FieldError id="email-error" errors={[form.formState.errors.email]} role={undefined} />
          </Field>
          <Field data-invalid={Boolean(form.formState.errors.password)}>
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              {...form.register("password")}
              aria-invalid={Boolean(form.formState.errors.password)}
              aria-describedby={form.formState.errors.password ? "password-error" : undefined}
            />
            <FieldError
              id="password-error"
              errors={[form.formState.errors.password]}
              role={undefined}
            />
          </Field>
        </FieldGroup>
        {failure && <Message kind="error">{failure}</Message>}
        <div className="setup-actions">
          <Button type="submit" pending={form.formState.isSubmitting} busyLabel="Signing in…">
            Sign in
          </Button>
        </div>
      </form>
      <Help label="Can't sign in?">
        <p>
          Contact plant IT. They can reset your administrator credentials locally without internet
          or email.
        </p>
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
        <Field data-invalid={Boolean(form.formState.errors.code)}>
          <FieldLabel htmlFor="authenticator-code">Authenticator code</FieldLabel>
          <Input
            id="authenticator-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            {...form.register("code")}
            aria-invalid={Boolean(form.formState.errors.code)}
            aria-describedby={form.formState.errors.code ? "code-error" : undefined}
          />
          <FieldError id="code-error" errors={[form.formState.errors.code]} role={undefined} />
        </Field>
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
              <Field data-invalid={Boolean(form.formState.errors.password)}>
                <FieldLabel htmlFor="confirm-password">Confirm password</FieldLabel>
                <Input
                  id="confirm-password"
                  type="password"
                  autoComplete="current-password"
                  {...form.register("password")}
                  aria-invalid={Boolean(form.formState.errors.password)}
                  aria-describedby={form.formState.errors.password ? "confirm-error" : undefined}
                />
                <FieldError
                  id="confirm-error"
                  errors={[form.formState.errors.password]}
                  role={undefined}
                />
              </Field>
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
});
type Save = { displayName: string; operationId: string };

function Company({
  license,
  reachable,
  pointer,
}: {
  license: SetupState["license"];
  reachable: boolean;
  pointer: boolean;
}) {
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
    defaultValues: { displayName: "" },
  });
  const [warning, setWarning] = useState("");
  const [confirmed, setConfirmed] = useState("");
  const [pending, setPending] = useState<Save>();
  const [canRetry, setCanRetry] = useState(false);
  const [operation, setOperation] = useState<"save" | "check">();
  const { reset } = form;
  const hasEdits = form.formState.isDirty;

  useEffect(() => {
    if (settingsQuery.data && !hasEdits) reset(settingsQuery.data);
  }, [settingsQuery.data, hasEdits, reset]);

  function accept(result: { displayName: string }) {
    queryClient.setQueryData(["company"], result);
    reset(result);
    setPending(undefined);
    setCanRetry(false);
    setWarning("");
    setConfirmed("Company settings saved.");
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
    <Panel title="Company settings">
      <Term license={license} verified={reachable} />
      {settingsQuery.isPending && <p role="status">Loading company settings…</p>}
      {settingsQuery.isError && (
        <Message kind="error">
          {errorText(settingsQuery.error, "Company settings are unavailable.")}
        </Message>
      )}
      {settingsQuery.data && (
        <form
          className="grid min-w-0 gap-4"
          noValidate
          onSubmit={form.handleSubmit(({ displayName }) =>
            save({ displayName, operationId: crypto.randomUUID() }),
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
            <Field data-invalid={Boolean(form.formState.errors.displayName)}>
              <FieldLabel htmlFor="display-name">Company display name</FieldLabel>
              <Input
                id="display-name"
                {...form.register("displayName", { onChange: () => setConfirmed("") })}
                maxLength={120}
                readOnly={Boolean(pending || operation) || !reachable}
                aria-invalid={Boolean(form.formState.errors.displayName)}
                aria-describedby={form.formState.errors.displayName ? "name-error" : undefined}
              />
              <FieldError
                id="name-error"
                errors={[form.formState.errors.displayName]}
                role={undefined}
              />
            </Field>
          </FieldGroup>
          <div className="setup-actions">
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
              <Button
                type="submit"
                disabled={!reachable || !form.formState.isDirty}
                pending={operation === "save"}
                busyLabel="Saving…"
              >
                Save changes
              </Button>
            )}
          </div>
          {warning && <Message kind="warning">{warning}</Message>}
          {confirmed && (
            <Message kind="success" animate={pointer}>
              {confirmed}
            </Message>
          )}
        </form>
      )}
    </Panel>
  );
}

export function Setup() {
  const queryClient = useQueryClient();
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
  const activeStep =
    stage === "company" ? 2 : stage === "activate" || stage === "restricted" ? 1 : 0;
  useEffect(() => {
    if (stage && stage !== "company") queryClient.removeQueries({ queryKey: ["company"] });
  }, [stage, queryClient]);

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
      setChallenge(false);
      queryClient.removeQueries({ queryKey: ["company"] });
      queryClient.setQueryData(["setup"], { stage: "sign-in" });
      await state.refetch();
    } catch (error) {
      setAuthFailure(errorText(error, "Could not sign out"));
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <>
      <header className="masthead">
        <div className="masthead-inner">
          <span className="wordmark">
            <span className="wordmark-marker" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            Permit to Work
          </span>
          {stage && !["bootstrap", "sign-in", "challenge"].includes(stage) && (
            <Button
              type="button"
              variant="ghost"
              pending={signingOut}
              busyLabel="Signing out…"
              onClick={() => void signedOut()}
            >
              Sign out
            </Button>
          )}
        </div>
      </header>
      <main
        className="setup"
        onPointerDownCapture={() => setPointer(true)}
        onKeyDownCapture={() => {
          setPointer(false);
          setMotionDestination(undefined);
        }}
      >
        <div className="setup-sheet">
          <div
            className="setup-steps"
            data-current={activeStep}
            data-track={Boolean(!unverified && motionDestination && stage === motionDestination)}
          >
            <ol aria-label="Installation steps">
              {["Access", "Activation", "Company"].map((label, index) => (
                <li key={label} aria-current={activeStep === index ? "step" : undefined}>
                  {label}
                </li>
              ))}
            </ol>
            <span className="setup-index" aria-hidden="true" />
          </div>
          <div className="setup-content">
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
                  Ask plant IT to run the local bootstrap command and create your named
                  administrator account.
                </p>
                <Button
                  type="button"
                  className="justify-self-start"
                  onClick={() => void state.refetch()}
                >
                  Check setup status
                </Button>
              </Panel>
            )}
            {stage === "sign-in" && (
              <SignIn onDone={state.refetch} onChallenge={() => setChallenge(true)} />
            )}
            {stage === "enroll" && <Enroll onDone={() => advance("activate")} />}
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
            {stage === "company" && (
              <Company license={state.data?.license} reachable={!unverified} pointer={pointer} />
            )}
          </div>
        </div>
      </main>
    </>
  );
}
