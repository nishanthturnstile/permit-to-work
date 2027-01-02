import type { ReactNode, Ref } from "react";
import { Button } from "@/components/ui/button";

export function PermitQueueViews<View extends string>({
  views,
  view,
  result,
  filters,
  heading,
  error,
  filtered,
  empty,
  noMatches = "No permits match this view.",
  navigationLabel = "Request status",
  children,
  onView,
  onPage,
  clearFilters,
}: {
  views: readonly { view: View; label: string }[];
  view?: View;
  result?: {
    view: View;
    counts: Partial<Record<View, number>>;
    page: number;
    pageSize: number;
    total: number;
  };
  filters: ReactNode;
  heading: Ref<HTMLHeadingElement>;
  error: boolean;
  filtered: boolean;
  empty?: ReactNode;
  noMatches?: string;
  navigationLabel?: string;
  children: ReactNode;
  onView: (view: View) => void;
  onPage: (page: number) => void;
  clearFilters: () => void;
}) {
  const active = result?.view ?? view;
  const label =
    views.find((item) => item.view === active)?.label ??
    (active === "all" ? "Search results" : "Permits");
  const pageCount = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;
  const hasRecords = result && Object.values(result.counts).some(Boolean);
  return (
    <div className="permit-inbox permit-queue-list">
      <nav className="permit-queue-views" aria-label={navigationLabel}>
        {views.map(({ view, label }) => (
          <button
            key={view}
            type="button"
            aria-pressed={active === view}
            onClick={() => onView(view)}
          >
            <span>{label}</span>
            <span className="permit-queue-count">{result?.counts[view] ?? "–"}</span>
          </button>
        ))}
      </nav>
      {filters}
      <section aria-label={label}>
        <div className="permit-queue-result-heading">
          <h2 tabIndex={-1} ref={heading}>
            {label}
          </h2>
          <span className="permit-queue-count" role="status">
            {result &&
              (result.total
                ? `${(result.page - 1) * result.pageSize + 1}–${Math.min(result.total, result.page * result.pageSize)} of ${result.total}`
                : "0 permits")}
          </span>
        </div>
        {result?.total ? (
          <ul className="permit-inbox-list">{children}</ul>
        ) : result ? (
          filtered ? (
            <div className="permit-inbox-feedback my-request-empty">
              <p>{noMatches}</p>
              <Button variant="outline" onClick={clearFilters}>
                Clear filters
              </Button>
            </div>
          ) : empty && !hasRecords ? (
            <div className="permit-inbox-feedback">{empty}</div>
          ) : (
            <p className="permit-inbox-feedback">No permits in this view.</p>
          )
        ) : !error ? (
          <p className="permit-inbox-feedback" role="status">
            Loading permit records…
          </p>
        ) : null}
        {result && pageCount > 1 && (
          <nav
            className="permit-list-pages permit-inbox-pages"
            aria-label={label + " result pages"}
          >
            <Button
              variant="outline"
              onClick={() => onPage(result.page - 1)}
              disabled={result.page <= 1}
            >
              Previous
            </Button>
            <span>
              Page {result.page} of {pageCount}
            </span>
            <Button
              variant="outline"
              onClick={() => onPage(result.page + 1)}
              disabled={result.page >= pageCount}
            >
              Next
            </Button>
          </nav>
        )}
      </section>
    </div>
  );
}
