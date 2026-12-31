import { StepActions, SaveStep } from "./onboarding-navigation";
import {
  createPermitArea,
  readAreaPlants,
  readPlantAreas,
  type CreatePermitAreaBody,
  type ReadPlantAreas200,
} from "@ptw/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, LockKeyhole, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Message } from "@/components/message";

type Props = {
  onScopeChange: (scope: { plantId: string; areaId?: string }) => void;
  reachable: boolean;
};
type Unit = ReadPlantAreas200["units"][number];
type Draft = Omit<CreatePermitAreaBody, "unitIds">;
const countText = (count: number) => (count === 1 ? "1 unit" : count + " units");

export function Areas({ onScopeChange, reachable }: Props) {
  const client = useQueryClient();
  const plants = useQuery({
    queryKey: ["company", "area-plants"],
    queryFn: async () => {
      const response = await readAreaPlants();
      if (response.status !== 200) throw new Error(response.data.title);
      return response.data.plants;
    },
  });
  const [chosenPlantId, setChosenPlantId] = useState("");
  const [lastCreatedArea, setLastCreatedArea] = useState<string>();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [draft, setDraft] = useState<Draft>();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const newArea = useRef<HTMLButtonElement>(null);
  const areaName = useRef<HTMLInputElement>(null);

  useEffect(() => heading.current?.focus(), []);
  const formOpen = Boolean(draft);
  useEffect(() => {
    if (formOpen) areaName.current?.focus();
  }, [formOpen]);

  const plantId = chosenPlantId || plants.data?.[0]?.id || "";
  const plantKey = ["company", "plant-areas", plantId];
  const plant = useQuery({
    queryKey: plantKey,
    enabled: Boolean(plantId),
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const response = await readPlantAreas(plantId);
      if (response.status !== 200) throw new Error(response.data.title);
      return response.data;
    },
  });
  const locked = busy || !reachable;
  const data = plant.data;
  const areaById = new Map(data?.areas.map((area) => [area.id, area]));
  const children = new Map<string, Unit[]>();
  const counts = new Map<string, number>();
  const unitsById = new Map(data?.units.map((unit) => [unit.id, unit]));
  for (const unit of data?.units ?? []) {
    const siblings = children.get(unit.parentId) ?? [];
    siblings.push(unit);
    children.set(unit.parentId, siblings);
    counts.set(unit.areaId, (counts.get(unit.areaId) ?? 0) + 1);
  }
  const available = data?.units.filter((unit) => unit.areaId === plantId) ?? [];
  const moving = available.filter((unit) => selected.has(unit.id));
  const hasStaleSelection = selected.size !== moving.length;
  const approversDiffer = !draft?.secondApproverId || draft.ownerId !== draft.secondApproverId;
  const canSave = Boolean(
    draft?.name.trim() &&
    draft.ownerId &&
    moving.length &&
    approversDiffer &&
    !locked &&
    !hasStaleSelection,
  );

  useEffect(() => {
    if (plantId) onScopeChange({ plantId, areaId: lastCreatedArea });
  }, [plantId, lastCreatedArea, onScopeChange]);

  const dirty = Boolean(
    draft && (selected.size || draft.name.trim() || draft.ownerId || draft.secondApproverId),
  );
  function mayLeave() {
    return !dirty || window.confirm("Discard the unsaved area and unit selection?");
  }

  function changePlant(next: string) {
    if (!mayLeave()) return;
    setChosenPlantId(next);
    setLastCreatedArea(undefined);
    setDraft(undefined);
    setSelected(new Set());
    setCollapsed(new Set());
    setError("");
    setNotice("");
  }

  function update(changes: Partial<Draft>) {
    if (draft) setDraft({ ...draft, ...changes });
    setError("");
  }

  function cancel() {
    if (!mayLeave()) return;
    setDraft(undefined);
    setSelected(new Set());
    setError("");
    requestAnimationFrame(() => newArea.current?.focus());
  }

  async function save() {
    if (!draft || !canSave) return;
    setBusy(true);
    setError("");
    try {
      await client.cancelQueries({ queryKey: plantKey });
      const response = await createPermitArea(plantId, {
        ...draft,
        unitIds: moving.map((unit) => unit.id),
      });
      if (response.status !== 200) {
        setError(response.data.title);
        if (response.data.code === "AREA_MEMBERSHIP_CHANGED") await plant.refetch();
        if (response.status === 401 || response.status === 403)
          void client.invalidateQueries({ queryKey: ["setup"] });
        return;
      }
      client.setQueryData(plantKey, response.data);
      setLastCreatedArea(draft.id);
      setDraft(undefined);
      setSelected(new Set());
      setNotice(
        draft.name.trim() + " created. Moved " + countText(moving.length) + " from Default Area.",
      );
      requestAnimationFrame(() =>
        (newArea.current?.disabled ? heading.current : newArea.current)?.focus(),
      );
    } catch {
      setError("Save unconfirmed. Retry with the same selection to check the result.");
    } finally {
      setBusy(false);
    }
  }

  function unitPath(unit: Unit) {
    const path = [unit.name];
    for (
      let parent = unitsById.get(unit.parentId);
      parent;
      parent = unitsById.get(parent.parentId)
    ) {
      path.unshift(parent.name);
    }
    return path.join(" / ");
  }

  function userLabel(user: ReadPlantAreas200["users"][number]) {
    return data?.users.some(
      (other) => other.id !== user.id && other.name.toLowerCase() === user.name.toLowerCase(),
    )
      ? user.name + " · " + user.email
      : user.name;
  }

  function availableBranch(unit: Unit): Unit[] {
    return [
      ...(unit.areaId === plantId ? [unit] : []),
      ...(children.get(unit.id) ?? []).flatMap(availableBranch),
    ];
  }

  function renderUnit(unit: Unit) {
    const descendants = children.get(unit.id) ?? [];
    const open = !collapsed.has(unit.id);
    const eligible = draft ? availableBranch(unit) : [];
    const checkedCount = eligible.filter((item) => selected.has(item.id)).length;
    const assigned = unit.areaId !== plantId;
    const checked = !assigned && eligible.length > 0 && checkedCount === eligible.length;
    const mixed = !assigned && checkedCount > 0 && !checked;
    return (
      <li key={unit.id}>
        <div className="area-unit-row" data-selected={checked || mixed}>
          {descendants.length ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-expanded={open}
              aria-label={(open ? "Collapse " : "Expand ") + unit.name}
              onClick={() => {
                const next = new Set(collapsed);
                if (open) next.add(unit.id);
                else next.delete(unit.id);
                setCollapsed(next);
              }}
            >
              {open ? <ChevronDown /> : <ChevronRight />}
            </Button>
          ) : (
            <span className="w-(--control-compact)" />
          )}
          <label className="area-unit-label">
            {draft && (
              <input
                type="checkbox"
                aria-label={unit.name}
                aria-describedby={"area-status-" + unit.id}
                disabled={locked || assigned}
                checked={checked}
                ref={(input) => {
                  if (input) input.indeterminate = mixed;
                }}
                onChange={(event) => {
                  const next = new Set(selected);
                  for (const item of eligible) {
                    if (event.target.checked) next.add(item.id);
                    else next.delete(item.id);
                  }
                  setSelected(next);
                  setError("");
                }}
              />
            )}
            <strong>{unit.name}</strong>
          </label>
          <span id={"area-status-" + unit.id} className="area-unit-status">
            {assigned && <LockKeyhole aria-hidden="true" size={14} />}
            {areaById.get(unit.areaId)?.name}
          </span>
        </div>
        {open && descendants.length > 0 && <ul>{descendants.map(renderUnit)}</ul>}
      </li>
    );
  }

  return (
    <>
      <div className="setup-content area-content" data-editing={formOpen}>
        <section className="setup-task org-task">
          <header className="flex flex-wrap items-center justify-between gap-4">
            <h1 ref={heading} tabIndex={-1}>
              Areas
            </h1>
            {Boolean(plants.data?.length) && (
              <label className="flex items-center gap-3 min-w-0 max-w-full font-semibold">
                Plant
                <NativeSelect
                  className="min-w-0 w-52"
                  value={plantId}
                  onChange={(event) => changePlant(event.target.value)}
                  disabled={locked}
                >
                  {plants.data?.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            )}
          </header>
          <p className="setup-intro">
            {draft
              ? "Select units to move from Default Area. Selecting a branch includes all available units below it."
              : "Create areas within one plant. Only units in Default Area can move into a new area."}
          </p>
          {plants.error && <Message kind="error">{plants.error.message}</Message>}
          {!plants.data && !plants.error && <p role="status">Loading plants…</p>}
          {plants.data?.length === 0 && (
            <Message kind="info">
              Add a plant in Organization Structure to set up its areas.
            </Message>
          )}
          {plantId && plant.isPending && <p role="status">Loading the selected plant…</p>}
          {plant.error && !data && (
            <>
              <Message kind="error">{plant.error.message}</Message>
              <Button
                variant="outline"
                className="justify-self-start"
                onClick={() => void plant.refetch()}
              >
                Retry
              </Button>
            </>
          )}
          {data && (
            <>
              <ul className="area-counts" aria-label="Areas in selected plant">
                {data.areas.map((area) => (
                  <li key={area.id}>
                    <strong>{area.name}</strong>
                    <span className="text-sm text-muted-foreground">
                      {countText(counts.get(area.id) ?? 0)}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="area-heading">Plant structure</h2>
                {!draft && (
                  <Button
                    variant="outline"
                    ref={newArea}
                    className="gap-2"
                    disabled={locked || !available.length || !data.users.length}
                    onClick={() => {
                      setDraft({
                        id: crypto.randomUUID(),
                        name: "",
                        ownerId: "",
                        secondApproverId: null,
                      });
                      setNotice("");
                    }}
                  >
                    <Plus /> New area
                  </Button>
                )}
              </div>

              {data.units.length > 0 && (
                <ul className="org-tree" aria-label="Plant units">
                  {children.get(plantId)?.map(renderUnit)}
                </ul>
              )}
              {!data.units.length ? (
                <Message kind="info">
                  The Default Area covers this plant. Add units below the plant to create named
                  areas.
                </Message>
              ) : !available.length ? (
                <Message kind="info">All units in this plant are already in named areas.</Message>
              ) : (
                !data.users.length && (
                  <Message kind="info">
                    Add a user before creating an area so you can choose an area owner.
                  </Message>
                )
              )}
            </>
          )}
        </section>
      </div>
      {draft && data && (
        <aside className="onboarding-context org-panel" aria-label="Area details">
          <form
            id="step-editor"
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <h2>New area</h2>
            <label className="grid gap-2 font-semibold">
              Area name
              <Input
                ref={areaName}
                value={draft.name}
                maxLength={100}
                required
                disabled={locked}
                onChange={(event) => update({ name: event.target.value })}
              />
            </label>
            <label className="grid gap-2 font-semibold">
              Area owner
              <NativeSelect
                required
                disabled={locked}
                value={draft.ownerId}
                onChange={(event) => update({ ownerId: event.target.value })}
              >
                <option value="">Select a user</option>
                {data.users.map((user) => (
                  <option key={user.id} value={user.id}>
                    {userLabel(user)}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="grid gap-2 font-semibold">
              <span>
                Second approver <small className="font-normal">(optional)</small>
              </span>
              <NativeSelect
                disabled={locked}
                value={draft.secondApproverId ?? ""}
                onChange={(event) => update({ secondApproverId: event.target.value || null })}
              >
                <option value="">None</option>
                {data.users.map((user) => (
                  <option key={user.id} value={user.id} disabled={user.id === draft.ownerId}>
                    {userLabel(user)}
                  </option>
                ))}
              </NativeSelect>
            </label>
            {!approversDiffer && (
              <Message kind="error">Choose a different person as the second approver.</Message>
            )}
            <div className="onboarding-next grid gap-2">
              <p role="status" className="font-semibold">
                {countText(moving.length)} to move from Default Area
              </p>
              {moving.length > 0 && (
                <ul className="list-disc ps-5 text-sm" aria-label="Units to move">
                  {moving.map((unit) => (
                    <li key={unit.id}>{unitPath(unit)}</li>
                  ))}
                </ul>
              )}
            </div>

            {hasStaleSelection && (
              <Button
                variant="outline"
                disabled={locked}
                onClick={() => {
                  setSelected(new Set(moving.map((unit) => unit.id)));
                  setError("");
                }}
              >
                Remove unavailable units
              </Button>
            )}
          </form>
        </aside>
      )}
      <StepActions
        notice={notice}
        error={error}
        busy={busy}
        dirty={dirty}
        canContinue={reachable && Boolean(data) && !draft}
      >
        {draft && data && (
          <>
            <Button variant="ghost" disabled={busy} onClick={cancel}>
              Cancel
            </Button>
            <SaveStep busy={busy} disabled={!canSave}>
              Save area
            </SaveStep>
          </>
        )}
      </StepActions>
    </>
  );
}
