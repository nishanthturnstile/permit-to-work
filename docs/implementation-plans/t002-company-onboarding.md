# T002 desktop company onboarding

**The desktop setup and client administrator handoff are implemented for review.**

## Starting point

Today the local `operator bootstrap` command creates the company, installation and one named administrator. The administrator signs in, completes MFA if required, and imports the signed license. Successful activation opens Company settings. Reuse that flow and move its destination to **Company onboarding** for an installation that still needs setup. Carry the existing company name and license binding into the first step. Keep the activation and recovery journeys working for existing installations. [Operator runbook](../../README.md#start-the-built-stack) · [Current setup](../../apps/web/src/setup.tsx)

Each client has a separate installation. The software provider's named Super Admin runs the local bootstrap and performs initial setup on a desktop connected to that installation. A named client admin takes top-level responsibility for that company after accepting the handoff. Record the transfer and revoke the provider's setup access and sessions. Later provider access requires an explicit client grant. Active license, completed onboarding and authorization for live work are separate states. **Prepare handoff** nominates the client administrator. The nominated user signs in, completes MFA if required, and chooses **Accept handoff**. Accepted handoff opens the client dashboard with the next configuration task and a link back to the review. The live-work gate remains part of plant commissioning. [Current commissioning acceptance](../core/requirements.md#module-6-commissioning-and-expansion)

## What the Super Admin does

| Step | What happens on screen | Proposed defaults and checks |
| --- | --- | --- |
| 1. Company details | Review the name entered in the CLI and fill in the company details. | Require the display name. Offer legal name, parent company, business address and main contact as optional fields. Preserve the company ID if the name changes. |
| 2. Organization hierarchy levels | Start with four editable labels, such as Headquarters, Plant, Department and Sub-department. Add, remove or reorder levels and see a sample path update. | Allow 2–10 levels including the company root. Mark one lower level as the plant boundary, with whatever label the client uses, such as Site or Factory. Use buttons for reordering, including by keyboard. |
| 3. Organization structure | Configure the single company root and add units under the level above them. For example, add Foundry 1 under Headquarters, Utilities under Foundry 1 and Pumps under Utilities. | Allow many units at a level. Show the full path in selectors so the same department name can appear at different plants. Collect each plant's time zone here because the later area assignment form uses plant-local dates. |
| 4. Roles and permissions | Add roles with customer-defined names and choose their permissions from grouped checkboxes. | Offer example roles such as Requester, Supervisor and Approver. Keep permission names fixed in the product. Explain each permission and where it applies. |
| 5. Users | Add the client admin and the people who will work with permits. Review their name, email, role, department, job title, phone and location. | Require name, unique email, role and organization unit for ordinary application users. Use a searchable organization picker for Department with its full path. Start with job title, phone and location optional. Generate a one-time local setup link that expires after 24 hours. The user chooses their password and enrolls an authenticator if MFA is required. Client administration is assigned during handoff. |
| 6. Areas | Pick a plant. See its Default Area, named areas, and each unit's current area. Choose **New area**, select units from the Default Area, give the area a name, and pick an area owner and optional second approver from the users already added. | Selecting a department selects it and its eligible descendants. Admins can clear individual selections. Units assigned to a named area stay visible with the area name and are unavailable to select. Show the units that will move before saving. Changing plant clears the selection after the admin resolves any unsaved edits. |
| 7. Employee area assignments | Search for an employee, pick an area and a role, and set the dates for that role in that area. Reopen an area to see who can act there. | Use today's date in the selected plant as **Valid from**. Prefill 31 December of that plant-local year for **Valid to**, allow another date or **No expiry**, and show the effective dates in the roster. With an inclusive end date, access ends at the start of the next plant-local day. |
| 8. Contractors | Add companies that permit requesters will later select from a list. | Require a contractor name. Offer a reference type and number, such as a vendor code or GSTIN, and optional contact name, email and phone. Give each record a stable internal ID. Active contractors are available for new permit selections. Inactive contractors remain in the directory. A document upload step should follow a confirmed verification purpose and access rule. |
| 9. Review and handoff | Review the organization, client admin, area coverage and outstanding setup issues. Jump back to the step that needs a correction and finish setup when ready. | Confirm the receiving admin has working access and can administer the company before ending provider setup access. Record who completed setup and when. Show whether procedure configuration or commissioning is still pending. |

### Roles and permit authority

The proposed permission catalog groups actions by what users do:

- **Prepare a permit:** View permits, Create permit, Edit draft, Submit permit and Discard draft.
- **Act on a permit.** Assign Area Owner and Safety review permissions by area. The current client workflow gives the original requester the closure action after issuance. [Client issuance and closure](daily-work-permit-closure.md)
- **Manage setup:** Company, organization, users, roles, areas, area assignments and contractors. Keep licensing and records export separately restricted under their existing rules.

For submitted permits, use auditable lifecycle actions where the workflow allows withdrawal, cancellation or closure. Discarding applies to unsubmitted drafts. At each decision, the server evaluates the actor, permission, plant and area, grant dates, and the current permit stage, plus any independence rule for that stage. This supports customer-defined role names while preserving the site's decision responsibilities. An admin title alone does not qualify someone to sign a permit. [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) · [HSE guidance on permit role responsibilities](https://books.hse.gov.uk/gempdf/hsg250.pdf#page=16)

Grant **Reject permit** explicitly in the role editor. **Return for changes** retains the existing review permission and lets the requester revise and resubmit. The [permit decision workflow](../core/requirements.md#req-006) applies the rejection reason and checks the assigned approver and issuance status.

The role selected on the Users form preselects a role when adding an area assignment. The dated employee assignment supplies the actual permit scope. An employee can receive different roles in different areas. A second grant for the same person, role and area must use dates that do not overlap. Revoking an assignment ends it immediately and keeps its record and reason in the roster. Show **Assignment needed** until an owner or second approver has the necessary grant. The second approver must be a different person and, when configured, gives a separate required approval after the owner. T002 saves the people and checks their coverage. Later permit procedure and approval slices enforce the sequence and its interaction with other configured stages, such as Safety. Default Area membership by itself grants no authority.

### Area membership and changes

Each unit below the plant boundary belongs to exactly one area. Creating a named area moves eligible units out of that plant's Default Area in one transaction. Server-side checks reject duplicate assignment, stale membership and another plant's units. Selecting a branch fills the preview with its eligible units. The save rechecks the exact units in that preview and fails as a whole if a unit is no longer available. Units added later start in Default Area. To reuse a unit assigned to a named area, the admin first returns it to Default Area through an explicit, audited edit. If a company uses only two levels, company root and plant, the Default Area covers the plant. Named areas become available when there are units below the plant to map.

To edit a named area, select its plant and open the area. Check units in Default Area to add them and uncheck current members to return them. The review shows both sets of changes before saving. Returning the last unit leaves the named area available for reuse and preserves its employee assignment history. After changing the owner or second approver, review their approval coverage in Employee Area Assignments. If another admin saves the same area first, reopen the area to load the latest version.

After go-live, allow renames and new units. Handle level reordering, depth changes or moving existing branches through a reviewed change that previews affected areas, users, approvals and open work before applying it. Preserve stable IDs and historical permit records. Keep the hierarchy and area mapping consistent if a change affects the plant boundary.

## Desktop experience using Foundry

Use the existing Foundry palette, typography and components. Use paper `#FFFEFA` for the work surface, stone `#EFEEE9` around it, charcoal `#20211E` for text, oxide `#B83808` for the current step and primary action, and teal `#146451` for confirmed states paired with a text label. Keep Barlow Condensed for headings and Source Sans 3 for content, with IBM Plex Mono for IDs and dates. Reuse the app's current focus, reduced-motion and error patterns. [Foundry design system](../core/design-system.md)

```text
Company setup   Step 6 of 9     Areas                        Plant  Foundry 1 ▾

1  Company details              Default Area · 5 units       New area
2  Hierarchy levels             Utilities East · 3 units     Area name
3  Organization structure       ─────────────────────────    Area owner
4  Roles and permissions        Plant structure              Second approver
5  Users                        ▾ ☑ Utilities
6  Areas  ◀                        ☑ Water treatment         Selected units (3)
7  Employee assignments         ▾ ◩ Maintenance
8  Contractors                     ☑ Pumps
9  Review and handoff              ☐ Workshop

                                Back    Cancel    Save area    Continue to employee assignments
```

- **Move between steps.** Select any step in the numbered rail, or use the step selector at high zoom. If a prerequisite is missing, the server still enforces it. Review and handoff shows what needs attention. Confirm before discarding edits.
- **Save and continue separately.** Save keeps the current step open. Use the filled Continue button to move forward once changes are saved. An empty contractor directory is allowed. See the [desktop action bar](../core/design-system.md#desktop-company-onboarding).
- **The preview reflects what admins are editing.** The level editor shows a sample organization path. Structure uses an expandable hierarchy with contextual **Add** actions. Area creation pairs the plant's expandable unit list and current memberships with a selection summary. Use distinct expand and select controls, mixed checkbox states, visible focus, and a text count that updates reliably for assistive technology. [W3C checkbox pattern](https://www.w3.org/WAI/ARIA/apg/patterns/checkbox/)
- **The final review links to fixes.** Show each plant and area, who owns it, its active approver coverage, and what needs attention, including expired assignments or owner accounts awaiting setup. Jump directly to the relevant record, preserve the saved state and return to review. [GOV.UK check answers pattern](https://design-system.service.gov.uk/patterns/check-answers/)
- **Desktop is the primary setup surface.** Review at 1280 and 1440 px, keyboard-only and at 200% zoom. Let the rail and side-by-side panels stack at narrower widths so the existing app stays usable at high zoom. Field permit work retains the Foundry phone layout.

Proposed completion rules require valid company details, a saved hierarchy, at least one plant, a role and area assignment, and a client admin who can accept handoff. Show permit coverage gaps separately from handoff readiness. Resolve them during procedure setup and commissioning before enabling work for an area.

## Thaarei Ventures Super Admin workflow

The setup header identifies the verified provider administrator and the client installation. First access starts with the named account and follows the installation's MFA policy before license activation. The setup steps lead to **Review and handoff**, the provider's final workspace for this installation.

- Review the checklist, open any unfinished item, and open the correct plant and area from the coverage list. Company setup readiness, administrator transfer and live commissioning each show their own status.
- Select an eligible employee as the client administrator and confirm the transfer to that named person. If they need to activate their account, create a local one-time setup link from the handoff panel and share it directly. The panel shows when the link expires and whether the nominee needs to finish account setup. A replacement link invalidates the previous link.
- While the transfer is pending, the provider can sign out and return directly to the review, refresh the status, or confirm cancellation. Cancelling the transfer ends the administrator nomination. Employee account activation follows its own lifecycle.
- The nominee signs in, verifies their authenticator if required, and accepts. Acceptance records the new administrator and ends the provider's setup grant and sessions. The client lands on the Permit to Work dashboard on acceptance and subsequent sign-ins. They can open the review and setup editors from Company.

Validate this flow on a disposable installation. Use a named client administrator for a real handoff, with a setup link shared directly if they need one.

## Recreate the local sample

The [Flowlink Systems sample](../test-data/flowlink-setup.md) lists the onboarding records in entry order. It includes independent reviewers at a named area, a two-approver area and an expired grant for testing the next permit procedure.

## Build in reviewable slices

| Slice | Implementation | Demonstrate before moving on |
| --- | --- | --- |
| 1. Setup entry and company details | Extend the existing bootstrap and setup state for the provider and client admin roles. Reuse license import, identity, receipt checking and company settings. Preserve existing administrator access on upgrade and require an explicit operator assignment for the provider setup role. Add the onboarding route and persisted step status. | Activate a fresh install and upgrade an already activated T001 installation. Land on Company onboarding, save the company details, reload and resume. Repeat bootstrap and verify it does not create another company or provider account. |
| 2. Hierarchy and organization | Add level definitions, stable organization-unit IDs, parent links and a documented plant boundary. Validate company, parent level, depth and cycles on the server. Prepare one synthetic tree with two plants. | Save example trees at 2, 4 and 10 levels. Reject invalid parentage and show the full path when both plants have a Utilities department. |
| 3. Permissions and users | Add the product-owned permission catalog and custom roles, local user provisioning, scoped administration, account activation and disablement. Reuse Better Auth and existing MFA and recovery conventions. | Build a role, create and activate a named user locally, and show that an unauthorized user cannot change roles by calling the API directly. Disable an account and revoke its sessions. |
| 4. Plant areas | Create the per-plant Default Area and the plant-scoped area editor. Enforce exclusive unit membership with database constraints. Save membership changes and audit events together. | Move a branch or selected descendants from Default Area, verify the preview matches the saved state, and reject units already assigned to a named area or from another plant. Verify a new unit appears in Default Area. |
| 5. Employee assignments | Persist person, area, role, start date and optional end date. Build a roster, eligibility evaluation, and grant change history. Validate that the owner and optional second approver have distinct identities and valid assignments for coverage. | Verify wrong-area, future, elapsed, revoked and disabled cases. Check start and end boundaries in each plant's time zone and show missing or expired owner or second-approver coverage. |
| 6. Contractors and handoff | Add the contractor directory with an active status and stable lookup ID. Build review, readiness checks and client-admin handoff. Expose stable area, employee and contractor references for T003 and T004. | Finish from a fresh installation with one client admin, two plants, multiple areas, test roles and a contractor. Verify client admin access, provider session revocation, and saved records after restart. |

Use existing Fastify TypeBox contracts, the generated API client, PostgreSQL migrations and React Query. Keep setup validation server-side and use stable IDs for role, area and unit references. Use transactions, the existing operation receipt pattern and stale-record checks where partial saves or conflicting edits can change access or routing. Keep prior assignment records and signed permit snapshots when names or memberships change. Recheck active license, the installation's MFA policy and authorization for privileged saves, including on direct API access. Keep optional contacts and IDs out of routine audit details. [Architecture and write contracts](../core/architecture-and-tech-stack.md#write-and-read-contracts)

In the organization and area slices, validate structural changes against existing memberships and retain a review record for changes that affect published setup. Add area-assignment impacts in slice 5 and open-permit impacts once permits exist. Require the combined review before enabling structural changes on a live plant.

Extend the built-stack AC-001 journey for the post-activation destination. Run the revised AC-002 end to end against PostgreSQL and use the Foundry gallery to review the hierarchy, area selection and coverage states with synthetic data. Cover save interruption and retry, restart, expired license, unauthorized and wrong-plant requests, keyboard selection and review, and readable zoom. Run `pnpm run check`, `pnpm run build` and `node scripts/acceptance.mjs` when the slices are implemented.

Contractor onboarding delivers the directory. Add sponsorship, dated contractor access and document handling when a permit workflow needs them. The permit lifecycle, approval sequence execution, procedure publishing and live commissioning stay in their respective later slices.

### Slice 1 verification

- The pinned Linux build passed formatting, type and generated-client checks. The built-stack Chromium acceptance run passed activation, desktop onboarding, saving optional company details, recovery after a lost save reply, sign-out and MFA sign-in, and persistence after restart. It also checked the public outage shell when opening `/onboarding` offline.
- A disposable upgrade from an activated T001 image preserved the company and installation IDs, license and existing administrator access. The local `assign-provider-setup` command enabled the authorized administrator to save onboarding details. The original name-only settings access worked before the assignment.
