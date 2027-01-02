import type { ActOnVehicleEntryBody, SaveDailyDraftBody } from "@ptw/api-client";

type DailyContent = SaveDailyDraftBody["content"];
export type VehicleContent = NonNullable<ActOnVehicleEntryBody["draft"]>;
export type DraftData =
  | {
      kind: "daily";
      areaId: string;
      content: Omit<DailyContent, "photo" | "photos">;
      photos: Blob[];
    }
  | {
      kind: "vehicle";
      content: Omit<VehicleContent, "arrival">;
      step: number;
      linked?: { id: string; revision: number }[];
    };
export type DraftAttempt = { id: string; edit: string; revision: number; data: DraftData };
export type LocalDraft = {
  key: string;
  scope: string;
  id: string;
  kind: DraftData["kind"];
  edit: string;
  revision: number;
  updated: number;
  data?: DraftData;
  attempt?: DraftAttempt;
  problem?: string;
  conflict?: boolean;
  deferUntil?: number;
};
export type PermitMarker = {
  key: string;
  scope: string;
  id: string;
  kind: DraftData["kind"];
  operationId: string;
  action: string;
  revision: number;
  updated: number;
};

export const localDraftLifetime = 24 * 60 * 60 * 1000;
export const offlineChangeEvent = "ptw-offline-change";
export const draftKey = (scope: string, kind: DraftData["kind"], id: string) =>
  `${scope}/${kind}/${id}`;
const dbName = "ptw-local-work";
let opening: Promise<IDBDatabase> | undefined;

function database() {
  if (opening) return opening;
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => {
      for (const name of ["drafts", "receipts"]) {
        const store = request.result.createObjectStore(name, { keyPath: "key" });
        store.createIndex("scope", "scope");
      }
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Local storage is busy in another tab."));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      resolve(db);
    };
  }).catch((error: unknown) => {
    opening = undefined;
    throw error;
  });
  return opening;
}

type Stores = { drafts: LocalDraft; receipts: PermitMarker };

async function transact<Result>(
  name: keyof Stores,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore, result: (value: Result) => void) => void,
) {
  const db = await database();
  return new Promise<Result>((resolve, reject) => {
    const tx = db.transaction(name, mode);
    let value: Result;
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(tx.error ?? new Error("The device could not save your work."));
    operation(tx.objectStore(name), (result) => {
      value = result;
    });
  });
}

export function listLocal<Name extends keyof Stores>(name: Name, scope: string) {
  return transact<Stores[Name][]>(name, "readonly", (store, complete) => {
    const request = store.index("scope").getAll(scope);
    request.onsuccess = () => complete(request.result as Stores[Name][]);
  });
}

export function pruneOfflineStorage() {
  const expires = Date.now() - localDraftLifetime;
  return Promise.all(
    (["drafts", "receipts"] as const).map((name) =>
      transact<void>(name, "readwrite", (store, complete) => {
        const request = store.openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return complete(undefined);
          if ((cursor.value as LocalDraft | PermitMarker).updated <= expires) cursor.delete();
          cursor.continue();
        };
      }),
    ),
  );
}

export function readLocalDraft(key: string) {
  return transact<LocalDraft | undefined>("drafts", "readonly", (store, complete) => {
    const request = store.get(key);
    request.onsuccess = () => complete(request.result as LocalDraft | undefined);
  });
}

export async function changeLocal<Name extends keyof Stores>(
  name: Name,
  key: string,
  update: (current?: Stores[Name]) => Stores[Name] | undefined,
) {
  const result = await transact<{ record?: Stores[Name]; changed: boolean }>(
    name,
    "readwrite",
    (store, complete) => {
      const request = store.get(key);
      request.onsuccess = () => {
        const current = request.result as Stores[Name] | undefined;
        const next = update(current);
        if (next !== current) {
          if (next) store.put(next);
          else store.delete(key);
        }
        complete({ record: next, changed: next !== current });
      };
    },
  );
  if (result.changed) window.dispatchEvent(new Event(offlineChangeEvent));
  return result.record;
}

export async function clearLocal(scope: string, keepReceipts = false) {
  const remove = (name: keyof Stores) =>
    transact<void>(name, "readwrite", (store, complete) => {
      const request = store.index("scope").openKeyCursor(scope);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return complete(undefined);
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
    });
  await remove("drafts");
  if (!keepReceipts) await remove("receipts");
  window.dispatchEvent(new Event(offlineChangeEvent));
}

export async function resolveLocalConflict(draft: LocalDraft, revision: number | undefined) {
  const resolved = await transact<boolean>("drafts", "readwrite", (store, complete) => {
    const request = store.get(draft.key);
    request.onsuccess = () => {
      const current = request.result as LocalDraft | undefined;
      if (!current?.data || !current.conflict || current.edit !== draft.edit)
        return complete(false);
      const copying = revision === undefined;
      const id = copying ? crypto.randomUUID() : current.id;
      const data =
        copying && current.data.kind === "vehicle"
          ? {
              ...current.data,
              content: { ...current.data.content, workIds: [], securityId: "" },
              linked: [],
            }
          : current.data;
      store.put({
        id,
        data,
        kind: current.kind,
        scope: current.scope,
        key: draftKey(current.scope, current.kind, id),
        revision: revision ?? 0,
        edit: crypto.randomUUID(),
        updated: Date.now(),
      } satisfies LocalDraft);
      if (copying) store.delete(current.key);
      complete(true);
    };
  });
  if (resolved) window.dispatchEvent(new Event(offlineChangeEvent));
  return resolved;
}

export function localDaily(draft: SaveDailyDraftBody): DraftData & { kind: "daily" } {
  const { photo, photos, ...content } = draft.content;
  const blobs = [...(photo ? [photo] : []), ...(photos ?? [])].map(
    (value) =>
      new Blob([Uint8Array.from(atob(value), (character) => character.charCodeAt(0))], {
        type: "image/jpeg",
      }),
  );
  return { kind: "daily", areaId: draft.areaId, content, photos: blobs };
}

export async function dailyPayload(
  data: Extract<DraftData, { kind: "daily" }>,
  header: Omit<SaveDailyDraftBody, "content" | "areaId">,
): Promise<SaveDailyDraftBody> {
  const photos = await Promise.all(
    data.photos.map(async (blob) => {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const parts = [];
      for (let start = 0; start < bytes.length; start += 16384)
        parts.push(String.fromCharCode(...bytes.subarray(start, start + 16384)));
      return btoa(parts.join(""));
    }),
  );
  return { ...header, areaId: data.areaId, content: { ...data.content, photo: "", photos } };
}

export function localVehicle(
  { arrival: _privateArrival, ...content }: VehicleContent,
  step: number,
  linked: { id: string; revision: number }[],
): DraftData & { kind: "vehicle" } {
  return { kind: "vehicle", content, step, linked };
}
