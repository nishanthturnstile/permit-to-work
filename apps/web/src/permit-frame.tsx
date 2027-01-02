import { Notifications, type AlertLaunch } from "./notifications";
import { Link } from "@tanstack/react-router";
import type { ReadSetup200Account } from "@ptw/api-client";
import type { LucideIcon } from "lucide-react";
import { TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccountMenu } from "@/components/account-menu";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Message } from "@/components/message";
import { Wordmark } from "@/components/wordmark";
import "./permit-workspace.css";

export type WorkspaceProps = {
  alertLaunch?: AlertLaunch;
  account?: ReadSetup200Account;
  reachable: boolean;
  permitPaused?: boolean;
  authError: string;
  signingOut: boolean;
  onSignOut: () => void;
  onCheckConnection: () => void;
};

export function PermitPauseNotice() {
  return (
    <Alert variant="warning">
      <TriangleAlert aria-hidden="true" />
      <div>
        <strong>Digital permit actions paused</strong>
        <p>Follow the plant contingency procedure until digital operations reopen.</p>
      </div>
    </Alert>
  );
}

type FrameProps = WorkspaceProps & {
  destinations: ReadonlyArray<{ id: string; label: string; icon: LucideIcon }>;
  currentNav: string;
  title: string;
  companyName?: string;
  notificationEmployee?: string;
  accountRole: string;
  canManageCompany?: boolean;
  homeHash?: string;
  beforeHeading?: ReactNode;
  headingAction?: ReactNode;
  children: ReactNode;
};

export function PermitFrame({
  permitPaused,
  notificationEmployee,
  alertLaunch,
  destinations,
  currentNav,
  title,
  companyName,
  account,
  accountRole,
  canManageCompany,
  homeHash,
  beforeHeading,
  headingAction,
  reachable,
  authError,
  signingOut,
  onSignOut,
  onCheckConnection,
  children,
}: FrameProps) {
  const [settings, setSettings] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [title]);

  return (
    <div className="permit-workspace">
      <a
        href="#workspace-main"
        className="permit-skip"
        onClick={(event) => {
          event.preventDefault();
          main.current?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="permit-topbar">
        <div className="permit-topbar-inner">
          <Link
            to="/workspace"
            search={{}}
            hash={homeHash}
            aria-label={canManageCompany ? "Permit to Work dashboard" : "Permit to Work home"}
            className="permit-brand"
          >
            <Wordmark companyName={companyName} />
          </Link>
          {notificationEmployee && reachable && !permitPaused && (
            <Notifications
              employeeId={notificationEmployee}
              launch={alertLaunch}
              settings={settings}
              onSettings={setSettings}
            />
          )}
          <AccountMenu
            onPhoneAlerts={
              notificationEmployee && reachable && !permitPaused
                ? () => setSettings(true)
                : undefined
            }
            account={account}
            role={accountRole}
            companyName={companyName}
            canManageCompany={canManageCompany && reachable}
            signingOut={signingOut}
            onSignOut={onSignOut}
          />
        </div>
      </header>
      <div className="permit-frame">
        <nav className="permit-nav" aria-label="Permit workspace">
          <ul>
            {destinations.map(({ id, label, icon: Icon }) => (
              <li key={id}>
                <Link
                  to="/workspace"
                  search={{}}
                  hash={id}
                  activeOptions={{ exact: true, includeHash: true }}
                  aria-current={currentNav === id ? "page" : undefined}
                >
                  <Icon size={20} aria-hidden="true" />
                  <span>{label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <main id="workspace-main" className="permit-main" tabIndex={-1} ref={main}>
          <div className="permit-main-heading">
            {beforeHeading}
            <div className="permit-title-row">
              <div>
                <h1 ref={heading} tabIndex={-1}>
                  {title}
                </h1>
              </div>
              {headingAction}
            </div>
          </div>
          {authError && <Message kind="error">{authError}</Message>}
          {permitPaused && <PermitPauseNotice />}
          {reachable ? (
            children
          ) : (
            <section className="grid justify-items-start gap-3">
              <Alert variant="warning">
                <TriangleAlert aria-hidden="true" />
                <div>
                  <strong>Plant server unreachable</strong>
                  <p>Status unverified.</p>
                </div>
              </Alert>
              <Button variant="outline" onClick={onCheckConnection}>
                Check connection
              </Button>
              {children}
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
