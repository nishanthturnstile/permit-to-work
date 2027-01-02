import { useRefreshSetup } from "./setup-status";
import { StepActions, StepUnavailable, SaveStep, type StepProps } from "./onboarding-navigation";
import {
  deletePermitRole,
  readPermitRoles,
  savePermitRole,
  type ReadPermitRoles200,
} from "@ptw/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Message } from "@/components/message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Role = ReadPermitRoles200["roles"][number];
const key = ["company", "roles"] as const;

function emptyRole(): Role {
  return { id: crypto.randomUUID(), revision: 0, name: "", permissions: [] };
}

async function loadRoles({ signal }: { signal: AbortSignal }) {
  const response = await readPermitRoles({ signal });
  if (response.status !== 200) throw new Error(response.data.title);
  return response.data;
}

export function Roles(props: StepProps) {
  const query = useQuery({ queryKey: key, queryFn: loadRoles });

  if (!query.data)
    return <StepUnavailable error={query.error} retry={() => void query.refetch()} />;
  return <RoleEditor {...props} data={query.data} />;
}

function RoleEditor({ data, reachable }: StepProps & { data: ReadPermitRoles200 }) {
  const cache = useQueryClient();
  const refreshSetup = useRefreshSetup();
  const [baseline, setBaseline] = useState(emptyRole);
  const [draft, setDraft] = useState(baseline);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => heading.current?.focus(), []);

  const selectedPermissions = new Set(draft.permissions);
  const dirty =
    draft.name !== baseline.name ||
    draft.permissions.length !== baseline.permissions.length ||
    baseline.permissions.some((permission) => !selectedPermissions.has(permission));
  const locked = busy || !reachable;

  function mayLeave() {
    return !dirty || window.confirm("Discard unsaved role changes?");
  }

  function open(role: Role, initial = role) {
    if (!mayLeave()) return;
    setBaseline(initial);
    setDraft(role);
    setConflict(false);
    setError("");
    setNotice("");
    input.current?.focus();
  }

  function patch(changes: Partial<Role>) {
    setDraft((current) => ({ ...current, ...changes }));
    setError("");
    setNotice("");
  }

  async function reloadRole() {
    setBusy(true);
    setError("");
    try {
      const latest = await cache.fetchQuery({ queryKey: key, queryFn: loadRoles });
      const role = latest.roles.find((role) => role.id === draft.id);
      if (!role) {
        setError("The saved role could not be found. Select another role or start a new one.");
        return;
      }
      setBaseline(role);
      setDraft(role);
      setConflict(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not reload the saved role.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (locked || conflict || !dirty || !draft.name.trim() || !draft.permissions.length) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await cache.cancelQueries({ queryKey: key });
      const response = await savePermitRole(draft);
      if (response.status !== 200) {
        setConflict(response.status === 409 && response.data.code === "ROLE_CHANGED");
        setError(response.data.title);
        if (response.status === 401 || response.status === 403) await refreshSetup();
        return;
      }
      const role = response.data;
      cache.setQueryData<ReadPermitRoles200>(
        key,
        (current) =>
          current && {
            ...current,
            roles: [...current.roles.filter((item) => item.id !== role.id), role].sort(
              (first, second) => first.name.localeCompare(second.name),
            ),
          },
      );
      setDraft(role);
      setBaseline(role);
      setNotice(role.name + " saved.");
      void cache.invalidateQueries({ queryKey: key });
    } catch {
      setError("Save unconfirmed. Retry to check and save this role.");
    } finally {
      setBusy(false);
    }
  }

  async function removeRole() {
    if (locked || dirty || conflict || !baseline.revision) return;
    setBusy(true);
    setDeleteError("");
    setNotice("");
    try {
      await cache.cancelQueries({ queryKey: key });
      const response = await deletePermitRole(baseline.id, { revision: String(baseline.revision) });
      if (response.status !== 200) {
        if (response.status === 409 && response.data.code === "ROLE_CHANGED") {
          setConflict(true);
          setError(response.data.title);
          setConfirmDelete(false);
        } else {
          setDeleteError(response.data.title);
        }
        if (response.status === 401 || response.status === 403) await refreshSetup();
        return;
      }
      cache.setQueryData<ReadPermitRoles200>(
        key,
        (current) =>
          current && { ...current, roles: current.roles.filter((role) => role.id !== baseline.id) },
      );
      const blank = emptyRole();
      setDraft(blank);
      setBaseline(blank);
      setError("");
      setNotice(baseline.name + " deleted.");
      setConfirmDelete(false);
      requestAnimationFrame(() => input.current?.focus());
      void cache.invalidateQueries({ queryKey: key });
    } catch {
      setDeleteError("Deletion could not be confirmed. Try again to check the result.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="setup-content">
        <section className="setup-task org-task roles-task">
          <h1 ref={heading} tabIndex={-1}>
            Roles and permissions
          </h1>
          <p className="setup-intro">
            Choose what this role can do. Area assignments control where and when it applies.
          </p>
          <form
            id="step-editor"
            className="grid gap-6"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <div className="flex flex-wrap items-end justify-between gap-3">
              <label className="grid flex-1 min-w-0 max-w-md gap-2 font-semibold">
                Role name
                <Input
                  ref={input}
                  required
                  maxLength={80}
                  placeholder="e.g. Maintenance Supervisor"
                  value={draft.name}
                  disabled={locked || conflict}
                  onChange={(event) => patch({ name: event.target.value })}
                />
              </label>
              <span className="text-sm text-muted-foreground pb-3">
                {selectedPermissions.size} permissions selected
              </span>
            </div>
            {baseline.revision > 0 && (
              <AlertDialog
                open={confirmDelete}
                onOpenChange={(open) => {
                  if (!busy) {
                    setDeleteError("");
                    setConfirmDelete(open);
                  }
                }}
              >
                <AlertDialogTrigger
                  render={
                    <Button
                      className="justify-self-start text-destructive"
                      variant="ghost"
                      disabled={locked || dirty || conflict}
                    />
                  }
                >
                  Delete role
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete {baseline.name}?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This removes the saved role. Roles used by employees or area assignments are
                      kept.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  {deleteError && <Message kind="error">{deleteError}</Message>}
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      variant="destructive"
                      pending={busy}
                      busyLabel="Deleting…"
                      onClick={() => void removeRole()}
                    >
                      Delete role
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            <div className="role-permissions">
              {data.groups.map((group) => (
                <fieldset key={group.name} className="role-group" disabled={locked || conflict}>
                  <legend>{group.name}</legend>
                  {group.permissions.map((permission) => (
                    <label className="role-option" key={permission.id}>
                      <input
                        type="checkbox"
                        aria-label={permission.name}
                        aria-describedby={permission.id}
                        checked={selectedPermissions.has(permission.id)}
                        onChange={(event) =>
                          patch({
                            permissions: event.target.checked
                              ? [...draft.permissions, permission.id]
                              : draft.permissions.filter((id) => id !== permission.id),
                          })
                        }
                      />
                      <span>
                        <strong>{permission.name}</strong>
                        <span id={permission.id} className="block text-sm text-muted-foreground">
                          {permission.description}
                        </span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
          </form>
        </section>
      </div>
      <aside className="onboarding-context org-panel" aria-label="Role library">
        <div className="grid gap-4">
          <h2>Company roles</h2>
          <Button
            variant="outline"
            className="justify-self-start gap-2"
            disabled={locked}
            onClick={() => open(emptyRole())}
          >
            <Plus /> New role
          </Button>
          {data.roles.length === 0 ? (
            <p className="text-sm text-muted-foreground">No roles created yet.</p>
          ) : (
            <ul className="grid gap-1" aria-label="Saved roles">
              {data.roles.map((role) => (
                <li key={role.id}>
                  <button
                    type="button"
                    className="role-list-button"
                    aria-pressed={draft.id === role.id}
                    disabled={busy}
                    onClick={() => {
                      if (draft.id !== role.id || conflict) open(role);
                    }}
                  >
                    <strong>{role.name}</strong>
                    <span className="text-sm text-muted-foreground">
                      {role.permissions.length}{" "}
                      {role.permissions.length === 1 ? "permission" : "permissions"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="onboarding-next grid gap-3">
            <h2>Start from an example</h2>
            <div className="flex flex-wrap gap-2">
              {data.examples.map((example) => (
                <Button
                  key={example.name}
                  variant="outline"
                  size="sm"
                  disabled={locked}
                  onClick={() => {
                    const initial = emptyRole();
                    open({ ...initial, ...example }, initial);
                  }}
                >
                  {example.name}
                </Button>
              ))}
            </div>
          </div>
        </div>
      </aside>
      <StepActions notice={notice} error={error} busy={busy} dirty={dirty} canContinue={reachable}>
        {conflict ? (
          <Button variant="outline" disabled={locked} onClick={() => void reloadRole()}>
            Reload saved role
          </Button>
        ) : (
          <SaveStep
            busy={busy}
            disabled={locked || !dirty || !draft.name.trim() || !draft.permissions.length}
          >
            Save role
          </SaveStep>
        )}
      </StepActions>
    </>
  );
}
