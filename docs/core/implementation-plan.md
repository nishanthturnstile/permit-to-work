# Permit to Work high-level implementation plan

**First command:** implement [T001](#t001) only. Include the workspace, API, PWA and persistence setup in the first usable journey. From a clean installation, an administrator can sign in, activate offline and reopen saved company settings after a restart.

Use the [requirements](requirements.md) for behavior and acceptance, the [product plan](product-plan.md) for release gates, the [architecture](architecture-and-tech-stack.md) for technical choices and the [design system](design-system.md) for each screen. **T** is a build task, **SYS/REQ** is a requirement, and **AC** is a worked acceptance case.

## Sequence at a glance

```mermaid
flowchart LR
    A[Installation and plant setup] --> B[One complete permit]
    B --> C[Export and recovery]
    C --> D[Pilot work controls]
    D --> E[Commission and expand]
```

| Phase | Tasks | Needed for | Observable outcome |
| --- | --- | --- | --- |
| [1. Installation and plant setup](#1-installation-and-plant-setup) | T001–T003 | Development demonstration | Activate the installation and prepare one plant, area, authority roster and procedure. |
| [2. One complete permit](#2-one-complete-permit) | T004–T007 | Development demonstration | Take one request from a draft through independent issue, Start and verified hand-back. |
| [3. Export and recovery](#3-export-and-recovery) | T008–T009 | Development demonstration | Export through expiry, renew offline and return a restored plant to service after reconciliation. |
| [4. Pilot work controls](#4-pilot-work-controls) | T010–T015 | First-plant qualification | Record evidence and handle stops, shift changes, extensions, overlaps and Safety review. |
| [5. Commission and expand](#5-commission-and-expand) | T016–T017 | First live plant in T016, expansion in T017 | Commission one plant and then onboard a second plant on the same release. |

## How to execute one task

1. Read the task, use the [mapping](#requirement-mapping) to find its requirements, and follow its prerequisite and linked acceptance case. Carry earlier checks forward when a later task uses the same behavior.
2. Deliver one complete user or operator outcome in the application, including its interface, authorized operation, persistence and recovery. Introduce the schema and adapters the task uses. Use synthetic fixtures.
3. Run the case and affected regression checks before ticking the task. Report task and requirement IDs, paths, checks, results, any evidence still needed and the next eligible task. Track software completion separately from authorization for live plant use.

## 1. Installation and plant setup

### T001

- [x] **T001 · IT activates and signs in.** Covers [SYS-001](requirements.md#sys-001), [REQ-001](requirements.md#req-001), and initial activation in [REQ-002](requirements.md#req-002). [AC-001 passed on the built synthetic installation](../implementation-plans/t001-implementation-plan.md#t001-implementation-evidence--2026-12-29).
  - **Detailed plan** — follow the [T001 implementation plan](../implementation-plans/t001-implementation-plan.md) for the bootstrap commands, tooling pins and acceptance evidence.
  - **Foundation** — create the pinned workspace, Fastify app, database and migration runner, generated web client, and the built, responsive PWA. Document startup and checks alongside the real screens.
  - **User path** — implement local bootstrap, restricted setup, administrator MFA and recovery, and import of the offline activation response. Use isolated test signing material. Finish at reopened company settings after restart. Run [AC-001](requirements.md#ac-001).
  - **Hand-off** — license-window checks arrive with T005 and T006. T008 covers renewal, custodian export and the integrated cutoff.

- [ ] **T002** · Admin maps a plant and area, creates and manages named accounts, appoints publisher, requester, performing lead, issuer and alternate, and checks effective coverage. After T001. Verify [AC-002](requirements.md#ac-002).
  - [x] **Design-system foundation** — the [shadcn/ui and Base UI migration](../implementation-plans/t002-design-system-foundation.md#implementation-evidence--2026-12-29) is complete for T001; AC-001 passed on the built stack. Reuse the shared controls on the T002 screens.
- [ ] **T003** · Plant lead publishes and schedules versions of the basic profile. Prove that both versions can be retrieved. Exercise the version boundary with actual submissions in T004–T005. After T002. Verify [AC-003](requirements.md#ac-003).

## 2. One complete permit

Carry one synthetic worksite and one basic profile through the phase. Introduce the worklist and register views as the actions they represent become usable.

- [ ] **T004** · Requester saves and submits a Daily Work Permit. Verify the profile used at first submission. After T003. Verify [AC-004](requirements.md#ac-004).
- [ ] **T005** · Area issuer returns or issues a request with a revision-bound signoff. Exercise T002 authority through the actual issue action and T003 profile behavior through correction and resubmission. After T004. Verify [AC-005](requirements.md#ac-005).
- [ ] **T006** · Performing lead accepts and explicitly starts work. Add the basic hold and linked replacement after a material change. After T005. Verify [AC-006](requirements.md#ac-006).
- [ ] **T007** · Add hand-back authority and complete worksite return, clearance references and authorized closure or cancellation. After T006. Verify [AC-007](requirements.md#ac-007).

## 3. Export and recovery

- [ ] **T008** · Give designated custodian and reconciliation roles the archive, restricted access and offline renewal journey. Give plant leads an outstanding-work list for the cutoff. After T007. Verify [AC-008](requirements.md#ac-008).
- [ ] **T009** · IT backs up and restores a replacement installation. Give the designated lead the controls for a formal switch to paper, reconciliation and explicit reopening. Verify both restore and a valid-license outage. After T008. Verify [AC-009](requirements.md#ac-009).

Completion through T009 makes the application ready for the synthetic development demonstration. Extend recovery checks as new record types enter the installation.

## 4. Pilot work controls

- [ ] **T010** · Requester attaches private worksite evidence. Extend T008 export and T009 restore checks to files and their permit references. After T009. Verify [AC-010](requirements.md#ac-010).
- [ ] **T011** · Give scoped participants and authorized plant staff the roles for stop-work reporting, suspension and revalidation. Reuse the live license-window check. After T010. Verify [AC-011](requirements.md#ac-011).
- [ ] **T012** · Assign eligible incoming and outgoing custody and the responsible plant lead. Exercise shift acceptance of an open job. After T011. Verify [AC-012](requirements.md#ac-012).
- [ ] **T013** · Request a time extension through the profile's review route and record acceptance of the revised window. After T012. Verify [AC-013](requirements.md#ac-013).
- [ ] **T014** · Assign responsibility for entering relevant external work. Show overlapping work in the register and apply the plant's decision rules. After T013. Verify [AC-014](requirements.md#ac-014).
- [ ] **T015** · Add the scoped Safety grant and second review profile, then run both profiles through closure on the same build. After T014. Verify [AC-015](requirements.md#ac-015).

## 5. Commission and expand

- [ ] **T016** · Qualify the on-prem installation with plant operations, EHS and IT. Deliver the offline vendor signing and verification-key provisioning process before customer activation. Record the shadow evidence and the decision to enable live issue as separate gates. After T015. Verify [AC-016](requirements.md#ac-016).
- [ ] **T017** · Onboard a second plant with different approved rules and demonstrate scoped use and recovery. After T016. Verify [AC-017](requirements.md#ac-017).

## Requirement mapping

| Requirement | Delivery and integration tasks |
| --- | --- |
| [SYS-001](requirements.md#sys-001), [REQ-001](requirements.md#req-001) | T001 |
| [REQ-002](requirements.md#req-002) | T001, T005–T006, T008–T009, T011, T013, T016 |
| [REQ-003](requirements.md#req-003) | T002, T005, T007–T009, T011–T012, T014–T015, T017 |
| [REQ-004](requirements.md#req-004) | T003–T005, T015, T017 |
| [REQ-005](requirements.md#req-005) | T004, T006 |
| [REQ-006](requirements.md#req-006) | T005–T006, T013, T015 |
| [REQ-007](requirements.md#req-007) | T007, T015 |
| [REQ-008](requirements.md#req-008) | T008–T010, T016–T017 |
| [REQ-009](requirements.md#req-009) | T010 |
| [REQ-010](requirements.md#req-010) | T011–T014 |
| [REQ-011](requirements.md#req-011) | T015 |
| [REQ-012](requirements.md#req-012) | T016–T017 |

## First implementation command

> Implement T001 only. Read the four companion documents and the T001 entry in this plan. Deliver clean install, named admin setup, MFA, offline activation and recovery, and persisted company settings on the built stack. Run AC-001 and the shared acceptance checks. Report evidence and gaps before moving to T002.
