import { useState } from "react";
import { TextField } from "@/components/text-field";
import { ArrowRight } from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { CopyButton, Section } from "./parts";

// Derive import examples from the same modules used by the product and gallery.
const modules = import.meta.glob<Record<string, unknown>>("../components/ui/*.tsx", {
  eager: true,
});
const examples: Record<string, string[]> = {
  buttons: ["button"],
  fields: [
    "field",
    "label",
    "input",
    "input-group",
    "textarea",
    "native-select",
    "select",
    "combobox",
  ],
  selection: ["checkbox", "radio-group", "switch", "toggle", "toggle-group", "slider"],
  feedback: ["alert", "badge", "progress", "skeleton", "spinner"],
  data: ["avatar", "card", "empty", "separator", "table"],
  navigation: ["accordion", "breadcrumb", "collapsible", "kbd", "pagination", "tabs"],
  overlays: ["alert-dialog", "dialog", "dropdown-menu", "popover", "sheet", "tooltip"],
};
const entries = Object.entries(modules)
  .map(([path, exports]) => {
    const file = path.slice(path.lastIndexOf("/") + 1, -4);
    const names = Object.keys(exports)
      .filter((key) => /^[A-Z]/.test(key))
      .sort();
    const page = Object.keys(examples).find((key) => examples[key]?.includes(file));
    return { file, names, page };
  })
  .sort((a, b) => a.file.localeCompare(b.file));

export function matchesComponent(page: string, query: string) {
  const key = query.replaceAll(" ", "");
  return entries.some(
    (entry) => entry.page === page && entry.names.some((name) => name.toLowerCase().includes(key)),
  );
}

export function ComponentIndex() {
  const [filter, setFilter] = useState("");
  const key = filter.toLowerCase().replace(/[ -]/g, "");
  const filtered = entries.filter((entry) =>
    entry.names.some((name) => name.toLowerCase().includes(key)),
  );
  return (
    <Section title={entries.length + " shadcn/ui components"}>
      <div className="mb-4 max-w-md">
        <TextField
          label="Filter by export name"
          type="search"
          placeholder="e.g. DialogTrigger"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      {!filtered.length && <p role="status">No matching components.</p>}
      <Accordion>
        {filtered.map(({ file, names, page }) => {
          const statement = `import { ${names.join(", ")} } from "@/components/ui/${file}";`;
          return (
            <AccordionItem key={file}>
              <AccordionTrigger>{names[0]}</AccordionTrigger>
              <AccordionContent>
                <pre className="my-2 rounded-md bg-muted p-4 text-sm whitespace-pre-wrap wrap-anywhere">
                  {statement}
                </pre>
                <div className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <CopyButton value={statement} label="Copy import" />
                  {page && (
                    <a
                      href={"#" + page}
                      className="inline-flex items-center gap-2 font-semibold text-primary hover:underline"
                    >
                      View examples <ArrowRight className="size-4" aria-hidden />
                    </a>
                  )}
                </div>
              </AccordionContent>
            </AccordionItem>
          );
        })}
      </Accordion>
    </Section>
  );
}
