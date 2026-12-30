import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { cn } from "cn";

function Switch({
  className,
  size = "default",
  ...props
}: SwitchPrimitive.Root.Props & {
  size?: "sm" | "default";
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "group/switch peer inline-grid min-h-(--choice-target) min-w-(--choice-target) shrink-0 place-items-center rounded-sm data-disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <span className="pointer-events-none block h-6 w-11 rounded-full border-2 border-transparent bg-input group-data-checked/switch:bg-primary group-data-[size=sm]/switch:h-5 group-data-[size=sm]/switch:w-9">
        <SwitchPrimitive.Thumb
          data-slot="switch-thumb"
          className="block h-full aspect-square rounded-full bg-card motion-safe:transition-transform data-checked:translate-x-full"
        />
      </span>
    </SwitchPrimitive.Root>
  );
}

export { Switch };
