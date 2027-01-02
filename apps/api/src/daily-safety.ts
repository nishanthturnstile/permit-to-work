import { Type, type Static } from "typebox";
import catalog from "./daily-safety-catalog.json" with { type: "json" };
import { Problem } from "./problems.js";

const id = Type.String({ maxLength: 200 });
const check = Type.Object({ id, text: Type.String(), critical: Type.Boolean() });
const group = Type.Object({
  id,
  label: Type.String(),
  ppe: Type.Array(id),
  checks: Type.Array(check),
});
export const safetyCatalog = Type.Object({
  version: Type.Integer(),
  ppe: Type.Array(Type.Object({ id, label: Type.String() })),
  base: group,
  activities: Type.Array(group),
  workingHeight: Type.Object({
    activityId: id,
    minExclusive: Type.Number(),
    maxInclusive: Type.Number(),
  }),
  gasTest: Type.Object({
    checkId: id,
    oxygenMin: Type.Number(),
    oxygenMax: Type.Number(),
    lelMin: Type.Number(),
    lelMaxExclusive: Type.Number(),
  }),
});
export const dailySafetyCatalog: Static<typeof safetyCatalog> = catalog;

const gas = Type.Object(
  {
    oxygenPct: Type.Optional(Type.Number()),
    lelPct: Type.Optional(Type.Number()),
    toxicReading: Type.Optional(Type.String({ maxLength: 200 })),
  },
  { additionalProperties: false },
);
const answer = Type.Object(
  {
    id,
    value: Type.Union([Type.Literal("Yes"), Type.Literal("No"), Type.Literal("N/A")]),
    remark: Type.String({ maxLength: 500 }),
    gas: Type.Optional(gas),
  },
  { additionalProperties: false },
);
export const draftSafety = Type.Object({
  catalog: Type.Integer(),
  activities: Type.Array(id, { maxItems: catalog.activities.length, uniqueItems: true }),
  answers: Type.Array(answer, {
    maxItems:
      catalog.base.checks.length + catalog.activities.reduce((n, a) => n + a.checks.length, 0),
  }),
  optionalPpe: Type.Optional(Type.Array(id, { maxItems: catalog.ppe.length, uniqueItems: true })),
  otherPpe: Type.Optional(Type.String({ maxLength: 300 })),
  workingHeightM: Type.Optional(Type.Number()),
});

type DraftSafety = Static<typeof draftSafety>;
const activityIds = new Set(catalog.activities.map(({ id }) => id));
const optionalPpeIds = new Set(
  catalog.ppe.filter(({ id }) => !catalog.base.ppe.includes(id)).map(({ id }) => id),
);
const sampleActivityIds = new Map([
  ["height", "work_at_height"],
  ["hot", "hot_work"],
  ["ground", "excavation"],
  ["space", "confined_space"],
]);

export function upgradeSampleSafety<T extends DraftSafety>(content: T): T {
  if (content.catalog === 2) {
    return { ...content, catalog: catalog.version, answers: content.answers.filter(({ id }) => id !== "gen_hazard_briefing") };
  }
  if (content.catalog !== 1) return content;
  const ids = content.activities.map((id) => sampleActivityIds.get(id) ?? id);
  return {
    ...content,
    catalog: catalog.version,
    activities: [...new Set(ids.filter((id) => activityIds.has(id)))],
    answers: [],
  };
}

export function validateDraftSafety(content: DraftSafety) {
  if (content.catalog !== catalog.version) {
    throw new Problem(
      409,
      "SAFETY_CATALOG_CHANGED",
      "The safety checklist changed. Reopen this draft.",
    );
  }
  if (content.activities.some((id) => !activityIds.has(id))) {
    throw new Problem(400, "SAFETY_ACTIVITY", "Choose activities from the Daily Work Permit list");
  }
  if (content.optionalPpe?.some((id) => !optionalPpeIds.has(id))) {
    throw new Problem(400, "SAFETY_PPE", "Choose additional equipment from the PPE list");
  }
  if (
    content.workingHeightM !== undefined &&
    (!Number.isFinite(content.workingHeightM) ||
      !content.activities.includes(catalog.workingHeight.activityId))
  ) {
    throw new Problem(400, "SAFETY_HEIGHT", "Enter a number for the work-at-height activity");
  }

  const applicable = [
    catalog.base,
    ...catalog.activities.filter((a) => content.activities.includes(a.id)),
  ];
  const checkIds = new Set(applicable.flatMap(({ checks }) => checks.map(({ id }) => id)));
  const answered = new Set<string>();
  for (const { id, value, gas } of content.answers) {
    if (!checkIds.has(id) || answered.has(id)) {
      throw new Problem(400, "SAFETY_CHECK", "Each active safety question can have one answer");
    }
    if (gas && (id !== catalog.gasTest.checkId || value !== "Yes")) {
      throw new Problem(
        400,
        "SAFETY_GAS_TEST",
        "Gas readings apply to a confirmed confined-space gas test",
      );
    }
    if (
      gas &&
      [gas.oxygenPct, gas.lelPct].some(
        (reading) => reading !== undefined && !Number.isFinite(reading),
      )
    ) {
      throw new Problem(400, "SAFETY_GAS_TEST", "Enter numeric oxygen and LEL readings");
    }
    answered.add(id);
  }
}

export function validateSubmissionSafety(content: DraftSafety, policy = catalog) {
  const catalog = policy;
  const groups = [catalog.base, ...catalog.activities.filter((a) => content.activities.includes(a.id))];
  const answers = new Map(content.answers.map((answer) => [answer.id, answer]));
  for (const question of groups.flatMap((group) => group.checks)) {
    const answer = answers.get(question.id);
    if (!answer || (question.critical && answer.value !== "Yes") ||
        (answer.value === "No" && !answer.remark.trim())) {
      throw new Problem(400, "INCOMPLETE_CHECK", "Complete the safety check: " + question.text);
    }
    if (question.id === catalog.gasTest.checkId && answer.value === "Yes") {
      const { oxygenPct, lelPct, toxicReading } = answer.gas ?? {};
      const limits = catalog.gasTest;
      if (oxygenPct === undefined || oxygenPct < limits.oxygenMin || oxygenPct > limits.oxygenMax ||
          lelPct === undefined || lelPct < limits.lelMin || lelPct >= limits.lelMaxExclusive ||
          !toxicReading || !/\d\s*[a-zA-Z%µ]/.test(toxicReading)) {
        throw new Problem(400, "SAFETY_GAS_TEST", "Enter valid oxygen, LEL and toxic gas readings with units");
      }
    }
  }
  if (content.activities.includes(catalog.workingHeight.activityId) &&
      (content.workingHeightM === undefined ||
       content.workingHeightM <= catalog.workingHeight.minExclusive ||
       content.workingHeightM > catalog.workingHeight.maxInclusive)) {
    throw new Problem(400, "SAFETY_HEIGHT", "Enter a valid working height");
  }
}
