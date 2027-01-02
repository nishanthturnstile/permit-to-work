import {
  createLucideIcon,
  Check,
  ChevronDown,
  Container,
  Ear,
  Flame,
  Glasses,
  Hand,
  X,
  Minus,
  HardHat,
  Plus,
  ScanFace,
  Shield,
  Shirt,
  Shovel,
  Wind,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import type { ListDailyDrafts200, SaveDailyDraftBody } from "@ptw/api-client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { RequiredLabel } from "./daily-required-label";

type Catalog = ListDailyDrafts200["safetyCatalog"];
type Content = SaveDailyDraftBody["content"];
type Answer = Content["answers"][number];
type Question = Catalog["base"]["checks"][number];
type Issue = { message: string; blocked?: boolean };
const choices = ["Yes", "No", "N/A"] as const;
export const heightId = "dw-working-height";
export const checkId = (id: string) => `dw-check-${id}`;

function checkIssue(
  question: Question,
  answer: Answer | undefined,
  gasTest: Catalog["gasTest"],
): Issue | undefined {
  if (!answer) return { message: "Answer this check." };
  if (question.critical && answer.value !== "Yes") {
    return { message: "Blocked. This critical check requires Yes.", blocked: true };
  }
  if (answer.value === "No" && !answer.remark.trim()) return { message: "Add a reason for No." };
  if (question.id !== gasTest.checkId) return;

  const { oxygenPct, lelPct, toxicReading } = answer.gas ?? {};
  if (oxygenPct === undefined || lelPct === undefined || !toxicReading?.trim()) {
    return { message: "Enter all three gas readings." };
  }
  if (oxygenPct < gasTest.oxygenMin || oxygenPct > gasTest.oxygenMax) {
    return { message: `Enter oxygen between ${gasTest.oxygenMin} and ${gasTest.oxygenMax}%.` };
  }
  if (lelPct < gasTest.lelMin || lelPct >= gasTest.lelMaxExclusive) {
    return {
      message: `Enter LEL from ${gasTest.lelMin} up to, but below, ${gasTest.lelMaxExclusive}%.`,
    };
  }
  if (!/\d\s*[a-zA-Z%µ]/.test(toxicReading))
    return { message: "Include units in the toxic gas reading." };
}

export function dailySafety(catalog: Catalog, content: Content) {
  const selected = catalog.activities.filter((activity) =>
    content.activities.includes(activity.id),
  );
  const answers = new Map(content.answers.map((answer) => [answer.id, answer]));
  function buildGroup(group: Catalog["base"]) {
    const rows = group.checks
      .toSorted((a, b) => Number(b.critical) - Number(a.critical))
      .map((question) => {
        const answer = answers.get(question.id);
        return { question, answer, issue: checkIssue(question, answer, catalog.gasTest) };
      });
    return {
      ...group,
      rows,
      complete: rows.filter((row) => !row.issue).length,
      blocked: rows.filter((row) => row.issue?.blocked).length,
    };
  }
  const base = buildGroup(catalog.base);
  const groups = [base, ...selected.map(buildGroup)];
  const requiredPpe = catalog.ppe.flatMap((item) => {
    const sources = groups
      .filter((group) => group.ppe.includes(item.id))
      .map((group) => group.label);
    return sources.length ? [{ ...item, sources }] : [];
  });
  const optionalPpe = catalog.ppe.filter(
    (item) => !requiredPpe.some((required) => required.id === item.id),
  );
  const needsHeight = selected.some((activity) => activity.id === catalog.workingHeight.activityId);
  const height = content.workingHeightM;
  const heightIssue =
    needsHeight &&
    (height === undefined ||
      height <= catalog.workingHeight.minExclusive ||
      height > catalog.workingHeight.maxInclusive)
      ? `Enter a working height greater than ${catalog.workingHeight.minExclusive} and up to ${catalog.workingHeight.maxInclusive} metres.`
      : undefined;
  const rows = groups.flatMap((group) => group.rows);
  const issues = rows.filter((row) => row.issue);
  const extras = optionalPpe.filter((item) => content.optionalPpe?.includes(item.id));
  return {
    base,
    groups,
    requiredPpe,
    optionalPpe,
    needsHeight,
    heightIssue,
    issues,
    extras,
    total: rows.length,
    complete: rows.length - issues.length,
    blocked: issues.filter((row) => row.issue?.blocked).length,
  };
}

export type Safety = ReturnType<typeof dailySafety>;
type Group = Safety["groups"][number];
type Row = Group["rows"][number];
type Props = {
  catalog: Catalog;
  content: Content;
  safety: Safety;
  patch: (change: Partial<Content>) => void;
};

function numberInput(input: HTMLInputElement) {
  return Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : undefined;
}

function CheckEditor({
  row: { question, answer, issue },
  gasTest,
  update,
}: {
  row: Row;
  gasTest: Catalog["gasTest"];
  update: (id: string, answer?: Answer) => void;
}) {
  const id = checkId(question.id);
  const hasGasTest = question.id === gasTest.checkId && answer?.value === "Yes";
  const problem = answer && issue;
  const requireReason = answer?.value === "No" && !question.critical;
  const remark = answer && (
    <textarea
      aria-label={requireReason ? "Reason for No" : "Remark (optional)"}
      rows={2}
      maxLength={500}
      value={answer.remark}
      aria-required={requireReason || undefined}
      onChange={(event) => update(question.id, { ...answer, remark: event.target.value })}
    />
  );
  return (
    <fieldset
      className="dw-check-row"
      id={id}
      tabIndex={-1}
      aria-describedby={problem ? `${id}-issue` : undefined}
    >
      <legend>
        {question.critical && <small>Critical · Yes required</small>}
        {question.text}
      </legend>
      <div className="dw-answer-choices">
        {choices.map((value) => (
          <Button
            key={value}
            data-blocked={!!problem?.blocked && answer?.value === value}
            aria-pressed={answer?.value === value}
            variant={answer?.value === value ? "default" : "outline"}
            onClick={() =>
              update(
                question.id,
                answer?.value === value ? undefined : { id: question.id, value, remark: "" },
              )
            }
          >
            {answer?.value === value &&
              (value === "Yes" ? (
                <Check aria-hidden="true" />
              ) : value === "No" ? (
                <X aria-hidden="true" />
              ) : (
                <Minus aria-hidden="true" />
              ))}
            {value}
          </Button>
        ))}
      </div>
      {problem && (
        <p className="dw-safety-issue" id={`${id}-issue`} role="status">
          {problem.message}
        </p>
      )}
      {requireReason ? (
        <label>
          <RequiredLabel>Reason for No</RequiredLabel>
          {remark}
        </label>
      ) : (
        answer &&
        answer.value !== "Yes" && (
          <details key={answer.value} open={!!answer.remark}>
            <summary>Remark (optional)</summary>
            {remark}
          </details>
        )
      )}
      {hasGasTest && (
        <div className="dw-gas-readings">
          <label>
            <RequiredLabel>Oxygen (%)</RequiredLabel>
            <input
              required
              type="number"
              step="any"
              inputMode="decimal"
              value={answer.gas?.oxygenPct ?? ""}
              onChange={(event) =>
                update(question.id, {
                  ...answer,
                  gas: { ...answer.gas, oxygenPct: numberInput(event.currentTarget) },
                })
              }
            />
          </label>
          <label>
            <RequiredLabel>LEL (%)</RequiredLabel>
            <input
              required
              type="number"
              step="any"
              inputMode="decimal"
              value={answer.gas?.lelPct ?? ""}
              onChange={(event) =>
                update(question.id, {
                  ...answer,
                  gas: { ...answer.gas, lelPct: numberInput(event.currentTarget) },
                })
              }
            />
          </label>
          <label>
            <RequiredLabel>Toxic gas reading with units</RequiredLabel>
            <input
              required
              maxLength={200}
              value={answer.gas?.toxicReading ?? ""}
              onChange={(event) =>
                update(question.id, {
                  ...answer,
                  gas: { ...answer.gas, toxicReading: event.target.value },
                })
              }
            />
          </label>
        </div>
      )}
    </fieldset>
  );
}

const activityIcons: Record<string, LucideIcon> = {
  work_at_height: createLucideIcon("WorkLadder", [
    ["path", { d: "M4 21 9 3 M15 21 20 3 M8 7h10 M6.5 12h11 M5 17h11", key: "ladder" }],
  ]),
  hot_work: Flame,
  electrical: Zap,
  excavation: Shovel,
  confined_space: Container,
  lifting: createLucideIcon("RiggingHook", [
    ["path", { d: "M9 2v4m6-4v4M7 6h10l-2 5H9zM12 11v3a4 4 0 1 1-4 4", key: "hook" }],
  ]),
};

const ppeIcons: Readonly<Record<string, LucideIcon>> = {
  safety_shoes: createLucideIcon("SafetyBoot", [
    ["path", { d: "M4 3h8v9l7 2a2 2 0 0 1 2 2v4H3v-5l1-4zM3 17h18", key: "boot" }],
  ]),
  helmet: HardHat,
  full_body_harness: createLucideIcon("SafetyHarness", [
    ["path", { d: "M5 3h14v10l-3 8h-3l-1-6-1 6H8l-3-8zM5 3l7 10 7-10M5 13h14", key: "harness" }],
  ]),
  hand_gloves: Hand,
  electrical_gloves: Zap,
  respiratory: Wind,
  ear_protection: Ear,
  eye_protection: Glasses,
  face_shield: ScanFace,
  apron: Shirt,
  hi_vis: createLucideIcon("SafetyVest", [
    ["path", { d: "M8 3H5l-2 8v10h18V11l-2-8h-3l-4 6zM12 9v12M3 15h18", key: "vest" }],
  ]),
};

function PpeShield({ id }: { id?: string }) {
  const Icon = (id && ppeIcons[id]) || Plus;
  return (
    <span className="dw-ppe-glyph" aria-hidden="true">
      <Shield />
      <Icon />
    </span>
  );
}

function ReviewRequiredPpe({ safety, readOnly = false }: { safety: Safety; readOnly?: boolean }) {
  const { requiredPpe, groups } = safety;
  const [sources, setSources] = useState(readOnly);
  return (
    <div>
      <div className="dw-row">
        <h2>Required PPE · {requiredPpe.length}</h2>
        {!readOnly && (
          <Button
            variant="ghost"
            className="px-1"
            aria-expanded={sources}
            onClick={() => setSources(!sources)}
          >
            {sources ? "Hide sources" : "Why required?"}
          </Button>
        )}
      </div>
      <ul className="dw-required-ppe" role="list" aria-label="Required PPE">
        {groups.map((group) => {
          const items = requiredPpe.filter((item) => item.sources[0] === group.label);
          return items.map((item, index) => (
            <li key={item.id}>
              {index === 0 && !sources && (
                <strong>{group === groups[0] ? "Daily work" : group.label}</strong>
              )}
              <span>{item.label}</span>
              {sources ? (
                <small>{item.sources.join(", ")}</small>
              ) : index < items.length - 1 ? (
                ", "
              ) : null}
            </li>
          ));
        })}
      </ul>
    </div>
  );
}

function RequiredEquipment({ safety }: { safety: Safety }) {
  return (
    <section className="dw-equipment">
      <h2>Required PPE · {safety.requiredPpe.length}</h2>
      <ul className="dw-equipment-list" aria-label="Required PPE" role="list">
        {safety.requiredPpe.map((item) => (
          <li key={item.id}>
            <PpeShield id={item.id} />
            <div>
              <strong>{item.label}</strong>
              <small>
                {item.sources
                  .map((source) => (source === safety.base.label ? "Daily work" : source))
                  .join(" · ")}
              </small>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AdditionalPpe({ safety, content, patch }: Omit<Props, "catalog">) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [other, setOther] = useState("");
  const otherPpe = content.otherPpe?.trim();
  const hasExtras = safety.extras.length > 0 || !!otherPpe;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setSelected(content.optionalPpe ?? []);
          setOther(content.otherPpe ?? "");
        }
        setOpen(next);
      }}
    >
      <section className="dw-extra">
        <h2>
          Additional PPE <small>Optional</small>
        </h2>
        {hasExtras && (
          <ul className="dw-equipment-list" aria-label="Additional PPE" role="list">
            {safety.extras.map((item) => (
              <li key={item.id}>
                <PpeShield id={item.id} />
                <span>{item.label}</span>
              </li>
            ))}
            {otherPpe && (
              <li>
                <PpeShield />
                <div>
                  <span>{otherPpe}</span>
                  <small>Other PPE</small>
                </div>
              </li>
            )}
          </ul>
        )}
        <DialogTrigger render={<Button variant="outline" />}>
          {hasExtras ? (
            "Edit additional PPE"
          ) : (
            <>
              <Plus aria-hidden="true" />
              Add additional PPE
            </>
          )}
        </DialogTrigger>
      </section>
      <DialogContent className="dw-ppe-sheet">
        <DialogHeader>
          <DialogTitle>Additional PPE</DialogTitle>
        </DialogHeader>
        <div className="dw-optional-ppe">
          {safety.optionalPpe.map((item) => {
            const checked = selected.includes(item.id);
            return (
              <label key={item.id}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setSelected(
                      checked ? selected.filter((id) => id !== item.id) : [...selected, item.id],
                    )
                  }
                />
                {item.label}
              </label>
            );
          })}
        </div>
        <label>
          Other PPE (optional)
          <input maxLength={300} value={other} onChange={(event) => setOther(event.target.value)} />
        </label>
        <div className="dw-sheet-actions">
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              patch({ optionalPpe: selected, otherPpe: other });
              setOpen(false);
            }}
          >
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function GroupProgress({ group }: { group: Group }) {
  return (
    <>
      <span>
        {group.label}
        <span className="sr-only"> checklist</span>
      </span>
      <span className="dw-count">
        {group.complete} of {group.rows.length}
        <span className="sr-only"> complete</span>
        {!!group.blocked && <strong> · {group.blocked} blocked</strong>}
      </span>
    </>
  );
}

export function SafetyEditor({
  catalog,
  content,
  safety,
  patch,
  initialTarget,
  ppeChanged,
}: Props & { initialTarget?: string; ppeChanged: boolean }) {
  const { base, groups, issues, total, complete } = safety;
  const [openGroupId, setOpenGroupId] = useState(
    () =>
      groups.find((group) => group.rows.some((row) => checkId(row.question.id) === initialTarget))
        ?.id,
  );
  const lastJump = useRef(initialTarget);
  function jump(row: Row) {
    const group = groups.find((group) => group.rows.includes(row));
    const targetId = checkId(row.question.id);
    lastJump.current = targetId;
    setOpenGroupId(group?.id);
    requestAnimationFrame(() => {
      const target = document.getElementById(targetId);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "start" });
    });
  }
  function nextIssue() {
    const rows = groups.flatMap((group) => group.rows);
    const last = rows.findIndex((row) => checkId(row.question.id) === lastJump.current);
    const issue = rows.slice(last + 1).find((row) => row.issue) ?? issues[0];
    if (issue) jump(issue);
  }
  const ppeCheck = base.rows.find((row) => row.question.id === "gen_ppe_issued");
  function toggle(activity: Catalog["activities"][number], checked: boolean) {
    if (!checked) {
      patch({ activities: [...content.activities, activity.id] });
      return;
    }
    const answers = content.answers.filter(
      (answer) => !activity.checks.some((check) => check.id === answer.id),
    );
    const height =
      activity.id === catalog.workingHeight.activityId ? undefined : content.workingHeightM;
    if (
      (answers.length !== content.answers.length || height !== content.workingHeightM) &&
      !window.confirm("Remove " + activity.label + " and clear its answers and measurements?")
    )
      return;
    if (openGroupId === activity.id) setOpenGroupId(undefined);
    patch({
      activities: content.activities.filter((id) => id !== activity.id),
      answers,
      workingHeightM: height,
    });
  }
  function updateAnswer(id: string, answer?: Answer) {
    const answers = content.answers.filter((item) => item.id !== id);
    patch({ answers: answer ? [...answers, answer] : answers });
  }
  return (
    <>
      <div className="dw-group dw-activity-picker">
        <div className="dw-row">
          <h2>Activities</h2>
          <span className="dw-caption" aria-live="polite">
            {content.activities.length ? content.activities.length + " selected" : "General work"} ·
            Select all that apply
          </span>
        </div>
        <div className="dw-activities" role="group" aria-label="Activities">
          {catalog.activities.map((activity) => {
            const checked = content.activities.includes(activity.id);
            const Icon = activityIcons[activity.id] ?? HardHat;
            return (
              <button
                type="button"
                key={activity.id}
                aria-pressed={checked}
                onClick={() => toggle(activity, checked)}
              >
                <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
                <span>{activity.label}</span>
                {checked && (
                  <Check className="dw-tick" size={14} strokeWidth={3} aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>
        {safety.needsHeight && (
          <label>
            <RequiredLabel>Working height (metres)</RequiredLabel>
            <input
              id={heightId}
              required
              type="number"
              step="any"
              inputMode="decimal"
              value={content.workingHeightM ?? ""}
              aria-describedby={safety.heightIssue ? heightId + "-issue" : undefined}
              onChange={(event) => patch({ workingHeightM: numberInput(event.currentTarget) })}
            />
            {safety.heightIssue && (
              <small className="dw-safety-issue" id={heightId + "-issue"}>
                {safety.heightIssue}
              </small>
            )}
          </label>
        )}
      </div>
      <div className="dw-group dw-ppe">
        <RequiredEquipment safety={safety} />
        <AdditionalPpe safety={safety} content={content} patch={patch} />
        {ppeChanged && (
          <div className="dw-safety-issue" role="status">
            Crew or PPE changed. Confirm PPE again.
            {ppeCheck && (
              <Button variant="ghost" onClick={() => jump(ppeCheck)}>
                Go to check
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="dw-group dw-activity-checks">
        <div className="dw-row">
          <h2>Safety checks</h2>
          <span aria-live="polite">
            {complete} of {total} complete
          </span>
        </div>
        <progress aria-label="Safety checks" value={complete} max={total} />
        <div className="dw-checklists">
          {groups.map((group) => {
            const expanded = group.id === openGroupId;
            const panelId = "dw-checklist-" + group.id;
            return (
              <section className="dw-checklist" key={group.id}>
                <h3>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={panelId}
                    onClick={(event) => {
                      const header = event.currentTarget;
                      setOpenGroupId(expanded ? undefined : group.id);
                      lastJump.current = undefined;
                      if (!expanded && openGroupId) {
                        requestAnimationFrame(() => {
                          const nav = header
                            .closest(".dw")
                            ?.querySelector("nav")
                            ?.getBoundingClientRect();
                          const top = nav && nav.width > window.innerWidth / 2 ? nav.bottom : 0;
                          if (header.getBoundingClientRect().top < top)
                            header.scrollIntoView({ block: "start" });
                        });
                      }
                    }}
                  >
                    <GroupProgress group={group} />
                    <ChevronDown size={18} aria-hidden="true" />
                  </button>
                </h3>
                <div className="dw-check-rows" id={panelId} hidden={!expanded}>
                  {expanded &&
                    group.rows.map((row) => (
                      <CheckEditor
                        key={row.question.id}
                        row={row}
                        gasTest={catalog.gasTest}
                        update={updateAnswer}
                      />
                    ))}
                </div>
              </section>
            );
          })}
        </div>
        {issues.length > 0 && (
          <Button variant="ghost" onClick={nextIssue}>
            Next unresolved
          </Button>
        )}
      </div>
    </>
  );
}

export function SafetyReview({
  safety,
  content,
  edit,
  showSummary = false,
}: {
  safety: Safety;
  content: Content;
  edit?: (id: string) => void;
  showSummary?: boolean;
}) {
  return (
    <>
      <p className="dw-strong">
        {safety.groups
          .slice(1)
          .map((group) => group.label)
          .join(", ") || "General work"}
      </p>
      {safety.needsHeight && (
        <p>
          Working height ·{" "}
          {content.workingHeightM === undefined ? "Missing" : content.workingHeightM + " m"}
        </p>
      )}
      {showSummary ? (
        <dl className="permit-detail-safety-stats">
          <div>
            <dt>Required PPE</dt>
            <dd>{safety.requiredPpe.length} items</dd>
          </div>
          <div>
            <dt>Checks complete</dt>
            <dd>
              {safety.complete} of {safety.total}
            </dd>
            {safety.total > 0 && (
              <progress aria-label="Checks complete" value={safety.complete} max={safety.total} />
            )}
          </div>
        </dl>
      ) : (
        <p>
          {safety.requiredPpe.length} required PPE items · {safety.complete} of {safety.total}{" "}
          checks complete
        </p>
      )}
      {!!safety.extras.length && (
        <p>Additional PPE · {safety.extras.map(({ label }) => label).join(", ")}</p>
      )}
      {content.otherPpe?.trim() && <p>Other PPE · {content.otherPpe.trim()}</p>}
      <details className="dw-review-details">
        <summary>PPE and checklist details</summary>
        <ReviewRequiredPpe safety={safety} readOnly={!edit} />
        {safety.groups.map((group) => (
          <details className="dw-checks" key={group.id}>
            <summary>
              <GroupProgress group={group} />
            </summary>
            {group.rows.map(({ question, answer, issue }) => (
              <div className="dw-check-row" key={question.id}>
                <p>
                  {question.text} <strong>{answer?.value ?? "Unanswered"}</strong>
                </p>
                {answer?.remark.trim() && <p>{answer.remark.trim()}</p>}
                {answer?.gas && (
                  <p>
                    Oxygen {answer.gas.oxygenPct ?? "—"}% · LEL {answer.gas.lelPct ?? "—"}% ·{" "}
                    {answer.gas.toxicReading || "Toxic gas reading missing"}
                  </p>
                )}
                {issue && <p className="dw-safety-issue">{issue.message}</p>}
                {edit && (
                  <Button variant="ghost" onClick={() => edit(checkId(question.id))}>
                    Edit answer
                  </Button>
                )}
              </div>
            ))}
          </details>
        ))}
      </details>
    </>
  );
}
