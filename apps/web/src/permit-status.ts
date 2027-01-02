import type { ListDailyPermits200 } from "@ptw/api-client";
import {
  CircleCheck,
  CircleX,
  ClipboardCheck,
  Clock3,
  FilePenLine,
  LockKeyhole,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";

type SubmittedStatus = ListDailyPermits200["permits"][number]["status"];
export const interventionLabels = {
  hold: "Work placed on hold",
  reject: "Rejected after issue",
  cancel: "Cancelled after issue",
};
const states = {
  area_owner: { label: "Awaiting Area Owner", tone: "owner", icon: ClipboardCheck },
  safety: { label: "Awaiting Safety", tone: "safety", icon: Clock3 },
  recalled: { label: "Recalled", tone: "returned", icon: RotateCcw },
  returned: { label: "Returned for changes", tone: "returned", icon: RotateCcw },
  rejected: { label: "Rejected", tone: "alert", icon: CircleX },
  revoked: { label: "Rejected after issue", tone: "alert", icon: CircleX },
  held: { label: "On hold", tone: "alert", icon: TriangleAlert },
  cancelled: { label: "Cancelled", tone: "alert", icon: CircleX },
  approved: { label: "Issued", tone: "issued", icon: CircleCheck },
  legacy_hold: { label: "On hold · Previous workflow", tone: "alert", icon: TriangleAlert },
  closed: { label: "Closed", tone: "closed", icon: LockKeyhole },
  draft: { label: "Draft", tone: "draft", icon: FilePenLine },
  returned_draft: { label: "Returned draft", tone: "returned", icon: RotateCcw },
} as const;

export function permitStatus(status: keyof typeof states, elapsed = false) {
  const state = states[status];
  if (
    elapsed &&
    (status === "approved" ||
      status === "area_owner" ||
      status === "safety" ||
      status === "legacy_hold")
  ) {
    return {
      label: state.label + " · Work window elapsed",
      tone: "alert" as const,
      icon: TriangleAlert,
    };
  }
  return state;
}

export type PermitStatusDisplay = {
  label: string;
  tone: ReturnType<typeof permitStatus>["tone"];
  icon: ReturnType<typeof permitStatus>["icon"];
};

export const permitStatusLabels: Record<SubmittedStatus, string> = {
  area_owner: states.area_owner.label,
  safety: states.safety.label,
  returned: states.returned.label,
  recalled: states.recalled.label,
  rejected: states.rejected.label,
  revoked: states.revoked.label,
  held: states.held.label,
  cancelled: states.cancelled.label,
  approved: states.approved.label,
  legacy_hold: states.legacy_hold.label,
  closed: states.closed.label,
};
