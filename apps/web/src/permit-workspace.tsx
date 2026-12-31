import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import type { ReadCompanyReview200 } from "@ptw/api-client";
import { ArrowLeft, ArrowRight, Building2, ClipboardList, House } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Message } from "@/components/message";
import { Wordmark } from "@/components/wordmark";
import { companyReviewKey, loadCompanyReview } from "./company-handoff";

const destinations = [
  { id: "", label: "Dashboard", icon: House },
  { id: "register", label: "Register", icon: ClipboardList },
  { id: "company", label: "Company", icon: Building2 },
] as const;

const companyLinks = [
  { id: "", label: "Company details" },
  { id: "levels", label: "Hierarchy levels" },
  { id: "structure", label: "Organization structure" },
  { id: "roles", label: "Roles and permissions" },
  { id: "users", label: "Users" },
  { id: "areas", label: "Areas" },
  { id: "assignments", label: "Employee area assignments" },
  { id: "contractors", label: "Contractors" },
  { id: "review", label: "Review and handoff" },
];

type Review = ReadCompanyReview200;
type WorkspaceProps = {
  reachable: boolean;
  authError: string;
  signingOut: boolean;
  onSignOut: () => void;
  onCheckConnection: () => void;
};

function plantCoverage(data: Review) {
  const plants = new Map<string, { name: string; areas: number; gaps: number }>();
  for (const area of data.areas) {
    const plant = plants.get(area.plantId) ?? { name: area.plant, areas: 0, gaps: 0 };
    if (area.id !== area.plantId) {
      plant.areas++;
      if (!area.owner.covered || (area.secondApprover.name && !area.secondApprover.covered)) {
        plant.gaps++;
      }
    }
    plants.set(area.plantId, plant);
  }
  return [...plants.entries()].sort(([, first], [, second]) =>
    first.name.localeCompare(second.name, undefined, { numeric: true }),
  );
}

function Dashboard({ data }: { data: Review }) {
  const plants = plantCoverage(data);
  const namedAreas = plants.reduce((count, [, plant]) => count + plant.areas, 0);
  const gaps = plants.reduce((count, [, plant]) => count + plant.gaps, 0);

  return (
    <div className="permit-dashboard">
      <section className="permit-status-section" aria-labelledby="readiness-title">
        <h2 id="readiness-title">Installation readiness</h2>
        <dl className="permit-status-list">
          <div>
            <dt>Company setup</dt>
            <dd>{data.ready ? "Complete" : "Requires attention"}</dd>
          </div>
          <div>
            <dt>Administrator handoff</dt>
            <dd>{data.offer?.acceptedAt ? "Accepted" : "Pending"}</dd>
          </div>
          <div>
            <dt>Live permit work</dt>
            <dd>Commissioning pending</dd>
          </div>
        </dl>
      </section>

      <section className="permit-next" aria-labelledby="permit-next-title">
        <ClipboardList size={24} aria-hidden="true" />
        <div>
          <h2 id="permit-next-title">Permit and incident overview</h2>
          <p>
            Monitor permit activity across the company. Incident totals will appear here when
            incident records are available.
          </p>
          <Link to="/workspace" hash="register" className={buttonVariants({ variant: "outline" })}>
            Open permit register <ArrowRight aria-hidden="true" />
          </Link>
        </div>
      </section>

      <section className="permit-coverage" aria-labelledby="plant-coverage-title">
        <div className="permit-section-heading">
          <div>
            <h2 id="plant-coverage-title">Approval coverage</h2>
            <p>
              {namedAreas - gaps} of {namedAreas} named areas covered across {plants.length}{" "}
              {plants.length === 1 ? "plant" : "plants"}.
            </p>
          </div>
          <Link to="/onboarding" hash="review" className={buttonVariants({ variant: "ghost" })}>
            Review coverage <ArrowRight aria-hidden="true" />
          </Link>
        </div>
        <ul className="permit-plant-list">
          {plants.map(([id, plant]) => (
            <li key={id}>
              <Building2 size={20} aria-hidden="true" />
              <div>
                <strong>{plant.name}</strong>
                <p>
                  {plant.areas} named {plant.areas === 1 ? "area" : "areas"}
                </p>
              </div>
              <span
                className={plant.gaps ? "text-warning" : plant.areas ? "text-success" : undefined}
              >
                {plant.gaps
                  ? `${plant.gaps} need coverage`
                  : plant.areas
                    ? "Covered"
                    : "No named areas"}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function PermitWorkspace({
  reachable,
  authError,
  signingOut,
  onSignOut,
  onCheckConnection,
}: WorkspaceProps) {
  const hash = useLocation({ select: (location) => location.hash });
  const tab = destinations.find((item) => item.id === hash);
  const procedures = hash === "procedures";
  const title = procedures ? "Permit procedures" : (tab?.label ?? "Dashboard");
  const currentNav = procedures ? "company" : (tab?.id ?? "");
  const heading = useRef<HTMLHeadingElement>(null);
  const main = useRef<HTMLElement>(null);
  const review = useQuery({
    queryKey: companyReviewKey,
    queryFn: loadCompanyReview,
    enabled: reachable,
    refetchInterval: 15000,
    staleTime: 0,
  });
  const data = reachable && !review.isError ? review.data : undefined;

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
          <Link to="/workspace" aria-label="Permit to Work dashboard" className="permit-brand">
            <Wordmark />
          </Link>
          <span className="permit-account">Company admin</span>
          <Button variant="ghost" pending={signingOut} busyLabel="Signing out…" onClick={onSignOut}>
            Sign out
          </Button>
        </div>
      </header>
      <div className="permit-frame">
        <nav className="permit-nav" aria-label="Permit workspace">
          <ul>
            {destinations.map(({ id, label, icon: Icon }) => (
              <li key={label}>
                <Link
                  to="/workspace"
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
            {procedures && (
              <Link to="/workspace" hash="company" className={buttonVariants({ variant: "ghost" })}>
                <ArrowLeft aria-hidden="true" /> Company
              </Link>
            )}
            <h1 ref={heading} tabIndex={-1}>
              {title}
            </h1>
            {data?.companyName && <p>{data.companyName}</p>}
          </div>

          {authError && <Message kind="error">{authError}</Message>}
          {!reachable ? (
            <div className="grid justify-items-start gap-3">
              <Message kind="warning">The plant server connection could not be verified.</Message>
              <Button variant="outline" onClick={onCheckConnection}>
                Check connection
              </Button>
            </div>
          ) : review.isError ? (
            <div className="grid justify-items-start gap-3">
              <Message kind="error">
                The workspace could not be loaded. {review.error.message}
              </Message>
              <Button variant="outline" onClick={() => void review.refetch()}>
                Retry
              </Button>
            </div>
          ) : data ? (
            <>
              {title === "Dashboard" && <Dashboard data={data} />}
              {title === "Company" && (
                <section className="permit-destination" aria-labelledby="manage-company-title">
                  <h2 id="manage-company-title">Manage company</h2>
                  <p>
                    Manage company details, plant structure, area mappings, roles, users, employee
                    assignments, and contractors.
                  </p>
                  <ul className="permit-company-links">
                    <li>
                      <Link to="/workspace" hash="procedures">
                        Permit procedures <ArrowRight size={18} aria-hidden="true" />
                      </Link>
                    </li>
                    {companyLinks.map(({ id, label }) => (
                      <li key={label}>
                        <Link to="/onboarding" hash={id}>
                          {label} <ArrowRight size={18} aria-hidden="true" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {procedures && (
                <section className="permit-destination" aria-labelledby="procedure-editor-title">
                  <h2 id="procedure-editor-title">Daily Work Permit</h2>
                  <p>
                    The procedure editor is the next setup step. It will define the required
                    questions, review roles, and work windows for each plant.
                  </p>
                  <Link
                    to="/onboarding"
                    hash="review"
                    className={buttonVariants({ variant: "outline" })}
                  >
                    Review area coverage <ArrowRight aria-hidden="true" />
                  </Link>
                </section>
              )}
              {title === "Register" && (
                <section className="permit-destination" aria-labelledby="register-title">
                  <h2 id="register-title">Permit register</h2>
                  <p>
                    Company admins can monitor permits across all plants in this read-only register.
                    Records will appear here when permit workflows are enabled.
                  </p>
                </section>
              )}
            </>
          ) : (
            <p role="status">Loading company status…</p>
          )}
        </main>
      </div>
    </div>
  );
}
