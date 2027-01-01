import { Type, type Static } from "typebox";
import { dailySafetyCatalog, draftSafety } from "./daily-safety.js";
import { uuidSchema } from "./license.js";

const name = Type.String({ maxLength: 200 });
const note = Type.String({ maxLength: 3000 });
const optionalId = Type.Union([uuidSchema, Type.Literal("")]);
const worker = Type.Object({ id: uuidSchema, name, insurer: name, policy: name, expiry: name });
const evidenceSite = Type.Object(
  { areaId: uuidSchema, unitId: optionalId, spot: note },
  { additionalProperties: false },
);
const ppeConfirmation = Type.Object(
  {
    ids: Type.Array(name, { maxItems: dailySafetyCatalog.ppe.length, uniqueItems: true }),
    other: Type.String({ maxLength: 300 }),
    crew: Type.Array(name, { maxItems: 10 }),
  },
  { additionalProperties: false },
);
export const content = Type.Object(
  {
    employeeId: optionalId,
    adHocEmployeeName: Type.Optional(name),
    contractorId: optionalId,
    unitId: optionalId,
    spot: note,
    photo: Type.String({ maxLength: 1500000 }),
    photos: Type.Optional(Type.Array(Type.String({ maxLength: 1500000 }), { maxItems: 3 })),
    description: note,
    tools: note,
    externalVehicleRequired: Type.Optional(Type.Boolean()),
    asset: name,
    risk: name,
    start: name,
    finish: name,
    finishOverridden: Type.Optional(Type.Boolean()),
    workers: Type.Array(worker, { maxItems: 10 }),
    evidenceSite: Type.Optional(evidenceSite),
    ppeConfirmation: Type.Optional(ppeConfirmation),
    ...draftSafety.properties,
    step: Type.Integer({ minimum: 0, maximum: 3 }),
  },
  { additionalProperties: false },
);
export type DraftContent = Static<typeof content>;
