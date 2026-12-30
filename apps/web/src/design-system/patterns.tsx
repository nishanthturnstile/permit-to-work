import { useState } from "react";
import { ChevronDown, FileSearch, Info, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyMedia,
  EmptyDescription,
  EmptyContent,
} from "@/components/ui/empty";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
} from "@/components/ui/pagination";
import { Separator } from "@/components/ui/separator";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";
import { Kbd } from "@/components/ui/kbd";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverTitle,
  PopoverDescription,
} from "@/components/ui/popover";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Help } from "@/components/help";
import { Message } from "@/components/message";
import { Status } from "@/components/status";
import { RecordButton } from "@/components/record-button";
import { Section, Row } from "./parts";

import { workers } from "./workers";

export function DataDisplay() {
  const [empty, setEmpty] = useState(false);
  return (
    <>
      <Section title="Table and avatars">
        <div className="mb-4">
          <Button variant="outline" onClick={() => setEmpty(!empty)}>
            {empty ? "Show table" : "Show empty state"}
          </Button>
        </div>
        {empty ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileSearch />
              </EmptyMedia>
              <EmptyTitle>No workers match these filters</EmptyTitle>
              <EmptyDescription>Clear the filters to see everyone in Utilities.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => setEmpty(false)}>Clear filters</Button>
            </EmptyContent>
          </Empty>
        ) : (
          <Table aria-label="Training roster">
            <TableHeader>
              <TableRow>
                <TableHead>Worker</TableHead>
                <TableHead>Role</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {workers.map((w) => (
                <TableRow key={w.name}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Avatar aria-hidden>
                        <AvatarFallback>{w.initials}</AvatarFallback>
                      </Avatar>
                      {w.name}
                    </div>
                  </TableCell>
                  <TableCell>{w.role}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
      <Section title="Card and separator">
        <Card className="max-w-md">
          <CardHeader>
            <CardTitle>Inspect pump guard</CardTitle>
            <CardDescription>DWP-023 · Rev 2 · Training</CardDescription>
          </CardHeader>
          <CardContent>
            <p>Utilities / Pump bay 2</p>
            <Separator className="my-3" />
            <Status name="Suspended" />
          </CardContent>
          <CardFooter>
            <a href="#register" className="font-semibold text-primary hover:underline">
              Open training register
            </a>
          </CardFooter>
        </Card>
      </Section>
    </>
  );
}

export function Navigation() {
  const [page, setPage] = useState(1);
  return (
    <>
      <Section title="Breadcrumb">
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink href="#overview">Design system</BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>Navigation</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      </Section>
      <Section title="Tabs">
        <Tabs defaultValue="scope">
          <TabsList variant="line" aria-label="Permit details">
            <TabsTrigger value="scope">Scope</TabsTrigger>
            <TabsTrigger value="crew">Crew</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
          <TabsContent value="scope">Inspect the pump guard in Utilities.</TabsContent>
          <TabsContent value="crew">Performing lead · Isha Shah</TabsContent>
          <TabsContent value="history">Revision 2 returned for correction.</TabsContent>
        </Tabs>
      </Section>
      <Section title="Pagination">
        <div className="text-center" aria-live="polite">
          {workers[page - 1]?.name}
        </div>
        <Pagination className="mt-4">
          <PaginationContent>
            {[1, 2, 3].map((n) => (
              <PaginationItem key={n}>
                <PaginationLink
                  href={"#navigation/" + n}
                  onClick={(e) => {
                    e.preventDefault();
                    setPage(n);
                  }}
                  isActive={n === page}
                >
                  {n}
                </PaginationLink>
              </PaginationItem>
            ))}
          </PaginationContent>
        </Pagination>
      </Section>
      <Section title="Accordion and collapsible">
        <Accordion>
          <AccordionItem>
            <AccordionTrigger>Work location</AccordionTrigger>
            <AccordionContent>North plant / Utilities / Pump bay 2</AccordionContent>
          </AccordionItem>
          <AccordionItem>
            <AccordionTrigger>Work scope</AccordionTrigger>
            <AccordionContent>Inspect pump guard.</AccordionContent>
          </AccordionItem>
        </Accordion>
        <Help label="Keyboard shortcuts">
          Press <Kbd>/</Kbd> to search the sidebar. Press <Kbd>Esc</Kbd> to dismiss an overlay.
        </Help>
      </Section>
    </>
  );
}

export function Overlays() {
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState("");
  const [sort, setSort] = useState("Name");
  const [favorite, setFavorite] = useState(false);
  return (
    <>
      <Section title="Dialog and sheet">
        <Row>
          <Dialog>
            <DialogTrigger render={<Button variant="outline" />}>Open dialog</DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Work location</DialogTitle>
                <DialogDescription>North plant / Utilities / Pump bay 2</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose render={<Button />}>Done</DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Sheet>
            <SheetTrigger render={<Button variant="outline" />}>Open sheet</SheetTrigger>
            <SheetContent>
              <SheetHeader>
                <SheetTitle>Training roster</SheetTitle>
                <SheetDescription>North plant / Utilities</SheetDescription>
              </SheetHeader>
              <div className="px-6">
                {workers.map((w) => (
                  <p className="border-b py-3" key={w.name}>
                    {w.name} · {w.role}
                  </p>
                ))}
              </div>
            </SheetContent>
          </Sheet>
        </Row>
      </Section>
      <Section title="Alert dialog">
        <Row>
          <AlertDialog open={confirm} onOpenChange={setConfirm}>
            <AlertDialogTrigger render={<Button variant="destructive" />}>
              Discard example
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Discard this example?</AlertDialogTitle>
                <AlertDialogDescription>
                  This training action only changes the preview message.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  onClick={() => {
                    setResult("Example discarded.");
                    setConfirm(false);
                  }}
                >
                  Discard
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <span role="status">{result}</span>
        </Row>
      </Section>
      <Section title="Menu, popover and tooltip">
        <Row>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" />}>
              Sort by {sort.toLowerCase()} <ChevronDown data-icon="inline-end" />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuGroup>
                {["Name", "Role", "Area"].map((option) => (
                  <DropdownMenuItem key={option} onClick={() => setSort(option)}>
                    {option}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Popover>
            <PopoverTrigger render={<Button variant="outline" />}>
              <Info data-icon="inline-start" />
              Revision
            </PopoverTrigger>
            <PopoverContent>
              <PopoverTitle>Revision 2</PopoverTitle>
              <PopoverDescription>Work location updated to Pump bay 2.</PopoverDescription>
            </PopoverContent>
          </Popover>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Favorite"
                  aria-pressed={favorite}
                  onClick={() => setFavorite(!favorite)}
                />
              }
            >
              <Star fill={favorite ? "currentColor" : "none"} />
            </TooltipTrigger>
            <TooltipContent>
              {favorite ? "Remove from favorites" : "Add to favorites"}
            </TooltipContent>
          </Tooltip>
        </Row>
      </Section>
    </>
  );
}

const records = [
  {
    id: "DWP-023",
    rev: 2,
    location: "Pump bay 2",
    scope: "Inspect pump guard",
    status: "Suspended",
    next: "Performing lead",
    reason: "Work stopped at 15:30 IST. Hand-back pending.",
  },
  {
    id: "DWP-024",
    rev: 1,
    location: "Compressor bay",
    scope: "Replace intake filter",
    status: "Draft",
    next: "Requester",
    reason: "Complete the scope before submission.",
  },
  {
    id: "DWP-025",
    rev: 3,
    location: "Cooling tower",
    scope: "Inspect inlet valve",
    status: "Unverified",
    next: "Area issuer",
    reason: "Plant server unreachable. Check the connection.",
  },
] as const;

export function Register() {
  const [current, select] = useState<(typeof records)[number]>(records[0]);
  return (
    <Section title="North plant / Utilities">
      <div className="grid border-y @2xl:grid-cols-2">
        <div className="divide-y @2xl:border-r">
          {records.map((record) => (
            <RecordButton
              key={record.id}
              selected={record === current}
              onClick={() => select(record)}
            >
              <span className="text-sm tabular-nums">
                {record.id} · Rev {record.rev}
              </span>
              <span className="font-semibold">{record.scope}</span>
              <Status name={record.status} />
            </RecordButton>
          ))}
        </div>
        <div className="flex flex-col gap-4 p-5" aria-live="polite">
          <p className="text-sm tabular-nums">
            {current.id} · Rev {current.rev} · Training
          </p>
          <h3 className="text-xl font-semibold">{current.scope}</h3>
          <p>{current.location}</p>
          <Status name={current.status} />
          <Message
            kind={
              current.status === "Suspended"
                ? "error"
                : current.status === "Draft"
                  ? "info"
                  : "warning"
            }
          >
            {current.reason}
          </Message>
          <p>Next · {current.next}</p>
        </div>
      </div>
    </Section>
  );
}
