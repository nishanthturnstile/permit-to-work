import type { ReadDailyPermit200 } from "@ptw/api-client";
import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import pdfMake from "pdfmake/build/pdfmake";
import fonts from "pdfmake/build/vfs_fonts";
import { dailySafety } from "./daily-safety";
import { interventionLabels } from "./permit-status";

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

export async function downloadPermitPdf(
  permit: Permit,
  status: string,
  labels: Record<Permit["status"], string>,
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
  const filename = `${permit.number}${permit.isCurrentRevision ? "" : "-earlier-submission"}.pdf`;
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
  await pdfMake.createPdf(definition).download(filename);
}
