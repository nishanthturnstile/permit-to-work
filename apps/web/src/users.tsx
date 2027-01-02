import { useRefreshSetup } from "./setup-status";
import { StepActions, StepUnavailable, SaveStep, type StepProps } from "./onboarding-navigation";
import {
  createUserInvitation,
  disableCompanyUser,
  readCompanyUsers,
  saveCompanyUser,
  type ReadCompanyUsers200,
  type SaveCompanyUserBody,
} from "@ptw/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Plus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Message } from "@/components/message";

type User = ReadCompanyUsers200["users"][number];
const key = ["company", "users"] as const;

function newUser(): SaveCompanyUserBody {
  return {
    id: crypto.randomUUID(),
    name: "",
    email: "",
    roleId: "",
    unitId: "",
    jobTitle: "",
    phone: "",
    location: "",
    revision: 0,
  };
}
const labels = { pending: "Awaiting activation", active: "Active", disabled: "Disabled" };

async function loadUsers({ signal }: { signal: AbortSignal }) {
  const response = await readCompanyUsers({ signal });
  if (response.status !== 200) throw new Error(response.data.title);
  return response.data;
}

export function Users(props: StepProps) {
  const query = useQuery({ queryKey: key, queryFn: loadUsers });
  if (!query.data)
    return <StepUnavailable error={query.error} retry={() => void query.refetch()} />;
  return <UserEditor {...props} data={query.data} />;
}

function UserEditor({ data, reachable }: StepProps & { data: ReadCompanyUsers200 }) {
  const cache = useQueryClient();
  const refreshSetup = useRefreshSetup();
  const [draft, setDraft] = useState(newUser);
  const [baseline, setBaseline] = useState(draft);
  const dirty = (Object.keys(draft) as (keyof SaveCompanyUserBody)[]).some(
    (key) => draft[key] !== baseline[key],
  );
  const [unitSearch, setUnitSearch] = useState("");
  const [userSearch, setUserSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [invitation, setInvitation] = useState<{ url: string; expiresAt: string }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const selected = data.users.find((user) => user.id === draft.id);
  const locked = busy || !reachable || selected?.status === "disabled";
  const unitNeedle = unitSearch.trim().toLowerCase();
  const units = data.units.filter(
    (unit) => unit.id === draft.unitId || unit.name.toLowerCase().includes(unitNeedle),
  );
  const userNeedle = userSearch.trim().toLowerCase();
  const users = data.users.filter(
    (user) => user.name.toLowerCase().includes(userNeedle) || user.email.includes(userNeedle),
  );
  const prerequisites = data.roles.length > 0 && data.units.length > 0;

  function mayLeave() {
    return !dirty || window.confirm("Discard unsaved user details?");
  }

  function select(user?: User) {
    if (!mayLeave()) return;
    const record = user ? userFields(user) : newUser();
    setDraft(record);
    setBaseline(record);
    setUnitSearch("");
    setInvitation(undefined);
    setError("");
    setNotice("");
    requestAnimationFrame(() => nameInput.current?.focus());
  }

  function patch(field: keyof SaveCompanyUserBody, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    setInvitation(undefined);
    setError("");
    setNotice("");
  }

  function update(user: User) {
    cache.setQueryData<ReadCompanyUsers200>(
      key,
      (current) =>
        current && {
          ...current,
          users: [...current.users.filter((row) => row.id !== user.id), user].sort((a, b) =>
            a.name.localeCompare(b.name),
          ),
        },
    );
    const record = userFields(user);
    setDraft(record);
    setBaseline(record);
    void cache.invalidateQueries({ queryKey: key });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (locked || !dirty || !prerequisites) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await cache.cancelQueries({ queryKey: key });
      const result = await saveCompanyUser(draft);
      if (result.status === 200) {
        update(result.data);
        setNotice(result.data.name + " saved.");
      } else {
        setError(result.data.title);
        if (result.status === 409) void cache.invalidateQueries({ queryKey: key });
        if (result.status === 401 || result.status === 403) void refreshSetup();
      }
    } catch {
      setError("Save unconfirmed. Retry to check and save this user.");
    } finally {
      setBusy(false);
    }
  }

  async function manage(action: "invite" | "disable") {
    if (!selected || locked || dirty) return;
    if (
      action === "disable" &&
      !window.confirm(
        "Disable " +
          selected.name +
          "? This ends their active sessions and invalidates any setup link.",
      )
    )
      return;
    setBusy(true);
    setNotice("");
    setError("");
    setInvitation(undefined);
    try {
      if (action === "invite") {
        const result = await createUserInvitation(selected.id);
        if (result.status === 200) setInvitation(result.data);
        else setError(result.data.title);
      } else {
        const result = await disableCompanyUser(selected.id);
        if (result.status === 200) {
          update(result.data);
          setNotice(result.data.name + " disabled.");
        } else setError(result.data.title);
      }
    } catch {
      setError("Could not confirm the change. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="setup-content">
        <section className="setup-task org-task">
          <h1 ref={heading} tabIndex={-1}>
            Users
          </h1>
          <p className="setup-intro">
            Set each person’s home unit and default role. Grant permit access in Employee
            assignments.
          </p>
          {!prerequisites && (
            <Message kind="info">
              {data.roles.length
                ? "Add an organization unit"
                : data.units.length
                  ? "Create a role"
                  : "Create a role and add an organization unit"}{" "}
              before adding users.
            </Message>
          )}
          <form id="step-editor" className="grid gap-6" onSubmit={(event) => void save(event)}>
            <fieldset disabled={locked || !prerequisites} className="grid gap-4">
              <legend className="font-semibold mb-3">
                {draft.revision ? "Edit user" : "Add user"}
              </legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="grid gap-2">
                  <strong>Full name</strong>
                  <Input
                    ref={nameInput}
                    required
                    maxLength={120}
                    autoComplete="off"
                    value={draft.name}
                    onChange={(event) => patch("name", event.target.value)}
                  />
                </label>
                <label className="grid gap-2">
                  <strong>Email</strong>
                  <Input
                    type="email"
                    required
                    maxLength={254}
                    autoComplete="off"
                    readOnly={selected?.status === "active"}
                    value={draft.email}
                    onChange={(event) => patch("email", event.target.value)}
                  />
                </label>
              </div>
              <label className="grid gap-2">
                <strong>Default role</strong>
                <NativeSelect
                  required
                  value={draft.roleId}
                  onChange={(event) => patch("roleId", event.target.value)}
                >
                  <option value="">Select a role</option>
                  {data.roles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <div className="grid gap-2">
                <label className="font-semibold" htmlFor="user-unit">
                  Department or unit
                </label>
                <Input
                  type="search"
                  aria-label="Search organization units"
                  placeholder="Filter by department or plant name"
                  value={unitSearch}
                  onChange={(event) => setUnitSearch(event.target.value)}
                />
                <NativeSelect
                  id="user-unit"
                  required
                  value={draft.unitId}
                  onChange={(event) => patch("unitId", event.target.value)}
                >
                  <option value="">
                    {units.length ? "Select an organization unit" : "No matching units"}
                  </option>
                  {units.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
                <label className="grid gap-2">
                  <span>
                    Job title <small>(optional)</small>
                  </span>
                  <Input
                    maxLength={120}
                    value={draft.jobTitle}
                    onChange={(event) => patch("jobTitle", event.target.value)}
                  />
                </label>
                <label className="grid gap-2">
                  <span>
                    Phone <small>(optional)</small>
                  </span>
                  <Input
                    type="tel"
                    maxLength={50}
                    value={draft.phone}
                    onChange={(event) => patch("phone", event.target.value)}
                  />
                </label>
                <label className="grid gap-2">
                  <span>
                    Location <small>(optional)</small>
                  </span>
                  <Input
                    maxLength={160}
                    value={draft.location}
                    onChange={(event) => patch("location", event.target.value)}
                  />
                </label>
              </div>
            </fieldset>
          </form>
        </section>
      </div>
      <aside className="onboarding-context org-panel" aria-label="Company user directory">
        <div className="grid gap-4">
          <h2>Company users</h2>
          <Button
            variant="outline"
            className="justify-self-start gap-2"
            disabled={busy || !reachable}
            onClick={() => select()}
          >
            <Plus /> New user
          </Button>
          {data.users.length > 0 && (
            <Input
              type="search"
              aria-label="Search users"
              placeholder="Search name or email"
              value={userSearch}
              onChange={(event) => setUserSearch(event.target.value)}
            />
          )}
          {!users.length && (
            <p className="text-sm text-muted-foreground">
              {data.users.length ? "No matching users." : "No users added yet."}
            </p>
          )}
          <ul className="grid gap-1" aria-label="Saved users">
            {users.map((user) => (
              <li key={user.id}>
                <button
                  type="button"
                  className="role-list-button"
                  aria-pressed={selected?.id === user.id}
                  disabled={busy}
                  onClick={() => select(user)}
                >
                  <strong>{user.name}</strong>
                  <span className="text-sm text-muted-foreground">{user.email}</span>
                  <span className="text-sm text-muted-foreground">{labels[user.status]}</span>
                </button>
              </li>
            ))}
          </ul>
          {selected && (
            <section className="onboarding-next grid gap-3" aria-label="Account access">
              <div className="flex items-center flex-wrap gap-x-4 gap-y-2">
                <h2 className="font-semibold">Account access</h2>
                <span className="text-sm text-muted-foreground">{labels[selected.status]}</span>
              </div>
              {selected.status === "pending" && (
                <p className="text-sm text-muted-foreground">
                  Share a one-time setup link directly with this user. A new link replaces the
                  previous one.
                </p>
              )}
              <div className="flex gap-3 flex-wrap">
                {selected.status === "pending" && (
                  <Button
                    variant="outline"
                    disabled={locked || dirty}
                    onClick={() => void manage("invite")}
                  >
                    Create setup link
                  </Button>
                )}
                {selected.status !== "disabled" && (
                  <Button
                    variant="ghost"
                    disabled={locked || dirty}
                    onClick={() => void manage("disable")}
                  >
                    Disable user
                  </Button>
                )}
              </div>
              {invitation && (
                <div className="grid gap-2">
                  <label className="font-semibold" htmlFor="user-setup-link">
                    One-time setup link
                  </label>
                  <div className="flex gap-2">
                    <Input
                      id="user-setup-link"
                      readOnly
                      value={invitation.url}
                      onFocus={(event) => event.target.select()}
                    />
                    <Button
                      variant="outline"
                      aria-label="Copy setup link"
                      onClick={() => {
                        void navigator.clipboard
                          .writeText(invitation.url)
                          .then(() => setNotice("Setup link copied."))
                          .catch(() => setError("Copy the link from the field."));
                      }}
                    >
                      <Copy />
                    </Button>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Expires {new Date(invitation.expiresAt).toLocaleString()}.
                  </p>
                </div>
              )}
            </section>
          )}
        </div>
      </aside>
      <StepActions notice={notice} error={error} busy={busy} dirty={dirty} canContinue={reachable}>
        <SaveStep
          busy={busy}
          disabled={
            locked ||
            !prerequisites ||
            !dirty ||
            !draft.name.trim() ||
            !draft.email ||
            !draft.roleId ||
            !draft.unitId
          }
        >
          Save user
        </SaveStep>
      </StepActions>
    </>
  );
}

function userFields({ status: _status, ...fields }: User): SaveCompanyUserBody {
  return fields;
}
