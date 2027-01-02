import type { ReadDailyPermit200, ReadVehicleEntry200 } from "@ptw/api-client";
import type {
  Content,
  ContentStack,
  ContentText,
  TableCell,
  TDocumentDefinitions,
} from "pdfmake/interfaces";
import pdfMake from "pdfmake/build/pdfmake";
import fonts from "pdfmake/build/vfs_fonts";
import { dailySafety } from "./daily-safety";
import { interventionLabels, permitStatusLabels } from "./permit-status";
import { vehicleStatus } from "./vehicle-permit-summary";

pdfMake.addVirtualFileSystem(fonts);

type Permit = ReadDailyPermit200;
type Fact = [label: string, value: string];
const ink = "#142B30";
const accent = "#005F59";
const muted = "#425D63";

function facts(fields: Fact[]): Content {
  return {
    margin: [0, 0, 0, 6],
    layout: "lightHorizontalLines",
    table: {
      widths: [116, "*"],
      body: fields
        .filter(([, value]) => value.trim())
        .map(([label, value]) => [
          { text: label, color: muted, bold: true, margin: [0, 3, 4, 3] },
          { text: value, margin: [0, 3, 0, 3] },
        ]),
    },
  };
}

const heading = (text: string): Content => ({ text, style: "section", headlineLevel: 1 });
const subheading = (text: string): Content => ({ text, style: "subheading", headlineLevel: 1 });

function evidence(photos: string[], caption: string): Content[] {
  return photos.map((photo, index) => ({
    unbreakable: true,
    margin: [0, 4, 0, 8],
    stack: [
      { text: `${caption} ${index + 1}`, style: "caption" },
      { image: `data:image/jpeg;base64,${photo}`, fit: [511, 240] },
    ],
  }));
}

export async function deliverDailyPermitDocument(
  permit: Permit,
  status: string,
  labels: Record<Permit["status"], string>,
  preview: Window | null,
) {
  const { snapshot } = permit;
  const { content } = snapshot;
  const safety = dailySafety(snapshot.catalog, content);
  const local = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  });
  const plant = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: permit.zone,
  });
  const atPlant = (value: string) => plant.format(new Date(value));
  const alreadyIssued = permit.decisions.some(
    ({ stage, action }) => stage === "safety" && action === "approve",
  );
  const filename = `${permit.number}${permit.isCurrentRevision ? "" : "-revision-" + permit.revision}.pdf`;
  const checklists: Content[] = safety.groups.flatMap((group) => [
    subheading(group.label),
    ...group.rows.map(({ question, answer, issue }): Content => ({
      margin: [0, 0, 0, 6],
      stack: [
        {
          text: [
            { text: question.text + "  " },
            { text: answer?.value ?? "Unanswered", bold: true },
          ],
        },
        ...[
          answer?.remark,
          answer?.gas &&
            `Oxygen ${answer.gas.oxygenPct ?? "Missing"}% / LEL ${answer.gas.lelPct ?? "Missing"}% / ${answer.gas.toxicReading || "Toxic gas reading missing"}`,
          issue?.message,
        ]
          .filter((line): line is string => !!line?.trim())
          .map((text) => ({ text, style: "caption" })),
      ],
    })),
  ]);
  const definition: TDocumentDefinitions = {
    pageSize: "A4",
    pageMargins: [42, 48, 42, 42],
    info: { title: `${permit.number} - Daily Work Permit`, subject: status },
    defaultStyle: { fontSize: 10, color: ink, lineHeight: 1.15 },
    styles: {
      section: { fontSize: 14, bold: true, color: accent, margin: [0, 14, 0, 5] },
      subheading: { fontSize: 11, bold: true, margin: [0, 7, 0, 4] },
      caption: { fontSize: 9, color: muted, margin: [0, 0, 0, 3] },
    },
    header: {
      columns: [
        { text: "PERMIT TO WORK", bold: true, color: accent },
        { text: permit.number, alignment: "right", bold: true },
      ],
      fontSize: 9,
      margin: [42, 20, 42, 0],
    },
    footer: (page, pages) => ({
      columns: [
        { text: snapshot.plantName, color: muted },
        { text: `${page} / ${pages}`, alignment: "right" },
      ],
      fontSize: 9,
      margin: [42, 12, 42, 0],
    }),
    pageBreakBefore: (node, container) =>
      node.headlineLevel === 1 && !container.getFollowingNodesOnPage().length,
    content: [
      { text: "Daily Work Permit", fontSize: 23, bold: true, margin: [0, 0, 0, 4] },
      { text: snapshot.content.description, fontSize: 13, margin: [0, 0, 0, 7] },
      {
        text: status + (permit.isCurrentRevision ? "" : " / Earlier submission"),
        color: accent,
        bold: true,
        margin: [0, 0, 0, 7],
      },
      facts([
        ["Permit number", permit.number],
        ["Revision", String(permit.revision)],
      ]),
      heading(alreadyIssued ? "Approved work window" : "Requested work window"),
      facts([
        ["Starts", local.format(new Date(permit.start + "Z"))],
        ["Ends", local.format(new Date(permit.finish + "Z"))],
        ["Plant time zone", permit.zone],
        ["Submitted", atPlant(permit.submittedAt)],
      ]),
      heading("People and worksite"),
      facts([
        ["Requester", snapshot.requesterName],
        [
          "Assigned to",
          snapshot.employeeName + (content.adHocEmployeeName ? " (permit-only name)" : ""),
        ],
        ["Contractor", snapshot.contractorName],
        ["Plant", snapshot.plantName],
        ["Area", snapshot.areaName],
        ["Work unit", snapshot.unitName],
        ["Exact location", content.spot],
        ["Area Owner", snapshot.ownerName],
        ["Safety approver", snapshot.safetyName],
      ]),
      heading("Job and crew"),
      facts([
        [
          "Crew",
          content.workers
            .map((worker) =>
              [
                worker.name,
                worker.insurer,
                worker.policy,
                worker.expiry && `Expires ${worker.expiry}`,
              ]
                .filter(Boolean)
                .join(" / "),
            )
            .filter(Boolean)
            .join("\n") || "No crew recorded",
        ],
        ["Tools", content.tools],
      ]),
      heading("Safety and PPE"),
      facts([
        [
          "Activities",
          safety.groups
            .slice(1)
            .map((group) => group.label)
            .join(", ") || "General work",
        ],
        [
          "Working height",
          content.workingHeightM === undefined ? "" : `${content.workingHeightM} m`,
        ],
        ["Required PPE", safety.requiredPpe.map((ppe) => ppe.label).join(", ") || "None listed"],
        [
          "Additional PPE",
          [...safety.extras.map(({ label }) => label), content.otherPpe?.trim()]
            .filter(Boolean)
            .join(", "),
        ],
        ["Checks complete", `${safety.complete} of ${safety.total}`],
      ]),
      ...checklists,
      heading("Worksite evidence"),
      ...(content.photos?.length
        ? evidence(content.photos, "Worksite photo")
        : [{ text: "No worksite photos available.", style: "caption" }]),
      ...(permit.evidenceUnavailable
        ? [{ text: "Some evidence could not be retrieved for this export.", style: "caption" }]
        : []),
      heading("Approval history"),
      {
        text: `Submitted by ${snapshot.requesterName} on ${atPlant(permit.submittedAt)}`,
        style: "caption",
      },
      ...permit.decisions.flatMap((decision): Content[] => [
        subheading(
          `${decision.stage === "area_owner" ? "Area Owner" : "Safety"} / ${{ approve: "Approved", return: "Returned", reject: "Rejected" }[decision.action]}`,
        ),
        {
          text: `${decision.actorName} / ${decision.roleName} / ${atPlant(decision.decidedAt)}`,
          style: "caption",
        },
        { text: decision.statement },
        ...(decision.reason ? [{ text: `Reason: ${decision.reason}` }] : []),
        ...evidence(decision.photos, "Safety approval photo"),
      ]),
      ...permit.requesterHistory.flatMap((event): Content[] => [
        subheading(event.action === "recall" ? "Recalled by requester" : "Cancelled by requester"),
        { text: `${event.actorName} / ${atPlant(event.decidedAt)}`, style: "caption" },
        ...(event.reason ? [{ text: event.reason }] : []),
      ]),
      ...(permit.interventions.length
        ? [
            heading("Work intervention"),
            ...permit.interventions.flatMap((event) => [
              subheading(interventionLabels[event.action]),
              {
                text: `${event.actorName} / ${event.roleName} / ${atPlant(event.decidedAt)}`,
                style: "caption",
              },
              ...(event.reason ? [{ text: `Reason: ${event.reason}` }] : []),
              ...evidence(event.photos, "Issue photo"),
              ...(event.photoUnavailable
                ? [{ text: "The issue photo could not be retrieved.", style: "caption" }]
                : []),
            ]),
          ]
        : []),
      ...(permit.closure
        ? [
            heading("Closure"),
            facts([
              ["Closed by", permit.closure.actorName],
              ["Closed at", atPlant(permit.closure.closedAt)],
            ]),
            ...(permit.closure.photo ? evidence([permit.closure.photo], "Completion photo") : []),
            ...(permit.closure.photoUnavailable
              ? [{ text: "The completion photo could not be retrieved.", style: "caption" }]
              : []),
          ]
        : []),
      ...(permit.history.length > 1
        ? [
            heading("Other submissions"),
            ...permit.history
              .filter((entry) => entry.revision !== permit.revision)
              .map((entry) => ({
                text: `${atPlant(entry.submittedAt)} / ${labels[entry.status]}`,
                style: "caption",
              })),
          ]
        : []),
    ],
  };
  await outputDocument(definition, filename, preview);
}

async function outputDocument(
  definition: TDocumentDefinitions,
  filename: string,
  preview: Window | null,
) {
  if (!preview) {
    await pdfMake.createPdf(definition).download(filename);
    return;
  }
  const doc = preview.document;
  doc.title = definition.info?.title ?? "Permit";
  const stylesheet = doc.createElement("link");
  stylesheet.rel = "stylesheet";
  stylesheet.href = new URL("/permit-print.css", window.location.origin).href;
  const styled = new Promise<void>((resolve, reject) => {
    stylesheet.addEventListener("load", () => resolve(), { once: true });
    stylesheet.addEventListener(
      "error",
      () => reject(new Error("Could not load the print layout.")),
      { once: true },
    );
  });
  doc.head.append(stylesheet);
  const report = doc.createElement("main");

  function append(parent: HTMLElement, content: Content | TableCell) {
    if (Array.isArray(content)) {
      content.forEach((item) => append(parent, item));
    } else if (typeof content === "string" || typeof content === "number") {
      parent.append(String(content));
    } else if ("text" in content && content.text !== undefined) {
      const node = content as ContentText;
      const level = node.style === "section" ? "h2" : node.style === "subheading" ? "h3" : "p";
      const text = doc.createElement(
        parent.tagName === "P" ? "span" : node.fontSize === 23 ? "h1" : level,
      );
      if (typeof node.style === "string") text.className = node.style;
      if (node.bold) text.style.fontWeight = "bold";
      if (node.color) text.style.color = node.color;
      if (node.fontSize) text.style.fontSize = node.fontSize + "pt";
      if (Array.isArray(node.text)) node.text.forEach((part) => append(text, part));
      else text.textContent = String(node.text);
      parent.append(text);
    } else if ("table" in content && content.table) {
      const table = doc.createElement("table");
      for (const row of content.table.body) {
        const tr = table.insertRow();
        row.forEach((value, index) => {
          const cell = doc.createElement(index === 0 ? "th" : "td");
          if (index === 0) cell.scope = "row";
          append(cell, value);
          tr.append(cell);
        });
      }
      parent.append(table);
    } else if ("stack" in content && content.stack) {
      const node = content as ContentStack;
      const group = doc.createElement(node.unbreakable ? "figure" : "div");
      append(group, node.stack);
      parent.append(group);
    } else if ("image" in content && typeof content.image === "string") {
      const photo = doc.createElement("img");
      photo.src = content.image;
      photo.alt = "Permit evidence";
      parent.append(photo);
    }
  }

  if (definition.content) append(report, definition.content);
  doc.body.replaceChildren(report);
  await Promise.all([styled, ...[...doc.images].map((photo) => photo.decode().catch(() => {}))]);
  preview.focus();
  preview.print();
}

export async function deliverVehiclePermitDocument(
  permit: ReadVehicleEntry200,
  preview: Window | null,
) {
  const local = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: permit.zone || "UTC",
  });
  const time = (value: string) => local.format(new Date(value));
  let status = vehicleStatus(permit.status).label;
  if (permit.status === "ready" && permit.isCurrentSubmission) {
    if (permit.elapsed) status = "Entry window elapsed";
    else if (permit.linkedWorkChanged || permit.admission === "blocked")
      status = "Admission blocked";
    else if (permit.admission === "future") status = "Entry window has not started";
  }
  if (permit.gateDispositionPending) status += " / Gate disposition pending";
  const current = permit.history.find((entry) => entry.version === permit.submission);
  const decisions = {
    submit: "Submitted",
    save: "Draft saved",
    verify: "Security verified",
    approve: "Safety approved",
    admit: "Entry recorded",
    reject: "Rejected",
    hold: "Placed on hold",
    disposition: "Gate disposition recorded",
    cancel: "Cancelled",
    recall: "Recalled by requester",
    requester_cancel: "Cancelled by requester",
  } as const;
  await outputDocument(
    {
      pageSize: "A4",
      pageMargins: [42, 48, 42, 42],
      info: { title: `${permit.number} - Vehicle Entry Permit`, subject: status },
      defaultStyle: { fontSize: 10, color: ink, lineHeight: 1.15 },
      styles: {
        section: { fontSize: 14, bold: true, color: accent, margin: [0, 14, 0, 5] },
        subheading: { fontSize: 11, bold: true, margin: [0, 7, 0, 4] },
      },
      footer: (page, pages) => ({
        text: `${permit.number}  ·  ${page} / ${pages}`,
        alignment: "right",
        margin: [42, 12, 42, 0],
        color: muted,
      }),
      content: [
        { text: "Vehicle Entry Permit", fontSize: 23, bold: true, margin: [0, 0, 0, 6] },
        { text: permit.title, fontSize: 13, margin: [0, 0, 0, 7] },
        {
          text: status + (permit.isCurrentSubmission ? "" : " / Earlier submission"),
          bold: true,
          color: accent,
        },
        facts([
          ["Permit number", permit.number],
          ["Submission version", String(permit.submission)],
          ["Submitted", current ? time(current.submittedAt) : ""],
          ["Requester", permit.requesterName],
          ["Plant", permit.plant],
          ["Vehicle or equipment", permit.vehicleType],
          ["Vehicle registration", permit.registration],
          ["Contractor", permit.contractor],
          ["Security officer", permit.security],
          ["Safety approver", permit.safety],
        ]),
        ...(permit.window
          ? [
              heading("Entry window"),
              facts([
                ["Starts", time(permit.window.start)],
                ["Ends", time(permit.window.finish)],
                ["Plant time zone", permit.zone],
              ]),
            ]
          : []),
        ...(permit.works.length
          ? [
              heading("Linked Daily Work Permits"),
              ...permit.works.map((work) =>
                facts([
                  [
                    work.number,
                    `${work.description} / ${work.area} / Revision ${work.revision} / ${permitStatusLabels[work.status]}${work.changed ? " / Linked work changed" : ""}`,
                  ],
                ]),
              ),
            ]
          : []),
        heading("Permit history"),
        ...permit.decisions.flatMap((event): Content[] => [
          subheading(decisions[event.action]),
          { text: `${event.actorName} / ${time(event.at)}`, color: muted },
          ...((event.action === "recall" || event.action === "requester_cancel") && event.reason
            ? [{ text: event.reason }]
            : []),
        ]),
      ],
    },
    `${permit.number}${permit.isCurrentSubmission ? "" : "-submission-" + permit.submission}.pdf`,
    preview,
  );
}
