import {
  ArrowRight,
  ClipboardList,
  Images,
  MapPin,
  ShieldCheck,
  TriangleAlert,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import type { ListDailyDrafts200 as Directory, SaveDailyDraftBody } from "@ptw/api-client";
import { Button } from "@/components/ui/button";
import { checkId, heightId, SafetyReview, type Safety } from "./daily-safety";
import { WorksitePhotoPreview } from "./worksite-camera";

type Content = SaveDailyDraftBody["content"];
type Area = Directory["areas"][number];
type Edit = (step: number, target?: string) => void;
export type MissingField = { label: string; target: string; step: number };

function when(value: string) {
  if (!value) return "Missing";
  const date = new Date(value + "Z");
  if (Number.isNaN(date.getTime())) return "Check date and time";
  // Draft timestamps already represent wall-clock time at the plant.
  return (
    date.toLocaleDateString("en-GB", {
      timeZone: "UTC",
      day: "numeric",
      month: "short",
      year: "numeric",
    }) +
    ", " +
    value.slice(11, 16)
  );
}

function Attention({
  safety,
  missing,
  edit,
  ppeChanged,
}: {
  safety: Safety;
  missing: MissingField[];
  edit?: Edit;
  ppeChanged: boolean;
}) {
  const { issues, blocked, heightIssue, groups } = safety;
  const total = issues.length + missing.length + Number(!!heightIssue);
  if (!total) return null;
  const ordered = [...issues].sort(
    (a, b) => Number(!!b.issue?.blocked) - Number(!!a.issue?.blocked),
  );
  const first = ordered[0];
  function action(label: string, step: number, target: string, text: string) {
    return (
      edit && (
        <Button variant="ghost" aria-label={label} onClick={() => edit(step, target)}>
          {text}
          <ArrowRight data-icon="inline-end" />
        </Button>
      )
    );
  }
  return (
    <div className="dw-attention" data-blocked={blocked > 0}>
      <h3>
        <TriangleAlert size={20} aria-hidden="true" />
        {blocked
          ? blocked + (blocked === 1 ? " critical check blocked" : " critical checks blocked")
          : total === 1 && first && !first.answer
            ? "1 unanswered safety check"
            : total + (total === 1 ? " item needs attention" : " items need attention")}
      </h3>
      {first && (
        <>
          <p>{first.question.text}</p>
          {first.answer && <p>{first.issue?.message}</p>}
          {ppeChanged && first.question.id === "gen_ppe_issued" && (
            <p>Crew or PPE changed. Confirm PPE again.</p>
          )}
          {action(
            "Edit check: " + first.question.text,
            2,
            checkId(first.question.id),
            first.answer ? "Review check" : "Answer check",
          )}
        </>
      )}
      {heightIssue && (
        <div>
          <p>{heightIssue}</p>
          {action("Edit working height", 2, heightId, "Edit working height")}
        </div>
      )}
      {missing.map((field) => (
        <div key={field.target}>
          {field.label}
          {action("Edit " + field.label, field.step, field.target, "Edit")}
        </div>
      ))}
      {issues.length > 1 && (
        <details>
          <summary>All {issues.length} unresolved checks</summary>
          {groups.map((group) => {
            const pending = ordered.filter((row) => group.rows.includes(row));
            if (!pending.length) return null;
            return (
              <details key={group.id}>
                <summary>
                  {group.label} · {pending.length} unresolved
                  {group.blocked ? " · " + group.blocked + " blocked" : ""}
                </summary>
                {pending.map(({ question, issue, answer }) => (
                  <div key={question.id}>
                    <p>{question.text}</p>
                    {answer && <p>{issue?.message}</p>}
                    {action(
                      "Go to check: " + question.text,
                      2,
                      checkId(question.id),
                      answer ? "Review check" : "Answer check",
                    )}
                  </div>
                ))}
              </details>
            );
          })}
        </details>
      )}
      <small>{edit ? "You can still save this draft." : "This draft is read-only."}</small>
    </div>
  );
}

function Section({
  title,
  children,
  onEdit,
  id,
  icon: Icon,
}: {
  title: string;
  children: ReactNode;
  onEdit?: () => void;
  id: string;
  icon?: LucideIcon;
}) {
  return (
    <section className={Icon ? "dw-review permit-detail-card" : "dw-review"} id={id} tabIndex={-1}>
      <div className={Icon ? "permit-detail-section-heading" : "dw-row"}>
        {Icon && (
          <span className="permit-detail-section-icon">
            <Icon size={18} aria-hidden="true" />
          </span>
        )}
        <h2>{title}</h2>
        {onEdit && (
          <Button variant="ghost" aria-label={"Edit " + title} onClick={onEdit}>
            Edit
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}

function ReviewFacts({ fields }: { fields: Array<[string, ReactNode]> }) {
  return (
    <dl className="permit-detail-facts">
      {fields.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function DailyReview({
  content: c,
  area,
  requester,
  employee,
  contractor,
  unit,
  photos,
  safety,
  missing,
  edit,
  ppeChanged,
  submitted = false,
}: {
  content: Content;
  area?: Pick<Area, "name" | "zone"> & Partial<Area>;
  submitted?: boolean;
  requester: string;
  employee?: string;
  contractor?: string;
  unit?: string;
  photos: string[];
  safety: Safety;
  missing: MissingField[];
  edit?: Edit;
  ppeChanged: boolean;
}) {
  const workers = c.workers.filter((w) => w.name.trim() || w.insurer || w.policy || w.expiry);
  const count = workers.filter((w) => w.name.trim()).length;
  const spot = [unit, c.spot.trim()].filter(Boolean).join(" · ");
  const assigned = (
    <>
      {employee || "Missing"}
      {c.adHocEmployeeName && " · Permit-only name"}
    </>
  );
  const roster = workers.map((worker) => (
    <li key={worker.id}>
      <UserRound size={16} aria-hidden="true" />
      <div>
        <strong>{worker.name || "Name missing"}</strong>
        {(worker.insurer || worker.policy || worker.expiry) && (
          <p className="dw-caption">
            {[worker.insurer, worker.policy, worker.expiry && "Valid until " + worker.expiry]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      </div>
    </li>
  ));
  const jobFacts: Array<[string, string]> = [];
  if (c.tools) jobFacts.push(["Tools", c.tools]);
  if (c.asset) jobFacts.push(["Asset", c.asset]);
  if (c.risk) jobFacts.push(["Risk reference", c.risk]);
  if (c.externalVehicleRequired) jobFacts.push(["External vehicle", "Required"]);
  return (
    <>
      <div className="dw-review-main">
        {!submitted && (
          <div className="dw-summary">
            <h2>{c.description.trim() || "Work description missing"}</h2>
            <p className="dw-caption">
              {spot || "Work unit missing"} · {count} {count === 1 ? "worker" : "workers"}
            </p>
            <dl>
              <dt>Start</dt>
              <dd>{when(c.start)}</dd>
              <dt>Finish</dt>
              <dd>{when(c.finish)}</dd>
            </dl>
            <p className="dw-caption">Plant time · {area?.zone}</p>
          </div>
        )}
        <Attention safety={safety} missing={missing} edit={edit} ppeChanged={ppeChanged} />
        <Section
          title="People and location"
          id="dw-review-0"
          icon={submitted ? MapPin : undefined}
          onEdit={edit && (() => edit(0))}
        >
          {submitted ? (
            <div className="permit-detail-fact-groups">
              <div>
                <h3>People</h3>
                <ReviewFacts
                  fields={[
                    ["Requester", requester],
                    ["Assigned to", assigned],
                    ...(c.contractorId
                      ? [["Contractor", contractor || "Unavailable"] as [string, string]]
                      : []),
                  ]}
                />
              </div>
              <div>
                <h3>Worksite</h3>
                <ReviewFacts
                  fields={[
                    ["Area", area?.name || "Missing"],
                    ["Work unit", unit || "Missing"],
                    ...(c.spot ? [["Exact location", c.spot] as [string, string]] : []),
                  ]}
                />
              </div>
            </div>
          ) : (
            <dl>
              <dt>Requester</dt>
              <dd>{requester}</dd>
              <dt>Assigned to</dt>
              <dd>{assigned}</dd>
              {c.contractorId && (
                <>
                  <dt>Contractor</dt>
                  <dd>{contractor || "Unavailable"}</dd>
                </>
              )}
              <dt>Area</dt>
              <dd>{area?.name || "Missing"}</dd>
              <dt>Work unit</dt>
              <dd>{unit || "Missing"}</dd>
              {c.spot && (
                <>
                  <dt>Exact location</dt>
                  <dd>{c.spot}</dd>
                </>
              )}
            </dl>
          )}
        </Section>
        <Section
          title="Job and crew"
          id="dw-review-1"
          icon={submitted ? ClipboardList : undefined}
          onEdit={edit && (() => edit(1))}
        >
          {submitted ? (
            <>
              <h3>
                Crew · {count} {count === 1 ? "worker" : "workers"}
              </h3>
              {workers.length ? (
                <ul className="permit-detail-roster">{roster}</ul>
              ) : (
                <p className="dw-caption">No crew recorded</p>
              )}
              {!!jobFacts.length && <ReviewFacts fields={jobFacts} />}
            </>
          ) : (
            <dl>
              <dt>Workers</dt>
              <dd>
                {!workers.length && "Missing"}
                {workers.map((w) => (
                  <div key={w.id}>
                    {w.name || "Name missing"}
                    {(w.insurer || w.policy || w.expiry) && (
                      <p className="dw-caption">
                        {[w.insurer, w.policy, w.expiry && "Valid until " + w.expiry]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    )}
                  </div>
                ))}
              </dd>
              {c.tools && (
                <>
                  <dt>Tools</dt>
                  <dd>{c.tools}</dd>
                </>
              )}
              {c.asset && (
                <>
                  <dt>Asset</dt>
                  <dd>{c.asset}</dd>
                </>
              )}
              {c.risk && (
                <>
                  <dt>Risk reference</dt>
                  <dd>{c.risk}</dd>
                </>
              )}
            </dl>
          )}
        </Section>
        <Section
          title="Safety"
          id="dw-review-2"
          icon={submitted ? ShieldCheck : undefined}
          onEdit={edit && (() => edit(2))}
        >
          <SafetyReview
            safety={safety}
            content={c}
            edit={edit && ((id) => edit(2, id))}
            showSummary={submitted}
          />
        </Section>
      </div>
      <div className="dw-review-side">
        <Section
          title={"Worksite photos · " + photos.length}
          id="dw-review-photos"
          icon={submitted ? Images : undefined}
          onEdit={edit && (() => edit(0, "dw-camera-title"))}
        >
          {photos.length > 0 && (
            <div className="dw-photo-grid">
              {photos.map((photo, index) => {
                const label = "Worksite photo " + (index + 1);
                return (
                  <div className="dw-photo" key={label}>
                    <WorksitePhotoPreview photo={photo} label={label} />
                  </div>
                );
              })}
            </div>
          )}
          {submitted && photos.length === 0 && (
            <p className="dw-caption">No worksite photos available.</p>
          )}
        </Section>
        {!submitted && (
          <section className="dw-approval">
            <h2 className="flex gap-2 items-center">
              <ShieldCheck aria-hidden="true" />
              Approval preview
            </h2>
            <dl>
              <dt>1. Area Owner</dt>
              <dd>
                {area?.ownerCovered && area.ownerId !== c.employeeId
                  ? area.owner
                  : "Coverage needed"}
              </dd>
              <dt>2. Safety</dt>
              <dd>{(area?.safetyId !== c.employeeId && area?.safety) || "Assignment needed"}</dd>
            </dl>
          </section>
        )}
      </div>
    </>
  );
}
