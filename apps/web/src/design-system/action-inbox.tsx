import { useState } from "react";
import { PermitInboxRow, PermitInboxSection, PermitReviewHistory } from "@/components/permit-inbox";
import { Section } from "./parts";
import { permitStatus } from "../permit-status";

const returned = {
  title: "Replace pump coupling",
  place: "Utilities / Pump bay 2",
  status: permitStatus("returned"),
  identity: "DWP-001042",
};
const elapsed = {
  title: "Inspect conveyor guard",
  place: "Finishing / Line 2",
  status: permitStatus("approved", true),
  identity: "DWP-001040",
};
const waiting = {
  title: "Replace damaged insulation on the north steam header",
  place: "Utilities / Steam distribution corridor",
  status: permitStatus("safety"),
  identity: "DWP-001041",
};
const nextSteps = {
  [returned.identity]: "Add a worksite photo that shows the coupling and surrounding access.",
  [elapsed.identity]:
    "The work window ended at 17:00 IST. Close the permit when the work is complete.",
  [waiting.identity]: "Safety reviews the submitted permit. The requester can follow its status.",
};

export function ActionInbox() {
  const [selected, setSelected] = useState(returned);
  return (
    <Section title="My Requests">
      <div className="grid min-w-0 gap-4 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="permit-inbox">
          <PermitInboxSection title="Needs your action" count={2} priority>
            <li>
              <PermitInboxRow
                {...returned}
                aria-current={selected === returned || undefined}
                onClick={() => setSelected(returned)}
              >
                <span className="permit-inbox-cue">Edit and resubmit</span>
              </PermitInboxRow>
            </li>
            <li>
              <PermitInboxRow
                {...elapsed}
                aria-current={selected === elapsed || undefined}
                onClick={() => setSelected(elapsed)}
              >
                <span className="permit-inbox-cue">Close if work is complete</span>
              </PermitInboxRow>
            </li>
          </PermitInboxSection>
          <PermitInboxSection title="In progress" count={1}>
            <li>
              <PermitInboxRow
                {...waiting}
                aria-current={selected === waiting || undefined}
                onClick={() => setSelected(waiting)}
              />
            </li>
          </PermitInboxSection>
        </div>
        <section
          className="grid content-start gap-2 border-t px-3 py-2 wrap-anywhere"
          aria-label="Selected record"
        >
          <h3 className="text-2xl leading-7 font-bold">{selected.title}</h3>
          <p className="text-sm text-muted-foreground">
            {selected.place} · {selected.identity}
          </p>
          <p className="font-semibold">{selected.status.label}</p>
          <p className="text-sm">{nextSteps[selected.identity]}</p>
        </section>
      </div>
    </Section>
  );
}

export function MyWorkInbox() {
  const assigned = { ...elapsed, status: permitStatus("area_owner") };
  const [selectedId, setSelectedId] = useState(assigned.identity);
  const selected = selectedId === assigned.identity ? assigned : waiting;
  return (
    <Section title="My Work">
      <div className="grid min-w-0 gap-4 @2xl:grid-cols-2">
        <div className="grid content-start gap-2">
          <div className="permit-inbox">
            <PermitInboxSection title="Assigned reviews" priority>
              <li>
                <PermitInboxRow
                  {...assigned}
                  aria-current={selectedId === assigned.identity || undefined}
                  onClick={() => setSelectedId(assigned.identity)}
                >
                  <span className="permit-inbox-cue">Your review is needed</span>
                </PermitInboxRow>
              </li>
            </PermitInboxSection>
          </div>
          <PermitReviewHistory>
            <ul className="permit-inbox-list">
              <li>
                <PermitInboxRow
                  {...waiting}
                  aria-current={selectedId === waiting.identity || undefined}
                  onClick={() => setSelectedId(waiting.identity)}
                >
                  <span className="permit-inbox-time permit-review-receipt">
                    <strong>You approved</strong> · 1 Jan 2027, 10:30 am
                  </span>
                </PermitInboxRow>
              </li>
            </ul>
          </PermitReviewHistory>
        </div>
        <section
          className="grid content-start gap-2 border-t px-3 py-2 wrap-anywhere"
          aria-label="Selected review"
        >
          <h3 className="text-xl font-bold">{selected.title}</h3>
          <p className="text-sm text-muted-foreground">
            {selected.place} · {selected.identity}
          </p>
          <p className="font-semibold">{selected.status.label}</p>
        </section>
      </div>
    </Section>
  );
}
