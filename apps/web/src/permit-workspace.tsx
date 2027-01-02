import { DailyPermitRecords } from "./daily-permit-records";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import {
  readCompanyPermitActivity,
  type ListDailyPermits200,
  type ReadCompanyReview200,
} from "@ptw/api-client";
import { ArrowLeft, ArrowRight, Building2, ClipboardList, House } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { Message } from "@/components/message";
import { PermitFrame, type WorkspaceProps } from "./permit-frame";
import { companyReviewQuery, companySettingsQuery } from "./company-queries";
import { permitCacheKey, permitCacheOptions, permitSnapshot } from "./permit-cache";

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

function Dashboard({
  data,
  activity,
}: {
  data: Review;
  activity?: ListDailyPermits200["activity"];
}) {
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
            <dd>
              <Badge variant={data.ready ? "success" : "warning"}>
                {data.ready ? "Complete" : "Requires attention"}
              </Badge>
            </dd>
          </div>
          <div>
            <dt>Administrator handoff</dt>
            <dd>
              <Badge variant={data.offer?.acceptedAt ? "success" : "warning"}>
                {data.offer?.acceptedAt ? "Accepted" : "Pending"}
              </Badge>
            </dd>
          </div>
          <div>
            <dt>Live permit work</dt>
            <dd>
              <Badge variant="warning">Commissioning pending</Badge>
            </dd>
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
          {activity && (
            <dl className="permit-activity-totals">
              <div>
                <dt>Pending approval</dt>
                <dd>{activity.pending}</dd>
              </div>
              <div>
                <dt>Issued</dt>
                <dd>{activity.issued}</dd>
              </div>
              <div>
                <dt>Closed</dt>
                <dd>{activity.closed}</dd>
              </div>
              <div>
                <dt>Rejected</dt>
                <dd>{activity.rejected}</dd>
              </div>
            </dl>
          )}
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
              <Badge variant={plant.gaps ? "warning" : plant.areas ? "success" : "default"}>
                {plant.gaps
                  ? `${plant.gaps} need coverage`
                  : plant.areas
                    ? "Covered"
                    : "No named areas"}
              </Badge>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function PermitWorkspace({
  account,
  reachable,
  permitPaused,
  authError,
  signingOut,
  onSignOut,
  onCheckConnection,
  employeeId,
  vehicleEntry,
}: WorkspaceProps & { employeeId: string; vehicleEntry?: boolean }) {
  const hash = useLocation({ select: (location) => location.hash });
  const tab = destinations.find((item) => item.id === hash);
  const procedures = hash === "procedures";
  const title = procedures ? "Permit procedures" : (tab?.label ?? "Dashboard");
  const currentNav = procedures ? "company" : (tab?.id ?? "");
  const dashboard = title === "Dashboard";
  const review = useQuery({ ...companyReviewQuery, enabled: reachable && dashboard });
  const settings = useQuery({ ...companySettingsQuery, enabled: reachable && !dashboard });
  const data = reachable && !review.isError ? review.data : undefined;

  const activity = useQuery({
    ...permitCacheOptions,
    queryKey: [...permitCacheKey, employeeId, "company-activity"],
    enabled: reachable && dashboard,
    refetchInterval: 15000,
    queryFn: async ({ signal }) => {
      const response = await readCompanyPermitActivity({ signal });
      if (response.status !== 200 || response.data.employeeId !== employeeId)
        throw new Error("The permit activity summary is unavailable.");
      return permitSnapshot(response.data.activity, response.headers);
    },
  });
  const frame = (action: ReactNode, body: ReactNode) => (
    <PermitFrame
      account={account}
      reachable={reachable}
      permitPaused={permitPaused}
      authError={authError}
      signingOut={signingOut}
      onSignOut={onSignOut}
      onCheckConnection={onCheckConnection}
      destinations={destinations}
      currentNav={currentNav}
      title={title}
      companyName={settings.data?.displayName ?? data?.companyName}
      accountRole="Company Admin"
      canManageCompany
      headingAction={action}
      beforeHeading={
        procedures && (
          <Link to="/workspace" hash="company" className={buttonVariants({ variant: "ghost" })}>
            <ArrowLeft aria-hidden="true" /> Company
          </Link>
        )
      }
    >
      {body}
    </PermitFrame>
  );
  if (title === "Register") {
    return (
      <DailyPermitRecords
        queue="company-register"
        vehicleEntry={vehicleEntry}
        employeeId={employeeId}
        reachable={reachable}
        permitPaused={permitPaused}
        frame={frame}
        empty={
          <Empty className="permit-empty">
            <EmptyHeader>
              <h2>No submitted permits</h2>
              <EmptyDescription>Permits appear after submission.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />
    );
  }
  if (dashboard) {
    return frame(
      null,
      review.isError ? (
        <div className="grid justify-items-start gap-3">
          <Message kind="error">The workspace could not be loaded. {review.error.message}</Message>
          <Button variant="outline" onClick={() => void review.refetch()}>
            Retry
          </Button>
        </div>
      ) : data ? (
        <Dashboard data={data} activity={activity.isError ? undefined : activity.data?.result} />
      ) : (
        <p role="status">Loading company status…</p>
      ),
    );
  }
  return frame(
    null,
    <>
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
            The procedure editor is the next setup step. It will define the required questions,
            review roles, and work windows for each plant.
          </p>
          <Link to="/onboarding" hash="review" className={buttonVariants({ variant: "outline" })}>
            Review area coverage <ArrowRight aria-hidden="true" />
          </Link>
        </section>
      )}
    </>,
  );
}
