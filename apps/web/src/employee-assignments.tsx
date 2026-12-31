import { StepActions, SaveStep, type StepProps } from "./onboarding-navigation";
import {
  createAreaAssignment,
  readAreaAssignments,
  readAreaPlants,
  revokeAreaAssignment,
  type CreateAreaAssignmentBody,
  type ReadAreaAssignments200,
} from "@ptw/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { Message } from "@/components/message";

type Selection = { plantId: string; areaId?: string };
type Props = StepProps & { initial?: Selection };
type Assignment = ReadAreaAssignments200["assignments"][number];
type Editor =
  | { kind: "create"; draft: CreateAreaAssignmentBody }
  | { kind: "revoke"; assignment: Assignment; reason: string };
const labels: Record<Assignment["status"], string> = {
  active: "Active",
  disabled: "Account disabled",
  expired: "Expired",
  pending: "Account setup pending",
  revoked: "Revoked",
  scheduled: "Scheduled",
};
const endOfYear = (day: string) => day.slice(0, 4) + "-12-31";
const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const dateLabel = (day: string) => dateFormatter.format(new Date(day + "T00:00:00Z"));

export function EmployeeAssignments({ reachable, initial }: Props) {
  const cache = useQueryClient();
  const plants = useQuery({
    queryKey: ["company", "area-plants"],
    queryFn: async () => {
      const response = await readAreaPlants();
      if (response.status !== 200) throw new Error(response.data.title);
      return response.data.plants;
    },
  });
  const [scope, setScope] = useState(initial);
  const [editor, setEditor] = useState<Editor>();
  const [employeeSearch, setEmployeeSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const employeeInput = useRef<HTMLInputElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const plantId = scope?.plantId || plants.data?.[0]?.id || "";
  const areaId = scope?.areaId || plantId;
  const key = ["company", "area-assignments", plantId, areaId];
  const roster = useQuery({
    queryKey: key,
    enabled: Boolean(plantId),
    refetchInterval: 30000,
    queryFn: async () => {
      const response = await readAreaAssignments(plantId, { areaId });
      if (response.status !== 200) throw new Error(response.data.title);
      return response.data;
    },
  });
  const data = roster.data;
  const locked = busy || !reachable;
  const draft = editor?.kind === "create" ? editor.draft : undefined;
  const revoking = editor?.kind === "revoke" ? editor : undefined;
  const search = employeeSearch.trim().toLowerCase();
  const employees =
    data?.employees.filter(
      (employee) =>
        employee.id === draft?.employeeId ||
        employee.name.toLowerCase().includes(search) ||
        employee.email.toLowerCase().includes(search),
    ) ?? [];
  const rangeError = Boolean(draft?.validTo && draft.validTo < draft.validFrom);

  const dirty =
    draft && data
      ? Boolean(
          draft.employeeId ||
          draft.roleId ||
          draft.validFrom !== data.today ||
          draft.validTo !== endOfYear(data.today),
        )
      : Boolean(revoking?.reason.trim());
  function leaveEditor() {
    return !dirty || window.confirm("Discard the unsaved assignment changes?");
  }
  function changeScope(next: Selection) {
    if (!leaveEditor()) return;
    setScope(next);
    setEditor(undefined);
    setError("");
    setNotice("");
  }
  function startAssignment() {
    if (!data || !leaveEditor()) return;
    setEditor({
      kind: "create",
      draft: {
        id: crypto.randomUUID(),
        employeeId: "",
        roleId: "",
        validFrom: data.today,
        validTo: endOfYear(data.today),
      },
    });
    setEmployeeSearch("");
    setError("");
    setNotice("");
    requestAnimationFrame(() => employeeInput.current?.focus());
  }
  function startRevoke(assignment: Assignment) {
    if (!leaveEditor()) return;
    setEditor({ kind: "revoke", assignment, reason: "" });
    setError("");
    setNotice("");
    requestAnimationFrame(() => reasonInput.current?.focus());
  }
  function update(changes: Partial<CreateAreaAssignmentBody>) {
    if (!draft) return;
    setEditor({ kind: "create", draft: { ...draft, ...changes } });
    setError("");
  }
  async function submit() {
    if (!editor || locked || (draft && rangeError)) return;
    setBusy(true);
    setError("");
    try {
      await cache.cancelQueries({ queryKey: key });
      const result =
        editor.kind === "create"
          ? await createAreaAssignment(plantId, areaId, editor.draft)
          : await revokeAreaAssignment(plantId, areaId, editor.assignment.id, {
              reason: editor.reason,
            });
      if (result.status === 200) {
        cache.setQueryData(key, result.data);
        setEditor(undefined);
        setNotice(editor.kind === "create" ? "Assignment saved." : "Assignment revoked.");
        heading.current?.focus();
      } else {
        setError(result.data.title);
        if (result.status === 401 || result.status === 403)
          void cache.invalidateQueries({ queryKey: ["setup"] });
      }
    } catch {
      setError("Change unconfirmed. Retry with the same details to check the result.");
    } finally {
      setBusy(false);
    }
  }
  const errorMessage = plants.error?.message || roster.error?.message;
  return (
    <>
      <div className="setup-content area-content" data-editing={Boolean(editor)}>
        <section className="setup-task org-task assignment-task">
          <h1 ref={heading} tabIndex={-1}>
            Employee area assignments
          </h1>
          <p className="setup-intro">
            Choose who can act in an area, which role they have there, and when it applies.
          </p>
          {plants.data?.length === 0 && (
            <Message kind="info">
              Add a plant in Organization Structure to start assigning employees.
            </Message>
          )}
          {plants.data && plants.data.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-2 font-semibold">
                Plant
                <NativeSelect
                  disabled={locked}
                  value={plantId}
                  onChange={(event) => changeScope({ plantId: event.target.value })}
                >
                  {plants.data.map((plant) => (
                    <option key={plant.id} value={plant.id}>
                      {plant.name}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <label className="grid gap-2 font-semibold">
                Area
                <NativeSelect
                  disabled={locked || !data}
                  value={data?.areaId ?? ""}
                  onChange={(event) => changeScope({ plantId, areaId: event.target.value })}
                >
                  {!data && <option value="">Loading areas…</option>}
                  {data?.areas.map((area) => (
                    <option key={area.id} value={area.id}>
                      {area.name}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            </div>
          )}
          {errorMessage && (
            <div className="grid gap-3">
              <Message kind="error">{errorMessage}</Message>
              <div className="flex gap-2 flex-wrap">
                <Button
                  variant="outline"
                  onClick={() => void (plants.error ? plants.refetch() : roster.refetch())}
                >
                  Retry
                </Button>
                {areaId !== plantId && (
                  <Button variant="outline" onClick={() => changeScope({ plantId })}>
                    Open Default Area
                  </Button>
                )}
              </div>
            </div>
          )}
          {!errorMessage && (!plants.data || (plantId && roster.isPending)) && (
            <p role="status">Loading assignments…</p>
          )}
          {data && (
            <>
              <div className="assignment-coverage" aria-label="Approval coverage">
                <Coverage title="Area owner" contact={data.owner} fallback="No owner configured" />
                <Coverage
                  title="Second approver"
                  contact={data.secondApprover}
                  fallback="Optional · none configured"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="area-heading">Area roster</h2>
                  <p className="text-sm text-muted-foreground">
                    {dateLabel(data.today)} · {data.timeZone}
                  </p>
                </div>
                <Button
                  className="gap-2"
                  disabled={locked || !data.employees.length || !data.roles.length}
                  variant="outline"
                  onClick={startAssignment}
                >
                  <Plus /> Add assignment
                </Button>
              </div>

              {data.assignments.length ? (
                <ul className="assignment-roster" aria-label="Area roster">
                  {data.assignments.map((row) => (
                    <li key={row.id}>
                      <div className="min-w-0 flex-1">
                        <strong>{row.employeeName}</strong>
                        <p className="text-sm text-muted-foreground">{row.employeeEmail}</p>
                      </div>
                      <div className="min-w-0 flex-1">
                        <strong>{row.roleName}</strong>
                        <p className="text-sm text-muted-foreground">
                          {dateLabel(row.validFrom)} –{" "}
                          {row.validTo ? dateLabel(row.validTo) : "No expiry"}
                        </p>
                      </div>
                      <div>
                        <span className="assignment-status" data-active={row.status === "active"}>
                          {labels[row.status]}
                        </span>
                        {row.revocationReason && (
                          <p className="text-sm text-muted-foreground mt-1">
                            {row.revocationReason}
                          </p>
                        )}
                      </div>
                      {row.status !== "revoked" && row.status !== "expired" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={locked}
                          onClick={() => startRevoke(row)}
                          aria-label={"Revoke " + row.roleName + " for " + row.employeeName}
                        >
                          Revoke
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">
                  {!data.employees.length || !data.roles.length
                    ? "Add employees and roles before creating an assignment."
                    : "No employees assigned to this area yet."}
                </p>
              )}
            </>
          )}
        </section>
      </div>
      {editor && data && (
        <aside className="onboarding-context org-panel" aria-label="Assignment details">
          <form
            id="step-editor"
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <h2>{revoking ? "Revoke assignment" : "New assignment"}</h2>
            {draft && (
              <>
                <div className="grid gap-2">
                  <label htmlFor="assignment-employee" className="font-semibold">
                    Employee
                  </label>
                  <Input
                    type="search"
                    aria-label="Search employees"
                    placeholder="Search name or email"
                    ref={employeeInput}
                    value={employeeSearch}
                    disabled={locked}
                    onChange={(event) => setEmployeeSearch(event.target.value)}
                  />
                  <NativeSelect
                    id="assignment-employee"
                    required
                    value={draft.employeeId}
                    disabled={locked}
                    onChange={(event) => {
                      const employee = data.employees.find(
                        (option) => option.id === event.target.value,
                      );
                      update({ employeeId: employee?.id ?? "", roleId: employee?.roleId ?? "" });
                    }}
                  >
                    <option value="">
                      {employees.length ? "Select an employee" : "No matching employees"}
                    </option>
                    {employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.name} · {employee.email}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <label className="grid gap-2 font-semibold">
                  Role in this area
                  <NativeSelect
                    required
                    value={draft.roleId}
                    disabled={locked}
                    onChange={(event) => update({ roleId: event.target.value })}
                  >
                    <option value="">Select a role</option>
                    {data.roles.map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.name}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <div className="grid gap-3">
                  <label className="grid gap-2 font-semibold">
                    Valid from
                    <Input
                      type="date"
                      required
                      value={draft.validFrom}
                      disabled={locked}
                      onChange={(event) => update({ validFrom: event.target.value })}
                    />
                  </label>
                  <label className="grid gap-2 font-semibold">
                    Valid to
                    <Input
                      type="date"
                      required
                      min={draft.validFrom || undefined}
                      value={draft.validTo ?? ""}
                      disabled={locked || draft.validTo === null}
                      onChange={(event) => update({ validTo: event.target.value })}
                    />
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="assignment-no-expiry"
                      checked={draft.validTo === null}
                      disabled={locked}
                      onChange={(event) =>
                        update({
                          validTo: event.target.checked
                            ? null
                            : endOfYear(draft.validFrom || data.today),
                        })
                      }
                    />
                    No expiry
                  </label>
                  <p className="text-sm text-muted-foreground">
                    Dates use {data.timeZone}. Access includes the Valid to date.
                  </p>
                  {rangeError && (
                    <Message kind="error">Valid to must be on or after Valid from.</Message>
                  )}
                </div>
              </>
            )}
            {revoking && (
              <>
                <p>
                  {revoking.assignment.employeeName} · {revoking.assignment.roleName}
                </p>
                <p className="text-sm text-muted-foreground">
                  This ends the assignment immediately and keeps it in the roster history.
                </p>
                <label className="grid gap-2 font-semibold">
                  Reason for revoking
                  <Textarea
                    ref={reasonInput}
                    required
                    maxLength={500}
                    value={revoking.reason}
                    disabled={locked}
                    onChange={(event) => {
                      setEditor({ ...revoking, reason: event.target.value });
                      setError("");
                    }}
                  />
                </label>
              </>
            )}
          </form>
        </aside>
      )}
      <StepActions
        notice={notice}
        error={error}
        busy={busy}
        dirty={dirty}
        canContinue={reachable && !editor}
      >
        {editor && data && (
          <>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                if (!leaveEditor()) return;
                setEditor(undefined);
                setError("");
              }}
            >
              Cancel
            </Button>
            {revoking ? (
              <Button
                variant="destructive"
                type="submit"
                form="step-editor"
                pending={busy}
                busyLabel="Revoking…"
                disabled={locked || !revoking.reason.trim()}
              >
                Revoke assignment
              </Button>
            ) : (
              draft && (
                <SaveStep
                  busy={busy}
                  disabled={
                    locked ||
                    rangeError ||
                    !draft.employeeId ||
                    !draft.roleId ||
                    !draft.validFrom ||
                    draft.validTo === ""
                  }
                >
                  Save assignment
                </SaveStep>
              )
            )}
          </>
        )}
      </StepActions>
    </>
  );
}

function Coverage({
  title,
  contact,
  fallback,
}: {
  title: string;
  contact: ReadAreaAssignments200["owner"];
  fallback: string;
}) {
  return (
    <section>
      <h3 className="text-sm font-semibold">{title}</h3>
      {contact ? (
        <>
          <p>
            {contact.name}{" "}
            <span className="assignment-status" data-active={contact.covered}>
              {contact.covered ? "Covered" : "Assignment needed"}
            </span>
          </p>
          <p className="text-sm text-muted-foreground">{contact.detail}</p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{fallback}</p>
      )}
    </section>
  );
}
