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
        "relative flex w-full cursor-pointer flex-col items-start gap-2 p-5 text-left hover:bg-muted focus-visible:-outline-offset-4 aria-pressed:bg-secondary",
        className,
      )}
    >
      {selected && (
        <span
          aria-hidden
          className="absolute top-5 left-0 h-6 w-[3px] bg-primary forced-colors:bg-[Highlight]"
        />
      )}
      {children}
    </button>
  );
}
