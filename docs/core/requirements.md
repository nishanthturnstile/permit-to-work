# Permit to Work requirements

## Scope and reading order

This document captures proposed user outcomes, business rules and acceptance for a standalone company installation. Use it as context when confirming the workflow and scope with the user, as described in [AGENTS.md](../../AGENTS.md). **REQ** and **SYS** identify requirements. **AC** identifies a worked acceptance case. The [implementation plan](implementation-plan.md) owns the **T** task labels, dependencies and progress. Use the [product plan](product-plan.md) for scope, [architecture](architecture-and-tech-stack.md) for technical decisions, and [design system](design-system.md) for interface behavior.

## System requirement

### SYS-001

**Start the application from a clean checkout.** An operator can start the documented built stack, migrate an empty database and reach it from the responsive PWA using the generated API client. Readiness detects a missing database or incompatible schema. An unactivated installation can still report healthy infrastructure and serve setup. Persist saved records across restart. Verify this foundation in [AC-001](#ac-001) alongside first access.

## User scenarios

Use a fictional plant with a Utilities area. Reuse the baseline across linked scenarios and use separate fixture copies for denials and time-boundary tests.

| Given | When | Then |
| --- | --- | --- |
| A requester has a valid Utilities posting and the plant has an approved basic profile. | The requester submits, Area Owner reviews, and Safety approves. | Safety issues the permit with its approved work window. The requester later closes it when the work is complete. See [Module 3](#module-3-daily-work-permit). |
| A replacement checklist becomes effective while one revision waits for review. | A different request is returned and corrected after the cutoff. | The unchanged submission keeps its profile. The corrected submission uses the new one and retains its decision history. See [Module 2](#module-2-plant-people-and-procedure). |
| There is an issued permit awaiting closure when license coverage ends. | A custodian exports and an administrator later imports a renewal with a gap. | The archive still shows the outstanding permit. Access to normal operations resumes only after the plant reconciles the outstanding work. See [Module 4](#module-4-records-and-continuity). |
| A requester submits a Daily Work Permit for Sunday from outside the plant. | Security captures one worksite photo on the current revision. | Area Owner reviews, then Safety may approve using the same photo. See [REQ-015](#req-015). |
| An admitted vehicle supports a lift on an approved job. | Security discovers an issue and cancels the Vehicle Entry Permit. | The permit no longer authorizes entry. Dependent lifting work is held and the vehicle's disposition remains visible. See [REQ-016](#req-016). |

## Module 1. Installation, identity and licensing

### REQ-001

**Commission access.** A local operator command registers the installation identity, company and one named initial administrator with license administration access. That administrator signs in and can import a license before operational access opens. After activation the administrator can save the company display name. Changing the display name preserves the company and installation IDs used to bind the license. Assign archive custody separately. Provide an audited local recovery path without internet or mail, and revoke affected sessions during recovery. Client installations default to email and password. The deployment operator can require MFA for all application access, including privileged actions and signing.

### REQ-002

**Enforce the term.** Accept a signed license for this installation and company. Start is inclusive and end is exclusive. Allow future renewal to stage. A rejected import preserves the installed term. Issue and any applicable extension or revalidation require the full proposed window to fit uninterrupted installed coverage. At expiry or when time is untrusted, operational reads and actions are locked, including existing sessions and queued commands. Authorized custodian export, renewal administration and essential recovery remain available. Renewal never revives elapsed work.

| Installation state | Allowed access, subject to the user's grant |
| --- | --- |
| Unactivated or future term only | Restricted sign-in, enrollment, license status, activation request and import. Custodian export if records already exist. |
| Covered and cleared for operation | Normal scoped work, records, export and license management. |
| Expired or clock untrusted | Restricted sign-in and recovery, license management and scoped custodian export. Operational records stay accessible only through export. |
| Covered again but reconciliation pending | The restricted actions above plus a designated reconciliation workspace and explicit reopening by an authorized plant lead. |

### Acceptance

#### AC-001

**First access.** Build the stack from a clean checkout, migrate an empty database and load the PWA. Bootstrap, sign in, export an activation request, import the matching signed response offline, then save the company display name. Restart with the same data and confirm the saved name and license. Test repeated bootstrap, wrong IDs, invalid signature and expired or future-only initial coverage. Check that a rejected import leaves valid coverage intact. Verify direct API access respects setup restrictions and the installation's MFA policy. Exercise the default password-only flow and the enabled MFA flow, including existing authenticator enrollments. Verify that enabling MFA blocks password-only sessions from protected operations. Audited offline recovery revokes old sessions. Database loss or an incompatible schema fails readiness without reporting a successful save.

## Module 2. Plant, people and procedure

### REQ-003

**Set up the company and worksite.** After license activation, the named provider Super Admin configures the client installation in a desktop workspace and hands administration to a named client admin. Define 2–10 organization levels, including the company root and one designated plant level. Map units below each plant to exactly one area. New units start in Default Area. Named areas draw units from their own plant's Default Area. See the [company onboarding plan](../implementation-plans/t002-company-onboarding.md) for the setup and handoff workflow.

A company administrator manually onboards and disables named local users and assigns scoped roles. Use the local person directory for employee search. Selecting a person by their stable ID fills the employee name and snapshots it when submitted. A name change updates future selections and preserves signed history. The launch assumption is about 50 users. FLS means the existing Flowlink Systems application and is contextual reference. Local provisioning and search operate independently of FLS and external identity providers. Apply the installation's MFA policy and the existing account recovery requirements.

Create company-defined roles from application permissions and grant permit authority through dated employee assignments to a plant area. Each area names an owner and may name a distinct second approver who acts after the owner. Preserve past grants for audit. Request, Area Clearance, Area Owner, issuance, alternate coverage, policy publication, archive custody, reconciliation, Safety and Security are separately granted capabilities. Permit procedures apply the appropriate role scope and independence at each decision.

**Company administrator.** After handoff, the client administrator maintains company details, organization structure, area mappings, roles, employee accounts, dated area assignments and the contractor directory. Disable employee accounts and mark contractors inactive to preserve historical references. Give the Company Admin read-only visibility of permit records across the company’s plants and summary monitoring for permit activity and incident counts. Apply existing field-level restrictions for sensitive operational details.

The Company Admin account is for setup and oversight. Permit actions such as creating, submitting, returning, approving, rejecting, issuing and closing a permit require an operational account with the applicable dated area assignment. Enforce this at each operational write endpoint when the workflow is introduced. Keep the existing requirement for separate approval stages and independent reviewers.

T002 adds the company contractor directory and stable lookup. Contractor sponsorship, dated work access and evidence belong to the permit workflows that use them.

### REQ-004

**Publish a procedure.** Publish one effective profile per plant and permit-type selection. Configure implemented review steps, role slots, questions, required evidence and work windows. Preview area coverage. Maintain the plant's local time zone and holiday calendar. Submission or resubmission after a return uses the applicable profile and calendar decision, with a fresh revision and approvals. Preserve the prior submission and its decisions. A publication alone leaves an unchanged pending or issued revision pinned. A policy change requiring immediate effect follows the client’s plant procedure.

### Acceptance

#### AC-002

**Company onboarding and area authority.** Activate the installation and resume saved desktop setup after signing back in. Save a configurable hierarchy with two plants, create a custom role and named users, and move selected units from Default Area into a named area. Verify another plant's unit and an already-mapped unit cannot be added. Save an owner and optional distinct second approver and verify coverage uses dated employee assignments. Verify wrong-area, elapsed and revoked grants cannot qualify and a disabled account loses access. Save and reopen a contractor record and demonstrate employee and contractor lookup locally. Confirm the named client admin can take over and the provider's setup session loses access after handoff.

#### AC-003

**Procedure publication.** Preview eligible coverage, publish the first profile and schedule a new version. Block publication for an enabled area without independent coverage. Reopen both versions and verify their effective times.

## Module 3. Daily Work Permit

### REQ-005

**Prepare the work.** Capture scope, exact location, assigned employee, crew, proposed window and required controls. Include Contractor Name for contractor-led work and Number of People. In Flowlink's Daily Work Permit, start with one planned worker and require a name for every planned worker at submission, up to ten. Search employees in the local directory. Save incomplete drafts. Check the Initiator's mandatory fields before submission and check later-stage evidence when that actor acts.

**Default finish.** Selecting a finish date prefills **18:00 in the plant's local time**. The Initiator can explicitly choose a different finish in the draft within the permitted profile, including planned work after 18:00, or choose a supported permit type for a different shift. Reviewers approve the actual requested window. Reject submission or approval at or after the requested finish across permit types. On the standard shift, plan to submit, approve and finish work before 18:00. After issue, a later finish requires the extension in [REQ-010](#req-010) or a new authorization. Material amendments require recorded review and fresh signoffs.

### REQ-006

**Issue after Safety approval.** The Area Owner approves the current revision for Safety review. The independent Safety approver then issues the permit. Both decisions record the actor, role, statement, time and exact revision. Keep the designated employee, contractor when applicable, and roster in the approved record. For this client, the assigned personnel coordinate execution at the site and the software records issuance and closure.

**Reject before issue.** At a pending approval stage, the server must verify that the actor is the assigned approver for the permit's area and current stage, has the **Reject permit** permission through a valid assignment and is acting on the current unissued revision. Require a reason with non-whitespace text. Record the reason, actor, role, stage, time and revision with the final rejection. A returned request can be corrected and resubmitted. A rejected request ends and requires a new request for another decision.

**Recall or cancel before Area Owner approval.** The employee who submitted the current Daily Work Permit can recall or cancel it while it awaits Area Owner approval. Recall returns it to the requester for editing and resubmission under the same permit number. Resubmission creates a new revision and starts review again. Cancellation requires a reason and ends the request. The requester can also cancel a recalled request. Keep each submission and requester action in the permit history.

### REQ-007

**Close completed work.** Only the original requester can close the current issued revision. Require a verified operational session with current access to the permit area. Allow one optional completion photo. Record the actor, time and revision with the decision and move the permit to Closed. Closure is available after the approved work window ends. The work window itself stays part of the issued record and expiry alone leaves the permit awaiting closure.

| Action | Result |
| --- | --- |
| Return for correction | The requester can correct and resubmit for fresh approvals. |
| Final Safety approval | The permit is issued with the approved work window. |
| Work window ends | Register shows that the window elapsed and keeps the permit open for requester closure. |
| Requester confirms closure | The record and its history remain available under Closed and All issued. |

### Acceptance

#### AC-004

**Draft and submission.** Save and reopen a partial draft. Select a local employee and verify the name fills from the correct record. Set contractor and headcount as applicable. Select a finish date, see 18:00 prefilled, and verify an explicit later finish within policy survives editing and is visible on review. Complete required fields and submit to the right worklist. If the profile changed, prompt for newly required information.

#### AC-005

**Independent issue.** Return a revision with a reason, apply a newly effective profile on corrected resubmission and issue once. An unchanged pending revision keeps its pinned profile. Fail self-issue, a wrong-area or revoked signer, stale revisions, conflicting duplicate decisions, an approval at or after the requested finish and a window beyond the term.

**Pre-issuance rejection.** With separate permissions for approval, return and rejection, confirm that return allows resubmission and rejection ends the request. Deny rejection by an unassigned approver, a wrong-area or wrong-stage approver, a user with only approve or return permission, or when the permit is already issued or the reason is blank. Verify that the rejection reason and decision history survive reopening.

#### AC-006

**Issuance.** Verify that Safety approval immediately shows Issued in My Requests and scoped Registers. Check that the approval queue is cleared and that an elapsed issued record remains open for closure.

#### AC-007

**Requester closure.** Close one issued permit with a completion photo and another without one after its work window. Reopen the details and verify the actor, time, revision and optional evidence. Deny closure before issue and by other employees, reviewers, Company Admin, or a requester with revoked area access. Deny stale revisions. Retry a lost reply and confirm a single audit entry. Verify that a failed attachment leaves the permit issued and that closed records remain visible in history.

## Module 4. Records and continuity

### REQ-008

**Export and restore.** Provide a scoped register with a Contractor Name filter. Offer Download PDF and Print for authorized submitted permit revisions, with the permit number, revision and status on both outputs. The custodian gets a portable archive with CSV register, PDFs of named attestations, versioned JSON with audit, profile and scoped grant history, retained evidence, an inventory with checksums and omissions, and an outstanding-custody list. Include authorized links, extension and intervention outcomes. Apply field-level access to driver documents and sensitive checks in lists, print and exports. Qualify any separate signature mechanism the plant requires before enabling affected work. Audit export access and apply the plant's approved retention and holds to records and evidence. Manage generated download artifacts on a separate, shorter lifetime.

After restore, a license gap or a formal switch to paper authority, keep affected operations restricted until the designated reconciler accounts for outstanding work and an authorized plant lead explicitly reopens the plant. A designated plant lead records the switch and verifies digital issuance is disabled through the site contingency before paper issuance starts. When the server is unreachable, record the switch in the fallback register and keep operational access blocked when bringing the server back. Preserve original paper authority and event times as evidence, plus who entered and verified them. A single disconnected phone uses the plant's established authority and cannot switch the whole plant.

### Acceptance

#### AC-008

**Archive and license boundary.** Filter the authorized register by Contractor Name and open the resulting archive outside the app. Before cutoff, the plant lead can identify outstanding work for handover. At the exact cutoff, block operational requests, normal file access and pending operational jobs. Move the open PWA to restricted access on refresh and verify a cold offline launch shows no private records. Test advance contiguous and overlapping terms, a gapped renewal, stale sequence and clock recovery. A lapsed permit stays lapsed. After a gap, verify designated reconciliation and authorized reopening.

#### AC-009

**Restore and re-entry.** Restore on an isolated replacement VM, fence the prior primary, revoke restored sessions and hold old jobs for re-evaluation. Reopen the audit and outstanding-work view, check the current term, reconcile paper activity, then reopen the plant explicitly. Separately, simulate an outage and formal paper switch with a still-valid license and without a backup restore. Verify that digital issuance cannot overlap paper authority and remains blocked until the authorized reconciliation and reopening are recorded.

## Module 5. Pilot work controls

These pilot capabilities apply to separately approved rollout scope. The current client's Daily Work Permit follows the issuance and requester closure rules in Module 3.

### REQ-009

**Attach and retain evidence.** Accept approved private photos or references, bind them to the right permit revision and field verification step, and carry them into the audit and archive.

### REQ-010

**Manage interrupted or interacting work.** Give scoped participants a stop-work reporting action. A saved report puts a hold on work authority and alerts the responsible plant role. Authorized plant staff record suspension and decide on revalidation. The physical stop-work procedure applies immediately at the site, including when the server is unavailable. Apply the plant's prohibited-overlap rules and record decisions for warnings at issue, Start, extension and revalidation. Check current authority and custody at handover.

The outgoing custodian records outstanding work and controls. An eligible incoming custodian actively accepts them under the plant procedure. When the outgoing custodian is unavailable, keep work held until the designated plant lead records the approved substitute and confirmations.

**Extension after issue.** Apply one server-enforced request window across all permit types, **15:00 inclusive to 18:00 exclusive, plant-local time**. An eligible Initiator or performing lead proposes a later finish while the existing authorization is still valid. Complete required review, verification and any performing-lead acceptance before the earlier of 18:00 and the current authorized finish. Apply the permit profile, active license, applicable document and linked-authorization validity to the new finish. If an extension adds a Sunday or holiday, apply the applicable calendar and evidence rules. The revised finish may be later than 18:00 if approved within those limits. A pending, rejected or late extension leaves the original finish in effect. A lapsed, rejected or cancelled permit requires a new authorization.

### REQ-011

**Support independent Safety review.** In a basic profile, the qualified area issuer issues. In the Area Owner and Safety profile, the Area Owner reviews without a mandatory photo. On an ordinary day the independent Safety signer with issuance authority attaches their approval photo and issues the permit. The Initiator may attach optional supporting evidence. For the Sunday/holiday path, apply [REQ-015](#req-015). Reviewers must each be independent of the requester and assigned employee and distinct from each other. Use the signoff and requester closure rules in [REQ-006](#req-006) and [REQ-007](#req-007).

### Acceptance

#### AC-010

**Private evidence.** Capture or choose a photo, reopen it in the right scope and restore it from backup. An interrupted upload retries without duplicates. A file from another permit cannot satisfy the requirement.

#### AC-011

**Suspension and revalidation.** A participant reports a stop, the server holds authority and an eligible respondent sees it in their queue. An unauthorized user cannot suspend or clear the hold. Require current checks and fresh confirmations before resuming. Reject revalidation beyond installed license coverage. Verify that elapsed work requires replacement.

#### AC-012

**Shift handover.** Show open controls and capture outgoing and incoming custody across an overnight shift. Unavailable outgoing staff or interrupted acceptance leaves work on hold until plant-approved accountable coverage and confirmations are recorded. Recheck whether the current authorization covers continuation.

#### AC-013

**Extension cutoff.** Test request boundaries at 14:59, 15:00, just before 18:00 and 18:00. Exercise independent approval and required acceptance before the earlier of 18:00 and the current finish, then verify that work can remain authorized past 18:00 if the approved finish and other dependencies allow it. Reject a late decision, a lapsed permit and a finish beyond license or prerequisite coverage. Preserve prior decisions and the original finish for pending or declined changes.

#### AC-014

**Concurrent and external work.** Let a designated plant user create, update and resolve external-work references with source, areas, assets, window and outstanding controls. Surface overlap warnings and required decisions. Recheck after changes and prove competing attempts cannot both authorize prohibited work. A suspended permit with an open control remains visible.

#### AC-015

**Independent Safety route.** Run both profiles on the same build through issuance, applicable extensions or interventions for the pilot scope, and closure. On an ordinary day, let the Area Owner approve without a photo and require the independent Safety signer to attach theirs. Reject one person covering both review stages. Verify publication preserves pending decisions and an explicit hold prevents work when required.

## Module 6. Commissioning and expansion

### REQ-012

**Operate on premises.** Keep shadow operation in a separate training installation with visibly labeled screens, registers, PDFs and exports. A training record cannot be promoted into a live permit. Live commissioning records the approved plant, areas and permit types. Require operations and EHS approval, site-defined performance and recovery targets, and verified backup, disk and clock monitoring.

### Acceptance

#### AC-016

**Live commissioning.** Verify training records cannot authorize live work and live issuance is blocked outside the commissioned scope. Demonstrate offline vendor issuance and the customer's installation with the provisioned verification keys. In shadow mode, use actual Android and iPhone devices to drill cutoff, network loss and paper-to-digital reconciliation. For every permit type enabled at the plant, demonstrate its approvals, holiday evidence, extension, Security intervention and linked-work effects where applicable. Measure representative shift workload and rehearse offline upgrade, rollback and recovery. Before live enablement, record staffed local roles and independent approval coverage, contingency ownership, and separate operations and EHS approval.

#### AC-017

**Multi-plant isolation.** Publish a different profile or shift policy. Prove local register and file scope isolation and designated company-wide archive rights. Demonstrate peak workload and restoration on supported infrastructure.

## Module 7. Lifting and Vehicle Entry permits

### REQ-013

**Authorize lifting equipment and tackles.** A Lifting Permit records the job, applicable PTW link, lift plan or assessment reference, and the equipment and accessories separately. Record the ID or tag, applicable rating and inspection or certificate reference for each machine, lifting tool or tackle. Require the applicable vehicle and equipment safety checklist and a qualified lifting review under the approved profile.

For vehicle-based lifting, capture driving licence details and expiry, vehicle registration, Pollution Under Control (PUC) certificate details and validity, and insurance policy details and validity. **Insurance Agency Name** is mandatory where insurance is required. Only the approved plant policy determines when road documents are inapplicable. Verify document coverage at the required decision and extension. Share Security verification results with the linked Vehicle Entry Permit when the verified subject, evidence and time window still match. Security owns alcohol and fitness checks as defined in [REQ-016](#req-016).

### REQ-014

**Authorize vehicle entry.** The Initiator submits the known vehicle and driver details, selects the contractor when applicable, and assigns a scoped Security officer. At arrival the assigned officer verifies the missing details, vehicle, documents and checklist. One independent Safety officer with approval authority over all linked work then approves the Vehicle Entry Permit. Any eligible Security officer covering the plant gate can record admission after checking the current entry window, verification and work authorizations. Keep verification, Safety approval and admission separate in the record.

The submitting employee can recall or cancel Vehicle Entry before Safety approval, including after Security verification. Recall releases the current work links for selection, preserves the submission and verification history, and reopens the request under the same permit number. A resubmission rechecks the linked work and starts Security verification again. Cancellation ends the request and requires a reason.

One Vehicle Entry Permit can link to multiple Daily Work Permits marked **External vehicle required** at the same plant. Each DWP can have one current vehicle permit. The entry window begins at the earliest linked work start and ends at the latest linked work finish. Recalculate draft windows when the selected work changes. Preserve reviewed windows and revision history. Give authorized users links in both directions and enforce field access for driver documents and verification. Each DWP follows its own approval process and work window. Show admission alongside its work status.

The combined rollout adds applicable Lifting Permit links, linked work-start clearance, extensions, and post-approval intervention under the shared controls. Deliver the Sunday and holiday photo path under [REQ-015](#req-015).

### Acceptance

#### AC-018

**Lifting Permit.** Create a linked lift for a road vehicle with valid documents, vehicle and equipment checklists and identified tools/tackles. Block missing Insurance Agency Name, an expired applicable document or a missing required equipment check. Verify only Security can record alcohol and fitness checks and a qualified lifting reviewer makes the lift decision. Exercise an approved non-road equipment case with an explicit applicability result.

#### AC-019

**Vehicle Entry Permit.** Link three DWPs and derive the earliest start and latest finish. Confirm the assigned Security officer verifies at arrival, one Safety officer approves, and another eligible Security officer can record admission. Block incomplete checks, stale or unauthorized links, premature admission and links across plants. Confirm bidirectional navigation, scoped Register results and named decisions. Exercise Lifting links, dependent work clearance, extension and post-approval rejection in the combined rollout.

## Module 8. Shared Security and approval operations

### REQ-015

**Route Sunday and holiday evidence.** Use the local scheduled work or entry window against the plant's Sunday and holiday calendar. On the holiday route, the Initiator can submit without a photo. Immediately place the submitted revision in Security's queue. A scoped Security verifier independent of the Initiator captures and uploads one current photo before the permit is released for review. The participant records the photo once, with the permit revision, actor, time and applicable location or vehicle.

For this plant's holiday PTW and lifting profiles with both approvals, route **Initiator → Security photo → Area Owner → Safety**. Both approvers see the same Security photo and can approve without adding their own. Require both review stages for the clarified holiday PTW workflow. For Vehicle Entry, include the early Security photo before the Safety decision and keep gate admission after that decision. The gate officer can use the recorded photo. Preserve historical photos. Require fresh evidence when a material change makes the prior photo or verification inapplicable.

### REQ-016

**Give Security a scoped intervention on every permit type.** Only Security records and verifies alcohol and fitness results. Use the plant's defined checks and disclose only the minimum outcome needed for the next decision. A missing or failed required check blocks the applicable admission or Start. Other roles cannot set those results or use their own attestations to replace them. Security verification is distinct from technical lifting review or a Safety approval.

Authorized Security can reject or cancel an approved or active PTW, Lifting, Vehicle Entry or custom permit in its plant scope, including Vehicle Entry pending the gate decision after Safety approval. Require a description of the reason and at least one photo of the issue for the formal decision. Provide an immediate stop or hold while evidence is collected, and use the plant stop-work procedure if the server is unavailable. A committed rejection or cancellation ends authority immediately. Block Start, further entry and pending dependent extensions, and hold linked work that requires this permit. Keep original approvals, the evidence and the decision history. An admitted vehicle or started job still needs its recorded disposition or verified hand-back.

For Flowlink's issued Daily Work Permits, grant Safety intervention within an assigned area and Security intervention across a plant through its Default Area. An authorized officer first places work on hold, then records rejection or cancellation with a reason and a new issue photo. Keep linked Vehicle Entry records and their decisions visible. Prevent admission while a linked Daily Work Permit is on hold or has ended.

### REQ-017

**Notify and audit decisions.** After committed final permit approval, notify the Initiator and the scoped Safety team. Identify Vehicle Entry approval and actual gate admission as distinct events. Use in-app delivery with durable retry on the plant server and one logical notification per recipient and approval event. Record approvals, rejections, extensions and cancellations with actor, scope, role, server time, relevant revisions, decision and evidence; retain reasons where required. Apply current authorization to related permit links, histories, photos and queue or notification deep links.

### Acceptance

#### AC-020

**Holiday verification and review.** For Sunday and a configured holiday, submit without an Initiator photo, block review until Security attaches one, then let Area Owner and Safety reuse it without a second upload. For Vehicle Entry, keep the final gate decision distinct. Test an ordinary day, an overnight window or extension crossing a restricted date, a non-Security upload and materially stale evidence.

#### AC-021

**Security intervention.** Exercise rejection or cancellation after approval or activation across Daily PTW, Lifting, Vehicle Entry and a custom profile. Deny an Area Clearance-only or wrong-plant user and a formal decision missing its photo or description. Confirm the immediate hold while gathering evidence. Confirm committed intervention stops work or entry, blocks pending extensions, preserves signed history, and leaves dependent work or custody visibly outstanding as appropriate. Deny alcohol or fitness writes from every non-Security role.

#### AC-022

**Approval notifications and audit.** Deliver to the Initiator and scoped Safety after final approval. For Vehicle Entry, record Security admission as a distinct event following Safety approval. Verify retries and restarts produce no duplicate recipient/event notices. Check that approval, rejection, extension and cancellation history follows the correct linked records and omits restricted verification details for unrelated roles.

## Shared acceptance rules

- Verify a successful journey and a failure or boundary case. For saved work, reopen from the normal entry point, test a retry after a lost reply and check access from an unauthorized account. Test empty and previous database migrations when applicable, and phone, desktop and keyboard journeys for UI work.
- Scope work by the signed-in actor's live plant and area grants. Administration, work postings and approval authority are separate. Issuers must be independent of the requester and assigned employee. Review steps that require independence must be completed by distinct people. Check qualification and delegation when the person acts. A missing signer requires eligible coverage or the plant's approved contingency.
- Use authorized start and finish instants and show them in the plant's time zone. Work authority, plant custody and license access are separate facts. For this client, an elapsed issued permit remains visible until requester closure. Retain historical revisions, decisions and evidence. Every new attempt at authorization uses the appropriate current checks.
- If the plant server is unreachable, show the last confirmed state and direct staff to the approved contingency. Keep authoritative actions tied to a server acknowledgement. If a reply is lost, check the original operation before deliberately retrying. Recover the authoritative record before normal issue resumes.

## Evidence for live use

The [product release decisions](product-plan.md#release-decisions) govern live use. A synthetic run demonstrates software behavior. Separate evidence records actual phones, the plant's approved procedure, site readiness and the contingency drill.
