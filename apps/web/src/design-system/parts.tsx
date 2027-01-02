import { ArrowRight, Check, Copy } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

export function Section({
  title,
  link,
  children,
}: {
  title: string;
  link?: string;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-heading text-2xl leading-7 font-bold">{title}</h2>
        {link && (
          <a
            href={"#" + link}
            aria-label={"Explore " + title}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
          >
            View all <ArrowRight aria-hidden className="size-4" />
          </a>
        )}
      </div>
      {children}
    </section>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>;
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [result, setResult] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setResult("Copied");
          } catch {
            setResult("Select and copy the text manually.");
          }
        }}
      >
        {result === "Copied" ? (
          <Check data-icon="inline-start" />
        ) : (
          <Copy data-icon="inline-start" />
        )}
        {label}
      </Button>
      <span role="status" className="text-sm text-muted-foreground">
        {result}
      </span>
    </div>
  );
}
