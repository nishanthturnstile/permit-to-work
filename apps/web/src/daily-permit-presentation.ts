import type { ReadDailyPermit200 } from "@ptw/api-client";
import { permitStatus } from "./permit-status";

type Summary = Pick<ReadDailyPermit200, "status" | "windowElapsed" | "vehicleWorkBlocked">;

export function displayedPermitStatus(permit: Summary, cutoffReached: boolean) {
  if (permit.status === "approved" && permit.vehicleWorkBlocked)
    return { ...permitStatus("held"), label: "On hold · Vehicle entry" };
  return permitStatus(permit.status, permit.windowElapsed || cutoffReached);
}

export function plantDate(value: string, zone: string) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: zone || undefined,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function localDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value + "Z"));
}
