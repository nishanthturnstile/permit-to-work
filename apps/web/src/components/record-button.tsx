import type { ComponentProps } from "react";
import { cn } from "cn";

export function RecordButton({
  selected,
  className,
  children,
  ...props
}: ComponentProps<"button"> & { selected: boolean }) {
  return (
    <button
      type="button"
      {...props}
      aria-pressed={selected}
      className={cn(
        "relative flex min-h-(--control-size) w-full cursor-pointer flex-col items-start justify-center gap-1 px-3 py-2 text-left hover:bg-muted focus-visible:-outline-offset-4 aria-pressed:bg-secondary",
        className,
      )}
    >
      {selected && (
        <span
          aria-hidden
          className="absolute top-1/2 left-0 h-6 w-[3px] -translate-y-1/2 bg-primary forced-colors:bg-[Highlight]"
        />
      )}
      {children}
    </button>
  );
}
