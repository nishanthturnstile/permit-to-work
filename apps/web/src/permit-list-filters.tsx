import { useId, useState } from "react";
import type { ListDailyPermits200, ListDailyPermitsParams } from "@ptw/api-client";
import { ListFilter, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

export type PermitFilters = Omit<
  ListDailyPermitsParams,
  "queue" | "page" | "reviewPage" | "requestGroup" | "reviewView"
> & { permitType?: "daily" | "vehicle" };
type Status = NonNullable<PermitFilters["status"]>;

const approvals: [Status, string][] = [
  ["area_owner", "Awaiting Area Owner"],
  ["safety", "Awaiting Safety"],
];

export function PermitListFilters({
  queue,
  filters,
  results,
  update,
  vehicleEntry,
  vehicleSearch,
}: {
  queue: ListDailyPermitsParams["queue"];
  filters: PermitFilters;
  results?: ListDailyPermits200;
  update: (changes: Partial<PermitFilters>) => void;
  vehicleEntry?: boolean;
  vehicleSearch?: boolean;
}) {
  const id = useId();
  const work = queue === "my-work";
  const admin = queue === "company-register";
  const defaultStatus = queue === "register" ? "open" : undefined;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filters);
  const changeDraft = (changes: Partial<PermitFilters>) =>
    setDraft((current) => ({ ...current, ...changes }));
  const statuses: [Status, string][] = work
    ? approvals
    : [
        ["open", "Open permits"],
        ["issued", "All issued"],
        ["closed", "Closed"],
        ["elapsed", "Work window elapsed"],
        ...(admin
          ? [
              ["pending", "All pending"] as [Status, string],
              ...approvals,
              ["returned", "Returned for changes"] as [Status, string],
              ["rejected", "Rejected"] as [Status, string],
            ]
          : []),
      ];
  const areas = results?.areas.filter((area) => !draft.plantId || area.plantId === draft.plantId);
  const advanced = [
    filters.status !== defaultStatus && statuses.find(([value]) => value === filters.status)?.[1],
    filters.permitType === "daily" && "Daily Work Permit",
    filters.permitType === "vehicle" && "Vehicle Entry Permit",
    results?.plants.find(({ id }) => id === filters.plantId)?.name,
    results?.areas.find(({ id }) => id === filters.areaId)?.name,
    !work && filters.contractor?.trim(),
    !work && filters.from && `From ${filters.from}`,
    !work && filters.through && `Through ${filters.through}`,
  ].filter(Boolean);
  const statusFilter = (
    <Field>
      <FieldLabel htmlFor={id + "-status"}>{work ? "Task" : "Status"}</FieldLabel>
      <NativeSelect
        id={id + "-status"}
        value={draft.status ?? ""}
        onChange={(event) =>
          changeDraft({
            status: (event.target.value || undefined) as PermitFilters["status"],
          })
        }
      >
        {(work || admin) && (
          <NativeSelectOption value="">
            {work ? "All assigned tasks" : "All submissions"}
          </NativeSelectOption>
        )}
        {statuses.map(([value, label]) => (
          <NativeSelectOption key={value} value={value}>
            {label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Field>
  );
  return (
    <section
      className="permit-list-filters"
      aria-label={work ? "Filter My Work" : "Filter Register"}
    >
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (next) setDraft(filters);
          setOpen(next);
        }}
      >
        <FieldGroup className="permit-list-primary-filters">
          <Field>
            <FieldLabel htmlFor={id + "-query"}>Search permits</FieldLabel>
            <InputGroup>
              <InputGroupAddon>
                <Search aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                id={id + "-query"}
                type="search"
                placeholder={vehicleSearch ? "Number, job or registration" : "Number or job"}
                maxLength={160}
                value={filters.q ?? ""}
                onChange={(event) => update({ q: event.target.value })}
              />
            </InputGroup>
          </Field>
          <SheetTrigger render={<Button variant="outline" className="permit-filter-trigger" />}>
            <ListFilter data-icon="inline-start" /> Filters
            {advanced.length > 0 && (
              <span className="permit-filter-count">
                {advanced.length}
                <span className="sr-only"> active</span>
              </span>
            )}
          </SheetTrigger>
        </FieldGroup>
        {advanced.length > 0 && <p className="permit-list-applied">{advanced.join(" · ")}</p>}
        <SheetContent side="bottom" className="permit-filter-sheet" showCloseButton={false}>
          <SheetHeader className="permit-filter-sheet-header">
            <SheetTitle>{work ? "Filter My Work" : "Filter Register"}</SheetTitle>
            <SheetClose render={<Button variant="ghost" />}>Cancel</SheetClose>
          </SheetHeader>
          <FieldGroup className="permit-list-filter-fields">
            {statusFilter}
            {!work && vehicleEntry && (
              <Field>
                <FieldLabel htmlFor={id + "-permit-type"}>Permit type</FieldLabel>
                <NativeSelect
                  id={id + "-permit-type"}
                  value={draft.permitType ?? ""}
                  onChange={(event) =>
                    changeDraft({
                      permitType: (event.target.value || undefined) as PermitFilters["permitType"],
                    })
                  }
                >
                  <NativeSelectOption value="">All permit types</NativeSelectOption>
                  <NativeSelectOption value="daily">Daily Work Permit</NativeSelectOption>
                  <NativeSelectOption value="vehicle">Vehicle Entry Permit</NativeSelectOption>
                </NativeSelect>
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor={id + "-plant"}>Plant</FieldLabel>
              <NativeSelect
                id={id + "-plant"}
                value={draft.plantId ?? ""}
                onChange={(event) =>
                  changeDraft({ plantId: event.target.value || undefined, areaId: undefined })
                }
              >
                <NativeSelectOption value="">All plants</NativeSelectOption>
                {results?.plants.map(({ id, name }) => (
                  <NativeSelectOption key={id} value={id}>
                    {name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor={id + "-area"}>Area</FieldLabel>
              <NativeSelect
                id={id + "-area"}
                value={draft.areaId ?? ""}
                onChange={(event) => changeDraft({ areaId: event.target.value || undefined })}
              >
                <NativeSelectOption value="">All areas</NativeSelectOption>
                {areas?.map(({ id, name }) => (
                  <NativeSelectOption key={id} value={id}>
                    {name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            {!work && (
              <>
                <Field>
                  <FieldLabel htmlFor={id + "-contractor"}>Contractor Name</FieldLabel>
                  <Input
                    id={id + "-contractor"}
                    type="search"
                    maxLength={160}
                    value={draft.contractor ?? ""}
                    onChange={(event) => changeDraft({ contractor: event.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={id + "-from"}>Work dates from</FieldLabel>
                  <Input
                    id={id + "-from"}
                    type="date"
                    max={draft.through}
                    value={draft.from ?? ""}
                    onChange={(event) => changeDraft({ from: event.target.value || undefined })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={id + "-through"}>Work dates through</FieldLabel>
                  <Input
                    id={id + "-through"}
                    type="date"
                    min={draft.from}
                    value={draft.through ?? ""}
                    onChange={(event) => changeDraft({ through: event.target.value || undefined })}
                  />
                </Field>
              </>
            )}
          </FieldGroup>
          <SheetFooter className="permit-filter-sheet-footer">
            <Button variant="outline" onClick={() => setDraft({ status: defaultStatus })}>
              Clear filters
            </Button>
            <Button
              disabled={!!draft.from && !!draft.through && draft.from > draft.through}
              onClick={() => {
                const { plantId, areaId, contractor, from, through, status, permitType } = draft;
                update({ plantId, areaId, contractor, from, through, status, permitType });
                setOpen(false);
              }}
            >
              Apply filters
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </section>
  );
}
