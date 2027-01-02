import { InstallationSteps } from "@/components/installation-steps";
import { useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  CircleAlert,
  ClipboardList,
  Clock,
  Download,
  Factory,
  FileText,
  Info,
  MapPin,
  Plus,
  Search,
  ShieldCheck,
  TriangleAlert,
  Upload,
  Users,
  X,
} from "lucide-react";
import { Help } from "@/components/help";
import { Button } from "@/components/ui/button";
import { Section } from "./parts";

export function Typography() {
  return (
    <Section title="Source Sans 3 and IBM Plex Mono">
      <div className="divide-y">
        {[
          [
            "Screen title",
            "36–48 / 38–50 · 700",
            "Inspect pump guard",
            "font-heading text-[length:var(--screen-title-size)] leading-[1.05] font-bold",
          ],
          [
            "Compact workspace title",
            "24 / 28 · 700",
            "My Requests",
            "text-2xl leading-7 font-bold",
          ],
          [
            "Decision time",
            "24 / 28 · 500",
            "18:00 IST",
            "font-mono text-2xl leading-7 font-medium tabular-nums",
          ],
          [
            "Section heading",
            "24 / 28 · 700",
            "Checks and evidence",
            "font-heading text-2xl leading-7 font-bold",
          ],
          ["Field label", "16 / 24 · 600", "Work location", "font-semibold"],
          ["Body", "16 / 24 · 400", "Inspect the guard in pump bay 2.", "text-base"],
          [
            "Supporting text",
            "14 / 20 · 500",
            "Last checked at 14:30 IST",
            "text-sm font-medium text-muted-foreground",
          ],
        ].map(([name, metrics, sample, style]) => (
          <div key={name} className="grid items-center gap-3 py-5 @lg:grid-cols-[12rem_1fr]">
            <div>
              <p className="font-semibold">{name}</p>
              <p className="text-sm text-muted-foreground">{metrics}</p>
            </div>
            <p data-sample={name} className={style}>
              {sample}
            </p>
          </div>
        ))}
      </div>
    </Section>
  );
}

export function Spacing() {
  return (
    <>
      <Section title="Spacing scale">
        <div className="flex flex-wrap gap-6">
          {[2, 4, 6, 8, 12, 16, 24, 32].map((px) => (
            <div className="grid gap-2" key={px}>
              <div className="flex size-16 items-center justify-center rounded-md bg-muted">
                <div className="h-8 bg-primary" style={{ width: px }} />
              </div>
              {px} px
            </div>
          ))}
        </div>
      </Section>
      <Section title="Corners">
        <div className="flex flex-wrap gap-6">
          {[
            ["Register row", "rounded-none"],
            ["Control", "rounded-md"],
            ["Sheet", "rounded-lg"],
          ].map(([label, radius]) => (
            <div key={label} className="grid gap-2">
              <div className={"h-20 w-32 border border-input bg-muted " + radius} />
              {label}
            </div>
          ))}
        </div>
      </Section>
    </>
  );
}

const icons = {
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  CircleAlert,
  ClipboardList,
  Clock,
  Download,
  Factory,
  FileText,
  Info,
  MapPin,
  Plus,
  Search,
  ShieldCheck,
  TriangleAlert,
  Upload,
  Users,
  X,
};
export function Icons() {
  return (
    <Section title="Lucide icons">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-4">
        {Object.entries(icons).map(([name, Icon]) => (
          <div
            className="grid justify-items-center gap-3 rounded-md border px-2 py-5 text-center text-sm"
            key={name}
          >
            <Icon className="size-5" data-sample="Icon" />
            {name}
          </div>
        ))}
      </div>
    </Section>
  );
}
export function Motion() {
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<0 | 1 | 2>(0);
  return (
    <>
      <Section title="Press and return">
        <Button pending={busy} busyLabel="Saving…" onClick={() => setBusy(true)}>
          Save changes
        </Button>
        <Button variant="ghost" onClick={() => setBusy(false)}>
          Reset preview
        </Button>
      </Section>
      <Section title="Disclosure">
        <Help label="How does the reveal work?">
          The chevron rotates as the explanation appears. Keyboard use and reduced motion skip the
          animation.
        </Help>
      </Section>
      <Section title="Installation steps">
        <div className="setup-sheet">
          <InstallationSteps current={step} track />
          <div className="setup-content">
            <p className="mb-4">Training preview · Step {step + 1} of 3</p>
            <Button variant="outline" onClick={() => setStep(step === 0 ? 1 : step === 1 ? 2 : 0)}>
              {step === 2 ? "Restart preview" : "Preview next step"}
            </Button>
          </div>
        </div>
      </Section>
      <Section title="Timings">
        <dl className="max-w-lg divide-y">
          {["press", "return", "reveal", "reveal-exit", "selection", "overlay", "overlay-exit"].map(
            (key) => (
              <div key={key} className="flex flex-wrap justify-between gap-2 py-3">
                <dt>--{key}-time</dt>
                <dd>
                  {getComputedStyle(document.documentElement).getPropertyValue(
                    "--" + key + "-time",
                  )}
                </dd>
              </div>
            ),
          )}
        </dl>
      </Section>
    </>
  );
}
