# Permit to Work requirements

## Scope and reading order

This document defines user outcomes, business rules and acceptance on a standalone company installation. **REQ** and **SYS** identify requirements. **AC** identifies a worked acceptance case. The [implementation plan](implementation-plan.md) owns the **T** task labels, dependencies and progress. Use the [product plan](product-plan.md) for scope, [architecture](architecture-and-tech-stack.md) for technical decisions, and [design system](design-system.md) for interface behavior.

## System requirement

### SYS-001

**Start the application from a clean checkout.** An operator can start the documented built stack, migrate an empty database and reach it from the responsive PWA using the generated API client. Readiness detects a missing database or incompatible schema. An unactivated installation can still report healthy infrastructure and serve setup. Persist saved records across restart. Verify this foundation in [AC-001](#ac-001) alongside first access.

## User scenarios

Use a fictional plant with a Utilities area. Reuse the baseline across linked scenarios and use separate fixture copies for denials and time-boundary tests.

| Given | When | Then |
| --- | --- | --- |
| A requester has a valid Utilities posting and the plant has an approved basic profile. | They submit a job and the independent issuer and crew lead complete their steps. | The queue shows the correct actor at each stage. The work is active only after Start and stays outstanding until verified hand-back. See [Module 3](#module-3-daily-work-permit). |
| A replacement checklist becomes effective while one revision waits for review. | A different request is returned and corrected after the cutoff. | The unchanged submission keeps its profile. The corrected submission uses the new one and retains its decision history. See [Module 2](#module-2-plant-people-and-procedure). |
| There is an outstanding hand-back when license coverage ends. | A custodian exports and an administrator later imports a renewal with a gap. | The archive still shows custody. Access to normal operations resumes only after the plant reconciles the outstanding work. See [Module 4](#module-4-records-and-continuity). |

## Module 1. Installation, identity and licensing

### REQ-001

**Commission access.** A local operator command registers the installation identity, company and one named initial administrator with license administration access. That administrator enrolls MFA and can import a license before operational access opens. After activation the administrator can save the company display name. Changing the display name preserves the company and installation IDs used to bind the license. Assign archive custody separately. Provide an audited local recovery path without internet or mail, and revoke affected sessions during recovery. Require MFA for privileged access and signing.

### REQ-002

**Enforce the term.** Accept a signed license for this installation and company. Start is inclusive and end is exclusive. Allow future renewal to stage. A rejected import preserves the installed term. Issue, start, extension and revalidation require the full proposed window to fit uninterrupted installed coverage. At expiry or when time is untrusted, operational reads and actions are locked, including existing sessions and queued commands. Authorized custodian export, renewal administration and essential recovery remain available. Renewal never revives elapsed work.

| Installation state | Allowed access, subject to the user's grant |
| --- | --- |
| Unactivated or future term only | Restricted sign-in, enrollment, license status, activation request and import. Custodian export if records already exist. |
| Covered and cleared for operation | Normal scoped work, records, export and license management. |
| Expired or clock untrusted | Restricted sign-in and recovery, license management and scoped custodian export. Operational records stay accessible only through export. |
| Covered again but reconciliation pending | The restricted actions above plus a designated reconciliation workspace and explicit reopening by an authorized plant lead. |

### Acceptance

#### AC-001

**First access.** Build the stack from a clean checkout, migrate an empty database and load the PWA. Bootstrap, sign in and complete mandatory MFA, export an activation request, import the matching signed response offline, then save the company display name. Restart with the same data and confirm the saved name and license. Test repeated bootstrap, wrong IDs, invalid signature and expired or future-only initial coverage. Check that a rejected import leaves valid coverage intact. Verify direct API access respects restricted setup and MFA even when called outside the PWA. Audited offline recovery revokes old sessions. Database loss or an incompatible schema fails readiness without reporting a successful save.

## Module 2. Plant, people and procedure

### REQ-003

**Commission a worksite.** Configure plants, areas and exact work locations independently of departments and employers. Assign employees and sponsored contractors to a work area with effective dates. Grant named issuers and alternates separate authority within the plant, area and permit-type scope. Preserve past grants for audit.

A company administrator can create and disable named users and assign the relevant grants. Request, performing lead, area issuer, alternate, policy publication, hand-back, archive custody, reconciliation and Safety decision are distinct capabilities. Allow multiple grants where policy permits. Enforce independence for each actual decision.

### REQ-004

**Publish a procedure.** Publish one effective profile per plant and permit-type selection. Configure implemented review steps, role slots, questions, required evidence and work windows. Preview area coverage. Submission or resubmission after a return uses the profile then in effect, with a fresh revision and approvals. Preserve the prior submission and its decisions. A publication alone leaves an unchanged pending or issued revision pinned. Apply an explicit hold or replacement when a policy change must affect it immediately.

### Acceptance

#### AC-002

**Area authority.** Save a worksite, worker posting, issuer and alternate for the built-in Daily Work Permit type. Reopen their assignments and preview who can issue for the area. Wrong-area and revoked grants no longer qualify in the preview.

#### AC-003

**Procedure publication.** Preview eligible coverage, publish the first profile and schedule a new version. Block publication for an enabled area without independent coverage. Reopen both versions and verify their effective times.

## Module 3. Daily Work Permit

### REQ-005

**Prepare the work.** Capture scope, exact location and affected asset if applicable, crew lead and crew, proposed time window, risk assessment reference and required controls. Save incomplete drafts and clearly distinguish them from submitted and authorized work. Material amendments require recorded review and fresh signoffs where required.

### REQ-006

**Issue and accept.** A qualified independent reviewer may return or issue the current revision according to the pinned profile. The performing lead accepts the issued conditions and explicitly starts work within its accepted window. The server checks conditions again at Start. Every signoff records the named actor, role, statement, time and exact revision. Distinguish issued and awaiting acceptance, scheduled, active, suspended and elapsed authority in worklists and history.

### REQ-007

**Return the worksite.** Crew records the outcome, required clearance references and outstanding conditions. Authorized plant staff verify the hand-back and accept custody. Required linked clearances remain visible until resolved. Cancel before activation only if no custody or clearance obligation is open. Route issued work with outstanding obligations through hand-back even if it never started.

| Action | Work authority and custody result |
| --- | --- |
| Return for correction | Reviewers can return a submitted revision before issue. Resubmission starts a new decision on the effective profile. |
| Issue, accept, start | Issue authorizes consideration for Start within the window. Acceptance is bound to the issued revision. Only a successful Start grants active authority. |
| Hold, suspend, elapse | Work authority is blocked. Preserve outstanding custody and clearances. Revalidate where the current window still permits it. After elapsed authority, use a linked replacement for new work. |
| Material change after issue | Place the affected work on hold and require linked replacement with fresh approvals and acceptance. Keep the earlier revision and custody obligations visible. |
| Hand back, reject, close | Stop work authority when hand-back is requested and record crew and clearance information. If the plant authority rejects it, retain outstanding conditions and identify the next responsible person. Closure records verified custody after required clearances are resolved. |

### Acceptance

#### AC-004

**Draft and submission.** Save and reopen a partial draft, complete the controls, submit and see it in the correct worklist. If the profile changed, prompt for the newly required information before submission.

#### AC-005

**Independent issue.** Return a revision with a reason, apply a newly effective profile on corrected resubmission and issue once. An unchanged pending revision keeps its pinned profile. Fail self-issue, a wrong-area or revoked signer, stale revisions, conflicting duplicate decisions and a window beyond the term.

#### AC-006

**Acceptance and Start.** Accept the issued revision and require an authorized Start within its work and license windows. Add a basic authorized hold and show its reason. For a material change after issue, hold the old permit and start a linked replacement with fresh review and acceptance. Existing custody stays outstanding on the old permit. A missing signature, hold, early start or elapsed window blocks activation. Keep a permit screen open across the work cutoff and check that it stops displaying active authority.

#### AC-007

**Hand-back and closure.** Crew records completion or incomplete work. Capture a required external clearance reference and its disposition. Reject a hand-back with unresolved conditions and verify that it stays outstanding without restoring authority to work. An authorized person verifies the external release and records how it was confirmed before closing. Cancel an unstarted permit with no outstanding obligations. An elapsed permit stays unresolved until hand-back is verified.

## Module 4. Records and continuity

### REQ-008

**Export and restore.** Provide a scoped register and issued PDF. The custodian gets a portable archive with CSV register, PDFs of named attestations, versioned JSON with audit, profile and scoped grant history, retained evidence, an inventory with checksums and omissions, and an outstanding-custody list. Qualify any separate signature mechanism the plant requires before enabling affected work. Audit export access and apply the plant's approved retention and holds to records and evidence. Manage generated download artifacts on a separate, shorter lifetime.

After restore, a license gap or a formal switch to paper authority, keep affected operations restricted until the designated reconciler accounts for outstanding work and an authorized plant lead explicitly reopens the plant. A designated plant lead records the switch and verifies digital issuance is disabled through the site contingency before paper issuance starts. When the server is unreachable, record the switch in the fallback register and keep operational access blocked when bringing the server back. Preserve original paper authority and event times as evidence, plus who entered and verified them. A single disconnected phone uses the plant's established authority and cannot switch the whole plant.

### Acceptance

#### AC-008

**Archive and license boundary.** Open the archive outside the app. Before cutoff, the plant lead can identify outstanding work for handover. At the exact cutoff, block operational requests, normal file access and pending operational jobs. Move the open PWA to restricted access on refresh and verify a cold offline launch shows no private records. Test advance contiguous and overlapping terms, a gapped renewal, stale sequence and clock recovery. A lapsed permit stays lapsed. After a gap, verify designated reconciliation and authorized reopening.

#### AC-009

**Restore and re-entry.** Restore on an isolated replacement VM, fence the prior primary, revoke restored sessions and hold old jobs for re-evaluation. Reopen the audit and outstanding-work view, check the current term, reconcile paper activity, then reopen the plant explicitly. Separately, simulate an outage and formal paper switch with a still-valid license and without a backup restore. Verify that digital issuance cannot overlap paper authority and remains blocked until the authorized reconciliation and reopening are recorded.

## Module 5. Pilot work controls

### REQ-009

**Attach and retain evidence.** Accept approved private photos or references, bind them to the right permit revision and field verification step, and carry them into the audit and archive.

### REQ-010

**Manage interrupted or interacting work.** Give scoped participants a stop-work reporting action. A saved report puts a hold on work authority and alerts the responsible plant role. Authorized plant staff record suspension and decide on revalidation. The physical stop-work procedure applies immediately at the site, including when the server is unavailable. Apply the plant's prohibited-overlap rules and record decisions for warnings at issue, Start, extension and revalidation. Check current authority and custody at handover.

The outgoing custodian records outstanding work and controls. An eligible incoming custodian actively accepts them under the plant procedure. When the outgoing custodian is unavailable, keep work held until the designated plant lead records the approved substitute and confirmations. Where the profile permits extension, the requester or performing lead can propose a new finish. Apply the profile's independent approval route and require the performing lead to accept the revised window before it takes effect. Finish these decisions within the existing authorization. A pending, rejected or late extension leaves the original window in effect.

### REQ-011

**Support independent Safety review.** In the basic profile, the qualified area issuer issues, then the performing lead accepts. In the second profile, the Area Owner reviews and a separate qualified Safety signer with issuance authority issues, then the performing lead accepts. The Area Owner and Safety signer must each be independent of the requester and performing lead and distinct from each other. Both profiles use the same Start and hand-back rules and the signoff record defined in [REQ-006](#req-006).

### Acceptance

#### AC-010

**Private evidence.** Capture or choose a photo, reopen it in the right scope and restore it from backup. An interrupted upload retries without duplicates. A file from another permit cannot satisfy the requirement.

#### AC-011

**Suspension and revalidation.** A participant reports a stop, the server holds authority and an eligible respondent sees it in their queue. An unauthorized user cannot suspend or clear the hold. Require current checks and fresh confirmations before resuming. Reject revalidation beyond installed license coverage. Verify that elapsed work requires replacement.

#### AC-012

**Shift handover.** Show open controls and capture outgoing and incoming custody across an overnight shift. Unavailable outgoing staff or interrupted acceptance leaves work on hold until plant-approved accountable coverage and confirmations are recorded. Recheck whether the current authorization covers continuation.

#### AC-013

**Extension cutoff.** Exercise an eligible request, independent approval and crew acceptance, and verify that the prior authorization is preserved in history. Show that a pending or declined extension cannot authorize work beyond the original finish. Reject completion at or after the existing cutoff or beyond installed license coverage.

#### AC-014

**Concurrent and external work.** Let a designated plant user create, update and resolve external-work references with source, areas, assets, window and outstanding controls. Surface overlap warnings and required decisions. Recheck after changes and prove competing attempts cannot both authorize prohibited work. A suspended permit with an open control remains visible.

#### AC-015

**Independent Safety route.** Run both profiles on the same build through acceptance, handover, permitted extension or revalidation, and closure. Issue on the Safety route requires an independently qualified Safety signer with issuance authority. Reject one person covering both review stages. Verify publication preserves pending decisions and an explicit hold prevents work when required.

## Module 6. Commissioning and expansion

### REQ-012

**Operate on premises.** Keep shadow operation in a separate training installation with visibly labeled screens, registers, PDFs and exports. A training record cannot be promoted into a live permit. Live commissioning records the approved plant, areas and permit types. Require operations and EHS approval, site-defined performance and recovery targets, and verified backup, disk and clock monitoring.

### Acceptance

#### AC-016

**Live commissioning.** Verify training records cannot authorize live work and live issuance is blocked outside the commissioned scope. Demonstrate offline vendor issuance and the customer's installation with the provisioned verification keys. In shadow mode, use actual Android and iPhone devices to drill cutoff, network loss and paper-to-digital reconciliation. Measure representative shift workload and rehearse offline upgrade, rollback and recovery. Before live enablement, record staffing and independent approval coverage, contingency ownership, and separate operations and EHS approval.

#### AC-017

**Multi-plant isolation.** Publish a different profile or shift policy. Prove local register and file scope isolation and designated company-wide archive rights. Demonstrate peak workload and restoration on supported infrastructure.

## Shared acceptance rules

- Verify a successful journey and a failure or boundary case. For saved work, reopen from the normal entry point, test a retry after a lost reply and check access from an unauthorized account. Test empty and previous database migrations when applicable, and phone, desktop and keyboard journeys for UI work.
- Scope work by the signed-in actor's live plant and area grants. Administration, work postings and approval authority are separate. Issuers must be independent of the requester and performing lead. Review steps that require independence must be completed by distinct people. Check qualification and delegation when the person acts. A missing signer requires eligible coverage or the plant's approved contingency.
- Use authorized start and finish instants and show them in the plant's time zone. Work authority, plant custody and license access are separate facts. Elapsed and suspended permits remain visible as outstanding until custody is resolved. Retain historical revisions, decisions and evidence. Every new attempt at authorization uses the appropriate current checks.
- If the plant server is unreachable, show the last confirmed state and direct staff to the approved contingency. Keep authoritative actions tied to a server acknowledgement. If a reply is lost, check the original operation before deliberately retrying. Recover the authoritative record before normal issue resumes.

## Evidence for live use

The [product release decisions](product-plan.md#release-decisions) govern live use. A synthetic run demonstrates software behavior. Separate evidence records actual phones, the plant's approved procedure, site readiness and the contingency drill.
