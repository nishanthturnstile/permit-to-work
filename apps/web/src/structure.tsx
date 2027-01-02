import { useRefreshSetup } from "./setup-status";
import { StepActions, StepUnavailable, SaveStep, type StepProps } from "./onboarding-navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  readOrganization,
  saveOrganizationUnit,
  type ReadOrganization200 as Organization,
} from "@ptw/api-client";
import {
  Building2,
  Factory,
  Network,
  ChevronDown,
  ChevronRight,
  Plus,
  Search,
  Pencil,
} from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";

type Unit = Organization["units"][number];
const key = ["company", "structure"] as const;

export function Structure(props: StepProps) {
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const result = await readOrganization({ signal });
      if (result.status !== 200) throw new Error(result.data.title);
      return result.data;
    },
  });
  if (!query.data)
    return <StepUnavailable error={query.error} retry={() => void query.refetch()} />;
  return <Tree {...props} data={query.data} />;
}

function Tree({ data, reachable }: StepProps & { data: Organization }) {
  const cache = useQueryClient();
  const refreshSetup = useRefreshSetup();
  const {
    companyName,
    hierarchy: { levels, plantId, revision },
    units,
  } = data;
  const [selected, setSelected] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(new Set<string | null>());
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<{ unit: Unit; hierarchyRevision: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  useEffect(() => nameInput.current?.focus(), [draft?.unit.id]);

  const byId = new Map(units.map((unit) => [unit.id, unit]));
  const children = new Map<string | null, Unit[]>();
  for (const unit of units) {
    const list = children.get(unit.parentId) ?? [];
    list.push(unit);
    children.set(unit.parentId, list);
  }
  function path(id: string | null) {
    const parts = [];
    for (let row = id && byId.get(id); row; row = row.parentId && byId.get(row.parentId))
      parts.unshift(row.name);
    return [companyName, ...parts].join(" / ");
  }
  const needle = search.trim().toLowerCase();
  const visible = new Set<string>();
  if (needle)
    for (const unit of units) {
      if (unit.name.toLowerCase().includes(needle)) {
        let row: Unit | undefined = unit;
        while (row) {
          visible.add(row.id);
          row = row.parentId ? byId.get(row.parentId) : undefined;
        }
      }
    }
  const current = selected ? byId.get(selected) : undefined;
  function depth(unit?: Unit) {
    return unit ? levels.findIndex((level) => level.id === unit.levelId) : 0;
  }
  const next = levels[depth(current) + 1];
  const editing = draft?.unit;
  const [dirty, setDirty] = useState(false);
  const label = levels.find((level) => level.id === editing?.levelId)?.name;
  function start(unit: Unit) {
    setDirty(false);
    setDraft({ unit, hierarchyRevision: revision });
    setError("");
    setNotice("");
  }
  function add() {
    if (!next) return;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    start({
      id: crypto.randomUUID(),
      parentId: selected,
      levelId: next.id,
      name: "",
      timeZone: next.id === plantId ? (data.timeZones.includes(zone) ? zone : "") : null,
      revision: 0,
    });
  }
  function patch(values: Partial<Unit>) {
    setDirty(true);
    if (draft) setDraft({ ...draft, unit: { ...draft.unit, ...values } });
    setError("");
  }
  async function save() {
    if (!draft || busy || !reachable) return;
    setBusy(true);
    setError("");
    try {
      await cache.cancelQueries({ queryKey: key });
      const result = await saveOrganizationUnit(draft);
      if (result.status !== 200) {
        setError(result.data.title);
        if (result.status === 401 || result.status === 403) await refreshSetup();
        return;
      }
      const saved = result.data;
      cache.setQueryData<Organization>(
        key,
        (old) =>
          old && {
            ...old,
            units: old.units.some((u) => u.id === saved.id)
              ? old.units.map((u) => (u.id === saved.id ? saved : u))
              : [...old.units, saved],
          },
      );
      setSelected(saved.id);
      setDraft(null);
      setSearch("");
      setCollapsed(new Set());
      setNotice(saved.name + " saved.");
      await Promise.all([
        cache.invalidateQueries({ queryKey: key }),
        cache.invalidateQueries({ queryKey: ["company", "area-plants"] }),
        cache.invalidateQueries({ queryKey: ["company", "plant-areas"] }),
      ]);
    } catch {
      setError("Save unconfirmed. Retry to check and save this unit.");
    } finally {
      setBusy(false);
    }
  }
  function branch(unit?: Unit) {
    const id = unit?.id ?? null;
    const name = unit?.name ?? companyName;
    const list = children.get(id) ?? [];
    const open = !!needle || !collapsed.has(id);
    const Icon = !unit ? Building2 : unit.levelId === plantId ? Factory : Network;
    return (
      <li key={id ?? "root"}>
        <div className="org-row" data-selected={selected === id}>
          {list.length ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={(open ? "Collapse " : "Expand ") + name}
              aria-expanded={open}
              disabled={!!needle}
              onClick={() => {
                const changed = new Set(collapsed);
                if (open) changed.add(id);
                else changed.delete(id);
                setCollapsed(changed);
              }}
            >
              {open ? <ChevronDown /> : <ChevronRight />}
            </Button>
          ) : (
            <span className="w-(--control-compact)" />
          )}
          <button
            type="button"
            className="org-unit"
            aria-pressed={selected === id}
            disabled={!!draft || busy}
            onClick={() => {
              setSelected(id);
              setNotice("");
            }}
          >
            <Icon size={20} aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <strong>{name}</strong>
              <small className="block text-muted-foreground">{levels[depth(unit)]?.name}</small>
            </span>
            {list.length > 0 && <span className="org-count">{list.length}</span>}
          </button>
        </div>
        {open && list.length > 0 && (
          <ul>{list.filter((row) => !needle || visible.has(row.id)).map((row) => branch(row))}</ul>
        )}
      </li>
    );
  }
  return (
    <>
      <div className="setup-content">
        <section className="setup-task org-task">
          <h1 ref={title} tabIndex={-1}>
            Organization structure
          </h1>
          <p className="setup-intro">Select a unit to edit it or add the next level below it.</p>
          <div className="relative">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              size={18}
            />
            <Input
              type="search"
              className="pl-10"
              aria-label="Search units"
              placeholder="Search units"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <ul className="org-tree" aria-label="Organization units">
            {branch()}
          </ul>
          {needle && !visible.size && !companyName.toLowerCase().includes(needle) && (
            <p role="status">No units match this search.</p>
          )}
          {!units.length && !draft && (
            <p className="text-muted-foreground">
              Start by adding your first {levels[1]?.name} under {companyName}.
            </p>
          )}
        </section>
      </div>
      <aside className="onboarding-context org-panel" aria-label="Unit details">
        <div className="grid gap-5 sticky top-8">
          {editing ? (
            <form
              id="step-editor"
              className="grid gap-5"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <h2>
                {editing.revision ? "Edit" : "Add"} {label}
              </h2>
              <p className="text-sm text-muted-foreground">Under {path(editing.parentId)}</p>
              <label className="grid gap-2 font-semibold">
                {label} name
                <Input
                  ref={nameInput}
                  required
                  maxLength={120}
                  value={editing.name}
                  disabled={busy}
                  onChange={(e) => patch({ name: e.target.value })}
                />
              </label>
              {editing.timeZone !== null && (
                <label className="grid gap-2 font-semibold">
                  Plant time zone
                  <NativeSelect
                    disabled={busy}
                    required
                    value={editing.timeZone}
                    onChange={(e) => patch({ timeZone: e.target.value })}
                  >
                    <option value="">Select time zone</option>
                    {data.timeZones.map((zone) => (
                      <option key={zone}>{zone}</option>
                    ))}
                  </NativeSelect>
                </label>
              )}
            </form>
          ) : (
            <>
              <div>
                <p className="text-sm text-muted-foreground mb-2">{levels[depth(current)]?.name}</p>
                <h2>{current?.name ?? companyName}</h2>
              </div>
              {current && <p className="text-sm text-muted-foreground">{path(current.id)}</p>}
              {current?.timeZone && <p>{current.timeZone}</p>}
              {next && (
                <Button
                  variant="outline"
                  className="gap-2"
                  onClick={add}
                  disabled={busy || !reachable}
                >
                  <Plus />
                  Add {next.name}
                </Button>
              )}
              {current && (
                <Button
                  variant="outline"
                  className="gap-2"
                  onClick={() => start(current)}
                  disabled={busy || !reachable}
                >
                  <Pencil />
                  Edit {levels[depth(current)]?.name}
                </Button>
              )}

              <div className="onboarding-next">
                <h2>Overview</h2>
                {levels.slice(1).map((level) => (
                  <p className="flex justify-between gap-2" key={level.id}>
                    <span>{level.name}</span>
                    <strong>{units.filter((u) => u.levelId === level.id).length}</strong>
                  </p>
                ))}
              </div>
            </>
          )}
        </div>
      </aside>
      <StepActions
        notice={notice}
        error={error}
        busy={busy}
        dirty={Boolean(editing && dirty)}
        canContinue={!editing && reachable}
      >
        {editing && (
          <>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setDraft(null);
                setError("");
              }}
            >
              Cancel
            </Button>
            <SaveStep
              busy={busy}
              disabled={!reachable || !editing.name.trim() || editing.timeZone === ""}
            >
              Save {label}
            </SaveStep>
          </>
        )}
      </StepActions>
    </>
  );
}
