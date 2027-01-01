import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { useState } from "react";

const buttonVariants = cva(
  "inline-flex max-w-full cursor-pointer items-center justify-center rounded-md border border-transparent text-base font-semibold leading-snug select-none disabled:cursor-not-allowed disabled:opacity-65 [&_svg]:size-5 [&_svg]:shrink-0",
  {
    variants: {
      size: {
        default: "min-h-(--control-size) min-w-(--control-size) px-3 py-2",
        sm: "min-h-(--control-compact) px-3 py-1.5 text-sm",
        lg: "min-h-(--control-large) px-6 py-3",
        icon: "size-(--control-size) p-0",
        "icon-sm": "size-(--control-compact) p-0",
      },
      variant: {
        secondary: "bg-secondary text-primary hover:bg-primary/15 active:bg-primary/20",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90 active:bg-destructive/95",
        default:
          "bg-primary text-primary-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-(--primary-pressed) active:bg-(--primary-pressed)",
        outline:
          "border-input bg-card text-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted active:bg-muted",
        ghost:
          "text-primary [@media(hover:hover)_and_(pointer:fine)]:hover:bg-accent active:bg-accent",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

function Button({
  className,
  variant,
  size,
  children,
  disabled,
  busyLabel,
  pending,
  onPointerDown,
  onPointerUp,
  onPointerLeave,
  onPointerCancel,
  ...props
}: ButtonPrimitive.Props &
  VariantProps<typeof buttonVariants> & {
    busyLabel?: string;
    pending?: boolean;
  }) {
  const [pointerPress, setPointerPress] = useState(false);

  return (
    <ButtonPrimitive
      type={props.nativeButton === false ? undefined : "button"}
      {...props}
      className={cn(buttonVariants({ variant, size }), className)}
      data-slot="button"
      data-pointer-press={!disabled && !pending && pointerPress}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      onPointerDown={(event) => {
        if (event.button === 0) setPointerPress(true);
        onPointerDown?.(event);
      }}
      onPointerUp={(event) => {
        setPointerPress(false);
        onPointerUp?.(event);
      }}
      onPointerLeave={(event) => {
        setPointerPress(false);
        onPointerLeave?.(event);
      }}
      onPointerCancel={(event) => {
        setPointerPress(false);
        onPointerCancel?.(event);
      }}
    >
      {busyLabel ? (
        <span className="action-label inline-grid min-w-0 justify-items-center">
          <span
            className={
              pending
                ? "invisible inline-flex items-center gap-2 col-start-1 row-start-1"
                : "inline-flex items-center gap-2 col-start-1 row-start-1"
            }
            aria-hidden={pending || undefined}
          >
            {children}
          </span>
          <span
            className={
              !pending
                ? "invisible inline-flex items-center gap-2 col-start-1 row-start-1"
                : "inline-flex items-center gap-2 col-start-1 row-start-1"
            }
            aria-hidden={!pending || undefined}
          >
            {busyLabel}
          </span>
        </span>
      ) : (
        <span className="action-label inline-flex min-w-0 items-center gap-2">{children}</span>
      )}
    </ButtonPrimitive>
  );
}

export { Button, buttonVariants };
