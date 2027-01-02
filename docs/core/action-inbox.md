# Action Inbox

Action Inbox is the shared design system for Permit to Work. It defines **My Requests**, **My Work**, **Register**, and the related permit details and forms at all widths. It uses the shared shadcn controls and the operational vocabulary in [requirements](requirements.md). Desktop and company setup retain their established [workspace layouts](design-system.md).

Open [Action Inbox in the development gallery](http://127.0.0.1:5173/design-system#action-inbox) to inspect the components used by the application. The [standalone design sample](../design-samples/action-inbox.html) illustrates the intended screen flows with fictional records.

## Screen hierarchy

1. The masthead identifies the product and provides the account menu. The destination header contains its title, relevant plant context and a single creation action where available. Use the existing label **New Permit**.
2. **My Requests** starts with work the requester can act on. **My Work** starts with assigned reviews. **Register** starts with search and scope controls. Keep the list visible in the first screenful and skip summary tiles.
3. Use a continuous surface with full-width section bands and rules between entries. Apply the horizontal inset once. Make each row one tap target and open the record or draft from it. Use a chevron as a navigation cue.
4. The record opens as a focused page with an explicit return to the source queue. Show the work, location, number and revision, state, and relevant time window before evidence or history. Place a decision or confirmation at its own labeled section.

## Queue structure

### My Requests

Use a single list for Daily Work and Vehicle Entry. Select a request status above the list and show the count in each view. Start in **Needs action** when the requester has an action available, then prefer **In progress**. Open **Drafts** or **History** when those are the only populated views.

Search across statuses by job, permit number or vehicle registration. The requester can narrow the results by status or permit type. Put the permit type on the row alongside the location and keep the record's actual state visible. Preserve the search, type, view and page when returning from a request.

| Group | Membership and order | Row emphasis |
| --- | --- | --- |
| **Needs action** | Returned requests the requester can edit, then elapsed issued permits or legacy holds the requester can close. Newest returned first. For elapsed permits, show the oldest elapsed window first. | **Edit and resubmit** or **Close if work is complete** as a text cue. The whole row opens detail. |
| **In progress** | Submitted requests awaiting review and issued permits with a current or future approved window. Include visible returned, elapsed or held records here when the requester lacks the required action permission. Include Vehicle Entry submissions through admission, and any vehicle with gate disposition outstanding. Show newest activity first. | Name the review stage or restriction. Pending requests whose requested window elapsed remain pending and retain the elapsed label. |
| **Drafts** | Never-submitted drafts, newest saved first. A returned draft with a visible submitted record appears once under that submission. If only the returned draft is visible, label it **Returned draft** and place it under **Needs your action** when editable or **Drafts** when read-only. | **Continue draft** where useful, and last saved date and time. Use **Untitled work** when there is no description. |
| **History** | Closed, rejected, revoked and cancelled submissions, newest activity first. Keep records with gate disposition outstanding in **In progress**. | State, permit identity and event date. Open the read-only record for attribution and reasons. |

Use current authorized capability to decide what belongs under **Needs action**. For an issued request inside its approved window, offer closure in detail when available and keep the item under **In progress**. For an issued request with an elapsed window, make the elapsed state visible wherever the request is listed. The elapsed window and the recorded closure are independent states.

The list supplies `canEditReturned` and `canClose` for the latest revision in My Requests. The server rechecks authority against the exact revision when the user acts. [Permit list contract](../../apps/api/src/daily-permit-list.ts) · [Permit detail contract](../../apps/api/src/daily-approvals.ts)

The requests API reads the counts and selected view from one snapshot. It combines both permit types before ordering and paging in groups of five. Editable returned drafts follow the same action ordering as returned submissions. Counts cover all matching records the requester can see, including unloaded pages. [My Work and Register workflow](../implementation-plans/my-work-and-register.md)

### My Work

Use one list for Daily Work reviews and Vehicle Entry tasks. Open **Assigned** when there are actionable items, then **Needs attention** or **Review history** when those are the only available views. Show counts for each view and five permits per page. Search covers all three views. After a review decision, open the history and return focus to the reviewed permit.

Name the review stage or gate action and show the earliest deadlines first. Put elapsed review windows, missing approval coverage, holds and outstanding gate disposition in **Needs attention** when they are in the user's queue. A blocked record remains readable for context. The detail action set comes from the server.

Use a search field with a visible label and a **Filters** button. Open filters in a sheet so the queue keeps its place. Stage plant, area and task changes until **Apply filters**. Results and out-of-scope cases follow the existing assignment rules.

### Register

Use one status-led list for both permit types, with the work or entry window and the available location details. Start employees in **Open permits**, with quick views for **On hold**, **History**, and **All permits**. Open permits includes elapsed permits and holds that remain open. The Company Admin Register starts in **All submissions** and offers **Pending**, **Open permits**, and **History** within its company-wide read-only scope.

Search by job, permit number, or vehicle registration. Place Search and **Filters** in one row. The filter sheet holds Status, Permit type when Vehicle Entry is enabled, and the plant, area, contractor and work-window fields. Preserve the filters, page and focused row when returning from a record.

## Row anatomy

| Position | Content | Behavior |
| --- | --- | --- |
| 1 | Work description | 16/20 px, semibold. Start with the identifying words and let the line grow. Accept descriptions longer than two lines. |
| 2 | Place | 14/18 px. Use the most useful area and work unit first. Add plant when the view spans plants or omission is ambiguous. |
| 3 | Explicit state, permit number and revision | 13/18 px. Use a compact state label and tabular numbers. An unsubmitted draft uses saved time in place of permit identity. |
| 4, when needed | Next step, review cutoff, restriction or window end | Add when it changes the reader’s decision. Wrap critical text. Keep dates, time zone and permit identity readable. |

The status label is informational. A row has one interaction. Action cues and the chevron are part of the row and use no independent focus stop. Across lists, retain the same accessible reading order. When a row is revisited after opening detail, restore focus to that row, preserve scroll position, filters and expanded history. If the original row is gone, focus the next result or the section heading and announce the updated outcome.

## Visual foundations

Use these semantic tokens across the application and its overlays. Apply compact spacing within phone workflows. Reuse the shared component variants, label associations and focus handling. Use [Source Sans 3 Variable](../../apps/web/src/main.tsx) for headings, data and controls, with tabular numerals for identifiers, times and counts. The standalone sample uses system typography centered on the same size and line-height scale.

### Color

| Token | Value | Use |
| --- | --- | --- |
| `surface` | `#FFFFFF` | Record rows, fields and page |
| `section` | `#EFF5F4` | Section band and quiet context |
| `ink` | `#142B30` | Primary text |
| `secondary` | `#465F65` | Location and supporting text |
| `accent` | `#00635B` | Primary controls, selection and focus |
| `accent-pressed` | `#004B44` | Pressed primary action |
| `selected` | `#E2F2EE` | Selected navigation and action group tint |
| `rule` | `#D5E3E0` | Decorative row separators |
| `outline` | `#647D78` | Interactive boundaries on light surfaces |
| `neutral-text / neutral-surface` | `#41536A / #EDF2F7` | Draft, historic and read-only labels |
| `attention-text / attention-surface` | `#745112 / #FFF2D9` | Review outstanding or coverage needed |
| `stop-text / stop-surface` | `#8F293C / #FCE9ED` | Rejected, elapsed, held or blocked |
| `confirmed-text / confirmed-surface` | `#24584D / #E7F3ED` | Server-confirmed result with explicit text |

Returned for changes uses the attention pair. Reserve the stop treatment for a substantive restriction or error. Show **Issued** as a neutral label. The approved window and current restrictions state what applies to the work. Every meaningful status has an explicit label. Use a visible line and `aria-current` with the selected navigation color.

### Type, spacing and shape

| Pattern | Default at 16 px root |
| --- | --- |
| Screen and detail title | 24/28 px, 700 |
| Record title and form input | 16/20 px, 650 for titles, 400 for values |
| Section label and control label | 14/20 px, 650 |
| Location and body | 14/18 px, 400 |
| Status and permit metadata | 13/18 px, 550–650 |
| Space scale | 2, 4, 6, 8, 12, 16, 24 px |
| Screen edge to content | 12 px or the device safe inset, whichever is larger |
| Row rhythm | 8 px block padding, 2 px between lines, about 72–80 px for a standard three-line record |
| Section band | About 32–36 px minimum when static. Disclosure bands use a 48 px target. |
| Masthead and bottom navigation | About 52 px and 56 px respectively, plus safe areas. Grow for wrapping text. |
| Targets | 48 × 48 CSS px minimum. Separate adjacent actions where space allows. |
| Corners | Square rows and sections, 6 px controls and 4 px status backgrounds |
| Focus | 3 px visible outline, offset or inset where needed so it stays in view |

Use rem for type and minimum sizes that grow with text. At narrow widths, allow status and ID to wrap independently, stack the title and creation action when space runs out, and place evidence, forms and actions in one column. Use one source order at 320–412 px and for enlarged text. Use a compact shell up to 48 rem. Use a single-pane record view when the split workspace cannot fit. Use the established responsive workspace layout at intermediate and desktop widths. Keep the desktop navigation rail, list/detail split and form columns. Keep fixed navigation clear of keyboard and focus, and include safe area padding in installed mode. [Android touch targets](https://support.google.com/accessibility/android/answer/7101858?hl=en) · [WCAG reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)

## Components and interactions

| Component | Standard |
| --- | --- |
| **Queue section** | Heading, optional accurately scoped count, continuous records. Use one leading accent edge on **Needs your action**. History uses a named disclosure with explicit expanded state. |
| **Status and restrictions** | Read the actual permit state first. Pair **Issued** with **Work window elapsed** when applicable. Keep **Awaiting Area Owner**, **Awaiting Safety**, **Returned for changes**, **Rejected**, **Closed** and the legacy hold distinct. Show coverage or evidence blockers as separate text, with a next step when available. |
| **Search and filters** | Persistent label and a 48 px field. Keep applied choices apparent, preserve them on record return, and provide a reset in the filtered empty state. Use the existing filter primitives. |
| **Detail header** | Back to originating view, title, place, exact identity, current status and authorized window. In historical revision views explicitly identify the revision as historical and present its recorded state. |
| **Action region** | Show the permitted action near its reason or evidence. **Edit and resubmit** opens the editable draft. Approval, return, rejection and closure remain distinct deliberate actions. Closure has its own confirmation with the exact issued revision and optional photo. |
| **Draft steps** | Retain Location, Job & crew, Safety and Review. Keep one continuous form, labels above 48 px fields, 16 px input text, 4 px label-to-field and 12 px between fields. Use the established camera capture, role checks and saved-draft flow. |
| **Safety question** | Show the full question, critical marker and 48 px Yes / No / N/A choices. Keep explanations and exact blockers adjacent. Review links to the unresolved question and restores focus. |
| **Evidence and history** | Give image previews, capture and retry their own labeled controls. Use rule-separated history entries with actor, role, revision and timestamp in plant time. Show updates after the server confirms them. |
| **Feedback** | Use an in-flow message and explicit recovery action. Retain input where the workflow allows. Update text immediately and avoid transition or focus movement during a passive refresh. |

For forms and review, use [Daily Work Permit mobile flow](../implementation-plans/daily-work-permit-mobile-redesign.md) for field order and behavior, and the [issuance and closure workflow](../implementation-plans/daily-work-permit-closure.md) for decision and evidence rules. Use the site’s wording and authority model in [requirements](requirements.md).

## States and recovery

| Situation | Presentation and behavior |
| --- | --- |
| Empty queue | **No requests yet** with **New Permit** if available. **Nothing needs your action** in My Work. **No open permits** in Register with access to All issued. Preserve the rest of the workspace. |
| No filter matches | **No permits match these filters** with **Clear filters**. Distinguish this from a genuinely empty queue. |
| Loading, refresh and confirmed changes | Initial list shows **Loading permit records…**. Keep focus stable during refresh. After server confirmation, announce the result and move the row to its correct group. If the user remains on the record, show confirmation there. |
| Write response lost | Name the result as unconfirmed and use the existing same-operation retry or reconciliation path. Keep the request and its evidence available where allowed. |
| Permission or revision changed | Remove obsolete actions and explain why the current view changed. Offer to open the current revision when accessible. Keep archived content clearly labeled and read-only. |
| Plant server unreachable | **Plant server unreachable** and **Status unverified**, with **Check connection**. Replace operational data per the current workspace behavior, remove authoritative actions, and follow the established plant contingency. Cold offline launch uses the public outage view. |

## Acceptance before rollout

- At 412 × 839 CSS px, place the first actionable request below the header without any scrolling. Use the approved long-description and elapsed-window fixtures to verify the action and state remain legible. Standard rows use roughly 72–80 px and extend when needed.
- Check 320, 360 and 412 px, landscape, 200% text, keyboard, screen reader, safe areas and installed Android and iPhone behavior. Validate that focused controls, form errors and the final field stay reachable. Measure 48 px targets on the smallest supported view.
- Verify real permissions and grouping with requester, Area Owner, Safety, employee Register and Company Admin accounts. Exercise the same permit across draft, returned revision, review, issued, elapsed and closed. Include a revoked role, a historical hold, a stale revision, missed evidence, a lost write reply and an outage.
- Verify per-group totals and ordering over multiple result pages, revision deduplication, filter and scroll restoration, and confirmation before a row changes groups. Compare mobile and wide layouts against their respective design references.

Design references include [Material lists](https://m3.material.io/components/lists/guidelines) and the [GOV.UK task list](https://design-system.service.gov.uk/components/task-list/), which use consistent row anatomy and named groups, with the whole task row available for selection.
