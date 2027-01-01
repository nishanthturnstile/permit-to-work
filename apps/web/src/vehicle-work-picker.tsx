import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { VehicleEntryOptions200 } from "@ptw/api-client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { permitStatus } from "./permit-status";

type Area = VehicleEntryOptions200["areas"][number];
type Plant = VehicleEntryOptions200["plants"][number];
type Work = VehicleEntryOptions200["works"][number];

export function VehicleCheckRow({
  label,
  checked,
  change,
  disabled,
}: {
  label: ReactNode;
  checked: boolean;
  change: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <Field
      orientation="horizontal"
      className="min-w-0 items-start gap-1"
      data-disabled={disabled || undefined}
    >
      <Checkbox
        id={id}
        className="mt-1"
        checked={checked}
        onCheckedChange={change}
        disabled={disabled}
      />
      <FieldLabel htmlFor={id} className="min-w-0 self-stretch items-center break-words py-1.5">
        {label}
      </FieldLabel>
    </Field>
  );
}

export function VehicleAreasPicker({
  areas,
  plants,
  selected,
  locked,
  disabled,
  change,
}: {
  areas: Area[];
  plants: Plant[];
  selected: string[];
  locked: ReadonlySet<string>;
  disabled: boolean;
  change: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const searchId = useId();
  const chosen = areas.filter(({ id }) => selected.includes(id));
  const plantId = chosen[0]?.plantId;
  const plantNames = new Map(plants.map(({ id, name }) => [id, name]));
  const q = search.trim().toLowerCase();
  const matches = areas.filter(
    ({ name, plantId }) =>
      name.toLowerCase().includes(q) || (plantNames.get(plantId) ?? "").toLowerCase().includes(q),
  );

  return (
    <Field>
      <FieldTitle>Areas</FieldTitle>
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) setSearch("");
          setOpen(next);
        }}
      >
        <PopoverTrigger
          render={
            <Button
              variant="outline"
              className="w-full min-w-0 justify-between"
              disabled={disabled}
            />
          }
          aria-label={chosen.length ? `Areas, ${chosen.length} selected` : "Select areas"}
        >
          <span className="truncate">
            {chosen.length === 1
              ? chosen[0]?.name
              : chosen.length
                ? `${chosen.length} areas selected`
                : "Select areas"}
          </span>
          <ChevronDown data-icon="inline-end" />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label="Select areas"
          className="w-(--anchor-width) overflow-hidden"
        >
          <PopoverTitle className="sr-only">Select areas</PopoverTitle>
          <Field>
            <FieldLabel htmlFor={searchId}>Search areas</FieldLabel>
            <Input
              id={searchId}
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </Field>
          <p className="text-sm text-muted-foreground">Choose areas in one plant.</p>
          {matches.length ? (
            <ul className="min-h-0 overflow-y-auto overscroll-contain" aria-label="Available areas">
              {matches.map((area) => {
                const hasLinkedWork = locked.has(area.id);
                return (
                  <li key={area.id}>
                    <VehicleCheckRow
                      checked={selected.includes(area.id)}
                      disabled={hasLinkedWork || (!!plantId && area.plantId !== plantId)}
                      change={(checked) =>
                        change(
                          checked
                            ? [...selected, area.id]
                            : selected.filter((id) => id !== area.id),
                        )
                      }
                      label={
                        <span>
                          <strong>{area.name}</strong>
                          <span className="block text-sm text-muted-foreground">
                            {plantNames.get(area.plantId)}
                            {hasLinkedWork ? " · Has a selected permit" : ""}
                          </span>
                        </span>
                      }
                    />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p role="status">No matching areas.</p>
          )}
          <Button className="shrink-0 self-end" onClick={() => setOpen(false)}>
            Done
          </Button>
        </PopoverContent>
      </Popover>
    </Field>
  );
}

const workLimit = 30;
export function VehicleWorkPicker({
  works,
  selected,
  disabled,
  change,
}: {
  works: Work[];
  selected: string[];
  disabled: boolean;
  change: (ids: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const searchId = useId();
  const q = search.trim().toLowerCase();
  const visible = works.filter(
    (work) =>
      (!selectedOnly || selected.includes(work.id)) &&
      [work.number, work.description, work.area].some((value) => value.toLowerCase().includes(q)),
  );
  return (
    <Field>
      <FieldTitle>Daily Work Permits</FieldTitle>
      <Sheet
        onOpenChange={(open) => {
          if (open) {
            setSearch("");
            setSelectedOnly(false);
          }
        }}
      >
        <SheetTrigger
          render={
            <Button variant="outline" className="w-full justify-between" disabled={disabled} />
          }
        >
          {selected.length
            ? `${selected.length} ${selected.length === 1 ? "permit" : "permits"} selected`
            : "Select Daily Work Permits"}
          <ChevronDown data-icon="inline-end" />
        </SheetTrigger>
        <SheetContent side="bottom" className="permit-filter-sheet" showCloseButton={false}>
          <SheetHeader className="shrink-0 px-4 py-3">
            <SheetTitle>Select Daily Work Permits</SheetTitle>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-2 px-4 py-3">
            <Field className="shrink-0">
              <FieldLabel htmlFor={searchId}>Search Daily Work Permits</FieldLabel>
              <Input
                id={searchId}
                type="search"
                placeholder="Permit number, job or area"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </Field>
            <Button
              size="sm"
              variant="outline"
              className="shrink-0 self-start aria-pressed:bg-accent"
              aria-pressed={selectedOnly}
              onClick={() => setSelectedOnly(!selectedOnly)}
            >
              Selected ({selected.length})
            </Button>
            {selected.length >= workLimit && (
              <p role="status">Maximum {workLimit} permits selected.</p>
            )}
            {visible.length ? (
              <ul
                className="min-h-0 overflow-y-auto overscroll-contain divide-y"
                aria-label="Eligible Daily Work Permits"
              >
                {visible.map((work) => (
                  <li key={work.id}>
                    <VehicleCheckRow
                      checked={selected.includes(work.id)}
                      disabled={selected.length >= workLimit && !selected.includes(work.id)}
                      change={(checked) =>
                        change(
                          checked
                            ? [...selected, work.id]
                            : selected.filter((id) => id !== work.id),
                        )
                      }
                      label={
                        <span>
                          <strong>
                            {work.number} · {work.description}
                          </strong>
                          <span className="block text-sm text-muted-foreground">
                            {work.area} · {permitStatus(work.status).label}
                          </span>
                        </span>
                      }
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p role="status">
                {selectedOnly && !selected.length
                  ? "No permits selected."
                  : "No permits match this view."}
              </p>
            )}
          </div>
          <SheetFooter className="shrink-0 border-t">
            <SheetClose render={<Button />}>Done</SheetClose>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </Field>
  );
}
