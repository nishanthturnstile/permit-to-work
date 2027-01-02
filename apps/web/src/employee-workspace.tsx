import { DailyPermitWorkspace } from "./daily-permit";
import type { ReactNode } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import type { ReadSetup200EmployeeWorkspace } from "@ptw/api-client";
import { ClipboardList, FileText, Inbox } from "lucide-react";
import { PermitFrame, type WorkspaceProps } from "./permit-frame";
import { buttonVariants } from "@/components/ui/button";
import { PermitInboxEmpty } from "@/components/permit-inbox";

const destinations = [
  { id: "my-work", label: "My Work", icon: Inbox },
  { id: "my-requests", label: "My Requests", icon: FileText },
  { id: "register", label: "Register", icon: ClipboardList },
] as const;

const emptyStates = {
  "my-work": {
    title: "Nothing needs your action",
    description: "Assigned Area Owner and Safety reviews appear here.",
  },
  "my-requests": {
    title: "No requests yet",
    description: "Your drafts and submitted requests will appear here with their latest status.",
  },
  register: {
    title: "No permits to display",
    description:
      "As permits are added, you’ll see their current status for the areas you can access.",
  },
} satisfies Record<(typeof destinations)[number]["id"], { title: string; description: string }>;

export function employeeHomeTab(access: ReadSetup200EmployeeWorkspace) {
  return access.canCreate && !access.canReview ? destinations[1] : destinations[0];
}

export function EmployeeWorkspace({
  access,
  verifiedAt,
  ...props
}: WorkspaceProps & { access: ReadSetup200EmployeeWorkspace; verifiedAt: number }) {
  const hash = useLocation({ select: (location) => location.hash });
  const home = employeeHomeTab(access);
  const tab = destinations.find((item) => item.id === hash) ?? home;
  const empty = emptyStates[tab.id];
  const placeholder = (
    <PermitInboxEmpty icon={tab.icon} {...empty}>
      {tab.id === "my-work" && access.canCreate && (
        <Link to="/workspace" hash="my-requests" className={buttonVariants({ variant: "outline" })}>
          Go to My Requests
        </Link>
      )}
    </PermitInboxEmpty>
  );
  const frame = (createButton: ReactNode, body: ReactNode) => (
    <PermitFrame
      {...props}
      destinations={destinations}
      notificationEmployee={access.employeeId}
      currentNav={tab.id}
      title={tab.label}
      homeHash={home.id}
      companyName={access.companyName}
      accountRole="Employee"
      headingAction={createButton}
    >
      {body}
    </PermitFrame>
  );
  return (
    <DailyPermitWorkspace
      key={access.employeeId}
      queue={tab.id}
      frame={frame}
      empty={placeholder}
      alertLaunch={props.alertLaunch}
      reachable={props.reachable}
      access={access}
      verifiedAt={verifiedAt}
    />
  );
}
