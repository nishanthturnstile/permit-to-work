import { actOnVehicleEntry, readPermitOperation, saveDailyDraft } from "@ptw/api-client";
import {
  changeLocal,
  dailyPayload,
  listLocal,
  localDraftLifetime,
  readLocalDraft,
  type LocalDraft,
  type PermitMarker,
  type VehicleContent,
} from "./offline-store";
import { permitWriteConfirmed } from "./permit-cache";

export const blankVehicleArrival: VehicleContent["arrival"] = {
  registration: "",
  driver: "",
  licence: "",
  licenceUntil: "",
  registrationRecord: "",
  insurance: "",
  insuranceUntil: "",
  pollution: "",
  pollutionUntil: "",
  load: "",
  rating: "",
  notes: "",
  checks: { identity: false, documents: false, condition: false, lifting: false, capacity: false },
};

export function withDraftLock<Result>(key: string, run: () => Promise<Result>): Promise<Result> {
  return navigator.locks ? navigator.locks.request("ptw/draft/" + key, run) : run();
}

export class DraftChanged extends Error {
  constructor() {
    super("This draft changed in another tab. Reopen it to review the saved changes.");
  }
}

function ready(draft: LocalDraft) {
  const data = draft.data;
  return data?.kind === "daily"
    ? !!data.areaId
    : !!data?.content.plantId && !!data.content.areaIds?.length;
}

export async function syncDraft(
  key: string,
  employeeId: string,
  connection: AbortSignal,
  expectedEdit?: string,
) {
  return withDraftLock(key, async () => {
    if (connection.aborted) return readLocalDraft(key);
    const draft = await changeLocal("drafts", key, (record) => {
      if (expectedEdit && record?.edit !== expectedEdit) return record;
      if (!record?.data || record.attempt || record.problem || !ready(record)) return record;
      return {
        ...record,
        attempt: {
          id: crypto.randomUUID(),
          edit: record.edit,
          revision: record.revision,
          data: record.data,
        },
      };
    });
    if (expectedEdit && draft?.edit !== expectedEdit) throw new DraftChanged();
    if (
      !draft?.attempt ||
      draft.problem ||
      connection.aborted ||
      (draft.deferUntil ?? 0) > Date.now()
    )
      return draft;
    const { attempt } = draft;
    const draftCheckpoint = { requesterId: employeeId, storageScope: draft.scope.split("/")[0]! };
    const options = { signal: AbortSignal.any([connection, AbortSignal.timeout(25000)]) };
    const response =
      attempt.data.kind === "daily"
        ? await saveDailyDraft(
            await dailyPayload(attempt.data, {
              id: draft.id,
              revision: attempt.revision,
              requesterId: employeeId,
              operationId: attempt.id,
              draftCheckpoint,
            }),
            options,
          )
        : await actOnVehicleEntry(
            draft.id,
            {
              operationId: attempt.id,
              version: attempt.revision,
              action: "save",
              draftCheckpoint,
              linkedRevisions: attempt.data.linked,
              draft: { ...attempt.data.content, arrival: blankVehicleArrival },
            },
            options,
          );
    if (response.status === 200) {
      const revision = "revision" in response.data ? response.data.revision : response.data.version;
      const updated = await changeLocal("drafts", key, (current) => {
        if (current?.attempt?.id !== attempt.id) return current;
        return {
          ...current,
          revision,
          attempt: undefined,
          deferUntil: undefined,
          data: current.edit === attempt.edit ? undefined : current.data,
        };
      });
      permitWriteConfirmed(response.headers);
      if (expectedEdit && updated?.edit !== expectedEdit) throw new DraftChanged();
      return updated;
    }
    if (Number(response.status) === 429) {
      const header = response.headers.get("Retry-After");
      const seconds = Number(header);
      const until =
        header && Number.isFinite(seconds) ? Date.now() + seconds * 1000 : Date.parse(header ?? "");
      return changeLocal("drafts", key, (current) =>
        current?.attempt?.id === attempt.id
          ? { ...current, deferUntil: Number.isFinite(until) ? until : Date.now() + 15000 }
          : current,
      );
    }
    const code = "code" in response.data ? response.data.code : "";
    if (
      response.status === 401 ||
      response.status >= 500 ||
      ["PLANT_CONTINGENCY", "MEMBER_REQUIRED", "DRAFT_DEVICE_SCOPE"].includes(code)
    )
      return draft;
    return changeLocal("drafts", key, (current) =>
      current?.attempt?.id === attempt.id
        ? {
            ...current,
            attempt: undefined,
            problem: response.data.title,
            conflict: [
              "STALE_DRAFT",
              "STALE_VEHICLE",
              "ALREADY_SUBMITTED",
              "OPERATION_CONFLICT",
              "VEHICLE_UNAVAILABLE",
            ].includes(code),
          }
        : current,
    );
  });
}

export async function pendingDrafts(scope: string, areas: readonly string[]) {
  const records = await listLocal("drafts", scope);
  const allowed = (row: LocalDraft) => {
    const data = row.data;
    const placed = data?.kind === "daily" ? [data.areaId] : (data?.content.areaIds ?? []);
    return placed.every((id) => !id || areas.includes(id));
  };
  await Promise.all(
    records
      .filter((row) => Date.now() - row.updated >= localDraftLifetime || !allowed(row))
      .map((row) =>
        changeLocal("drafts", row.key, (current) =>
          current?.edit === row.edit ? undefined : current,
        ),
      ),
  );
  return records.filter(
    (row) => row.data && Date.now() - row.updated < localDraftLifetime && allowed(row),
  );
}

export async function checkPermitMarker(marker: PermitMarker, signal: AbortSignal) {
  const response = await readPermitOperation(marker.kind, marker.id, marker.operationId, {
    signal,
  });
  if (response.status === 200) return response.data;
  if (response.status !== 404)
    throw new Error(
      "The previous action could not be checked. Try again when the plant is available.",
    );
}
