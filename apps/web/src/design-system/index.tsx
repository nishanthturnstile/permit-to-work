import { useState, useEffect, useRef } from "react";
import {
  LayoutGrid,
  Boxes,
  Palette,
  Type,
  Ruler,
  Shapes,
  MousePointerClick,
  TextCursorInput,
  ListChecks,
  MessageSquareText,
  Table2,
  PanelsTopLeft,
  Layers,
  ClipboardList,
  PanelLeft,
  Search,
  Activity,
} from "lucide-react";
import { ComponentIndex, matchesComponent } from "./component-index";
import { Wordmark } from "@/components/wordmark";
import { Button, buttonVariants } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Sheet, SheetTrigger, SheetContent, SheetTitle, SheetHeader } from "@/components/ui/sheet";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Overview, Buttons, Feedback, Fields, Selection } from "./controls";
import { Colors, Customize, ThemePreview } from "./theme";
import { Icons, Spacing, Typography, Motion } from "./foundations";
import { DataDisplay, Navigation, Overlays, Register } from "./patterns";
import { ActionInbox, MyWorkInbox } from "./action-inbox";

import { Studio, StudioBar, useTrainingPermit } from "./studio/studio";
import "./gallery.css";

const overview = {
  id: "overview",
  name: "Overview",
  icon: LayoutGrid,
  view: Overview,
  description: "Action Inbox components and patterns for Permit to Work.",
};
const groups = [
  {
    title: "",
    items: [
      overview,
      {
        id: "components",
        name: "Component index",
        icon: Boxes,
        view: ComponentIndex,
        description: "Expand a component to copy its imports or open its examples.",
      },
    ],
  },
  {
    title: "Foundations",
    items: [
      {
        id: "colors",
        name: "Colors",
        icon: Palette,
        view: Colors,
        description: "Select a swatch to copy its hex value. Token names match the app stylesheet.",
      },
      {
        id: "typography",
        name: "Typography",
        icon: Type,
        view: Typography,
        description: "Size, line height and weight at the default text scale.",
      },
      {
        id: "spacing",
        name: "Spacing & shape",
        icon: Ruler,
        view: Spacing,
        description: "Spacing steps and corner radii for forms, controls and work surfaces.",
      },
      {
        id: "icons",
        name: "Icons",
        icon: Shapes,
        view: Icons,
        description: "Shared line icons for actions, locations and status.",
      },
      {
        id: "motion",
        name: "Motion",
        icon: Activity,
        view: Motion,
        description:
          "Preview installation steps and interaction timings with your device’s motion settings.",
      },
    ],
  },
  {
    title: "Components",
    items: [
      {
        id: "buttons",
        name: "Buttons",
        icon: MousePointerClick,
        view: Buttons,
        description: "Select a variant, then change its label, size and state.",
      },
      {
        id: "fields",
        name: "Form fields",
        icon: TextCursorInput,
        view: Fields,
        description:
          "Input, label, select, combobox, textarea, native select, input group and field validation.",
      },
      {
        id: "selection",
        name: "Selection controls",
        icon: ListChecks,
        view: Selection,
        description: "Checkbox, radio group, switch, toggle group and slider.",
      },
      {
        id: "feedback",
        name: "Feedback",
        icon: MessageSquareText,
        view: Feedback,
        description: "Status badges, alert messages, progress, skeleton and spinner.",
      },
      {
        id: "data",
        name: "Data display",
        icon: Table2,
        view: DataDisplay,
        description: "Table, avatar, card, separator and empty state using training data.",
      },
      {
        id: "navigation",
        name: "Navigation",
        icon: PanelsTopLeft,
        view: Navigation,
        description:
          "Breadcrumb, tabs, pagination, accordion, collapsible and keyboard shortcuts (Kbd).",
      },
      {
        id: "overlays",
        name: "Overlays",
        icon: Layers,
        view: Overlays,
        description: "Dialog, alert dialog, sheet, dropdown menu, popover and tooltip.",
      },
    ],
  },
  {
    title: "Patterns",
    items: [
      {
        id: "action-inbox",
        name: "Action Inbox",
        icon: ListChecks,
        view: ActionInbox,
        description: "Permit rows, grouped requests and the selected record using fictional data.",
      },
      {
        id: "my-work-inbox",
        name: "My Work inbox",
        icon: ListChecks,
        view: MyWorkInbox,
        description: "Assigned reviews and a collapsible history of your decisions.",
      },
      {
        id: "register",
        name: "Permit register",
        icon: ClipboardList,
        view: Register,
        description: "Training data only. Select a work record to inspect its details.",
      },
    ],
  },
];
const pages = groups.flatMap((group) => group.items);
const studio = { ...overview, id: "studio", name: "Training permit" };
function readPage() {
  if (location.hash === "#studio") return studio;
  return pages.find((p) => p.id === location.hash.slice(1).split("/")[0]) ?? overview;
}

function Catalog({ current, onSelect }: { current: string; onSelect: () => void }) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const search = query.trim().toLowerCase().replaceAll("-", " ");
  const matches = groups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (page) =>
          (page.name + " " + page.description).toLowerCase().includes(search) ||
          matchesComponent(page.id, search),
      ),
    }))
    .filter((group) => group.items.length);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) &&
        input.current?.offsetWidth &&
        !document.querySelector('[role="dialog"]')
      ) {
        e.preventDefault();
        input.current.focus();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  function select() {
    setQuery("");
    onSelect();
  }
  return (
    <nav aria-label="Design system" className="flex flex-col gap-5">
      <InputGroup>
        <InputGroupInput
          type="search"
          aria-label="Search components"
          ref={input}
          placeholder="Search components"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            const first = matches[0]?.items[0];
            if (e.key === "Enter" && first) {
              location.hash = first.id;
              select();
            }
          }}
        />
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        {!query && (
          <InputGroupAddon align="inline-end">
            <Kbd>/</Kbd>
          </InputGroupAddon>
        )}
      </InputGroup>
      {matches.map(({ title, items }) => (
        <div key={title}>
          {title && (
            <h2 className="mb-1 px-3.5 text-sm font-semibold text-muted-foreground">{title}</h2>
          )}
          {items.map(({ id, name, icon: Icon }) => (
            <a
              key={id}
              className="index-link"
              aria-current={current === id ? "page" : undefined}
              href={"#" + id}
              onClick={select}
            >
              <Icon aria-hidden />
              {name}
            </a>
          ))}
        </div>
      ))}
      {!matches.length && <p role="status">No matching components.</p>}
    </nav>
  );
}

export function DesignSystem() {
  return (
    <ThemePreview>
      <TooltipProvider>
        <Gallery />
      </TooltipProvider>
    </ThemePreview>
  );
}
function Gallery() {
  const permit = useTrainingPermit();
  const [page, setPage] = useState(readPage);
  const previousPage = useRef(page);
  const [open, setOpen] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    function changed() {
      setPage(readPage());
      window.scrollTo(0, 0);
    }
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  useEffect(() => {
    if (page !== previousPage.current) title.current?.focus({ preventScroll: true });
    previousPage.current = page;
    document.title = (page === overview ? "Design system" : page.name) + " · Permit to Work";
  }, [page]);
  const Page = page.view;
  return (
    <>
      {page === studio ? (
        <>
          <StudioBar />
          <Studio permit={permit} headingRef={title} />
        </>
      ) : (
        <div className="min-h-(--safe-screen-height) bg-card lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
          <aside className="sticky top-(--safe-top) hidden h-(--safe-screen-height) overflow-y-auto border-r bg-background/60 px-4 pt-7 pb-8 lg:block">
            <div className="mb-7 px-3">
              <Wordmark />
            </div>
            <Catalog current={page.id} onSelect={() => title.current?.focus()} />
          </aside>
          <header className="flex items-center gap-3 border-b px-3 py-2 lg:hidden">
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger
                render={<Button variant="ghost" size="icon" aria-label="Browse design system" />}
              >
                <PanelLeft />
              </SheetTrigger>
              <SheetContent side="left">
                <SheetHeader>
                  <SheetTitle>Design system</SheetTitle>
                </SheetHeader>
                <div className="px-5 pb-6">
                  <Catalog current={page.id} onSelect={() => setOpen(false)} />
                </div>
              </SheetContent>
            </Sheet>
            <Wordmark />
          </header>
          <main className="@container mx-auto w-full min-w-0 max-w-[74rem] px-4 py-7 wrap-anywhere sm:px-8 sm:py-10 xl:px-14">
            <div className="mb-8 flex flex-wrap items-start justify-between gap-4 border-b pb-7">
              <div className="min-w-0 flex-1 basis-64">
                <h1
                  ref={title}
                  tabIndex={-1}
                  className="w-fit font-heading text-[length:var(--screen-title-size)] leading-[1.05] font-bold"
                >
                  {page === overview ? "Design system" : page.name}
                </h1>
                <p className="mt-1.5 text-muted-foreground">{page.description}</p>
              </div>
              <div className="flex flex-wrap gap-3">
                <a href="#studio" className={buttonVariants({ className: "gap-2" })}>
                  <ClipboardList data-icon="inline-start" />
                  Training permit
                </a>
                <Customize />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-8 divide-y [&>*:not(:last-child)]:pb-8">
              <Page />
            </div>
          </main>
        </div>
      )}
    </>
  );
}
