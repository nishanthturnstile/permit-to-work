import type { ListVehicleEntriesParams, ReadVehicleEntry200 } from "@ptw/api-client";
import { Link } from "@tanstack/react-router";
import { ClipboardCheck, Truck } from "lucide-react";
import { Message } from "@/components/message";
import { PermitStatusTag } from "@/components/permit-inbox";
import { buttonVariants } from "@/components/ui/button";
import { permitStatus } from "./permit-status";

type Status = ReadVehicleEntry200["status"];
type Queue = ListVehicleEntriesParams["queue"];

export const vehicleActionLabel = {
  verify: "Verify arriving vehicle",
  approve: "Review Vehicle Entry",
  admit: "Record admission",
} as const;
export const vehicleQueueHash = (queue: Queue) =>
  queue === "company-register" ? "register" : queue;

export function vehicleStatus(status: Status) {
  switch (status) {
    case "draft":
      return permitStatus("draft");
    case "recalled":
      return permitStatus("recalled");
    case "security":
      return { ...permitStatus("area_owner"), label: "Awaiting Security" };
    case "safety":
      return permitStatus("safety");
    case "ready":
      return { ...permitStatus("approved"), label: "Ready for entry", icon: ClipboardCheck };
    case "admitted":
      return { ...permitStatus("approved"), label: "Admitted", icon: Truck };
    case "rejected":
      return permitStatus("rejected");
    case "cancelled":
      return permitStatus("cancelled");
    case "held":
      return permitStatus("held");
    case "revoked":
      return permitStatus("revoked");
  }
}

export function vehicleTime(value: string, zone?: string) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: zone || undefined,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function VehicleWorkStatus({
  vehicle,
  queue,
  work,
}: {
  vehicle: NonNullable<import("@ptw/api-client").ReadDailyPermit200["vehicle"]> | undefined;
  queue: Queue;
  work: { id: string; revision: number; vehicleWorkBlocked?: boolean };
}) {
  return (
    <section className="permit-detail-card grid gap-2" aria-label="Vehicle entry">
      <h2>Vehicle entry</h2>
      {work.vehicleWorkBlocked && (
        <Message kind="warning">
          Vehicle intervention has put this work on hold. Work can proceed once a replacement
          vehicle is admitted and the work permit is still valid.
        </Message>
      )}
      {vehicle ? (
        <>
          <div>
            <PermitStatusTag status={vehicleStatus(vehicle.status)} />
          </div>
          <Link
            to="/workspace"
            hash={vehicleQueueHash(queue)}
            search={{ vehicle: vehicle.id, permit: work.id, revision: work.revision }}
            className={buttonVariants({ variant: "outline", className: "justify-self-start" })}
          >
            <Truck data-icon="inline-start" /> Open {vehicle.number}
          </Link>
        </>
      ) : (
        <p>Vehicle permit needed</p>
      )}
    </section>
  );
}
