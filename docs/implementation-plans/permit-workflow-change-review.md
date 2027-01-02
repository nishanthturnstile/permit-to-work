# Permit workflow change review

30 December 2026. Historical review of the initial comments. The later clarifications on FLS and local onboarding, holiday evidence, 18:00 scheduling and Security intervention are recorded in the [current requirements](../core/requirements.md) and [implementation plan](../core/implementation-plan.md). Use those documents for delivery.

## What is already delivered

| Evidence | What it establishes |
| --- | --- |
| Standalone `development`, commit `196de93` | T001 installation, MFA, activation, recovery and company settings are committed. The roadmap records a synthetic AC-001 pass and a design-system foundation. T002 plant and account screens, and all permit business workflows, remain unchecked. The working tree also contains staged and unstaged web/design work. This review used the committed baseline and did not rerun tests or qualify the working tree. [Roadmap](../core/implementation-plan.md#1-installation-and-plant-setup) · [T001 evidence](t001-implementation-plan.md#t001-implementation-evidence--2026-12-29) |
| Flowlink `release/flowlink`, commit `e640ec8` | The separate release checkout has per-activity authorization and completion, new extension checklists and photos, separate Area Owner and Safety reviews for staged changes, crew-change review, and print/register changes. Its mapped extension request window is the last 30 minutes of the current authorization. Its staged initial approval path requires the approving Area Owner's photo. These are code facts for the release checkout. Live deployment and configuration were outside this review. |

Carry forward the useful behavior from Flowlink as acceptance scenarios: exact activity being extended, original versus revised finish, fresh checks on material changes, independent decisions, preserved approval and crew history, partial activity completion and accurate print/register output. The requested plant policy changes the extension window and removes the mandatory photo at the initial Area Owner step. Treat photo requirements for extensions and other stages separately. A standalone lifting authorization, Vehicle Entry Permit and PLIS adapter have no implementation in the inspected standalone commit.

## Proposed changes by area

| Area | Change to the requirements |
| --- | --- |
| **Lifting Permit** | Add a distinct permit type linked to the PTW where required. For vehicle-based work capture driving licence number and expiry, registration number, Pollution Under Control (PUC) certificate details and validity, insurance policy details and validity, and mandatory **Insurance Agency Name**. Capture vehicle and equipment checklist results. Record each applicable lifting machine, tool or tackle separately with an ID/tag, inspection or certificate reference, rating and status under the plant's approved procedure. Allow road-document exceptions only for explicitly classified equipment and cases approved by the plant. Security records the applicable alcohol and fitness checks. A qualified lifting reviewer handles lifting equipment and work-scope approval. [HSE lifting equipment and accessories](https://www.hse.gov.uk/work-equipment-machinery/loler-overview.htm) · [MoRTH transport document categories](https://mparivahan.parivahan.gov.in/docs/Advisory1-23-09-19.pdf#page=2) |
| **Vehicle Entry Permit** | Add Initiator creation, Safety review and approval, then Security verification and approval on ordinary days. Link applicable PTW and Lifting Permits by ID and show their current statuses to authorized users. Record Security's vehicle and document verification, and deny admission when a required check or prerequisite is missing, failed or elapsed. Allow extensions through the shared policy. Safety and Security can withdraw approval after approval, with a reason. Security can cancel within its Vehicle Entry scope, with a reason. Preserve approval, rejection, extension and cancellation history. |
| **Daily PTW** | For this client, ordinary-day Safety approval issues the permit after Area Owner review. The original requester closes the permit when work is complete and can attach one optional completion photo. [Client issuance and closure](daily-work-permit-closure.md) |
| **Employee and contractor** | Auto-fill employee name from PLIS using a scoped, stable employee ID. Preserve the recorded name and source on the permit revision. Add **Contractor Name** and **Number of People**. Pick the contractor from company master data for contractor-led work. Derive count from a complete roster or capture it separately according to the plant's roster rules. Add a contractor filter to authorized registers and exports. Model contractor firm, sponsor, contacts and dated plant/area assignments in the organizational structure. A firm can serve multiple areas without duplicating its identity. |
| **Security, audit and notifications** | Add separate scoped capabilities for verification, recording alcohol and fitness results, post-approval rejection and vehicle cancellation. Only Security can record or change the alcohol and fitness results. For routine permits and lists, show eligibility or verification status to authorized users. Give access to underlying document numbers and sensitive check details only where the plant policy calls for it. Send one logical final approval notification to the Initiator and configured Safety recipients using the on-prem outbox, with in-app delivery and optional customer mail. Each action records actor, role, time, revision, reason where required and resulting status. Enforce form requirements and role checks at the server. [OWASP authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) · [OWASP logging](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) |

For applicable driver documents, collect a document reference and validity dates and check coverage at the relevant authorization and extension steps. Allow incomplete drafts. Validate the Initiator's mandatory fields at submission. Require Security-only findings and stage-specific evidence before the corresponding verification or release, so the Initiator can submit without entering them. Keep failed screening details out of ordinary notifications, PDFs, lists and logs. Agree the method, authorized viewers and retention with the plant's Safety and privacy owners. Public transport-document sources support the record categories. They do not establish an API contract or the plant's gate rules.

## Rules that cross permit types

### Extension window

Use one shared, server-enforced rule across PTW, Lifting and Vehicle Entry. Recommend **15:00 inclusive to 18:00 exclusive in plant-local time** for new extension requests, with the existing permit still valid. Set the deadline for required decisions to the earlier of 18:00 and the current authorized finish, subject to plant confirmation that the window covers completion as well as submission. Check the permit type's required reviews, any crew acceptance, document and linked authorization coverage, and the system license before committing the revised end. A pending or refused extension leaves the current finish in effect. A lapsed, withdrawn or cancelled permit cannot be revived. Keep separate rules for how long an extension can run and which activities it covers. Test 14:59, 15:00, just before 18:00, 18:00, a current finish earlier than 18:00, and an extension crossing midnight or a license/link cutoff.

### Sunday and holiday approvals

Proposed interpretation of the final comment for Vehicle Entry, subject to the plant confirming order and scope. Use an explicit plant holiday calendar and the local date of intended entry or work. Re-evaluate the route when material changes or an extension add a restricted day.

```mermaid
flowchart LR
    I[Initiator submits] --> D{Plant calendar}
    D -->|Ordinary day| S[Safety approves]
    S --> G[Security verifies and approves entry]
    D -->|Sunday or holiday| H[Security verifies and uploads photo]
    H --> F[Safety gives final approval]
```

Only Security captures the required Sunday/holiday photo on this route. Safety still acts as a separate approver. Initial PTW Area Owner approval can proceed without a photo. If the plant wants Sunday/holiday routing for PTW or Lifting too, document how the area and specialist clearances are satisfied before changing those profiles.

### Linking and later rejection

Give each permit its own purpose, status, validity and approval history. Store scoped typed links and show the affected records in both directions. Require related records only where the permit category calls for them. For a lift using an arriving crane, allow gate verification based on the appropriate approved linked records. Require the vehicle clearance before starting vehicle-dependent work. The gate must never wait for the lift to start. For withdrawal or cancellation after approval, append a reasoned event and block further use immediately. If the vehicle is already admitted or work is active, hold affected linked work where that authorization is a prerequisite and keep outstanding custody or vehicle disposition visible for Security and operations. Keep original approvals intact. [HSE interacting permits and hand-back](https://www.hse.gov.uk/pubns/priced/hsg250.pdf#page=13)

## Where to put the changes in the core plan

Keep T001 complete on its existing evidence and reuse its identity, installation and license foundation. Retain the existing task IDs. Update existing requirements where the new behavior is shared, and add new linked requirements for Lifting Permit, Vehicle Entry, Security/calendar handling and notification delivery.

| Place in the plan | Proposed delivery and proof |
| --- | --- |
| **T002–T003 / REQ-003–004** | Set up contractor master data and area relationships, Security grants, site calendar and implemented profile rules. Prove a contractor can work across two authorized areas, a wrong-area guard is denied, and a calendar publication preserves the decisions on issued revisions. Get PLIS owner and interface details in parallel. |
| **T004–T007, T010, T013 and T015 / REQ-005–007, REQ-009–011** | Add PTW contractor, headcount and TBT details, Area Clearance cancellation denial, stage-specific optional Area Owner photo, shared extension cutoff and final approval event. Show a PTW reaches the correct next decision without a photo, and that an Area Clearance account cannot cancel via a direct request. |
| **Proposed T018 · PLIS name lookup** | Use the customer-authorized PLIS interface with an on-prem scoped adapter, stable IDs and recorded source time. Test automatic name fill, duplicates, unavailable/stale lookups, historic name preservation and contractor filtering. The core can use synthetic staff fixtures before the integration. |
| **Proposed T019 · Lifting Permit** | Capture mobile plant and lifting assets/tackles, applicable documents and checklist. Show submission rejects missing Insurance Agency Name where insurance is required and an expired required document blocks authorization. Prove Security-only alcohol and fitness recording and a separate qualified lifting decision. |
| **Proposed T020 · Vehicle Entry Permit** | Deliver the ordinary-day route and links, with Security verification, post-approval decisions and audit history. Test rejection after Safety approval while the gate decision is pending and after final approval. Test cancellation with a reason, linked scope denial and held dependent work. Reuse the extension rule. |
| **Proposed T021 · Sunday and holiday route** | Implement the confirmed order and scope. Test an ordinary day, Sunday, listed holiday and overnight crossing. Deny photo submission by another role, a missing photo and self-review by a dual-role account. Run the same decision rules for extensions where applicable. |
| **Proposed T022 · Approval notification and linked register** | Deliver committed final approval notices to Initiator and Safety, with recipient scope and deduplication across retries. Verify notifications survive restart, linked statuses remain accurate, and archive export carries history without exposing protected fields to unrelated roles. |
| **Proposed T023 · Flowlink change parity** | Where required for this customer, prove crew amendment, per-activity extension and partial completion on the standalone workflow with before/after history and accurate print. Apply the new time and evidence policy to the confirmed stages. |
| **T016 live commissioning gate** | Include the relevant new slices as prerequisites for the permit types actually enabled at the first plant. If all three permits are in the initial customer rollout, the live gate follows their integrated acceptance. Keep the basic synthetic demonstration available earlier. |

Update [product scope](../core/product-plan.md#product-boundaries) if Lifting and Vehicle Entry are part of the first live release. In [architecture](../core/architecture-and-tech-stack.md), add typed permit links, shared extension/calendar rules, PLIS adapter, and the authorization and notification contracts. In the [design system](../core/design-system.md), add Security's verification queue, linked statuses and post-approval outcomes. These changes do not require a separate backend or customer fork. Separately align the core stack summary with the committed Node pin (`26.15.1` in `.node-version` versus Node 24 in the architecture table).

## Plant decisions to confirm

1. **Holiday routing.** Does it apply to Vehicle Entry only or all three permit types? Is Security verification and photo first, with Safety as the final decision? Does PTW still require an Area Owner or locally delegated clearance on those days? Confirm the local date basis, including overnight work.
2. **Extension boundary.** Must the request alone arrive between 15:00 and 18:00, or must the approval and required acceptance finish in that window too? Confirm which approval roles must repeat and which stages still require photos or fresh checklists.
3. **Post-approval authority and links.** Can Safety/Security withdraw approval for Vehicle Entry only, or for PTW and Lifting too? Confirm vehicle classes that require links, plus who handles already-admitted vehicles and outstanding work when a required authorization is withdrawn.
4. **PLIS and Security verification.** Identify the PLIS owner, supported integration method, stable employee ID and outage policy. Confirm the plant's meaning of fitness (driver, vehicle, or both) and when road documents are applicable to lifting equipment. Confirm which Flowlink change features are required for the first live scope.
