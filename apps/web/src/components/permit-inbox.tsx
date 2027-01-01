import { ChevronDown, ChevronRight, History, type LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode, Ref } from "react";
import type { PermitStatusDisplay } from "../permit-status";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from "@/components/ui/empty";
import "../permit-inbox.css";

export function PermitStatusTag({ status }: { status: PermitStatusDisplay }) {
  const Icon = status.icon;
  return (
    <span className="permit-status-tag" data-permit-tone={status.tone}>
      <Icon aria-hidden="true" size={15} /> {status.label}
    </span>
  );
}

export function PermitInboxEmpty({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <Empty className="permit-empty" role="region" aria-labelledby="permit-empty-title">
      <EmptyMedia className="permit-empty-illustration" aria-hidden="true">
        <Icon size={38} strokeWidth={1.4} />
      </EmptyMedia>
      <EmptyHeader>
        <h2 id="permit-empty-title">{title}</h2>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {children && <EmptyContent>{children}</EmptyContent>}
    </Empty>
  );
}

export function PermitInboxRow({
  title,
  place,
  status,
  identity,
  children,
  ...props
}: Omit<ComponentProps<"button">, "title" | "className"> & {
  title: string;
  place: string;
  status: PermitStatusDisplay;
  identity: string;
}) {
  return (
    <button {...props} type="button" className="permit-inbox-row" data-permit-tone={status.tone}>
      <span className="permit-inbox-copy">
        <strong className="permit-inbox-title">{title}</strong>
        <span className="permit-inbox-place">{place}</span>
        <span className="permit-inbox-meta">
          <PermitStatusTag status={status} />
          <span className="permit-inbox-time">{identity}</span>
        </span>
        {children}
      </span>
      <ChevronRight aria-hidden />
    </button>
  );
}

export function PermitInboxSection({
  title,
  count,
  priority,
  beforeRows,
  children,
}: {
  title: string;
  count?: number;
  priority?: boolean;
  beforeRows?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title}>
      <h2 className="permit-inbox-band" data-priority={priority || undefined} tabIndex={-1}>
        {title}
        {count !== undefined && <span className="permit-inbox-count">{count}</span>}
      </h2>
      {beforeRows}
      <ul className="permit-inbox-list">{children}</ul>
    </section>
  );
}

export function PermitReviewHistory({
  children,
  count,
  summaryRef,
  ...props
}: ComponentProps<"details"> & {
  count?: number;
  summaryRef?: Ref<HTMLElement>;
}) {
  return (
    <section className="permit-inbox permit-review-history" aria-label="Review history">
      <details {...props}>
        <summary ref={summaryRef} className="permit-inbox-band permit-review-history-heading">
          <History aria-hidden="true" className="permit-review-history-icon" />
          Review history
          {count !== undefined && <span className="permit-inbox-count">{count}</span>}
          <ChevronDown aria-hidden="true" className="permit-review-history-chevron" />
        </summary>
        {children}
      </details>
    </section>
  );
}
