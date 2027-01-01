# Permit to Work design system

**Action Inbox.** A maintenance lead standing beside a pump should be able to tell which job is open, whether work may proceed and who acts next. An administrator setting up the site should recognize the same product. Use the hierarchy of a maintenance permit sheet, with the work, place, revision and next action easy to locate at any width. Use the [site's approved terminology](requirements.md) and the source-owned [shadcn/ui and Base UI foundation](../implementation-plans/t002-design-system-foundation.md).

## Review and reuse

Action Inbox supplies the shared visual system and permit queues. The established Foundry layout remains the basis for installation, company setup and desktop workspaces. The phone layout is the primary design for plant users. The [Foundry design decision](design-directions.md) records the original evaluation.

Open the [development gallery](../../README.md#review-the-design-system) to compare working examples. It uses the same [theme tokens](../../apps/web/src/foundry.css), [shadcn/ui controls](../../apps/web/src/components/ui) and [shared patterns](../../apps/web/src/components) as the web application. The gallery reads the application's Action Inbox defaults. Customize the accent, corner radius and target height for the preview session, then copy the CSS to propose a change. Update the token table and stylesheet together when adopting a change.

Import controls from `@/components/ui/<file>` and shared patterns from `@/components/<file>`. Use `TextField` for a labeled input with linked help or error text, `Message` for inline feedback and `RecordButton` for selectable rows. Keep data, permission checks and the selected record in the feature. Use the default button size for primary actions. Use semantic CSS variables for global styling and existing `variant`, `size`, `className` and Base UI `render` props where supported for local composition.

Keep examples and synthetic records in [design-system](../../apps/web/src/design-system). New UI modules appear automatically in the component index. Add the example to its gallery section and map the filename in [component-index.tsx](../../apps/web/src/design-system/component-index.tsx) so search and **View examples** reach it.

## Direction

**Make the current task unmistakable.** Give the work itself the largest type, keep timestamps aligned, and use one teal **index mark** to connect the user's selection with the content that changes. Use a short, solid rule with square ends. The mark identifies *where I am*, never *whether work is authorized*.

- **Setup:** the mark sits under Access, Activation or Company. Once a step is confirmed, it travels to the next label while the heading and new task appear. The user can always read the current step without waiting for the animation.
- **The register:** a selected row gets the same mark on its leading edge and a pale teal surface. On a wide screen the adjacent detail shares its baseline and repeats the record ID. On a phone the record opens with the same ID, location and work scope in the same reading order. Returning restores the row, scroll position and filters.
- **A permit decision:** put the action beside the exact revision, place and approved time window. An issued permit stays visible for requester closure after its work window ends.

Use continuous white surfaces, cool green-gray gutters, deep ink headings and generous space around decisions. Separate related rows with alignment and thin rules. Reserve elevation for a surface that actually overlays another. Avoid stacked dashboard cards, gradients behind work data, a pill for every label, or an animation on every row.

## Visual tokens

Define the shared palette in semantic shadcn variables in [foundry.css](../../apps/web/src/foundry.css) and map them to Tailwind utilities with `@theme inline` in [styles.css](../../apps/web/src/styles.css). Pair surfaces with their text and icon tokens. Browser chrome and the public offline page use the same palette. Use the stronger outline for control boundaries and the subtle rule for section separation.

Keep `--card` and `--background` as six-digit hex values. The [web build](../../apps/web/vite.config.ts) reads them for browser chrome and the PWA manifest. Update the [192 px icon](../../apps/web/public/icon-192.png) and [512 px maskable icon](../../apps/web/public/icon-512.png) if the installed app mark changes.

| Role | Value | Use |
| --- | --- | --- |
| Canvas / surface | `#EFF5F4` / `#FFFFFF` | Application gutters / forms, lists, menus and sheets |
| Ink / supporting text | `#142B30` / `#465F65` | Headings, data and primary copy / descriptions and metadata |
| Teal / pressed | `#00635B` / `#004B44` | White-on-teal primary action; links and index mark on light surfaces |
| Selected surface / foreground | `#E2F2EE` / `#142B30` | Current location or selected record, with an additional non-color cue |
| Separator / control outline | `#D5E3E0` / `#647D78` | Decorative rules / input boundaries on light surfaces |
| Focus | `#00635B` | Solid 3 px outline with a 3 px gap, never clipped |
| Confirmed | `#24584D` on `#E7F3ED` | Confirmed result with a check and explicit text |
| Attention | `#745112` on `#FFF2D9` | Unverified, pending or requires attention |
| Stop or error | `#8F293C` on `#FCE9ED` | Suspended, window ended, rejected or invalid, each named explicitly |

**Typography.** Bundle Source Sans 3 Variable and IBM Plex Mono 500 locally. Use Source Sans 3 for headings, reading and controls. Use tabular numbers for permit identifiers, dates and times. Use IBM Plex Mono for standalone decision times. Use sentence case and left-aligned headings. Set sizes in rem; these examples assume a 16 px default. Allow text to wrap and controls to grow.

| Role | Size / line height · weight |
| --- | --- |
| Screen or work title | 24/28 px in the compact workspace, up to 48/50 px in wide layouts · 700 |
| Decision time | 24/28 px · 500, with zone and adjacent date when relevant |
| Section heading | 24/28 px · 700 |
| Body, field value, primary action | 16/24 px · 400 for reading, 600–650 for labels and actions |
| Supporting text | 14/20 px · 450–550; never the only place to find a blocking condition |

**Shape and density.** Use 2, 4, 6, 8, 12, 16, 24 and 32 px spacing steps. In compact permit forms, pair a label and control with 4 px and allow 12 px between fields. Use 6 px corners on controls and square edges for register rows. A primary field or action has at least a 48 × 48 px target. Use 20 px Lucide icons with square line ends and 2 px strokes. Smaller glyphs can fit compact controls. The index mark is 3 px thick and about 24 px long; it occupies reserved space, not a border added on selection.

## Phone-first layout and installed PWA

Use [Action Inbox](action-inbox.md) for employee permit queues and the related details and forms at all widths. It specifies the compact layout and its adaptation to the established desktop workspace.

- **Start with one task column.** Give forms, record rows and primary actions the available width inside the screen gutter. Put the task, current status, work location and next action high in the reading order. Add rails and split views as space permits. Keep the same source order, field labels and action names across layouts.
- **Use touch-sized controls.** Primary actions, form fields and touch selection controls have 48 × 48 CSS px targets. Compact variants enlarge on touch-capable screens. Keep editable text at 16 CSS px or larger, preserve pinch zoom, and provide an explicit action for anything available by gesture or hover.
- **Use the device's safe area.** The installed PWA launches in standalone mode. Use the shared screen gutter and safe-area tokens for the shell, offline screen and portaled overlays. Backgrounds can extend to the screen edge. Keep controls, headings and focus indicators clear of camera cutouts and the home indicator. Support portrait and landscape.
- **Keep the keyboard and focus in view.** Let tasks scroll in document flow. Size scrollable sheets and dialogs to the visible viewport and return focus to the trigger on close. Keep validation and the next action reachable while editing. For longer modal forms, use a sheet with a visible title and close action. Keep essential actions in normal flow when they would overlap the keyboard.
- **Use a list for phone workflows.** Show a compact row with the record identifier, status and essential context. Open the detail as a focused view with a clear return action that restores selection, filters and scroll. Use a locally scrolling table only where comparing columns is part of the task. Keep decorative imagery after the decision or leave it for larger layouts.

The [shared tokens](../../apps/web/src/foundry.css) provide the screen gutter, safe-area insets and touch sizes. The [Base UI controls](../../apps/web/src/components/ui) retain their usual variants, sizes and composition APIs. [WebKit safe areas](https://webkit.org/blog/7929/designing-websites-for-iphone-x/) · [Web app display modes](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/display)

### First access

Use one quiet masthead with the product name and a right-aligned account menu for signed-in users. The trigger shows initials on phones and adds the user's name on wider screens. The menu shows the verified account details, **Company settings** where available, and **Sign out**. Keep the wordmark and status cues legible without a tall dark banner. Use one continuous setup sheet, not a welcome hero or a set of floating cards. The slim three-part step indicator is a read-only ordered list with a named current step, not clickable tabs. Never suggest the user can skip MFA.

- **Phone:** use a single column with an edge-to-edge work surface and the shared gutter around the content. Place full-width primary actions after the fields. At large text sizes, wrap the step labels while retaining the accessible list. Keep help and keyboard focus in view.
- **Wide:** give the sheet a compact step column and a task column up to 30 rem wide. Align the active mark and the task heading near the top. Keep room for the keyboard, errors and long file names; do not vertically recenter the form when its contents change.
- **Access:** sign in, confirm the password for enrollment, scan a locally rendered QR or reveal the manual key, then verify a single pasteable code. Keep the QR still and unobstructed. Show recovery help from sign-in without revealing whether an arbitrary account exists.
- **Activation:** present **Download activation request** as the outgoing file and **Import license** as the return action. Separate the two with a rule, not a pair of generic upload cards. Show the selected filename and the verified term or a specific rejection. A selected file is not an accepted license.
- **Company:** before T002, activation opens Company settings. The T002 destination is **Company onboarding**, where the provider reviews the prefilled company details and can resume saved setup.

### Desktop company onboarding

Use Foundry's continuous work surface with a persistent step rail, an editor for the current step and a contextual preview where it helps with a decision. In the area editor, keep the selected plant, existing memberships and proposed unit moves visible. Give partially selected branches a clear checkbox state and display the current area beside units unavailable to select. Use desktop widths and keyboard workflows for primary setup review, with stacked content at high zoom. See the [onboarding interaction plan](../implementation-plans/t002-company-onboarding.md#desktop-experience-using-foundry).

Use the shared [onboarding navigation](../../apps/web/src/onboarding-navigation.tsx) for all nine steps. The numbered rail shows the current location. At narrow widths a step selector replaces it. The review checklist shows which steps meet the handoff requirements.

Keep **Back** at the left edge of the desktop action bar. Align **Cancel** when editing a side panel, the outlined **Save** button and the filled **Continue to …** button on the right. Save keeps the editor open for additional records. Continue names the destination and waits for edits to be saved or cancelled. On the final step **Prepare handoff** occupies the forward position. Keep add, edit and search controls beside the records they affect. Confirm before dropping unsaved edits when switching steps.

### Permit workspace after handoff

The client administrator lands on **Dashboard** after accepting handoff and on subsequent sign-ins. The header identifies Permit to Work and provides sign-out. Show company setup, administrator handoff and commissioning as separate readiness states, and summarize named-area approval coverage by plant. The overview gives the Company Admin a read-only permit register and a place for company-level incident totals as records become available. Put procedure configuration under Company.

Use a bottom bar on phones and a left rail on wide screens for **Dashboard**, **Register** and **Company**. Use the same destinations and visible text labels at both widths, keep touch targets clear of the device safe area, and mark the current destination in text semantics and visually. Company links to existing administration screens, which provide a return to the dashboard. Reserve My Work for operational accounts. The Company Admin register shows its availability until permit records exist.

### Plant setup and daily work

Use a plant/area context line, a clear task title and one primary action per decision. On desktop, align a compact navigation rail, a filterable list and the selected record's details when they fit. At intermediate widths, collapse navigation before narrowing the form. At phone widths, show one task at a time. Avoid a horizontal scroll requirement for primary information, and preserve logical heading and focus order as the layout changes.

For T002, selecting an area reveals its owner, any configured second approver, effective employee assignments and coverage gaps. An empty list should identify the first permitted action. When scope changes, clear the previous coverage result while checking the new area.

Operational accounts use **My Work**, **My Requests** and **Register** in the phone bottom bar and the desktop rail. My Work is the queue for actions assigned to the signed-in employee. My Requests contains the employee's own drafts and submissions. Register covers permits in the employee's authorized areas. Open My Requests for employees with create access and no review duties, and My Work for other operational users. Place **New Permit** in the My Requests header for employees with active create access. Company administration uses its own navigation.

Keep permit number and revision, work scope and location, the approved work window, closure, and the next actor or action consistent across the list, detail and print views. The example below uses fictional data.

```text
Phone · permit detail                    Desktop · selected record
Utilities / Pump bay 2                   Utilities / Pump bay 2            DWP-023 · Rev 2
DWP-023 · Rev 2                          Inspect pump guard                Issued
Inspect pump guard                       Checks and evidence               18:00 IST
Issued · Work window elapsed            Decision history                  Awaiting requester closure
Close permit
```

Group work details, crew, controls and review. Show upload progress and preview before attaching evidence. For review show the exact revision, statement, window and actor role. Show **Close permit** to the original requester on the issued record, with an optional photo on the confirmation form. A persistent action area must leave focused controls, inline errors and the last line of content visible above the keyboard.

**Print:** show permit number, revision, site, time zone and validity in the header; include controls, signers, signing times, closure attribution and generation time. Mark draft, historical and training copies in text. Remove navigation, transitions and interactives. Preserve meaning in grayscale without relying on the index mark, tints or color.

## Interaction and motion

**The interface responds immediately; the server confirms the outcome.** Use motion to acknowledge a press, explain a reveal, or connect a selection to its detail. Only the index mark travels between positions. No page-load sequence, staggered lists, oscillating status, animated countdown, or celebratory effects.

| Moment | Behavior | Timing |
| --- | --- | --- |
| Pointer hover and press | On a fine pointer, darken an available action or tint a row. On press, move the action label down 1 px within its fixed hit area. Release or cancel returns to rest. | 100 ms press, 120 ms return |
| Confirmed setup step or deliberate record selection | Move the index mark within its track, keeping text and the next action in place. Update selection semantics immediately. Skip travel on first paint, reflow, or a jump to another page. | 140 ms, ease in/out |
| Help or manual key | Open content in document flow immediately. Rotate the disclosure chevron and fade in the new content; reverse cleanly if closed mid-action. | 140 ms in, 100 ms out |
| Saving or importing | Acknowledge on submit with a stable-width busy action and a specific verb, e.g. **Saving…**. After confirmation, show a persistent check and message until the next edit. No artificial wait. | Immediate label, 140 ms icon reveal |
| Menu or sheet, when needed | Anchor to the trigger or entry edge. Fade the surface into view. Closing restores focus; a new interaction interrupts the previous transition. | 140 ms in, 120 ms out |
| Keyboard use, errors, expiry, revoked access, outage or stop | Update focus, controls, relevant text and action availability immediately. No slide, shake, fade-out of private data or queued animation. | 0 ms |

Use `cubic-bezier(0.23, 1, 0.32, 1)` for arrivals and `cubic-bezier(0.65, 0, 0.35, 1)` for the index mark. Prefer CSS transforms and opacity, with explicit properties for small color changes. Never transition all properties. Under reduced motion, show the final state immediately without movement, spinning or smooth scrolling. Status text, checkmarks, focus and selection must work with animations disabled. Background refresh, reconnect and repeated clicks must not replay an entrance or steal focus.

## Status and action patterns

| Situation | Treatment and example |
| --- | --- |
| Draft or pending review | Show the state and next actor, e.g. **Awaiting Area Owner**. |
| Issued | Show **Issued** with the approved work window. The original requester can close after work is complete. |
| Elapsed work window | Show **Issued · Work window elapsed**. Keep the record in Open permits until it is closed. |
| Closed | Show **Closed** with the requester, closure time and optional completion photo. |
| Save response lost | Keep edits visible. Show **Checking whether changes were saved** only while checking. Offer **Check whether saved** before any explicit retry. Never show a success check on a timer. |
| Lost connection | Show **Plant server unreachable**, last-confirmed time and **Status unverified**. Replace live authority cues immediately, disable authoritative actions, retain open edits where allowed and offer **Check connection**. Point to the plant contingency. A cold offline launch shows only the public outage screen, with the same Action Inbox canvas, heading, mark and connection action. |
| License inactive or clock untrusted | Distinguish not started, ended and clock check from a permit's work window. Remove operational data and navigation. Offer **Import license** or **Export records** only to people with the relevant grant and only when implemented. |
| Recovery or training | Show **Reconciliation required** with the designated next actor. Only recovery roles see comparison and reopening actions. Label training surfaces, registers, PDFs and archives **Training** throughout. |

Use persistent labels and inline errors. After a failed submit, focus a linked summary for multiple invalid fields or the one invalid field for a single error. Announce busy and confirmed results politely without moving focus. Avoid multiple announcements for one failure; never hide essential decisions in transient notifications. Refresh authority at cutoffs and on resume, and clear private content on logout or confirmed restriction. See [shared acceptance rules](requirements.md#shared-acceptance-rules).

## Design verification

Target [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/). Start company onboarding review at desktop widths and check reflow at high zoom. Start field workflow review at 320 and 390 px in touch mode, then check short landscape, tablet and wide desktop layouts. Check 200% text, keyboard-only use, screen reader announcements, contrast, forced colors, reduced motion and print where applicable. Check one realistic permit across [T004–T007](implementation-plan.md#2-one-complete-permit) and include restricted export when delivered. On installed iOS and Android phones, verify home-screen launch, safe areas, the native keyboard and file picker, capture, return navigation, logout, server loss and update prompts during edits. Record physical-device results separately from browser emulation.
