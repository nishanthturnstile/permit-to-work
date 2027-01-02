import { Link } from "@tanstack/react-router";
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { enrollOfflineDraftDevice } from "@ptw/api-client";
import { Button } from "@/components/ui/button";
import { Message } from "@/components/message";
import { useRefreshSetup } from "./setup-status";
import {
  changeLocal,
  draftKey,
  listLocal,
  localDraftLifetime,
  offlineChangeEvent,
  pruneOfflineStorage,
  readLocalDraft,
  type DraftData,
  type LocalDraft,
  type PermitMarker,
} from "./offline-store";
import { checkPermitMarker, DraftChanged, pendingDrafts, syncDraft } from "./offline-sync";
import { permitWriteConfirmed } from "./permit-cache";

type Access = {
  scope: string;
  employeeId: string;
  managed: boolean;
  offered: boolean;
  reachable: boolean;
  canWrite: boolean;
  workingOffline: boolean;
  signal: AbortSignal;
  drafts: LocalDraft[];
  areas: string[];
};
const OfflineWork = createContext<Access | undefined>(undefined);
export const useOfflineWork = () => useContext(OfflineWork);

export function OfflineWorkProvider({
  scope,
  employeeId,
  managed,
  offered,
  reachable,
  canWrite,
  workingOffline,
  areas,
  children,
}: Omit<Access, "signal" | "drafts"> & { children: ReactNode }) {
  const [drafts, setDrafts] = useState<LocalDraft[]>([]);
  const [receiptNotices, setReceiptNotices] = useState<
    { marker: PermitMarker; confirmed?: number }[]
  >([]);
  const [sessionWork, setSessionWork] = useState(() => ({
    canWrite,
    controller: new AbortController(),
  }));
  if (sessionWork.canWrite !== canWrite)
    setSessionWork({ canWrite, controller: new AbortController() });
  const { controller } = sessionWork;
  const [latestCheck, setLatestCheck] = useState(0);
  const recordAreas = areas.join(",");

  useEffect(() => () => controller.abort(), [controller]);
  useEffect(() => {
    if (reachable) void pruneOfflineStorage().catch(() => {});
  }, [reachable, scope]);
  useEffect(() => {
    const check = () => setLatestCheck(Date.now());
    window.addEventListener("ptw-unconfirmed-permit", check);
    return () => window.removeEventListener("ptw-unconfirmed-permit", check);
  }, []);
  useEffect(() => {
    if (!managed) return;
    let active = true;
    const update = () =>
      void pendingDrafts(scope, recordAreas.split(","))
        .then((records) => {
          if (active) setDrafts(records);
        })
        .catch(() => {});
    update();
    window.addEventListener(offlineChangeEvent, update);
    return () => {
      active = false;
      window.removeEventListener(offlineChangeEvent, update);
    };
  }, [managed, recordAreas, scope]);

  useEffect(() => {
    if (!canWrite || !managed) return;
    const signal = controller.signal;
    let running = false;
    const retry = new Map<string, { edit: string; at: number; delay: number }>();
    async function progress() {
      if (running || signal.aborted || document.visibilityState !== "visible") return;
      running = true;
      try {
        const records = await pendingDrafts(scope, recordAreas.split(","));
        for (const record of records) {
          if (signal.aborted) break;
          if (record.problem) continue;
          const previous = retry.get(record.key);
          if (previous?.edit === record.edit && previous.at > Date.now()) continue;
          const result = await syncDraft(record.key, employeeId, signal).catch(() => undefined);
          if (result && !result.attempt) retry.delete(record.key);
          else {
            const delay = Math.min((previous?.delay ?? 1500) * 2, 30000);
            retry.set(record.key, {
              edit: record.edit,
              at: Date.now() + delay + Math.random() * 500,
              delay,
            });
          }
        }
      } catch {
        // An editor can still offer its normal online save if local storage is unavailable.
      } finally {
        running = false;
      }
    }
    void progress();
    const timer = window.setInterval(() => void progress(), 2500);
    const resume = () => void progress();
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [canWrite, controller, employeeId, managed, recordAreas, scope]);

  useEffect(() => {
    if (!reachable) return;
    const signal = controller.signal;
    void listLocal("receipts", scope)
      .then(async (markers) => {
        const resolved = await Promise.all(
          markers.map(async (marker) => {
            if (Date.now() - marker.updated >= localDraftLifetime) {
              await changeLocal("receipts", marker.key, () => undefined);
              return;
            }
            const confirmation = await checkPermitMarker(
              marker,
              AbortSignal.any([signal, AbortSignal.timeout(8000)]),
            ).catch(() => undefined);
            return { marker, confirmed: confirmation?.revision };
          }),
        );
        if (!signal.aborted) setReceiptNotices(resolved.filter((item) => item !== undefined));
      })
      .catch(() => {});
  }, [controller, latestCheck, reachable, scope]);

  return (
    <OfflineWork.Provider
      value={{
        scope,
        employeeId,
        managed,
        offered,
        reachable,
        canWrite,
        workingOffline,
        signal: controller.signal,
        drafts,
        areas,
      }}
    >
      {reachable &&
        receiptNotices.map(({ marker, confirmed }) => (
          <Message key={marker.key} kind={confirmed === undefined ? "warning" : "success"}>
            {confirmed === undefined
              ? "A previous action is still unconfirmed."
              : "The plant confirmed a previous action."}{" "}
            {confirmed !== undefined && (
              <Link
                to="/workspace"
                hash="my-requests"
                search={
                  marker.kind === "vehicle"
                    ? { vehicle: marker.id }
                    : { permit: marker.id, revision: confirmed }
                }
              >
                Open record
              </Link>
            )}
            {confirmed === undefined && (
              <Button variant="ghost" onClick={() => setLatestCheck(Date.now())}>
                Check action
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() => {
                void changeLocal("receipts", marker.key, () => undefined).then(() =>
                  setReceiptNotices((items) =>
                    items.filter(({ marker: item }) => item.key !== marker.key),
                  ),
                );
              }}
            >
              {confirmed === undefined ? "Dismiss message" : "Dismiss"}
            </Button>
          </Message>
        ))}
      {children}
    </OfflineWork.Provider>
  );
}

export function ManagedDraftEnrollment() {
  const context = useOfflineWork();
  const refresh = useRefreshSetup();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!context?.canWrite || !context.offered || context.managed) return null;
  return (
    <details>
      <summary>Enable offline drafts on a managed device</summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError("");
          void enrollOfflineDraftDevice({ code })
            .then((result) => {
              if (result.status === 200) {
                setCode("");
                void navigator.storage?.persist?.().catch(() => {});
                void refresh();
              } else setError(result.data.title);
            })
            .catch(() => setError("Could not reach the plant server."))
            .finally(() => setBusy(false));
        }}
      >
        <label>
          Enrollment code from plant IT{" "}
          <input
            type="password"
            autoComplete="off"
            value={code}
            required
            onChange={(event) => setCode(event.target.value)}
          />
        </label>
        <Button type="submit" disabled={busy}>
          Enable offline drafts
        </Button>
        {error && <Message kind="error">{error}</Message>}
      </form>
    </details>
  );
}

export function useTrackedPermitAction() {
  const context = useOfflineWork();
  return async <Result extends { status: number }>(
    input: Omit<PermitMarker, "key" | "scope" | "updated">,
    send: () => Promise<Result>,
  ) => {
    if (!context) return send();
    if (!context.canWrite)
      throw new Error("Connect to the plant server before recording this action.");
    const { scope } = context;
    const key = scope + "/" + input.operationId;
    const outstanding = await listLocal("receipts", scope).catch(() => []);
    if (
      outstanding.some(
        (marker) =>
          marker.id === input.id &&
          marker.kind === input.kind &&
          marker.operationId !== input.operationId &&
          Date.now() - marker.updated < localDraftLifetime,
      )
    ) {
      window.dispatchEvent(new Event("ptw-unconfirmed-permit"));
      throw new Error("Check the previous action on this permit before trying another.");
    }
    const original = outstanding.find((marker) => marker.key === key);
    if (original) {
      const confirmed = await checkPermitMarker(original, AbortSignal.timeout(5000));
      if (confirmed) {
        await changeLocal("receipts", key, () => undefined).catch(() => {});
        window.dispatchEvent(new Event("ptw-unconfirmed-permit"));
        permitWriteConfirmed(new Headers());
        return;
      }
    }
    await changeLocal("receipts", key, () => ({ ...input, key, scope, updated: Date.now() })).catch(
      () => {},
    );
    try {
      const result = await send();
      if (result.status < 500) await changeLocal("receipts", key, () => undefined).catch(() => {});
      else window.dispatchEvent(new Event("ptw-unconfirmed-permit"));
      return result;
    } catch (error) {
      window.dispatchEvent(new Event("ptw-unconfirmed-permit"));
      throw error;
    }
  };
}

export function useDraftCheckpoint<Value>({
  id,
  kind,
  revision,
  restoredEdit,
  value,
  serialize,
  immediate,
  enabled,
  dirty,
}: {
  id: string;
  kind: DraftData["kind"];
  revision: number;
  restoredEdit?: string;
  value: Value;
  serialize: (value: Value) => DraftData;
  immediate: string | number;
  enabled: boolean;
  dirty: boolean;
}) {
  const context = useOfflineWork();
  const available = Boolean(context?.managed && enabled);
  const scope = context?.scope ?? "";
  const key = draftKey(scope, kind, id);
  const signal = context?.signal;
  const lastEdit = useRef(restoredEdit);
  const lastValue = useRef<Value | undefined>(restoredEdit ? value : undefined);
  const [savedValue, setSavedValue] = useState<Value | undefined>(() =>
    restoredEdit ? value : undefined,
  );
  const checked = useRef(immediate);
  const serialized = useRef(Promise.resolve<LocalDraft | undefined>(undefined));
  const [current, setCurrent] = useState<LocalDraft>();
  const [error, setError] = useState("");

  function checkpoint() {
    if (!available) return Promise.resolve(undefined);
    const snapshot = value;
    const task = serialized.current
      .catch(() => undefined)
      .then(async () => {
        if (signal?.aborted) throw new Error("Connection changed while saving. Try again.");
        if (lastValue.current === snapshot && lastEdit.current) {
          const current = await readLocalDraft(key);
          if (current?.edit !== lastEdit.current) throw new DraftChanged();
          return current;
        }
        const data = serialize(snapshot);
        const edit = crypto.randomUUID();
        const next = await changeLocal("drafts", key, (previous) => {
          const acknowledged =
            !lastEdit.current &&
            previous &&
            !previous.data &&
            !previous.attempt &&
            previous.revision <= revision;
          if (!acknowledged && previous?.edit !== lastEdit.current) return previous;
          return {
            key,
            scope,
            id,
            kind,
            edit,
            updated: Date.now(),
            data,
            revision: acknowledged ? revision : (previous?.revision ?? revision),
            attempt: previous?.attempt,
            deferUntil: previous?.deferUntil,
            conflict: previous?.conflict,
            problem: previous?.conflict ? previous.problem : undefined,
          };
        });
        if (next?.edit !== edit) throw new DraftChanged();
        lastEdit.current = edit;
        lastValue.current = snapshot;
        setSavedValue(() => snapshot);
        setCurrent(next);
        setError("");
        return next;
      });
    serialized.current = task;
    return task.catch((failure: unknown) => {
      setError(
        failure instanceof Error ? failure.message : "Could not save changes on this device.",
      );
      throw failure;
    });
  }

  const checkpointLater = useEffectEvent(() => {
    void checkpoint().catch(() => {});
  });
  useEffect(() => {
    if (!available || !dirty) return;
    const delay = checked.current === immediate ? 350 : 0;
    checked.current = immediate;
    const timeout = window.setTimeout(() => checkpointLater(), delay);
    const whenHidden = () => {
      if (document.visibilityState === "hidden") checkpointLater();
    };
    document.addEventListener("visibilitychange", whenHidden);
    return () => {
      clearTimeout(timeout);
      document.removeEventListener("visibilitychange", whenHidden);
    };
  }, [available, dirty, immediate, signal, value]);

  useEffect(() => {
    if (!available) return;
    let active = true;
    const update = () =>
      void readLocalDraft(key)
        .then((result) => {
          if (active && result?.edit === lastEdit.current) setCurrent(result);
        })
        .catch(() => {});
    update();
    window.addEventListener(offlineChangeEvent, update);
    return () => {
      active = false;
      window.removeEventListener(offlineChangeEvent, update);
    };
  }, [available, key]);

  const status = error
    ? "Changes could not be saved on this device."
    : current?.problem
      ? "Needs review"
      : dirty && savedValue !== value
        ? "Saving on this device…"
        : current?.data
          ? context?.canWrite
            ? "Saved on this device. Waiting to sync."
            : "Saved on this device. Waiting for connection."
          : current
            ? "Synced to plant"
            : "";
  return {
    available,
    checkpoint,
    error,
    status,
    problem: current?.problem,
    revision: current?.revision ?? revision,
    locallySaved: Boolean(current && savedValue === value && !error),
    async sync() {
      if (!context?.canWrite) return;
      let saved: LocalDraft | undefined;
      try {
        saved = await checkpoint();
      } catch (failure) {
        if (failure instanceof DraftChanged || context.signal.aborted) throw failure;
        return { storageUnavailable: true as const, revision: current?.revision ?? revision };
      }
      if (!saved) return;
      let result = await syncDraft(key, context.employeeId, context.signal, saved.edit);
      if (result?.data && !result.problem && !result.attempt)
        result = await syncDraft(key, context.employeeId, context.signal, saved.edit);
      return result;
    },
    async committed() {
      if (available) {
        await serialized.current.catch(() => {});
        await changeLocal("drafts", key, (row) =>
          row?.edit === lastEdit.current ? undefined : row,
        );
      }
    },
  };
}
