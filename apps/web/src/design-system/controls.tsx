import { TextField } from "@/components/text-field";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";
import { useId, useState } from "react";
import { ChevronRight, Download, FileText, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Status } from "@/components/status";
import { workers } from "./workers";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldSet,
  FieldLegend,
  FieldDescription,
} from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
} from "@/components/ui/select";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Slider } from "@/components/ui/slider";
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Message } from "@/components/message";
import { CopyButton, Row, Section } from "./parts";
import { Swatches } from "./theme";

const variants = {
  default: "Primary",
  secondary: "Secondary",
  outline: "Outline",
  ghost: "Ghost",
  destructive: "Destructive",
} as const;
type Variant = keyof typeof variants;
function ButtonRow({ onChoose }: { onChoose: (variant: Variant) => void }) {
  return (
    <Row>
      <Button onClick={() => onChoose("default")}>
        <Plus data-icon="inline-start" />
        Primary
      </Button>
      <Button variant="secondary" onClick={() => onChoose("secondary")}>
        Secondary
      </Button>
      <Button variant="outline" onClick={() => onChoose("outline")}>
        <Download data-icon="inline-start" />
        Outline
      </Button>
      <Button variant="ghost" onClick={() => onChoose("ghost")}>
        Ghost
      </Button>
      <Button variant="destructive" onClick={() => onChoose("destructive")}>
        <Trash2 data-icon="inline-start" />
        Destructive
      </Button>
      <Button disabled>Disabled</Button>
    </Row>
  );
}

export function Buttons() {
  const [variant, setVariant] = useState<Variant>(() => variantFromUrl());
  const [size, setSize] = useState<"sm" | "default" | "lg">("default");
  const [state, setState] = useState("Ready");
  const [label, setLabel] = useState("Save changes");
  const [presses, setPresses] = useState(0);
  const snippet = `<Button type="button" variant="${variant}" size="${size}"${state === "Disabled" ? " disabled" : state === "Busy" ? ' pending busyLabel="Saving…"' : ""}>{${JSON.stringify(label || "Button")}}</Button>`;
  return (
    <>
      <Section title="Variants">
        <ButtonRow onChoose={setVariant} />
      </Section>
      <Section title="Button playground">
        <div className="grid gap-6 @2xl:grid-cols-2">
          <div className="flex min-h-44 flex-col items-center justify-center gap-3 rounded-lg bg-muted p-5">
            <Button
              variant={variant}
              size={size}
              disabled={state === "Disabled"}
              pending={state === "Busy"}
              busyLabel={state === "Busy" ? "Saving…" : undefined}
              onClick={() => setPresses((n) => n + 1)}
            >
              {label || "Button"}
            </Button>
            <span role="status" className="text-sm text-muted-foreground">
              Clicks · {presses}
            </span>
          </div>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="label">Label</FieldLabel>
              <Input id="label" value={label} onChange={(e) => setLabel(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="variant">Variant</FieldLabel>
              <NativeSelect
                id="variant"
                value={variant}
                onChange={(e) => setVariant(e.target.value as Variant)}
              >
                {Object.entries(variants).map(([key, text]) => (
                  <NativeSelectOption key={key} value={key}>
                    {text}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="size">Size</FieldLabel>
              <NativeSelect
                id="size"
                value={size}
                onChange={(e) => setSize(e.target.value as typeof size)}
              >
                {["sm", "default", "lg"].map((key) => (
                  <NativeSelectOption key={key}>{key}</NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="state">State</FieldLabel>
              <NativeSelect id="state" value={state} onChange={(e) => setState(e.target.value)}>
                {["Ready", "Busy", "Disabled"].map((key) => (
                  <NativeSelectOption key={key}>{key}</NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </FieldGroup>
        </div>
        <pre className="my-4 rounded-md bg-muted p-4 text-sm whitespace-pre-wrap wrap-anywhere">
          {snippet}
        </pre>
        <CopyButton key={snippet} label="Copy JSX" value={snippet} />
      </Section>
      <Section title="Busy and icon actions">
        <Row>
          <Button pending busyLabel="Saving…">
            Save changes
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Use primary variant"
            onClick={() => setVariant("default")}
          >
            <Plus />
          </Button>
          <Button variant="ghost" onClick={() => setVariant("outline")}>
            Try outline <ChevronRight data-icon="inline-end" />
          </Button>
        </Row>
      </Section>
    </>
  );
}

function variantFromUrl() {
  const variant = window.location.hash.split("/")[1];
  return variant && Object.hasOwn(variants, variant) ? (variant as Variant) : "default";
}

function BasicFields() {
  const id = useId();
  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor={id}>Area name</FieldLabel>
        <Input id={id} placeholder="Enter area name" />
      </Field>
      <Field>
        <FieldLabel htmlFor={id + "-plant"}>Plant</FieldLabel>
        <Select defaultValue="North plant">
          <SelectTrigger id={id + "-plant"}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {["North plant", "South plant", "West plant"].map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
    </FieldGroup>
  );
}

export function Fields() {
  const [code, setCode] = useState("");
  const invalid = !code.trim();
  return (
    <>
      <Section title="Input and select">
        <div className="max-w-lg">
          <BasicFields />
        </div>
      </Section>
      <Section title="Searchable combobox">
        <div className="max-w-lg">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="worker">Worker</FieldLabel>
              <Combobox items={workers.map((worker) => worker.name)}>
                <ComboboxInput id="worker" placeholder="Find a worker" showClear />
                <ComboboxContent>
                  <ComboboxEmpty>No matching workers</ComboboxEmpty>
                  <ComboboxList>
                    {(name: string) => (
                      <ComboboxItem key={name} value={name}>
                        {name}
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                </ComboboxContent>
              </Combobox>
            </Field>
          </FieldGroup>
        </div>
      </Section>
      <Section title="Validation and help">
        <div className="max-w-lg">
          <FieldGroup>
            <TextField
              label="Area code"
              value={code}
              error={invalid ? "Enter an area code." : undefined}
              description="Use the code on the site map."
              onChange={(e) => setCode(e.target.value)}
            />
            <TextField label="Permit number" readOnly value="DWP-023" />
            <TextField label="Issued by" disabled placeholder="Pending review" />
          </FieldGroup>
        </div>
      </Section>
      <Section title="Other field types">
        <div className="max-w-lg">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="scope">Work scope</FieldLabel>
              <Textarea id="scope" placeholder="Describe the work and exact location" />
            </Field>
            <Field>
              <FieldLabel htmlFor="date">Effective date</FieldLabel>
              <Input type="date" id="date" />
            </Field>
            <Field>
              <FieldLabel htmlFor="evidence">Evidence file</FieldLabel>
              <Input id="evidence" type="file" aria-describedby="local-only" />
              <FieldDescription id="local-only">
                Local preview only. No files are uploaded.
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="native">Shift</FieldLabel>
              <NativeSelect id="native">
                <NativeSelectOption>Day shift</NativeSelectOption>
                <NativeSelectOption>Night shift</NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="query">Search field</FieldLabel>
              <InputGroup>
                <InputGroupInput id="query" type="search" placeholder="Permit number" />
                <InputGroupAddon>
                  <Search />
                </InputGroupAddon>
              </InputGroup>
            </Field>
          </FieldGroup>
        </div>
      </Section>
    </>
  );
}

function Choices() {
  return (
    <FieldGroup>
      <FieldSet>
        <FieldLegend>Worker type</FieldLegend>
        <RadioGroup
          defaultValue="employee"
          aria-label="Worker type"
          className="flex flex-wrap gap-x-6"
        >
          <Field orientation="horizontal" className="min-h-10 w-fit">
            <RadioGroupItem id="employee" value="employee" />
            <FieldLabel htmlFor="employee">Employee</FieldLabel>
          </Field>
          <Field orientation="horizontal" className="min-h-10 w-fit">
            <RadioGroupItem id="contractor" value="contractor" />
            <FieldLabel htmlFor="contractor">Contractor</FieldLabel>
          </Field>
        </RadioGroup>
      </FieldSet>
      <Field orientation="horizontal" className="min-h-10">
        <Checkbox id="review" defaultChecked />
        <FieldLabel htmlFor="review">Requires review</FieldLabel>
      </Field>
      <Field orientation="horizontal" className="min-h-10">
        <Switch id="show" defaultChecked />
        <FieldLabel htmlFor="show">Show active areas only</FieldLabel>
      </Field>
    </FieldGroup>
  );
}

export function Selection() {
  const [notes, setNotes] = useState(false);
  return (
    <>
      <Section title="Radio group, checkbox and switch">
        <Choices />
      </Section>
      <Section title="Toggle and toggle group">
        <Row>
          <Toggle variant="outline" pressed={notes} onPressedChange={setNotes}>
            <FileText />
            Show notes
          </Toggle>
          <ToggleGroup variant="outline" aria-label="Shift filter" defaultValue={["day"]}>
            <ToggleGroupItem value="day">Day</ToggleGroupItem>
            <ToggleGroupItem value="night">Night</ToggleGroupItem>
          </ToggleGroup>
        </Row>
        {notes && (
          <p className="mt-3">
            Choose a shift to filter the roster. Select it again to clear the filter.
          </p>
        )}
      </Section>
      <Section title="Slider">
        <ProgressDemo />
      </Section>
    </>
  );
}

function ProgressDemo() {
  const [amount, setAmount] = useState(65);
  return (
    <div className="grid max-w-md gap-3">
      <Progress value={amount}>
        <ProgressLabel>Upload preview</ProgressLabel>
        <ProgressValue />
      </Progress>
      <Slider
        value={[amount]}
        getAriaLabel={() => "Upload preview percentage"}
        onValueChange={(v) => setAmount(Array.isArray(v) ? (v[0] ?? 0) : v)}
      />
    </div>
  );
}

function Badges() {
  return (
    <Row>
      <Status name="Draft" />
      <Status name="Confirmed" />
      <Status name="Unverified" />
      <Status name="Suspended" />
    </Row>
  );
}

function Alerts() {
  return (
    <div className="grid gap-3">
      <Message kind="info">Waiting for the Utilities area issuer.</Message>
      <Message kind="success">Company settings saved.</Message>
      <Message kind="warning">Plant server unreachable. Status unverified.</Message>
      <Message kind="error">Work window ended at 18:00 IST.</Message>
    </div>
  );
}

export function Feedback() {
  return (
    <>
      <Section title="Status badges">
        <Badges />
      </Section>
      <Section title="Inline alerts">
        <Alerts />
      </Section>
      <Section title="Progress">
        <ProgressDemo />
      </Section>
      <Section title="Loading states">
        <Row>
          <Spinner />
          Checking connection…
        </Row>
        <div className="mt-4 grid max-w-sm gap-3">
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-4 w-full" />
        </div>
      </Section>
    </>
  );
}

export function Overview() {
  return (
    <>
      <Section title="Color palette" link="colors">
        <Swatches />
      </Section>
      <Section title="Buttons" link="buttons">
        <ButtonRow
          onChoose={(variant) => {
            window.location.hash = "buttons/" + variant;
          }}
        />
      </Section>
      <div className="grid gap-10 @2xl:grid-cols-2">
        <Section title="Form fields" link="fields">
          <BasicFields />
        </Section>
        <Section title="Selection controls" link="selection">
          <Choices />
        </Section>
      </div>
      <Section title="Status badges" link="feedback">
        <Badges />
      </Section>
      <Section title="Alerts" link="feedback">
        <Alerts />
      </Section>
    </>
  );
}
