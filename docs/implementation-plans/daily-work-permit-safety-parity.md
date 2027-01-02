# Daily Work Permit safety plan

The four-step **Create new permit** flow uses the Turnstile Azure Daily Work Permit catalog in **Activities and safety** and **Review draft**. Version 2 replaces the sample questions from version 1. The draft endpoint stores activity IDs, checklist answers, optional equipment, and activity-specific evidence. [Draft plan](daily-work-permit-draft.md) · [Current catalog](../../apps/api/src/daily-safety-catalog.json) · [Draft API](../../apps/api/src/daily-drafts.ts)

## Turnstile Azure configuration

The local Turnstile Azure source defines a shared catalog at `GET /work-permits/catalog` under its API prefix. The base checklist applies to every request. Each selected activity adds its own checklist and preselects mapped PPE in the form. On the mapped form, base PPE is **Safety shoes**, **Safety helmet** and **Safety goggles / glasses**. The table lists the full source activity mapping and the equipment it adds after those three are counted. [Source catalog](../../../turnstile-azure/backend/permit_trial_catalog.py#L3) · [Source activity and PPE controls](../../../turnstile-azure/frontend/src/pages/workpermit/FormSections.jsx#L167) · [Source endpoint](../../../turnstile-azure/backend/routes_work_permits.py#L743)

| Group | PPE mapped to this group in Turnstile Azure | Added to base PPE | Checks | Critical |
| --- | --- | --- | ---: | ---: |
| Daily Work Permit | Safety shoes, safety helmet, safety goggles / glasses | Base PPE | 10 | 3 |
| Work at height | Full body harness, safety helmet, safety shoes | Full body harness | 11 | 5 |
| Hot work | Welding / face shield, fire-retardant apron / coverall, hand gloves, safety shoes | Welding / face shield, fire-retardant apron / coverall, hand gloves | 7 | 4 |
| Excavation | Safety helmet, safety shoes, high-visibility vest | High-visibility vest | 7 | 2 |
| Electrical work or isolation | Electrical insulating gloves, safety goggles / glasses, safety shoes | Electrical insulating gloves | 5 | 3 |
| Confined space entry | Respiratory protection, full body harness, safety helmet | Respiratory protection, full body harness | 6 | 4 |
| Lifting and rigging | Safety helmet, hand gloves, high-visibility vest | Hand gloves, high-visibility vest | 6 | 2 |
| **All six selected** | | **10 unique PPE items including base PPE** | **52** | **23** |

Turnstile Azure also offers optional ear protection and an **Other PPE** text field. The form lets a user remove activity-mapped PPE manually. The mapped API enforces the three base items. For this redesign, derive the required PPE from the selected activities on the server so that the requirement stays present in review and at submission. [Source PPE controls](../../../turnstile-azure/frontend/src/pages/workpermit/FormSections.jsx#L217) · [Source validation](../../../turnstile-azure/backend/routes_work_permits.py#L531)

## Rules to carry into the redesign

| Rule | Turnstile Azure behavior | Proposed behavior in Create new permit |
| --- | --- | --- |
| General work and multiple activities | Daily checklist is always applicable. Selected activities contribute their own questions. Removing one clears its answers. | Keep the current multi-select. Show the Daily Work Permit checklist first, followed by one collapsible group per selected activity. Show progress in each group and keep base and unrelated answers when selection changes. If the activity is re-added, its checks start unanswered. |
| Required PPE | Activity choices add mapped items and preserve shared PPE when another group still needs it. | Display the base and activity union by stable PPE ID with the activity labels that require each item. If work at height and confined space both apply, show one harness with both sources. The daily PPE checklist answer confirms issuance, inspection and use for the current equipment and crew. Require fresh confirmation when either changes. |
| Checklist answers | Each applicable check needs an answer to submit. Critical checks must be **Yes**. A noncritical **No** requires a remark and noncritical **N/A** is accepted. The source UI permits **No** or **N/A** on critical checks and displays a block. | Preserve critical **No** and **N/A** answers as blockers in the draft and review. Show completion and blockers separately and keep incomplete drafts saveable. Review links to the affected control. |
| Work at height | Selecting the activity reveals **Working height (metres)**. Source submission requires greater than 0 and at most 500. The activity hint is displayed as guidance and the form uses the manual activity choice. Removing the activity clears the height. | Capture and display the height in Safety and Review. Use the approved profile for any applicability rule. Clear the field when work at height is removed. |
| Confined space entry | Answering the critical gas-test check **Yes** reveals oxygen %, LEL % and a toxic gas reading with units. Source code checks oxygen at 19.5–23.5% inclusive, LEL from 0 up to but below 10%, and the presence of a number with a unit in the toxic gas text. | Add structured readings to the gas-test answer and surface them in Review. Bind validation to the approved profile. The source checks the toxic-gas input format. Confirm which gases, units and limits the plant needs to validate. Clear readings when the activity is removed or the answer changes away from **Yes**. |
| Hot work, excavation, electrical isolation, lifting and rigging | Each has PPE and checklist rules. Fire watch duration, excavation depth, electrical clearance and lift plan are checklist wording in this flow. | Port those questions. Ask plant Safety whether any also need a captured value, linked clearance or specialist decision before the applicable approval or Start step. |
| Worksite changes | The target clears draft safety answers when the mapped area or unit changes. | Apply the same reset to gas readings. A location change that leaves the area and unit intact should also prompt review of location-dependent controls before submission. |

The source values and checklist wording below are the baseline for plant review. Have the plant's Safety owner approve PPE, critical flags, activity applicability and measured limits before using them to authorize work. Confirm when conditional checks apply, including the critical ladder/scaffold and excavation shoring questions and the noncritical roof-work question. [Source checklist controls](../../../turnstile-azure/frontend/src/pages/workpermit/ChecksSection.jsx#L8) · [Source submission rules](../../../turnstile-azure/backend/routes_work_permits.py#L512)

## Implementation sequence

1. **Version the catalog.** Give the API and web form the same catalog for the 11 available PPE items, six activities, 52 checks and the two structured activity rules. Keep the source IDs, question order within each group, text and critical flags for comparison. Keep the activity order and display labels from the standalone editor. Derive the PPE union, source groups and applicable questions from the selected activities. Validate duplicate and unknown IDs, unsupported answer values and incompatible fields server-side. Keep the catalog version on the draft and use it when opening older drafts.
2. **Connect Safety and Review.** Replace the sample content with the base and selected activity groups. Put height next to the work-at-height selection and the three gas fields under the confined-space gas check. Keep field-level messages and link review items back to the corresponding field. Show activity names, PPE, checklist answers, remarks and measured values together in Review. Verify phone and desktop layouts with the full 52-question set.
3. **Extend draft save and reopen.** Accept missing answers and incomplete activity details on Save draft. Persist the typed fields in draft content and update the API schema and generated client. Retain the existing authorization, revision check and retry behavior. When upgrading sample-version drafts, map `height` to `work_at_height`, `hot` to `hot_work`, `ground` to `excavation` and `space` to `confined_space`. `electrical` and `lifting` keep their IDs. Preserve the selected activities and other draft data. Ask the requester to answer the new checklist because old fixture answers carry different questions. In later catalog updates, carry forward only answers whose question and validation meaning still matches.
4. **Enforce at submission when T004 lands.** Resolve the effective approved plant profile and validate the applicable checks and their evidence, along with the normal request fields. Recalculate required PPE from that profile. Return field-specific issues and keep the draft editable if it is incomplete. Save the activity labels, PPE and applicability, checklist wording and rules, responses and values, and profile version on the submitted revision. Approvals and the permit document use that revision. Corrected resubmissions evaluate the then-effective profile and preserve earlier decisions. [Profile publication](../core/requirements.md#req-004) · [Draft and submission](../core/requirements.md#ac-004) · [Source snapshot](../../../turnstile-azure/backend/routes_work_permits.py#L392)

### Related create-flow decisions

- **Crew.** Turnstile Azure enforces at least two distinct named workers and separately asks whether two people will be present throughout the job. The current draft starts with one worker and checks for blank names. Confirm the minimum and crew identity rules per plant profile, including how the standalone headcount option applies. Capture the actual Toolbox Talk record and crew confirmation at the designated step in REQ-006. [Source validation](../../../turnstile-azure/backend/routes_work_permits.py#L531) · [Prepare and start work](../core/requirements.md#req-005)
- **Requester acknowledgement.** The mapped Turnstile Azure flow shows a declaration and requires confirmation of the permit conditions at submission. Include the profile's conditions in Review and record the requester's acknowledgement with the submitted revision when the standalone profile requires it. [Source declaration](../../../turnstile-azure/frontend/src/pages/workpermit/PermitForm.jsx#L584) · [Source submission validation](../../../turnstile-azure/backend/routes_work_permits.py#L1289)
- **Timing and approvals.** The mapped Turnstile Azure path uses fixed shifts and a mapped issuing approval. The standalone requirements define the plant-local 18:00 default with an explicit allowed override, independent review stages, and separate acceptance and Start. The current draft suggests 06:00 or 18:00 and displays an Area Owner → Safety preview. Resolve the finish default for T004, and use the published standalone profile for approval, photo routing and evidence at each step. [Standalone draft schedule](daily-work-permit-draft.md#schedule) · [Standalone requirements](../core/requirements.md#req-005) · [Delivery sequence](../core/implementation-plan.md#t003) · [Source submission path](../../../turnstile-azure/backend/routes_work_permits.py#L1289)
- **Lifting.** The activity adds six checks and the PPE listed above to the Daily Work Permit. The standalone Lifting Permit has its own equipment, tackle, vehicle, and qualified-review requirements. Confirm the plant's criteria for requiring that linked permit under T018. [Lifting requirement](../core/requirements.md#req-013)

## Acceptance cases

| Scenario | Expected result |
| --- | --- |
| General work | Review and Safety show the three base PPE items and the 10 daily checks. |
| Each activity by itself | The checklist count, critical flags and PPE match the table. Work at height exposes height. Confined space exposes gas readings when its gas test is confirmed. |
| Hot work, work at height and confined space together | Four checklist groups, 34 checks and 8 unique PPE items. Removing height clears its 11 answers and the height value. The harness stays required through confined space. |
| All six activities | Seven groups, 52 checks, 23 critical checks and 10 unique required PPE items. Counts and answers agree between Safety and Review. |
| Blocked or incomplete answers | Save and reopen the draft. At submission, reject unanswered applicable checks, critical non-Yes answers, noncritical No without a remark, invalid height and missing or out-of-range gas readings. Verify valid lower and upper oxygen boundaries, reject the exact LEL ceiling, and preserve a valid zero reading. |
| Activity or worksite change | Preserve unrelated answers on activity change. Clear activity-specific fields on removal and invalidate applicable site evidence when the location changes. |
| Existing draft and changed catalog | Preserve selections and job details on upgrading a sample-version draft. Request new confirmations. Reopen the original submitted revision after a profile change and verify that its checklist and evidence still match the submission. |
| Direct API and retry | Reject unknown activities, duplicate answers, forged PPE requirements and evidence for inactive checks. Repeating an identical save is safe. A conflicting revision prompts the user to reopen the draft. |

## Approved draft scope

The draft uses the full source catalog, dynamic required PPE, optional and **Other PPE**, grouped checks, working height and gas readings. Critical **No** and **N/A** answers are saved as blockers. Use the approved plant profile to settle the crew rule, gas criteria and any specialist clearance before T004 submission is enabled.

## Checklist inventory

The questions below have the source wording. **Critical** marks a check that requires **Yes** to submit in Turnstile Azure. [Source checklist catalog](../../../turnstile-azure/backend/permit_trial_catalog.py#L22)

### Daily Work Permit

Group ID `daily`

| Check ID | Text | Critical |
| --- | --- | --- |
| `gen_area_protected` | Surrounding area, equipment, lines and cables protected or covered | — |
| `gen_ppe_issued` | Required PPE issued, inspected and worn by every worker | Yes |
| `gen_two_persons` | At least two persons present on the job at all times | Yes |
| `gen_tools_checked` | Hand tools and power tools checked and in safe condition | — |
| `gen_signage` | Warning signs and barricades displayed at the work area | — |
| `gen_housekeeping` | Good housekeeping ensured before work and planned for after | — |
| `gen_fire_extinguisher` | Suitable fire extinguisher available near the work area | — |
| `gen_emergency` | Emergency contacts and assembly point known to all workers | — |
| `gen_supervisor` | Contractor / work in-charge present during the work | — |

### Work at height

Group ID `work_at_height`

| Check ID | Text | Critical |
| --- | --- | --- |
| `wah_harness` | Full body harness inspected before use and in good condition | Yes |
| `wah_anchor` | Lifeline / anchor point provided and harness hooked at all times | Yes |
| `wah_ladder_scaffold` | Ladder or scaffold inspected, tagged and fit for use | Yes |
| `wah_overhead_power` | No live overhead power lines near the working zone | Yes |
| `wah_trained` | Persons working at height trained and medically fit | Yes |
| `wah_guard_rail` | Double guard rail / edge protection on working platform | — |
| `wah_platform` | Adequate working platform with non-slip surface provided | — |
| `wah_watcher` | Watcher / assistant positioned at ground level | — |
| `wah_dropped_objects` | Area below barricaded against falling objects; tools tethered | — |
| `wah_roof` | Roof ladders / crawl boards in use if working on a roof | — |
| `wah_lighting` | Sufficient lighting at the work location | — |

### Hot work

Group ID `hot_work`

| Check ID | Text | Critical |
| --- | --- | --- |
| `hw_combustibles` | Combustible materials removed or covered within 11 m (35 ft) | Yes |
| `hw_gas_test` | Area gas-tested and free of flammable vapour before start | Yes |
| `hw_extinguisher` | Charged fire extinguisher kept at the hot work point | Yes |
| `hw_fire_watch` | Fire watch assigned during work and for 30 min after | Yes |
| `hw_earthing` | Welding machine properly earthed; cables free from damage | — |
| `hw_cylinders` | Gas cylinders upright, secured and fitted with flashback arrestors | — |
| `hw_screens` | Spark screens / fire blankets in place; drains and openings covered | — |

### Excavation

Group ID `excavation`

| Check ID | Text | Critical |
| --- | --- | --- |
| `ex_services` | Underground cables, pipes and services identified and cleared | Yes |
| `ex_shoring` | Shoring, sloping or benching provided for depths above 1.2 m | Yes |
| `ex_barricade` | Excavation barricaded with warning signs and night lighting | — |
| `ex_access` | Safe access and egress (ladder) provided into the excavation | — |
| `ex_spoil` | Spoil and materials kept at least 1 m from the edge | — |
| `ex_vehicles` | Vehicles and machinery kept away from the excavation edge | — |
| `ex_supervisor` | Supervisor present throughout the excavation | — |

### Electrical / isolation

Group ID `electrical`

| Check ID | Text | Critical |
| --- | --- | --- |
| `el_clearance` | Electrical clearance obtained from the authorised person | Yes |
| `el_loto` | Lock-out / tag-out applied at all energy sources and verified | Yes |
| `el_test_dead` | Equipment tested and proved dead before work | Yes |
| `el_insulated_tools` | Insulated tools and rubber mats in use | — |
| `el_earthing` | Temporary earthing applied where required | — |

### Confined space

Group ID `confined_space`

| Check ID | Text | Critical |
| --- | --- | --- |
| `cs_isolation` | All lines, agitators and energy sources isolated and blinded | Yes |
| `cs_gas_test` | Gas test done: oxygen 19.5-23.5%, LEL below 10%, toxic gas within limit (record readings) | Yes |
| `cs_attendant` | Trained standby attendant posted at the entry point | Yes |
| `cs_rescue` | Rescue equipment and rescue plan ready at the entry | Yes |
| `cs_ventilation` | Forced ventilation provided and continuous monitoring in place | — |
| `cs_entrants_trained` | Entrants trained in confined space entry and emergency signals | — |

### Lifting & rigging

Group ID `lifting`

| Check ID | Text | Critical |
| --- | --- | --- |
| `lf_certified` | Lifting machine and tackles certified and within test validity | Yes |
| `lf_swl` | Load weight known and within safe working load; lifting plan prepared | Yes |
| `lf_operator` | Competent operator, rigger and signaller assigned | — |
| `lf_barricade` | Lifting zone barricaded; nobody under the suspended load | — |
| `lf_ground` | Ground condition checked; outriggers fully extended on firm base | — |
| `lf_tag_lines` | Tag lines used to control the load | — |
