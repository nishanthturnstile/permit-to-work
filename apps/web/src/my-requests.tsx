import { useId, useRef, type ReactNode } from "react";
import type { ListPermitRequests200, ListPermitRequestsParams } from "@ptw/api-client";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

import { PermitQueueViews } from "./permit-queue-views";

export type RequestView = Exclude<ListPermitRequests200["view"], "all">;
export type RequestType = ListPermitRequestsParams["permitType"];

const views: { view: RequestView; label: string }[] = [
  { view: "action", label: "Needs action" },
  { view: "progress", label: "In progress" },
  { view: "drafts", label: "Drafts" },
  { view: "history", label: "History" },
];

export function MyRequests({
  result,
  view,
  search,
  permitType,
  vehicleEntry,
  error,
  heading,
  empty,
  children,
  onView,
  onSearch,
  onType,
  onPage,
  clearFilters,
}: {
  result?: ListPermitRequests200;
  view?: ListPermitRequests200["view"];
  search: string;
  permitType: RequestType;
  vehicleEntry?: boolean;
  error: boolean;
  heading: React.Ref<HTMLHeadingElement>;
  empty?: ReactNode;
  children: ReactNode;
  onView: (view: RequestView) => void;
  onSearch: (q: string) => void;
  onType: (type: RequestType) => void;
  onPage: (page: number) => void;
  clearFilters: () => void;
}) {
  const id = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  return (
    <PermitQueueViews<ListPermitRequests200["view"]>
      result={result}
      view={view}
      views={views}
      heading={heading}
      error={error}
      filtered={!!(search.trim() || permitType)}
      empty={empty}
      onView={(view) => {
        if (view !== "all") onView(view);
      }}
      onPage={onPage}
      clearFilters={() => {
        clearFilters();
        searchInput.current?.focus();
      }}
      filters={
        <div className="my-request-filters" data-vehicle-filter={vehicleEntry || undefined}>
          <div>
            <label htmlFor={id + "-search"}>Search all requests</label>
            <Input
              ref={searchInput}
              id={id + "-search"}
              type="search"
              value={search}
              maxLength={160}
              placeholder={vehicleEntry ? "Job, number or registration" : "Job or permit number"}
              onChange={(event) => onSearch(event.target.value)}
            />
          </div>
          {vehicleEntry && (
            <div>
              <label htmlFor={id + "-type"}>Permit type</label>
              <NativeSelect
                id={id + "-type"}
                value={permitType ?? ""}
                onChange={(event) => {
                  const value = event.target.value;
                  onType(value === "daily" || value === "vehicle" ? value : undefined);
                }}
              >
                <NativeSelectOption value="">All types</NativeSelectOption>
                <NativeSelectOption value="daily">Daily Work</NativeSelectOption>
                <NativeSelectOption value="vehicle">Vehicle Entry</NativeSelectOption>
              </NativeSelect>
            </div>
          )}
        </div>
      }
    >
      {children}
    </PermitQueueViews>
  );
}
