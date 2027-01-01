# Daily Work Permit draft

Daily Work Permit draft scope. The first slice opens, saves, reopens and reviews a Daily Work Permit draft from **My Requests**. The two permit types are **Daily Work Permit** and **Vehicle Entry Permit**. Lifting and rigging is an activity inside Daily Work Permit. Vehicle Entry has its own request flow in a later slice.

This plan revises the approach described in [T004 and T018–T020](../core/implementation-plan.md). It brings worksite photo upload into draft creation and replaces the fixed 18:00 default with a shift-boundary suggestion. The [requirements](../core/requirements.md) and [Foundry design system](../core/design-system.md) provide context for access, evidence and presentation. Approval in this slice is a preview. Submission, signatures, issuance and work authorization follow separately.

## Requester workflow

| Screen | Fields and behavior |
| --- | --- |
| **1. People and location** | Show the signed-in requester as read-only. Select the **Employee assigned to the work** from the local employee directory and an active **Contractor**, when applicable. Display the contractor name and use its reference as a second line only to distinguish duplicate names. Prefill the area when the requester has one eligible assignment. With multiple eligible areas, offer a picker with the plant next to each area. Display the selected plant, area, owner and mapped organization units. Select the unit where the work will happen and enter the bay, line or other exact spot. Add a **Worksite photo** using the device camera. |
| **2. Job and crew** | Enter **Work description** and **Tools and equipment** in separate fields. Include an **Affected asset** and **Risk assessment reference** when applicable to the job and plant procedure. Pick **Start date and time** and **Finish date and time**. Add **1–10 named workers** for a complete draft and derive the crew count. Each worker can optionally have an **Insurance company**, **Policy number** and **Valid until**. Keep these behind an **Add insurance details** action in each worker row. |
| **3. Activities and safety** | Select every activity that applies using labeled multi-select rows. Show **General work** as the summary if no activity is selected. Display required PPE and the Daily Work Permit checklist, followed by one checklist for each selected activity. Keep existing answers when an unrelated activity changes. |
| **4. Review draft** | Show location, photo, work, schedule, assigned employee, contractor, workers, PPE and checklist answers with an **Edit** action per section. Show missing items above the editable sections. Preview **Area Owner → Safety** in order, showing a name only when the available assignment supports that stage. End with **Save draft** and return to **My Requests**. |

The assigned employee is the person responsible for the work. The named workers are the crew on site. Include the assigned employee by name if they are part of the crew. Selecting an area supplies the organization path and mapped units. The requester supplies the physical location within a unit. The current area mapping stores an organization tree and contains no geographic map.

### Area access and approval preview

- Determine eligibility from the requester’s current dated area assignment with `permit.create`. A role on the employee profile, a department membership or a grant in another area does not qualify. Use the plant’s time zone to evaluate assignment dates.
- Verify the draft owner, area and unit relationship server-side. Associate the open editor with the verified employee and their current draft areas. With zero eligible areas, show **No areas assigned for permit creation**. A requester who loses an area grant sees the number of inaccessible drafts and can reopen them after access is restored. If a unit moves out of an area the requester can still edit, reopen the draft with the work details intact and require a current unit and fresh site evidence. A create-only requester can reopen a saved draft for reading and retry an identical creation request.
- Resolve the Area Owner from the area mapping and verify approval coverage from active scoped assignments. The Safety preview requires both **Cover Safety approval** and **Approve permit** in the area. Use the configured second approver if qualified, or the sole qualified Safety reviewer when no second approver is configured. Show **Assignment needed** if the preview cannot identify an independent reviewer. The approved procedure determines actual routing and any specialist signoff at submission.
- The Flowlink sample for Arun is **Foundry 1 / Pattern and Stores**, with **Meera Nair** as owner and **Pattern Shop** and **Store** as mapped units. The sample assignments do not list Safety coverage for that area. Use this case to verify the missing-coverage display. See the [Flowlink test data](../test-data/flowlink-setup.md).

### Schedule

- Offer **Today** and **Tomorrow** for both dates, relative to the selected plant’s clock. Show the actual dates and local time zone in the form and review. Keep finish strictly after start.
- Suggest the next half-hour boundary for start. For example, **15:40 → 16:00**, **15:55 → 16:00** and **16:10 → 16:30**. Allow manual edits.
- Suggest the first **06:00** or **18:00** boundary after the chosen start on the selected finish date. For example, a start at **16:00** suggests **18:00** on the same day. A start at **19:00** can suggest **06:00 tomorrow** when tomorrow is available. If neither boundary fits inside the two-day window, ask for a valid finish time. Preserve an explicitly chosen finish while editing and flag invalid combinations.
- Preserve the saved window after sign-in or midnight. If it has passed or now falls outside the available dates, flag it for updating in review and preserve the rest of the draft.

### Worksite photo

The requester captures one to three worksite photos using the camera. The browser compresses each image before upload, and the draft stores a private reference to the compressed image in SeaweedFS. Saving an incomplete draft remains available. Changing the area, unit or exact location stops the preview and clears the photos, safety answers and working height after confirmation. Reopening requires access to the draft and its area.

The requester supplies a photo to initiate the request. A future Safety stage needs its own photo evidence and approval, with Security able to supply the photo when the applicable procedure assigns that responsibility. Record the stage, actor and revision when these stages are implemented. Resolve the Sunday and holiday routing alongside the plant procedure. The draft slice does not route a request. See [REQ-015](../core/requirements.md#req-015).

## Activity catalog and safety configuration

Start with **Hot work**, **Work at height**, **Electrical work or isolation**, **Excavation or ground disturbance**, **Confined space entry**, and **Lifting and rigging**. Review two candidate additions with Flowlink Safety. **Mechanical or process isolation** covers work involving sources of stored energy beyond electrical work. **Line breaking or opening process equipment** covers disconnecting or opening equipment that contains or previously carried hazardous or pressurized material. Consider **Heavy equipment movement** and **Industrial radiography** only if the plant performs those activities and has a procedure for them. General or cold work can use the base form for the work the plant classifies that way. Published guidance identifies separate task categories and supporting certificates. The plant decides which activities it can combine under one Daily Work Permit and which need a connected procedure, clearance or signoff. [HSE permit-to-work guidance](https://www.hse.gov.uk/humanfactors/topics/ptw.htm) · [HSG250, permit and certificate categories](https://books.hse.gov.uk/gempdf/hsg250.pdf#page=30) · [HSE lifting operations guidance](https://www.hse.gov.uk/work-equipment-machinery/planning-organising-lifting-operations.htm)

- **Base PPE.** Show safety footwear, safety helmet and safety goggles or approved safety glasses preselected as required. A preselection identifies a requirement. Any acknowledgment of availability or use starts unanswered. For selected activities, show additional or more specific PPE from Flowlink’s approved list. Merge identical PPE entries and preserve which activities require them. Escalate incompatible rules for review instead of silently choosing one.
- **Base and activity checklists.** Always load the base checklist. For example, select **Hot work** and **Work at height** to add both sections. Keep answers tied to their question IDs. When an activity is removed, omit its questions from active completeness checks and review. Keep the shared and other activity answers. Reconfirm location-dependent answers if the worksite changes.
- **Critical question.** Start unanswered. Record **No** and **Not applicable** as blockers in the draft. Show the blocker in Safety and Review. **Yes** is required for completion. Allow the draft to be saved.
- **Other question.** Allow **Yes**, **No** and **Not applicable**. Require a reason for **No**. Support an optional remark for **Not applicable** and allow particular questions to require one later through configuration.
- **Configuration.** Serve the versioned JSON catalog from the draft API and check activity, PPE and answer IDs against it when saving. The catalog uses stable IDs and carries question text, critical flags and activity evidence rules. Preserve answers for questions that keep the same meaning and rules across versions. Replace sample answers on upgrade to the Turnstile Azure catalog. [Safety implementation plan and checklist inventory](daily-work-permit-safety-parity.md)

## Phone layout

Keep the current Foundry typography and controls. The bottom tabs get the user to **My Requests**. Opening a draft takes over the work surface with a back action, a compact area line and the current step. Use a single column on phones and a wider review surface on desktop. Use device selection controls, inline camera preview, and worker rows with expandable insurance details. Return to the saved section when resuming a draft and allow direct edits from review.

```text
‹ My Requests                      Draft
Daily Work Permit
Foundry 1 / Pattern and Stores
Step 3 of 4 · Activities and safety

Hot work                 Selected
Work at height           Add
More activities

PPE required             View list
Daily Work Permit checks      2 of 4
Hot work checks               0 of 3

[ Save draft ]             [ Review draft ]
```

Keep the forward action in one place and clear of the phone’s home indicator. Move it into regular page flow when the keyboard leaves too little room. Keep changes in the open editor until **Save draft**. After server confirmation, return to **My Requests**. Show a recoverable error when saving fails. Use the draft ID and revision to handle retries and concurrent edits. [Foundry phone layout](../core/design-system.md#phone-first-layout-and-installed-pwa) · [Apple layout and safe area guidance](https://developer.apple.com/design/human-interface-guidelines/layout)

## Implementation and acceptance

1. **Draft and lookups.** Reuse organization, assignment, employee and contractor data. Add draft storage and scoped create, update, list and reopen endpoints. Persist partial drafts, use an operation ID to make creation safe to retry, and use a draft revision to detect conflicting edits. List the owner’s drafts under **My Requests** with area, status and last saved time.
2. **Editor and evidence.** Add the four-step route, plant-local scheduling, worker rows and private worksite photo upload. Verify one-area prefill, multiple-area selection, cross-plant denial, changed access, in-area units, and save and reopen after signing out. Verify worker limits, camera cancellation, upload retry, unsupported images and permission to view the saved photo. Test both around midnight and with an explicit time override.
3. **Controls and review.** Connect the JSON catalog, completeness checks and approval preview. Verify zero activities show base requirements, multiple activities add their checks, critical **No** and **Not applicable** answers block completion, a noncritical **No** requires a remark, and incomplete drafts still save. Test missing Safety coverage and review-to-edit navigation. Review on installed iPhone and Android, narrow mobile widths, and desktop with keyboard navigation.
4. **After draft review.** Confirm approved PPE and checklists, specialist clearance handling, Safety coverage and assignment, and the Sunday and holiday photo path. Implement submission and enforce the confirmed requirements server-side. Add the separate Vehicle Entry Permit in its own slice.

## Confirmed decisions

Start with the six activities listed above. Suggest a half-hour start and the next 06:00 or 18:00 finish. Worksite photos use live camera capture only. The draft uses the Turnstile Azure checklist and PPE, including additional and **Other PPE**. Flowlink approves the effective checklist and controls before submission is enabled.
