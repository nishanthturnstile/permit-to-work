import { createContext, useContext, useState, type ReactNode } from "react";
import { Check, Copy, RotateCcw, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Field, FieldLabel, FieldGroup } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { CopyButton, Section } from "./parts";

const defaults = getComputedStyle(document.documentElement);
function token(name: string) {
  const value = defaults.getPropertyValue("--" + name).trim();
  return value.length === 4 && value.startsWith("#")
    ? "#" +
        value
          .slice(1)
          .split("")
          .map((x) => x + x)
          .join("")
    : value;
}

const accents = {
  "Action Inbox": [token("primary"), token("primary-pressed"), token("secondary")],
  Indigo: ["#4b42ba", "#383195", "#eeedff"],
  Teal: ["#006977", "#005460", "#def4f7"],
  Plum: ["#803b83", "#672f69", "#f7eafa"],
} as const;
type Settings = { accent: keyof typeof accents; radius: string; height: string };
const base: Settings = {
  accent: "Action Inbox",
  radius: token("radius"),
  height: token("control-size"),
};
const radii = new Map([
  [base.radius, "Action Inbox default"],
  ...[0, 2, 4, 8, 12, 16].map((px): [string, string] => [px / 16 + "rem", px + " px"]),
]);
const heights = new Map([
  [base.height, "Action Inbox default"],
  ...[48, 52, 56].map((px): [string, string] => [`max(${px}px, ${px / 16}rem)`, px + " px"]),
]);
const Theme = createContext<{
  settings: Settings;
  update: (settings: Settings) => void;
  reset: () => void;
  css: string;
  colors: Record<string, string>;
} | null>(null);

export function useTheme() {
  const theme = useContext(Theme);
  if (!theme) throw new Error("Missing theme preview");
  return theme;
}

export function ThemePreview({ children }: { children: ReactNode }) {
  const [settings, update] = useState(base);
  const [primary, pressed, secondary] = accents[settings.accent];
  const values = {
    primary,
    "primary-pressed": pressed,
    secondary,
    radius: settings.radius,
    "control-size": settings.height,
  };
  const css = [
    ":root {",
    ...Object.entries(values).map(([name, value]) => "  --" + name + ": " + value + ";"),
    "}",
  ].join("\n");

  return (
    <Theme.Provider
      value={{
        settings,
        update,
        css,
        colors: { ...values, ring: primary },
        reset: () => update(base),
      }}
    >
      {settings !== base && <style>{css}</style>}
      {children}
    </Theme.Provider>
  );
}

export function Customize({ compact = false }: { compact?: boolean }) {
  const { settings, update, css, reset } = useTheme();
  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button variant={compact ? "ghost" : "outline"} size={compact ? "sm" : "default"} />
        }
      >
        <SlidersHorizontal data-icon="inline-start" />
        Customize
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Customize theme</SheetTitle>
          <SheetDescription>
            Changes apply to this gallery until you reset or reload.
          </SheetDescription>
        </SheetHeader>
        <div className="grid gap-6 px-6 pb-6">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="accent">Accent color</FieldLabel>
              <NativeSelect
                id="accent"
                value={settings.accent}
                onChange={(e) =>
                  update({ ...settings, accent: e.target.value as Settings["accent"] })
                }
              >
                {Object.keys(accents).map((key) => (
                  <NativeSelectOption key={key}>{key}</NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="radius">Corner radius</FieldLabel>
              <NativeSelect
                id="radius"
                value={settings.radius}
                onChange={(e) => update({ ...settings, radius: e.target.value })}
              >
                {Array.from(radii, ([value, label]) => (
                  <NativeSelectOption key={value} value={value}>
                    {label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="height">Minimum control height</FieldLabel>
              <NativeSelect
                id="height"
                value={settings.height}
                onChange={(e) => update({ ...settings, height: e.target.value })}
              >
                {Array.from(heights, ([value, label]) => (
                  <NativeSelectOption key={value} value={value}>
                    {label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </FieldGroup>
          <Button onClick={reset}>
            <RotateCcw data-icon="inline-start" />
            Reset to defaults
          </Button>
          <pre className="rounded-md bg-muted p-4 text-sm whitespace-pre-wrap wrap-anywhere">
            {css}
          </pre>
          <CopyButton key={css} value={css} label="Copy CSS" />
        </div>
      </SheetContent>
    </Sheet>
  );
}

const palette = [
  ["primary", "Primary"],
  ["foreground", "Ink"],
  ["muted-foreground", "Supporting text"],
  ["border", "Border"],
  ["success", "Confirmed"],
  ["warning", "Attention"],
  ["destructive", "Stop"],
] as const;
const surfaces = [
  ["background", "Canvas"],
  ["card", "Surface"],
  ["input", "Outline"],
  ["secondary", "Selected"],
  ["success-surface", "Confirmed"],
  ["warning-surface", "Attention"],
  ["destructive-surface", "Stop"],
] as const;

export function Swatches({
  colors = palette,
  details = false,
}: {
  colors?: readonly (readonly [string, string])[];
  details?: boolean;
}) {
  const { colors: tokens } = useTheme();
  const [copied, setCopied] = useState("");
  const [error, setError] = useState("");
  return (
    <>
      <div className="grid grid-cols-2 gap-x-3 gap-y-4 @[18rem]:grid-cols-3 @sm:grid-cols-4 @3xl:grid-cols-7 @3xl:gap-4">
        {colors.map(([name, label]) => {
          const value = tokens[name] ?? token(name);
          return (
            <button
              type="button"
              className="group flex min-w-0 cursor-copy flex-col items-start text-left"
              key={name}
              aria-label={`Copy ${label} ${value}`}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(value);
                  setCopied(name);
                  setError("");
                } catch {
                  setError("Clipboard unavailable. Select the color value to copy it.");
                }
              }}
            >
              <span
                className="mb-1.5 flex h-12 @sm:h-20 @sm:mb-2.5 w-full items-end justify-end rounded-md border border-foreground/10 p-2"
                style={{ backgroundColor: "var(--" + name + ")" }}
              >
                {copied === name ? (
                  <Check className="size-6 rounded-sm bg-card p-1" />
                ) : (
                  <Copy className="size-6 rounded-sm bg-card p-1 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
                )}
              </span>
              <span className="font-semibold">{label}</span>
              <span className="text-sm text-muted-foreground select-text">
                {value.toUpperCase()}
              </span>
              {details && <code className="mt-1 text-xs text-muted-foreground">--{name}</code>}
            </button>
          );
        })}
      </div>
      <span className={error ? "text-sm" : "sr-only"} role="status">
        {error || (copied && "Copied " + copied)}
      </span>
    </>
  );
}

export function Colors() {
  return (
    <>
      <Section title="Core colors">
        <Swatches details />
      </Section>
      <Section title="Surfaces and borders">
        <Swatches colors={surfaces} details />
      </Section>
      <Section title="Interaction">
        <Swatches
          colors={[
            ["primary-pressed", "Pressed"],
            ["ring", "Focus"],
            ["primary-foreground", "On primary"],
          ]}
          details
        />
      </Section>
    </>
  );
}
