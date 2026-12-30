import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

const alertVariants = cva(
  "grid w-full min-w-0 items-start gap-x-2.5 rounded-md border border-transparent px-3 py-2.5 text-base leading-snug wrap-anywhere has-[>svg]:grid-cols-[auto_minmax(0,1fr)] [&>svg]:mt-0.5 [&>svg]:size-5",
  {
    variants: {
      variant: {
        default: "border-border bg-muted text-foreground",
        destructive: "bg-destructive-surface text-destructive",
        warning: "bg-warning-surface text-warning",
        success: "bg-success-surface text-success",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function Alert({
  className,
  variant,
  role = "alert",
  ...props
}: ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      role={role}
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Alert };
