import type { ReactNode } from "react";

export function RequiredLabel({ children }: { children: ReactNode }) {
  return (
    <span>
      {children}
      <span className="text-destructive" aria-hidden="true">
        {" *"}
      </span>
    </span>
  );
}
