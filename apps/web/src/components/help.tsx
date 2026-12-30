import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

export function Help({ label, children }: { label: string; children: ReactNode }) {
  const [pointer, setPointer] = useState(false);
  return (
    <Collapsible className="help-disclosure" data-pointer={pointer}>
      <CollapsibleTrigger
        render={<Button type="button" variant="ghost" />}
        onPointerDown={() => setPointer(true)}
        onKeyDown={() => setPointer(false)}
      >
        <span>{label}</span>
        <ChevronDown data-icon="inline-end" aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent className="help-disclosure-content">{children}</CollapsibleContent>
    </Collapsible>
  );
}
