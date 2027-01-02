import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useForm, useFormState } from "react-hook-form";
import { regexes } from "zod/v4/core";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AccountMenu } from "@/components/account-menu";
import { Help } from "@/components/help";
import { InstallationSteps } from "@/components/installation-steps";
import { Message } from "@/components/message";
import { TextField } from "@/components/text-field";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Wordmark } from "@/components/wordmark";
import { auth } from "./auth-client";
import { companySettingsQuery } from "./company-queries";
import { OnboardingSteps } from "./onboarding-navigation";
import { usePermitCacheSync } from "./permit-cache";
import { Panel } from "./setup-panel";
const loadOfflineStore = () => import("./offline-store");
import {
  employeeHomeTab,
  errorText,
  privateScope,
  sessionChangeChannel,
  setupKey,
  SetupQueryClient,
  setupQueryOptions,
  useSetupCutoff,
  type SetupState,
} from "./setup-status";

const AcceptHandoff = lazy(() =>
  import("./company-handoff").then(({ AcceptHandoff }) => ({ default: AcceptHandoff })),
);
const Activate = lazy(() =>
  import("./setup-license").then(({ Activate }) => ({ default: Activate })),
);
const CodeForm = lazy(() => import("./setup-mfa").then(({ CodeForm }) => ({ default: CodeForm })));
const Enroll = lazy(() => import("./setup-mfa").then(({ Enroll }) => ({ default: Enroll })));
const EmployeeWorkspace = lazy(() =>
  import("./employee-workspace").then(({ EmployeeWorkspace }) => ({ default: EmployeeWorkspace })),
);
const OnboardingTask = lazy(() =>
  import("./company-onboarding").then(({ OnboardingTask }) => ({ default: OnboardingTask })),
);
const PermitWorkspace = lazy(() =>
  import("./permit-workspace").then(({ PermitWorkspace }) => ({ default: PermitWorkspace })),
);

let connectionSnapshot = { online: onlineManager.isOnline(), since: 0 };
const subscribeToConnection = (notify: () => void) =>
  onlineManager.subscribe((online) => {
    if (connectionSnapshot.online !== online)
      connectionSnapshot = { online, since: performance.now() };
    notify();
  });
const readConnection = () => connectionSnapshot;

function clearPhoneAlerts() {
  return import("./phone-alert-subscription")
    .then((module) => module.clearPhoneAlerts())
    .catch(() => {});
}

function notifySessionChange() {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(sessionChangeChannel);
  channel.postMessage("changed");
  channel.close();
}

function createPrivateCache(scope: ReturnType<typeof privateScope>) {
  return {
    scope,
    mountKey: scope.key,
    client: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  };
}

type SignInFields = { email: string; password: string };

async function signIn(values: SignInFields) {
  const response = await auth.signIn.email(values);
  if (response.error)
    throw new Error(
      response.error.status === 429
        ? "Too many attempts. Wait before trying again."
        : "Check your email and password.",
    );
  return response.data && "twoFactorRedirect" in response.data && response.data.twoFactorRedirect;
}

function SignIn({
  onDone,
  onChallenge,
  supportContact,
}: {
  onDone: () => Promise<unknown>;
  onChallenge: () => void;
  supportContact?: SetupState["supportContact"];
}) {
  const { control, handleSubmit, register, reset, setFocus } = useForm<SignInFields>({
    defaultValues: { email: "", password: "" },
    shouldFocusError: false,
  });
  const { errors, isSubmitting } = useFormState({ control });
  const [failure, setFailure] = useState("");
  const summary = useRef<HTMLDivElement>(null);
  const focusedSummary = useRef(0);
  const [summaryRequest, setSummaryRequest] = useState(0);
  const { email, password } = errors;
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
        onSubmit={handleSubmit(
          async (values) => {
            setSummaryRequest(0);
            setFailure("");
            try {
              const challenge = await signIn(values);
              reset();
              if (challenge) onChallenge();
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
              setFocus(errors.email ? "email" : "password");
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
            error={email?.message}
            id="email"
            type="email"
            autoComplete="username"
            {...register("email", {
              required: "Enter your company email",
              pattern: { value: regexes.email, message: "Enter your company email" },
            })}
          />
          <TextField
            label="Password"
            error={password?.message}
            id="password"
            type="password"
            autoComplete="current-password"
            {...register("password", { required: "Enter your password" })}
          />
        </FieldGroup>
        {failure && <Message kind="error">{failure}</Message>}
        <div className="setup-actions">
          <Button type="submit" pending={isSubmitting} busyLabel="Signing in…">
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
  const setupClient = useQueryClient();
  const navigate = useNavigate();
  const path = useLocation({ select: (location) => location.pathname });
  const companyDetails = useLocation({
    select: (location) =>
      location.pathname === "/onboarding" && (!location.hash || location.hash === "company"),
  });
  const [challenge, setChallenge] = useState(false);
  const [authFailure, setAuthFailure] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [pointer, setPointer] = useState(false);
  const [motionDestination, setMotionDestination] = useState<"activate" | "company">();
  const connection = useSyncExternalStore(subscribeToConnection, readConnection);
  const { online, since } = connection;
  const state = useQuery(setupQueryOptions);
  const { refetch: refreshSetup } = state;
  useEffect(() => {
    if (online && since > 0) void refreshSetup();
  }, [online, since, refreshSetup]);
  const scope = privateScope(state.data);
  const [cache, setCache] = useState(() => createPrivateCache(scope));
  if (cache.scope.key !== scope.key) {
    // A new draft area does not invalidate authority over an editor already open.
    const keepsDraftAccess =
      cache.scope.viewer === scope.viewer &&
      cache.scope.draftAreas.every((area) => scope.draftAreas.includes(area));
    setCache(keepsDraftAccess ? { ...cache, scope } : createPrivateCache(scope));
  }
  const privateClient = cache.client;
  useEffect(() => () => privateClient.clear(), [privateClient]);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(sessionChangeChannel);
    channel.onmessage = (event) => {
      if (event.data !== "changed") return;
      clearLaunch();
      setChallenge(false);
      void setupClient.resetQueries({ queryKey: setupKey });
    };
    return () => channel.close();
  }, [clearLaunch, setupClient]);

  const stage = challenge ? "challenge" : state.data?.stage;
  const cutoff = useSetupCutoff(state.data?.accessDeadline, state.refetch);
  const unverified =
    !online ||
    !state.data ||
    state.data.verifiedSince < connection.since ||
    state.isError ||
    state.isPaused ||
    cutoff;
  useEffect(() => {
    if (stage === "company" && companyDetails && !unverified)
      void cache.client.prefetchQuery(companySettingsQuery);
  }, [cache, companyDetails, stage, unverified]);
  const account = unverified || challenge ? undefined : state.data?.account;
  const activeStep =
    stage === "company" ? 2 : stage === "activate" || stage === "restricted" ? 1 : 0;
  const companyAdminId = stage === "company" ? state.data?.companyAdminId : undefined;
  const clientAdmin = !!companyAdminId;
  const employeeAccess = stage === "member" ? state.data?.employeeWorkspace : undefined;
  const offlinePolicy = employeeAccess?.offlineDrafts;
  const offlineScope = employeeAccess
    ? employeeAccess.storageScope + "/" + employeeAccess.employeeId
    : undefined;
  const previousOfflineScope = useRef<string>(undefined);
  const pause = !!state.data?.permitPause;
  const offlineCutoff = useSetupCutoff(
    offlinePolicy?.enrolled ? state.dataUpdatedAt + offlinePolicy.editForMs : undefined,
    state.refetch,
  );
  useEffect(() => {
    if (unverified || !state.data || state.isFetching) return;
    const previous = previousOfflineScope.current;
    if (
      previous &&
      ((offlineScope && previous !== offlineScope) ||
        stage === "unauthorized" ||
        stage === "company")
    )
      void loadOfflineStore()
        .then(({ clearLocal }) => clearLocal(previous))
        .catch(() => {});
    if (offlineScope && !offlinePolicy?.enrolled)
      void loadOfflineStore()
        .then(({ clearLocal }) => clearLocal(offlineScope, true))
        .catch(() => {});
    if (offlineScope) previousOfflineScope.current = offlineScope;
  }, [offlinePolicy?.enrolled, offlineScope, stage, state.data, state.isFetching, unverified]);
  usePermitCacheSync(
    cache.client,
    setupClient,
    employeeAccess?.employeeId ?? companyAdminId,
    clientAdmin,
    path === "/workspace" && !unverified,
  );
  const employeeHome = employeeAccess && employeeHomeTab(employeeAccess);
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
    if (offlineScope) {
      const pending = await loadOfflineStore()
        .then(({ listLocal }) => listLocal("drafts", offlineScope))
        .catch(() => []);
      if (
        pending.some((draft) => draft.data) &&
        !window.confirm("There are unsynced drafts on this device. Discard them and sign out?")
      ) {
        setSigningOut(false);
        return;
      }
    }
    setMotionDestination(undefined);
    setAuthFailure("");
    await auth
      .signOut()
      .then(async (result) => {
        if (result.error) {
          setAuthFailure("Sign-out could not be confirmed. Try again.");
          return;
        }
        clearLaunch();
        if (offlineScope)
          await loadOfflineStore()
            .then(({ clearLocal }) => clearLocal(offlineScope))
            .catch(() => {});
        void clearPhoneAlerts();
        setChallenge(false);
        await setupClient.cancelQueries({ queryKey: setupKey });
        setupClient.setQueryData(setupKey, { stage: "sign-in" });
        cache.client.clear();
        notifySessionChange();
        await state.refetch();
      })
      .catch((error) => setAuthFailure(errorText(error, "Could not sign out")))
      .finally(() => setSigningOut(false));
  }

  function screen() {
    if (path === "/workspace" && (clientAdmin || employeeAccess)) {
      const workspaceProps = {
        account,
        reachable: !unverified,
        permitPaused: pause,
        authError: authFailure,
        signingOut,
        onSignOut: () => void signedOut(),
        onCheckConnection: () => void state.refetch(),
      };
      return (
        <Suspense fallback={<p role="status">Loading the workspace…</p>}>
          {employeeAccess && offlineScope ? (
            <EmployeeWorkspace
              key={offlineScope}
              {...workspaceProps}
              alertLaunch={launch ? { ...launch, clear: clearLaunch } : undefined}
              access={employeeAccess}
              offlineScope={offlineScope}
              workingOffline={
                !!offlinePolicy?.enrolled && !offlineCutoff && !cutoff && !pause && unverified
              }
            />
          ) : (
            <PermitWorkspace
              key={companyAdminId}
              {...workspaceProps}
              employeeId={companyAdminId!}
              vehicleEntry={state.data?.vehicleEntry}
            />
          )}
        </Suspense>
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
                className={buttonVariants({
                  variant: "outline",
                  className: "setup-dashboard-link",
                })}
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
              <Suspense fallback={<p role="status">Loading…</p>}>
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
                      Thaarei Ventures and plant IT use the local bootstrap command to create the
                      named Super Admin account for this installation.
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
                    onDone={async () => {
                      notifySessionChange();
                      await state.refetch();
                    }}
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
                    <p className="setup-intro">
                      Enter the six-digit code from your authenticator app.
                    </p>
                    <CodeForm
                      onDone={async () => {
                        setChallenge(false);
                        notifySessionChange();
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
              </Suspense>
            </div>
            <Suspense fallback={<p role="status">Loading company setup…</p>}>
              {stage === "company" && (
                <OnboardingTask reachable={!unverified} license={state.data?.license} />
              )}
            </Suspense>
          </div>
        </main>
      </>
    );
  }

  return (
    <SetupQueryClient.Provider value={setupClient}>
      <QueryClientProvider client={cache.client} key={cache.mountKey}>
        {screen()}
      </QueryClientProvider>
    </SetupQueryClient.Provider>
  );
}
