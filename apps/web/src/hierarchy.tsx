import { useRefreshSetup } from "./setup-status";
import { StepActions, StepUnavailable, SaveStep, type StepProps } from "./onboarding-navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { readHierarchyLevels, saveHierarchyLevels } from "@ptw/api-client";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Message } from "@/components/message";

type Hierarchy = Parameters<typeof saveHierarchyLevels>[0];

function initialLevels(): Hierarchy {
  const levels = ["Headquarters", "Plant", "Department", "Sub-department"].map((name) => ({
    id: crypto.randomUUID(),
    name,
  }));
  return { levels, revision: 0, plantId: levels[1]!.id };
}

export function Hierarchy({ reachable }: StepProps) {
  const query = useQuery({
    queryKey: ["company", "hierarchy"],
    queryFn: async ({ signal }) => {
      const response = await readHierarchyLevels({ signal });
      if (response.status !== 200) throw new Error(response.data.title);
      return response.data.hierarchy ?? null;
    },
  });
  if (query.data === undefined)
    return <StepUnavailable error={query.error} retry={() => void query.refetch()} />;
  return <LevelEditor initial={query.data} reachable={reachable} />;
}

function LevelEditor({ initial, reachable }: StepProps & { initial: Hierarchy | null }) {
  const cache = useQueryClient();
  const refreshSetup = useRefreshSetup();
  const [saved, setSaved] = useState(() => initial ?? initialLevels());
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState("");
  const [conflict, setConflict] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const { levels, plantId } = draft;
  const names = levels.map((level) => level.name.trim().toLowerCase());
  const dirty =
    draft.plantId !== saved.plantId ||
    levels.length !== saved.levels.length ||
    levels.some(
      (level, index) =>
        level.id !== saved.levels[index]?.id || level.name !== saved.levels[index]?.name,
    );
  const locked = busy || !reachable;
  const invalid = names.includes("") || new Set(names).size !== levels.length;

  function move(index: number, offset: number) {
    const next = [...levels];
    const [moved] = next.splice(index, 1);
    next.splice(index + offset, 0, moved!);
    setDraft({ ...draft, levels: next });
  }

  async function save() {
    if (locked || invalid || conflict || (!dirty && saved.revision > 0)) return;
    setBusy(true);
    setWarning("");
    try {
      const response = await saveHierarchyLevels(draft);
      if (response.status === 200) {
        setSaved(response.data);
        setDraft(response.data);
        cache.setQueryData(["company", "hierarchy"], response.data);
        void cache.invalidateQueries({ queryKey: ["company", "structure"] });
        void cache.invalidateQueries({ queryKey: ["company", "area-plants"] });
      } else {
        setConflict(response.status === 409);
        setWarning(response.data.title);
        if (response.status === 401 || response.status === 403) await refreshSetup();
      }
    } catch {
      setWarning("Save unconfirmed. Retry to check and save these levels.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="setup-content">
        <section className="setup-task levels-editor" aria-labelledby="levels-title">
          <h1 id="levels-title" tabIndex={-1} ref={heading}>
            Organization hierarchy levels
          </h1>
          <p className="setup-intro">
            Name 2 to 10 levels, starting with the company. Add individual plants and departments in
            the next step.
          </p>
          <form
            id="step-editor"
            className="grid min-w-0 gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <fieldset disabled={locked} className="grid min-w-0 gap-3">
              <legend className="sr-only">Level names</legend>
              {levels.map((level, index) => {
                const number = index + 1;
                const duplicate = names.indexOf(names[index]!) !== index;
                return (
                  <div key={level.id} className="level-row">
                    <label htmlFor={level.id}>Level {number}</label>
                    <Input
                      id={level.id}
                      maxLength={80}
                      value={level.name}
                      aria-invalid={!level.name.trim() || duplicate}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          levels: levels.map((row) =>
                            row.id === level.id ? { ...row, name: event.target.value } : row,
                          ),
                        })
                      }
                    />
                    {index === 0 ? (
                      <span className="text-sm text-muted-foreground">Company root</span>
                    ) : (
                      <div className="flex">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Move level ${number} up`}
                          disabled={index === 1}
                          onClick={() => move(index, -1)}
                        >
                          <ArrowUp />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Move level ${number} down`}
                          disabled={index === levels.length - 1}
                          onClick={() => move(index, 1)}
                        >
                          <ArrowDown />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove level ${number}`}
                          disabled={level.id === plantId || levels.length === 2}
                          onClick={() =>
                            setDraft({
                              ...draft,
                              levels: levels.filter((row) => row.id !== level.id),
                            })
                          }
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
              {invalid && (
                <Message kind="error">Enter a different, non-empty name for each level.</Message>
              )}
              <Button
                className="justify-self-start gap-2"
                variant="outline"
                disabled={levels.length >= 10}
                onClick={() => {
                  const id = crypto.randomUUID();
                  setDraft({ ...draft, levels: [...levels, { id, name: "" }] });
                  requestAnimationFrame(() => document.getElementById(id)?.focus());
                }}
              >
                <Plus />
                Add level
              </Button>
              <div className="grid gap-2 border-t border-border pt-4">
                <label className="font-semibold" htmlFor="plant-level">
                  Plant level
                </label>
                <NativeSelect
                  id="plant-level"
                  value={plantId}
                  onChange={(event) => setDraft({ ...draft, plantId: event.target.value })}
                >
                  {levels.slice(1).map((level, index) => (
                    <option key={level.id} value={level.id}>
                      Level {index + 2} · {level.name.trim() || "Unnamed"}
                    </option>
                  ))}
                </NativeSelect>
                <p className="text-sm text-muted-foreground">
                  Choose a different plant level before removing this one.
                </p>
              </div>
            </fieldset>
          </form>
        </section>
      </div>
      <aside className="onboarding-context" aria-label="Hierarchy preview">
        <h2>Hierarchy preview</h2>
        <ol className="level-path">
          {levels.map((level) => (
            <li key={level.id}>
              {level.name.trim() || "Unnamed level"}
              {level.id === plantId && <small>Plant level</small>}
            </li>
          ))}
        </ol>
        <p className="mt-5 text-sm text-muted-foreground">
          Each plant has its own Default Area. Units below it can move into named areas within that
          plant.
        </p>
      </aside>
      <StepActions
        error={warning}
        notice={saved.revision > 0 && !dirty && reachable ? "Hierarchy levels saved." : undefined}
        busy={busy}
        dirty={dirty}
        canContinue={reachable && saved.revision > 0 && !conflict}
        hint={!dirty && !saved.revision ? "Save these levels to continue" : undefined}
      >
        {conflict ? (
          <Button variant="outline" onClick={() => window.location.reload()}>
            Reload saved levels
          </Button>
        ) : (
          <SaveStep busy={busy} disabled={locked || invalid || (!dirty && saved.revision > 0)}>
            Save hierarchy levels
          </SaveStep>
        )}
      </StepActions>
    </>
  );
}
