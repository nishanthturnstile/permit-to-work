# Permit to Work high-level implementation plan

**Current client scope.** The Daily Work Permit preview covers submission, independent approval, issuance and requester closure. Later pilot controls and other permit types are separate rollout work.

Use the [requirements](requirements.md) for proposed behavior and acceptance, the [product plan](product-plan.md) for release gates, the [architecture](architecture-and-tech-stack.md) for technical choices and the [design system](design-system.md) for each screen. **T** is a build task, **SYS/REQ** is a requirement, and **AC** is a worked acceptance case.

## Sequence at a glance

```mermaid
flowchart LR
    A[Installation and plant setup] --> B[One complete permit]
    B --> C[Export and recovery]
    C --> D[Pilot work controls]
    D --> E[Lifting, gate entry and shared controls]
    E --> F[Commission and expand]
```

| Phase | Tasks | Needed for | Observable outcome |
| --- | --- | --- | --- |
| [1. Installation and plant setup](#1-installation-and-plant-setup) | T001–T003 | Development demonstration | Activate the installation and prepare one plant, area, authority roster and procedure. |
| [2. One complete permit](#2-one-complete-permit) | T004–T007 | Development demonstration | Take one request from a draft through independent issue and requester closure. |
| [3. Export and recovery](#3-export-and-recovery) | T008–T009 | Development demonstration | Export through expiry, renew offline and return a restored plant to service after reconciliation. |
| [4. Pilot work controls](#4-pilot-work-controls) | T010–T015 | First-plant qualification | Record evidence and handle stops, shift changes, extensions, overlaps and Safety review. |
| [5. Lifting, vehicle entry and shared controls](#5-lifting-vehicle-entry-and-shared-controls) | T018–T022 | Combined customer rollout | Authorize lifting and entry, route holiday evidence, stop work across permit types and notify after final approval. |
| [6. Commission and expand](#6-commission-and-expand) | T016–T017 | First live plant in T016, expansion in T017 | Commission the approved permit types and then onboard a second plant on the same release. |

Task IDs are stable. The newly added slices run before the existing commissioning gate for this rollout. Follow prerequisites in the order shown.

## How to execute one task

1. Use the task, its prerequisites and the [requirements and acceptance mapping](#requirement-mapping) as context. Confirm the user's intended workflow and scope before implementation, following [AGENTS.md](../../AGENTS.md). Carry earlier checks forward when a later task uses the same behavior.
2. Deliver the agreed user or operator outcome. Include the interface, authorized operation, persistence and recovery needed for that scope. Introduce the schema and adapters the task uses. Use synthetic fixtures.
3. Run the case and affected regression checks before ticking the task. Report task and requirement IDs, paths, checks, results, any evidence still needed and the next eligible task. Track software completion separately from authorization for live plant use.

## 1. Installation and plant setup

### T001

- [x] **T001 · IT activates and signs in.** Covers [SYS-001](requirements.md#sys-001), [REQ-001](requirements.md#req-001), and initial activation in [REQ-002](requirements.md#req-002). [AC-001 passed on the built synthetic installation](../implementation-plans/t001-implementation-plan.md#t001-implementation-evidence--2026-12-29).
  - **Detailed plan** — follow the [T001 implementation plan](../implementation-plans/t001-implementation-plan.md) for the bootstrap commands, tooling pins and acceptance evidence.
  - **Foundation** — create the pinned workspace, Fastify app, database and migration runner, generated web client, and the built, responsive PWA. Document startup and checks alongside the real screens.
  - **User path** — implement local bootstrap, restricted setup, administrator MFA and recovery, and import of the offline activation response. Use isolated test signing material. Finish at reopened company settings after restart. Run [AC-001](requirements.md#ac-001).
  - **Hand-off** — license-window checks arrive with T005 and T006. T008 covers renewal, custodian export and the integrated cutoff.

### T002

- [ ] **T002** · The provider Super Admin completes desktop onboarding and hands off to the client admin. Configure the organization hierarchy, local users and custom roles, plant areas and dated employee assignments. Add a contractor directory and stable employee and contractor lookups for T004. Follow the [company onboarding plan](../implementation-plans/t002-company-onboarding.md) and verify [AC-002](requirements.md#ac-002). After T001.
  - [x] **Design-system foundation** — the [shadcn/ui and Base UI migration](../implementation-plans/t002-design-system-foundation.md#implementation-evidence--2026-12-29) is complete for T001; AC-001 passed on the built stack. Reuse the shared controls on the T002 screens.
- [ ] **T003** · Plant lead publishes and schedules versions of the basic profile. Use the plant time zone from T002 and maintain the holiday calendar for routing in T020. Prove that both versions can be retrieved. Exercise the profile boundary with actual submissions in T004–T005. After T002. Verify [AC-003](requirements.md#ac-003).

## 2. One complete permit

Carry one synthetic worksite and one basic profile through the phase. Introduce the worklist and register views as the actions they represent become usable.

- [ ] **T004** · Initiator saves and submits a Daily Work Permit using local employee name lookup, Contractor Name and Number of People. Add the 18:00 default on the selected finish date and explicit draft override within policy. Verify the profile and requested window used at submission. After T003. Verify [AC-004](requirements.md#ac-004).
- [ ] **T005** · The assigned reviewer returns or issues a request with a revision-bound signoff. An assigned approver with Reject permit permission can decline an unissued request with a recorded reason. Exercise T002 authority through the actual issue action and T003 profile behavior through correction and resubmission. After T004. Verify [AC-005](requirements.md#ac-005).
- [x] **T006** · Show Issued immediately after Safety approval for the client Daily Work Permit. Keep issued records visible after the work window ends while closure is outstanding. Verified [AC-006](requirements.md#ac-006) in the built synthetic installation.
- [x] **T007** · Let the original requester close the current issued revision with one optional completion photo. Preserve attribution and approval history in My Requests and Register. Verified [AC-007](requirements.md#ac-007) in the built synthetic installation.

## 3. Export and recovery

- [ ] **T008** · Give designated custodian and reconciliation roles the archive, restricted access and offline renewal journey. Add the Contractor Name filter to authorized registers and archive selection. Give plant leads an outstanding-work list for the cutoff. After T007. Verify [AC-008](requirements.md#ac-008).
- [ ] **T009** · IT backs up and restores a replacement installation. Give the designated lead the controls for a formal switch to paper, reconciliation and explicit reopening. Verify both restore and a valid-license outage. After T008. Verify [AC-009](requirements.md#ac-009).

Completion through T009 makes the application ready for the synthetic development demonstration. Extend recovery checks as new record types enter the installation.

## 4. Pilot work controls

- [ ] **T010** · Requester attaches private worksite evidence. Extend T008 export and T009 restore checks to files and their permit references. After T009. Verify [AC-010](requirements.md#ac-010).
- [ ] **T011** · Give scoped participants and authorized plant staff the roles for stop-work reporting, suspension and revalidation. Reuse the live license-window check. After T010. Verify [AC-011](requirements.md#ac-011).
- [ ] **T012** · Assign eligible incoming and outgoing custody and the responsible plant lead. Exercise shift acceptance of an open job. After T011. Verify [AC-012](requirements.md#ac-012).
- [ ] **T013** · Enforce the shared 15:00–18:00 plant-local extension window, existing validity cutoff and acceptance of the revised window. Start with Daily PTW and rerun the boundary checks when Lifting and Vehicle Entry land. Keep each extension's previous finish and required evidence. After T012. Verify [AC-013](requirements.md#ac-013).
- [ ] **T014** · Assign responsibility for entering relevant external work. Show overlapping work in the register and apply the plant's decision rules. After T013. Verify [AC-014](requirements.md#ac-014).
- [ ] **T015** · Use the scoped Safety grant in the Area Owner and Safety profile. Area Owner approval takes place without a mandatory photo, and Safety supplies the ordinary-day approval photo. Run both profiles through closure on the same build. After T014. Verify [AC-015](requirements.md#ac-015).

## 5. Lifting, vehicle entry and shared controls

- [ ] **T018** · Deliver the Lifting Permit with relevant PTW link, applicable road documents, mandatory Insurance Agency Name, vehicle and equipment checks, and identified lifting tools and tackles. Add Security-only alcohol and fitness verification and a qualified lifting decision. Exercise the common extension rule. After T015. Verify [AC-018](requirements.md#ac-018).
- [ ] **T019** · Deliver the [Vehicle Entry workflow](../implementation-plans/vehicle-entry-permit.md) with multiple linked DWPs, Security verification, one Safety approval and recorded gate admission. Complete applicable Lifting links, linked work-start clearance, common extensions and post-approval rejection for the combined rollout after T018. Verify [AC-019](requirements.md#ac-019).
- [ ] **T020** · Route Sunday and holiday submissions to Security for one photo before their approval stages. Reuse that photo for Area Owner and Safety on work permits, and carry it through Safety approval and gate admission for Vehicle Entry. Test holiday classification for an extension. After T019. Verify [AC-020](requirements.md#ac-020).
- [ ] **T021** · Add an immediate hold and formal evidence-backed Security rejection or cancellation across approved and active permits. Enforce plant scope and protect downstream work, admission and outstanding hand-back. After T020. Verify [AC-021](requirements.md#ac-021).
- [ ] **T022** · Notify the Initiator and scoped Safety team after final approval. Verify outbox retry, linked decision histories, restricted verification details and archive coverage. After T021. Verify [AC-022](requirements.md#ac-022).

## 6. Commission and expand

- [ ] **T016** · Qualify the on-prem installation with plant operations, EHS and IT. Deliver offline vendor signing and verification-key provisioning before customer activation. Record shadow evidence and live enablement separately. Include permit-type acceptance for every enabled profile, including linked work and gate checks. For the combined rollout, complete T018–T022 before this gate. After T022. Verify [AC-016](requirements.md#ac-016).
- [ ] **T017** · Onboard a second plant with different approved rules and demonstrate scoped use and recovery. After T016. Verify [AC-017](requirements.md#ac-017).

## Requirement mapping

| Requirement | Delivery and integration tasks |
| --- | --- |
| [SYS-001](requirements.md#sys-001), [REQ-001](requirements.md#req-001) | T001 |
| [REQ-002](requirements.md#req-002) | T001, T005–T006, T008–T009, T011, T013, T016, T018–T019 |
| [REQ-003](requirements.md#req-003) | T002, T004–T005, T007–T009, T011–T012, T014–T015, T017, T018–T021 |
| [REQ-004](requirements.md#req-004) | T003–T005, T015, T017, T020 |
| [REQ-005](requirements.md#req-005) | T004, T006 |
| [REQ-006](requirements.md#req-006) | T005–T006, T013, T015 |
| [REQ-007](requirements.md#req-007) | T007, T015, T021 |
| [REQ-008](requirements.md#req-008) | T008–T010, T016–T017, T022 |
| [REQ-009](requirements.md#req-009) | T010, T015, T018, T020–T021 |
| [REQ-010](requirements.md#req-010) | T011–T014, T018–T021 |
| [REQ-011](requirements.md#req-011) | T015, T020 |
| [REQ-012](requirements.md#req-012) | T016–T017 |
| [REQ-013](requirements.md#req-013) | T018, T020–T022 |
| [REQ-014](requirements.md#req-014) | T019–T022 |
| [REQ-015](requirements.md#req-015) | T003, T020 |
| [REQ-016](requirements.md#req-016) | T002, T018–T019, T021 |
| [REQ-017](requirements.md#req-017) | T005, T007, T013, T018–T022 |

## Next implementation slice

The [company onboarding plan](../implementation-plans/t002-company-onboarding.md#build-in-reviewable-slices) starts with the post-activation route, company details and saved progress. Use [AGENTS.md](../../AGENTS.md) when confirming the scope for implementation.
