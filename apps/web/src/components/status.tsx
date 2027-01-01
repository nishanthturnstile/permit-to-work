import type { ComponentProps } from "react";
import { Badge } from "@/components/ui/badge";
import { Check, CircleAlert, FileText, TriangleAlert } from "lucide-react";
const states = {
  Draft: { variant: "default", icon: FileText },
  Confirmed: { variant: "success", icon: Check },
  Closed: { variant: "default", icon: Check },
  Unverified: { variant: "warning", icon: TriangleAlert },
  Suspended: { variant: "destructive", icon: CircleAlert },
} satisfies Record<
  string,
  { variant: ComponentProps<typeof Badge>["variant"]; icon: typeof Check }
>;
export function Status({ name, label = name }: { name: keyof typeof states; label?: string }) {
  const { variant, icon: Icon } = states[name];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden />
      {label}
    </Badge>
  );
}
