import { DailyPermitWorkspace } from "./daily-permit";
import type { ReactNode } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import type { ReadSetup200EmployeeWorkspace } from "@ptw/api-client";
import { ClipboardList, FileText, Inbox } from "lucide-react";
import { PermitFrame, type WorkspaceProps } from "./permit-frame";
import { buttonVariants } from "@/components/ui/button";
import { PermitInboxEmpty } from "@/components/permit-inbox";
import { employeeHomeTab } from "./setup-status";
import { OfflineWorkProvider } from "./offline-work";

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

export function EmployeeWorkspace({
  access,
  offlineScope,
  workingOffline,
  ...props
}: WorkspaceProps & {
  access: ReadSetup200EmployeeWorkspace;
  offlineScope: string;
  workingOffline: boolean;
}) {
  const hash = useLocation({ select: (location) => location.hash });
  const home = employeeHomeTab(access);
  const tab =
    destinations.find((item) => item.id === hash) ?? destinations.find((item) => item.id === home)!;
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
      homeHash={home}
      companyName={access.companyName}
      accountRole="Employee"
      headingAction={createButton}
    >
      {body}
    </PermitFrame>
  );
  return (
    <OfflineWorkProvider
      scope={offlineScope}
      employeeId={access.employeeId}
      managed={!!access.offlineDrafts?.enrolled}
      offered={!!access.offlineDrafts}
      reachable={props.reachable && !props.signingOut}
      canWrite={props.reachable && !props.permitPaused && !props.signingOut}
      workingOffline={workingOffline}
      areas={access.draftAreaIds}
    >
      <DailyPermitWorkspace
        queue={tab.id}
        frame={frame}
        empty={placeholder}
        alertLaunch={props.alertLaunch}
        reachable={props.reachable}
        permitPaused={props.permitPaused}
        access={access}
      />
    </OfflineWorkProvider>
  );
}
