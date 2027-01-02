# Vehicle Entry Permit implementation plan

This plan covers the first Flowlink Vehicle Entry slice under [REQ-014](../core/requirements.md#req-014) and [T019](../core/implementation-plan.md#5-lifting-vehicle-entry-and-shared-controls). One Vehicle Entry Permit can serve several Daily Work Permits (DWPs) at the same plant. The vehicle workflow begins with assigned Security verification at arrival, continues to one independent Safety officer with scope across the linked work, and ends with admission by any eligible Security officer covering the plant gate.

## 1. Request a vehicle from a Daily Work Permit

- Add an unchecked **External vehicle required** checkbox to **Job and crew**. Keep it when a draft is saved, reopened or returned. Include the answer in the review and submitted record. Treat existing DWPs as unchecked.
- Keep the Daily Work path **Initiator → Area Owner → Safety → Issued** and requester closure as it works today. A linked vehicle can be pending while the DWP goes through approval.
- Show a **Vehicle entry** section on a flagged DWP. Before a link exists, show **Vehicle permit needed**. Once linked, show the vehicle permit number, current vehicle state, and an **Open Vehicle Entry Permit** link. Keep the DWP's own status visible. For example, the detail can show **Issued** and **Vehicle awaiting Safety** at the same time.

## 2. Create the Vehicle Entry Permit and link the work

**New Permit** opens the type picker from My Work, My Requests and Register for authorized initiators. **Daily Work Permit** opens its usual editor. **Vehicle Entry Permit** opens the following form.

| Step | What the initiator does |
| --- | --- |
| **Link work permits** | Search and select one or more areas in the same plant. Open the Daily Work Permit picker to search eligible DWPs by number, job or area. Each row shows its checkbox, permit and status together. Use the Selected view to review the chosen records and see the count on the form. Pending DWPs are available for planning before work approval. |
| **Enter known vehicle details** | Enter the purpose and vehicle type or expected equipment. Select the existing contractor from the directory when the vehicle is coming through a contractor. Add known vehicle registration, driver details, and document references. Specific details that will be known only at arrival can be left for Security. |
| **Assign Security and submit** | Choose an eligible Security officer from the selected plant's active assignments. Show each person's name and coverage so the initiator can choose the appropriate officer when more than one qualifies. Review the linked jobs, derived window, contractor, and details still to collect at the gate. Save a partial draft or submit once the required basics are present. |

The proposed cardinality is one current Vehicle Entry Permit per DWP and one or more DWPs per Vehicle Entry Permit. Retain historical associations when a link is corrected. A draft can stage its selection. On submission, the server claims the links together and checks each DWP's access, plant, checkbox and current link. If another permit took a link while the draft was open, identify the conflicting DWP so the user can correct the selection. Scope visible links and linked permit details to the signed-in user.

### Derive the vehicle window

Show a read-only **Entry window**. Its start is the earliest start among all selected DWPs. Its end is the latest finish, even if those values come from different DWPs. Recalculate as selections change. Use the plant's time zone for display and compare the timestamps on the server.

| Selected work on the same plant date | Start | Finish |
| --- | --- | --- |
| DWP A | 08:30 | 11:00 |
| DWP B | 10:00 | 16:30 |
| DWP C | 13:00 | 15:00 |
| **Vehicle Entry Permit** | **08:30** | **16:30** |

Record the linked DWP revisions and derived times used at submission. If a linked schedule or revision changes during review, preserve the submitted window and block further approvals. Before Safety approval, reject the stale vehicle request with a reason and submit a new one with the revised work. Removing the earliest or latest DWP recalculates a draft's window.

## 3. Verify at arrival, approve, and record admission

| Stage | Actor and action | Result |
| --- | --- | --- |
| **1. Awaiting Security** | The assigned Security officer opens the permit from My Work when the vehicle arrives. Confirm the vehicle and driver, fill in any missing details and complete the arrival checklist. If the vehicle fails the gate checks, cancel the permit and record the reason. | **Security verified** routes to Safety. A cancellation ends the vehicle request, releases its work links for a replacement request and remains in decision history. |
| **2. Awaiting Safety** | The eligible Safety reviewer sees the linked jobs, arrival details, verified documents, and checklist results. They approve the Vehicle Entry Permit or record why it cannot proceed. | Approval moves it to **Ready for entry**. The decision is recorded separately from each DWP's Safety approval. |
| **3. Record admission** | Security sees both approvals and confirms entry at the gate. The system rechecks the current vehicle window, verified vehicle and driver, required checks and work authorization before committing admission. | The Vehicle Entry Permit shows **Admitted**, with officer and timestamp. Each linked DWP shows the admission status alongside its own work status and dates. |

The proposed first route uses the selected officer for Security verification and sends the admission task back to Security after Safety approves. Verification and admission can occur at the same gate visit. A pending DWP can be linked during planning. Before admission, the linked work in scope must be issued and its recorded schedule must still match the review. After admission, flag the vehicle as ready for each linked, issued DWP during that DWP's own work window.

### Post-approval intervention

Open the Vehicle Entry Permit after Safety approval and place it on hold. Safety needs active area intervention grants covering every linked work area. Security needs an active plant intervention grant in the plant's Default Area. The hold blocks entry and puts the dependent work on hold. Record rejection or cancellation with a reason and a current issue photo. Keep the verification, Safety approval, admission and intervention history together.

If the vehicle was admitted, the record keeps gate disposition outstanding. An authorized Security officer records the disposition before the system releases the linked work for a replacement request. If admission never occurred, rejection or cancellation releases those links immediately. Dependent work stays on hold until a replacement linked to the same issued work revision is admitted.

### Documents and checklist

Group arrival fields into **Vehicle**, **Driver**, **Documents**, and **Checks**. Show known details from the initiator and mark missing fields **Complete at gate**. At arrival Security confirms vehicle registration and driver identity and records applicable registration, driving licence, insurance, PUC and validity, with attachments where required by the checklist. Restrict document details and evidence to eligible roles. Show a concise verification outcome on standard list rows and details.

Use a clearly labeled synthetic starter checklist in the local preview. Group it into identity, documents, vehicle condition and an applicable lifting or rigging section. If a linked DWP specifies Lifting and rigging, include the capacity check. For the synthetic check, enter the planned load and documented equipment rating in kg. A rating at or below the planned load or an incomplete check blocks verification. The official plant checklist will define operational checks and applicability.

## 4. Keep both permits easy to find

| Screen | Display |
| --- | --- |
| **My Requests** | Show the Vehicle Entry draft or submission with its type, status, vehicle or expected vehicle, linked DWP count and derived window. |
| **My Work** | Give Security **Verify arriving vehicle** and **Record admission** tasks at the appropriate stages. Give Safety **Review Vehicle Entry** after Security verification. Keep completed decisions in Review history. |
| **Register** | Add a Permit type filter. Allow vehicle rows to be found by permit number or registration. Show the entry window, linked DWP count, current state, and recorded admission when available. Follow the existing register scope rules. |
| **Permit details** | Use the Action Inbox status, icon and color treatment. Vehicle details show separate named Security and Safety decisions and list each linked DWP as a link. The DWP detail links back to the vehicle permit. Keep the originating queue or permit available on Back. |

## 5. Build and verify the first slice

1. **Add the checkbox, picker and shared links.** Save Vehicle Entry drafts, show existing contractor lookup, display the selected DWPs and derive the vehicle window. Add scoped bidirectional detail links. Test one vehicle mapped to three DWPs, empty selection, duplicate and conflicting mappings, and schedule changes.
2. **Add the approval and admission tasks.** Add the Security selector, arrival fields, checklist and evidence access, Safety decision, and final gate action. Verify the sequence and enforce role scope and current revision on the server. Test an unknown driver completed at arrival, missing or failed checks, Safety declining, and retries after a lost response. Record evidence and decisions on the revision acted on.
3. **Verify the combined workflow in the local preview.** Test My Requests, My Work, Register, and links in both directions. Admit a vehicle for three issued DWPs and confirm all three show it. Check cross-plant and unauthorized access, stale schedules, admission before approval, and both early and expired entry windows. Confirm the existing Daily Work approval and closure flow with an unflagged request. Check the compact form on a Pixel 7-sized viewport and on desktop.

The Sunday and plant-holiday photo route is deferred to a later slice. Use the basic preview checklist until the official one is supplied. This slice ends at recorded admission; the separate Lifting Permit, vehicle exit and re-entry, extensions and post-approval interventions remain later roadmap work.

## Local preview access

Enable the synthetic starter checklist with `PTW_VEHICLE_ENTRIES_ENABLED=true` in the local preview. Grant **Verify and admit vehicles** through an active dated assignment in the plant's Default Area, which represents its gate scope. Review uses the current assignments for all linked areas. A single qualified person is routed automatically, with preference for a Safety officer already assigned to the linked work.
