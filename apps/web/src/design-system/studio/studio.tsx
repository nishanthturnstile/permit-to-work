import { useState, useEffect, type ReactNode, type Ref } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronRight,
  CirclePause,
  Clock3,
  FileClock,
  FileText,
  MapPin,
  ShieldCheck,
  Users,
  WifiOff,
  Wrench,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldGroup, FieldLabel, FieldDescription } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetClose,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Wordmark } from "@/components/wordmark";
import { workers } from "../workers";
import { Customize } from "../theme";
import { Pump } from "./pump";
import "./studio.css";

export function StudioBar() {
  return (
    <nav
      className="flex flex-wrap items-center justify-between gap-3 border-b bg-card px-[4vw] py-2"
      aria-label="Training preview"
    >
      <a href="#overview" className={buttonVariants({ variant: "ghost", className: "gap-2" })}>
        <ArrowLeft data-icon="inline-start" />
        Component gallery
      </a>
      <Customize compact />
    </nav>
  );
}

const scenarios = {
  review: {
    label: "Awaiting review",
    icon: Clock3,
    variant: "default",
    heading: "Area review",
    body: "Maya Rao is next to review this revision.",
    action: "Review permit",
  },
  suspended: {
    label: "Suspended",
    icon: CirclePause,
    variant: "destructive",
    heading: "Work stopped",
    body: "Stopped at 15:30 IST. Hand-back pending with Isha Shah, performing lead.",
    action: "View stop record",
  },
  outage: {
    label: "Status unverified",
    icon: WifiOff,
    variant: "warning",
    heading: "Plant server unreachable",
    body: "Last checked at 14:30 IST. Follow the plant contingency procedure.",
    action: "Review unavailable",
  },
} as const;
type Scenario = keyof typeof scenarios;

function Person({ initials, name, role }: { initials: string; name: string; role: string }) {
  return (
    <div className="ptw-person">
      <Avatar aria-hidden>
        <AvatarFallback>{initials}</AvatarFallback>
      </Avatar>
      <div>
        <strong>{name}</strong>
        <span>{role}</span>
      </div>
    </div>
  );
}

function PermitHeader({ scenario, change }: { scenario: Scenario; change: (s: Scenario) => void }) {
  return (
    <header className="ptw-head">
      <Wordmark />
      <div className="ptw-path">
        North plant <ChevronRight /> Utilities
      </div>
      <div className="ptw-scenario">
        <NativeSelect
          aria-label="Training scenario"
          value={scenario}
          onChange={(e) => change(e.target.value as Scenario)}
        >
          <NativeSelectOption value="review">Training · Review</NativeSelectOption>
          <NativeSelectOption value="suspended">Training · Stop</NativeSelectOption>
          <NativeSelectOption value="outage">Training · Outage</NativeSelectOption>
        </NativeSelect>
      </div>
      <Person {...issuer} />
    </header>
  );
}

function PermitTitle({
  scenario,
  headingRef,
}: {
  scenario: Scenario;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  const state = scenarios[scenario];
  const Icon = state.icon;
  return (
    <section className="ptw-title">
      <div className="ptw-copy">
        <div className="ptw-meta">
          <span>DWP-1024</span>
          <span>Rev 2</span>
          <Badge role="status" variant={state.variant}>
            <Icon aria-hidden />
            {state.label}
          </Badge>
        </div>
        <h1 ref={headingRef} tabIndex={-1}>
          Inspect pump guard
        </h1>
        <div className="ptw-location">
          <span>
            <MapPin />
            Pump bay 2
          </span>
          <span>
            <Wrench />
            P-204
          </span>
        </div>
      </div>
      <div className="ptw-drawing" aria-hidden="true">
        <Pump />
        <span>FIG. 01 / P-204</span>
      </div>
    </section>
  );
}

function Window() {
  return (
    <section className="ptw-window">
      <div className="ptw-window-copy">
        <div className="ptw-caption">
          <CalendarDays />
          Planned window
        </div>
        <strong>
          08:00 – 18:00 <small>IST</small>
        </strong>
        <span>30 Dec 2026</span>
      </div>
    </section>
  );
}

const [issuer, alternate, lead] = workers;
const people = [{ ...alternate, role: "Requester" }, issuer, lead];
const facts = [
  ["Permit type", "Daily Work Permit"],
  ["Department", "Maintenance"],
  ["Area", "Utilities"],
  ["Equipment", "P-204 · Feed pump"],
];

function Activity({ scenario }: { scenario: Scenario }) {
  const events = [
    ["07:12", "Request created", "Vikram Das"],
    ["07:26", "Returned for location details", "Maya Rao"],
    ["07:41", "Revision 2 submitted", "Vikram Das"],
  ];
  if (scenario === "suspended")
    events.push(
      ["07:55", "Permit issued", "Maya Rao"],
      ["08:03", "Work started", "Isha Shah"],
      ["15:30", "Work suspended", "Isha Shah"],
    );
  if (scenario === "outage")
    events.push(["14:30", "Last successful connection", "Status unverified"]);
  return (
    <ol className="ptw-log">
      {events.reverse().map(([time, title, actor]) => (
        <li key={time}>
          <time>{time} IST</time>
          <div>
            <strong>{title}</strong>
            <span>{actor}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Details({
  scenario,
  tab,
  onTab,
}: {
  scenario: Scenario;
  tab: string;
  onTab: (tab: string) => void;
}) {
  const [vertical, setVertical] = useState(false);
  useEffect(() => {
    const query = matchMedia("(width <= 22rem)");
    const sync = () => setVertical(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  return (
    <section className="ptw-details">
      <Tabs
        orientation={vertical ? "vertical" : "horizontal"}
        value={tab}
        onValueChange={(value) => onTab(String(value))}
      >
        <TabsList aria-label="Permit sections" variant="line">
          <TabsTrigger value="details">
            <FileText />
            Details
          </TabsTrigger>
          <TabsTrigger value="crew">
            <Users />
            Crew
          </TabsTrigger>
          <TabsTrigger value="history">
            <FileClock />
            History
          </TabsTrigger>
        </TabsList>
        <TabsContent value="details">
          <h2>Work scope</h2>
          <p>
            Inspect the coupling guard on feed pump P-204 for damage and loose fasteners. Record
            findings for the maintenance team.
          </p>
          <dl className="ptw-facts">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </TabsContent>
        <TabsContent value="crew">
          <h2>Assigned team</h2>
          {people.map((person) => (
            <Person key={person.role} {...person} />
          ))}
        </TabsContent>
        <TabsContent value="history">
          <h2>Decision history</h2>
          <Activity scenario={scenario} />
        </TabsContent>
      </Tabs>
    </section>
  );
}

function Progress({ scenario }: { scenario: Scenario }) {
  if (scenario !== "review") return null;
  return (
    <ol className="ptw-progress">
      <li>
        <Check />
        Submitted
      </li>
      <li aria-current="step">
        <span />
        Area review
      </li>
      <li>
        <span />
        Acceptance
      </li>
    </ol>
  );
}

function Review({ scenario, children }: { scenario: Scenario; children: ReactNode }) {
  const state = scenarios[scenario];
  return (
    <section className="ptw-review" data-state={scenario}>
      <div className="ptw-caption">
        <ShieldCheck />
        Next action
      </div>
      <h2>{state.heading}</h2>
      <p>{state.body}</p>
      {children}
      <Progress scenario={scenario} />
    </section>
  );
}

function ReviewSheet({
  scenario,
  note,
  save,
}: {
  scenario: Scenario;
  note: string;
  save: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(note);
  const [checked, check] = useState(false);
  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            setDraft(note);
            check(false);
          }
        }}
      >
        <SheetTrigger disabled={scenario === "outage"} render={<Button />}>
          {scenarios[scenario].action}
          <ArrowRight data-icon="inline-end" />
        </SheetTrigger>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{scenarios[scenario].action}</SheetTitle>
            <SheetDescription>Training · DWP-1024 · Rev 2</SheetDescription>
          </SheetHeader>
          <div className="studio-review-body">
            <strong>Inspect pump guard</strong>
            <p>North plant / Utilities / Pump bay 2</p>
            {scenario === "suspended" ? (
              <>
                <p>Work suspended at 15:30 IST. Hand-back is still pending.</p>
                <Person {...lead} />
                <SheetClose render={<Button variant="outline" />}>Close record</SheetClose>
              </>
            ) : (
              <>
                <p>This note stays in the preview. It cannot issue a permit.</p>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="training-note">Review note</FieldLabel>
                    <Textarea
                      id="training-note"
                      rows={4}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      aria-describedby="note-hint"
                      placeholder="What should the requester clarify?"
                    />
                    <FieldDescription id="note-hint">Use fictional details only.</FieldDescription>
                  </Field>
                  <Field orientation="horizontal">
                    <Checkbox id="training-revision" checked={checked} onCheckedChange={check} />
                    <FieldLabel htmlFor="training-revision">I checked revision 2.</FieldLabel>
                  </Field>
                  <Button
                    disabled={!checked || !draft.trim()}
                    onClick={() => {
                      save(draft.trim());
                      setOpen(false);
                    }}
                  >
                    Save preview note
                  </Button>
                </FieldGroup>
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>
      {note && scenario === "review" && (
        <p className="ptw-note" role="status">
          Preview note · {note}
        </p>
      )}
    </>
  );
}

export function useTrainingPermit() {
  const [scenario, setScenario] = useState<Scenario>("review");
  const [tab, setTab] = useState("details");
  const [note, setNote] = useState("");
  return { scenario, setScenario, tab, setTab, note, setNote };
}
export function Studio({
  permit,
  headingRef,
}: {
  headingRef: Ref<HTMLHeadingElement>;
  permit: ReturnType<typeof useTrainingPermit>;
}) {
  const { scenario, setScenario, tab, setTab, note, setNote } = permit;
  return (
    <div className="ptw-demo">
      <PermitHeader scenario={scenario} change={setScenario} />
      <main className="ptw-page">
        <PermitTitle scenario={scenario} headingRef={headingRef} />
        <Window />
        <Review scenario={scenario}>
          <ReviewSheet scenario={scenario} note={note} save={setNote} />
        </Review>
        <Details scenario={scenario} tab={tab} onTab={setTab} />
      </main>
    </div>
  );
}
