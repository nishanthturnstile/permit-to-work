import { StepActions, SaveStep } from "./onboarding-navigation";
import {
  createPermitArea,
  editPermitArea,
  readAreaPlants,
  readPlantAreas,
  type CreatePermitAreaBody,
  type ReadPlantAreas200,
} from "@ptw/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, LockKeyhole, Pencil, Plus } from "lucide-react";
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
type SavedArea = ReadPlantAreas200["areas"][number];
type Baseline = { area: SavedArea; units: Unit[] };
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
  const [lastSavedArea, setLastSavedArea] = useState<string>();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [draft, setDraft] = useState<Draft>();
  const [baseline, setBaseline] = useState<Baseline>();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const newArea = useRef<HTMLButtonElement>(null);
  const areaName = useRef<HTMLInputElement>(null);
  const editButtons = useRef(new Map<string, HTMLButtonElement>());

  useEffect(() => heading.current?.focus(), []);
  const formOpen = Boolean(draft);
  const draftId = draft?.id;
  useEffect(() => {
    if (draftId) areaName.current?.focus();
  }, [draftId]);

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
  const originIds = new Set(baseline?.units.map((unit) => unit.id));

  function unitEligible(unit: Unit) {
    return unit.areaId === plantId || unit.areaId === baseline?.area.id;
  }

  const selectedUnits =
    data?.units.filter((unit) => selected.has(unit.id) && unitEligible(unit)) ?? [];
  const moving = selectedUnits.filter((unit) => !originIds.has(unit.id));
  const returning = baseline?.units.filter((unit) => !selected.has(unit.id)) ?? [];
  const hasStaleSelection = selected.size !== selectedUnits.length;
  const savedArea = baseline && areaById.get(baseline.area.id);
  const areaChanged = Boolean(baseline && savedArea?.revision !== baseline.area.revision);
  const approversDiffer = !draft?.secondApproverId || draft.ownerId !== draft.secondApproverId;
  const ownersAvailable = Boolean(
    draft &&
    data?.users.some((user) => user.id === draft.ownerId) &&
    (!draft.secondApproverId || data.users.some((user) => user.id === draft.secondApproverId)),
  );

  const dirty = Boolean(
    draft &&
    (baseline
      ? draft.name !== baseline.area.name ||
        draft.ownerId !== baseline.area.ownerId ||
        draft.secondApproverId !== baseline.area.secondApproverId ||
        selected.size !== originIds.size ||
        [...selected].some((id) => !originIds.has(id))
      : selected.size || draft.name.trim() || draft.ownerId || draft.secondApproverId),
  );
  const canSave = Boolean(
    draft?.name.trim() &&
    ownersAvailable &&
    (baseline ? dirty : selectedUnits.length) &&
    approversDiffer &&
    !locked &&
    !hasStaleSelection &&
    !areaChanged,
  );

  useEffect(() => {
    if (plantId) onScopeChange({ plantId, areaId: lastSavedArea });
  }, [plantId, lastSavedArea, onScopeChange]);

  function mayLeave() {
    return !dirty || window.confirm("Discard the unsaved area and unit selection?");
  }

  function changePlant(next: string) {
    if (!mayLeave()) return;
    setChosenPlantId(next);
    setLastSavedArea(undefined);
    setDraft(undefined);
    setBaseline(undefined);
    setSelected(new Set());
    setCollapsed(new Set());
    setError("");
    setNotice("");
  }

  function startEditing(area: SavedArea) {
    if (!area.ownerId || !mayLeave()) return;
    const units = data?.units.filter((unit) => unit.areaId === area.id) ?? [];
    setDraft({
      id: area.id,
      name: area.name,
      ownerId: area.ownerId,
      secondApproverId: area.secondApproverId,
    });
    setBaseline({ area, units });
    setSelected(new Set(units.map((unit) => unit.id)));
    setCollapsed(new Set());
    setNotice("");
    setError("");
  }

  function restoreFocus(areaId?: string) {
    requestAnimationFrame(() => {
      (areaId
        ? editButtons.current.get(areaId)
        : newArea.current?.disabled
          ? undefined
          : newArea.current
      )?.focus();
      if (!areaId && newArea.current?.disabled) heading.current?.focus();
    });
  }

  function update(changes: Partial<Draft>) {
    if (draft) setDraft({ ...draft, ...changes });
    setError("");
  }

  function cancel() {
    if (!mayLeave()) return;
    setDraft(undefined);
    setBaseline(undefined);
    setSelected(new Set());
    setError("");
    restoreFocus(baseline?.area.id);
  }

  async function save() {
    if (!draft || !canSave) return;
    setBusy(true);
    setError("");
    try {
      await client.cancelQueries({ queryKey: plantKey });
      const unitIds = selectedUnits.map((unit) => unit.id);
      const response = baseline
        ? await editPermitArea(plantId, draft.id, {
            name: draft.name,
            ownerId: draft.ownerId,
            secondApproverId: draft.secondApproverId,
            unitIds,
            revision: baseline.area.revision,
          })
        : await createPermitArea(plantId, { ...draft, unitIds });
      if (response.status !== 200) {
        setError(response.data.title);
        if (["AREA_MEMBERSHIP_CHANGED", "AREA_CHANGED"].includes(response.data.code))
          await plant.refetch();
        if (response.status === 401 || response.status === 403)
          void client.invalidateQueries({ queryKey: ["setup"] });
        return;
      }
      client.setQueryData(plantKey, response.data);
      setLastSavedArea(draft.id);
      setDraft(undefined);
      setBaseline(undefined);
      setSelected(new Set());
      setNotice(
        baseline
          ? [
              draft.name.trim() + " updated.",
              moving.length ? "Added " + countText(moving.length) + " from Default Area." : "",
              returning.length
                ? "Returned " + countText(returning.length) + " to Default Area."
                : "",
            ]
              .filter(Boolean)
              .join(" ")
          : draft.name.trim() +
              " created. Moved " +
              countText(moving.length) +
              " from Default Area.",
      );
      restoreFocus(baseline?.area.id);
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
      ...(unitEligible(unit) ? [unit] : []),
      ...(children.get(unit.id) ?? []).flatMap(availableBranch),
    ];
  }

  function renderUnit(unit: Unit) {
    const descendants = children.get(unit.id) ?? [];
    const open = !collapsed.has(unit.id);
    const eligible = draft ? availableBranch(unit) : [];
    const checkedCount = eligible.filter((item) => selected.has(item.id)).length;
    const assigned = !unitEligible(unit);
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
                disabled={locked || assigned || areaChanged}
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
            {baseline
              ? "Keep the units that belong in this area checked. Unchecked members return to Default Area when you save."
              : draft
                ? "Select units to move from Default Area. Selecting a branch includes all available units below it."
                : "Create or edit named areas within the selected plant."}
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
                    {area.id === plantId ? (
                      <>
                        <strong>{area.name}</strong>
                        <span className="text-sm text-muted-foreground">
                          {countText(counts.get(area.id) ?? 0)}
                        </span>
                      </>
                    ) : (
                      <Button
                        ref={(button) => {
                          if (button) editButtons.current.set(area.id, button);
                          else editButtons.current.delete(area.id);
                        }}
                        variant={baseline?.area.id === area.id ? "secondary" : "outline"}
                        aria-label={`Edit area ${area.name}`}
                        disabled={locked || Boolean(draft)}
                        onClick={() => startEditing(area)}
                      >
                        <Pencil aria-hidden="true" />
                        {area.name}
                        <span className="text-sm text-muted-foreground">
                          {countText(counts.get(area.id) ?? 0)}
                        </span>
                      </Button>
                    )}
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
                      setBaseline(undefined);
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
              ) : !available.length && !draft ? (
                <Message kind="info">
                  Edit a named area to change its mapping or return units to Default Area.
                </Message>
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
            <h2>{baseline ? "Edit area" : "New area"}</h2>
            {baseline && (
              <p className="text-sm text-muted-foreground">
                Employees keep their existing assignments to this area. Review approval coverage if
                you change the owner or second approver.
              </p>
            )}
            <label className="grid gap-2 font-semibold">
              Area name
              <Input
                ref={areaName}
                value={draft.name}
                maxLength={100}
                required
                disabled={locked || areaChanged}
                onChange={(event) => update({ name: event.target.value })}
              />
            </label>
            <label className="grid gap-2 font-semibold">
              Area owner
              <NativeSelect
                required
                disabled={locked || areaChanged}
                value={draft.ownerId}
                onChange={(event) => update({ ownerId: event.target.value })}
              >
                <option value="">Select a user</option>
                {draft.ownerId && !data.users.some((user) => user.id === draft.ownerId) && (
                  <option value={draft.ownerId} disabled>
                    Current owner unavailable
                  </option>
                )}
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
                disabled={locked || areaChanged}
                value={draft.secondApproverId ?? ""}
                onChange={(event) => update({ secondApproverId: event.target.value || null })}
              >
                <option value="">None</option>
                {draft.secondApproverId &&
                  !data.users.some((user) => user.id === draft.secondApproverId) && (
                    <option value={draft.secondApproverId} disabled>
                      Current second approver unavailable
                    </option>
                  )}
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

            {baseline && (
              <div className="grid gap-2">
                <p role="status" className="font-semibold">
                  {countText(returning.length)} to return to Default Area
                </p>
                {returning.length > 0 && (
                  <ul
                    className="list-disc ps-5 text-sm"
                    aria-label="Units returning to Default Area"
                  >
                    {returning.map((unit) => (
                      <li key={unit.id}>{unitPath(unit)}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {areaChanged && (
              <Message kind="warning">
                This area changed elsewhere. Cancel and reopen it to load the latest mapping.
              </Message>
            )}

            {hasStaleSelection && !areaChanged && (
              <Button
                variant="outline"
                disabled={locked}
                onClick={() => {
                  setSelected(new Set(selectedUnits.map((unit) => unit.id)));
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
              {baseline ? "Save area changes" : "Save area"}
            </SaveStep>
          </>
        )}
      </StepActions>
    </>
  );
}
