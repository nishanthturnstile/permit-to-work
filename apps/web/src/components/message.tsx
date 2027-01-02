import type { ReactNode } from "react";
import { Check, CircleAlert, Info, TriangleAlert } from "lucide-react";
import { Alert } from "@/components/ui/alert";

const messageStyles = {
  error: { icon: CircleAlert, variant: "destructive", role: "alert" },
  warning: { icon: TriangleAlert, variant: "warning", role: "alert" },
  success: { icon: Check, variant: "success", role: "status" },
  info: { icon: Info, variant: "default", role: "status" },
} as const;

export function Message({
  children,
  kind,
  animate = false,
}: {
  children: ReactNode;
  kind: keyof typeof messageStyles;
  animate?: boolean;
}) {
  const { icon: Icon, variant, role } = messageStyles[kind];
  return (
    <Alert variant={variant} role={role}>
      <Icon
        aria-hidden="true"
        className={kind === "success" ? "confirmation-icon" : undefined}
        data-enter={animate}
      />
      <span>{children}</span>
    </Alert>
  );
}
