# Permit to Work design system

**Design target · Shift register.** A maintenance lead standing beside a pump should be able to tell which job is open, whether work may proceed and who acts next. An administrator setting up the site should recognize the same product. Use the clarity of a well-kept shift register, the responsiveness of a modern phone app and the [site's approved terminology](requirements.md). This is the specification for the [shadcn/ui + Base UI implementation](../implementation-plans/t002-design-system-foundation.md), not a claim that the current preview has been redesigned.

## Direction

**Make the current task unmistakable.** Give the work itself the largest type, keep timestamps aligned, and use one cobalt **index mark** to connect the user's selection with the content that changes. Borrow its shape from the edge of a tabbed permit sheet: a short, solid bar with one squared end and one rounded end. The mark identifies *where I am*, never *whether work is authorized*.

- **Setup:** the mark sits under Access, Activation or Company. Once a step is confirmed, it travels to the next label while the heading and new task appear. The user can always read the current step without waiting for the animation.
- **The register:** a selected row gets the same mark on its leading edge and a pale blue surface. On a wide screen the adjacent detail shares its baseline and repeats the record ID. On a phone the record opens with the same ID, location and work scope in the same reading order. Returning restores the row, scroll position and filters.
- **A work decision:** put the action beside the exact revision, place and authorized time window. Emphasize the time, not a decorative icon. A suspended job stays visibly suspended even when its row is selected. A shortened time window changes the displayed time immediately; never count down to a predicted Start.

Use uninterrupted white work surfaces, cool gray gutters, crisp ink headings and generous space around decisions. Separate related rows with alignment and thin rules. Reserve elevation for a surface that actually overlays another. Avoid stacked dashboard cards, gradients behind work data, a pill for every label, or an animation on every row.

## Visual tokens

Define colors once in semantic shadcn variables. A surface and the text/icon on it are a pair. Feature screens select roles, not hex values.

| Role | Value | Use |
| --- | --- | --- |
| Canvas / surface | `#F4F6F8` / `#FFFFFF` | Application gutters / forms, lists, menus and sheets |
| Ink / supporting text | `#142538` / `#506174` | Headings, data and primary copy / descriptions and metadata |
| Cobalt / pressed | `#2457D6` / `#1D46B0` | White-on-blue primary action; links and index mark on light surfaces |
| Selected surface / foreground | `#E8EFFF` / `#142538` | Current location or selected record, with an additional non-color cue |
| Separator / control outline | `#D6DFE8` / `#73859A` | Decorative rules / input boundaries on light surfaces |
| Focus on light / dark | `#2457D6` / `#8FB8FF` | Solid 3 px outline with a 3 px gap, never clipped |
| Confirmed | `#146451` on `#E4F5EF` | Confirmed result with a check and explicit text |
| Attention | `#805000` on `#FFF1D6` | Unverified, pending or requires attention |
| Stop or error | `#AA263C` on `#FCE9EC` | Suspended, window ended, rejected or invalid, each named explicitly |

**Typography.** Bundle Source Sans 3 Variable locally. Use sentence case and left-aligned headings. Use tabular numerals for permit IDs, dates and times, not for all prose. Set sizes in rem; these examples assume a 16 px default. Allow text to wrap and controls to grow.

| Role | Size / line height · weight |
| --- | --- |
| Screen or work title | 28/32 px on compact layouts, 32/36 px where space permits · 700 |
| Decision time | 24/28 px · 650, with zone and adjacent date when relevant |
| Section heading | 20/26 px · 650 |
| Body, field value, primary action | 16/24 px · 400 for reading, 600–650 for labels and actions |
| Supporting text | 14/20 px · 450–550; never the only place to find a blocking condition |

**Shape and density.** Use 4, 8, 12, 16, 24 and 32 px spacing steps. Pair a label and control with 8 px; allow 16 px between fields and 24–32 px between groups. Use 8 px corners on controls, 12 px on a raised sheet, and square edges for register rows. A primary field or action has at least a 48 × 48 px target. Keep visual icons at 18–20 px within the target; use one consistent line-icon family. The index mark is 3 px thick and about 24 px long; it occupies reserved space, not a border added on selection.

## Responsive structure

### First access

Use one quiet masthead with the product name and, when available, **Sign out**. Keep the wordmark and status cues legible without a tall dark banner. Use one continuous setup sheet, not a welcome hero or a set of floating cards. The slim three-part step indicator is a read-only ordered list with a named current step, not clickable tabs. Never suggest the user can skip MFA.

- **Phone:** use a single column, 16 px outer spacing where it fits, and a full-width primary action after the fields. At large text sizes, wrap the step labels or show the current label and position without losing the accessible list. Keep help and keyboard focus in view.
- **Wide:** give the sheet a compact step column and a task column up to 30 rem wide. Align the active mark and the task heading near the top. Keep room for the keyboard, errors and long file names; do not vertically recenter the form when its contents change.
- **Access:** sign in, confirm the password for enrollment, scan a locally rendered QR or reveal the manual key, then verify a single pasteable code. Keep the QR still and unobstructed. Show recovery help from sign-in without revealing whether an arbitrary account exists.
- **Activation:** present **Download activation request** as the outgoing file and **Import license** as the return action. Separate the two with a rule, not a pair of generic upload cards. Show the selected filename and the verified term or a specific rejection. A selected file is not an accepted license.
- **Company:** after activation, show the server-confirmed term with explicit UTC dates, then the editable display name and **Save changes**. Put feedback next to the action. Keep this as the destination until plant setup is available.

### Plant setup and daily work

Use a plant/area context line, a clear task title and one primary action per decision. On desktop, align a compact navigation rail, a filterable list and the selected record's details when they fit. At intermediate widths, collapse navigation before narrowing the form. At phone widths, show one task at a time. Avoid a horizontal scroll requirement for primary information, and preserve logical heading and focus order as the layout changes.

For T002, selecting an area reveals its named issuer and alternate, effective coverage, and any gaps. An empty list should identify the first permitted action. When scope changes, remove the old coverage result while checking the new area. Never momentarily show another area's authority as current.

For field roles, **My Work** and **Register** are the primary destinations. Show Setup only to authorized roles. For each permit, keep the same summary across list, detail and print: number and revision, work scope and location, authority and validity, outstanding custody, and next actor or action. A possible assembly with fictional data:

```text
Phone · permit detail                    Desktop · selected record
Utilities / Pump bay 2                   Utilities / Pump bay 2            DWP-023 · Rev 2
DWP-023 · Rev 2                          Inspect pump guard                Work window ended
Inspect pump guard                       Checks and evidence               18:00 IST
Work window ended · 18:00 IST            Decision history                  Hand-back pending
Hand-back pending                                                          Next: performing lead
Next: performing lead
```

Group work details, crew, controls and review. Show upload progress and preview before attaching evidence. For signoff show the exact revision, statement, window and actor role; keep **Report stop-work** available alongside the current action when permitted. A persistent action area must leave focused controls, inline errors and the last line of content visible above the keyboard.

**Print:** show permit number, revision, site, time zone and validity in the header; include controls, signers, signing times, hand-back disposition and generation time. Mark draft, historical and training copies in text. Remove navigation, transitions and interactives. Preserve meaning in grayscale without relying on the index mark, tints or color.

## Interaction and motion

**The interface responds immediately; the server confirms the outcome.** Use motion to acknowledge a press, explain a reveal, or connect a selection to its detail. Only the index mark travels between positions. No page-load sequence, staggered lists, oscillating status, animated countdown, or celebratory effects.

| Moment | Behavior | Timing |
| --- | --- | --- |
| Pointer hover and press | On a fine pointer, darken an available action or tint a row. On press, compress the action's inner content to 98%, keeping its hit area fixed. Release or cancel returns to rest. | 100 ms press, 140 ms return |
| Confirmed setup step or deliberate record selection | Move the index mark within its track, keeping text and the next action in place. Update selection semantics immediately. Skip travel on first paint, reflow, or a jump to another page. | 180 ms, ease in/out |
| Help or manual key | Open content in document flow immediately. Rotate the disclosure chevron and fade in the new content; reverse cleanly if closed mid-action. | 160 ms in, 100 ms out |
| Saving or importing | Acknowledge on submit with a stable-width busy action and a specific verb, e.g. **Saving…**. After confirmation, show a persistent check and message until the next edit. No artificial wait. | Immediate label; 140 ms icon reveal |
| Menu or sheet, when needed | Anchor to the trigger or entry edge. Fade and move at most 4 px. Closing restores focus; a new interaction interrupts the previous transition. | 180 ms in, 120 ms out |
| Keyboard use, errors, expiry, revoked access, outage or stop | Update focus, controls, relevant text and action availability immediately. No slide, shake, fade-out of private data or queued animation. | 0 ms |

Use `cubic-bezier(0.23, 1, 0.32, 1)` for arrivals and `cubic-bezier(0.65, 0, 0.35, 1)` for the index mark. Prefer CSS transforms and opacity, with explicit properties for small color changes. Never transition all properties. Under reduced motion, show the final state immediately without movement, spinning or smooth scrolling. Status text, checkmarks, focus and selection must work with animations disabled. Background refresh, reconnect and repeated clicks must not replay an entrance or steal focus.

## Status and action patterns

| Situation | Treatment and example |
| --- | --- |
| Draft, pending review, issued, accepted or scheduled | Neutral text with the precise state and next actor, e.g. **Waiting for Utilities area issuer**. Neither acceptance nor arrival of the start time implies active work. |
| Active | Only after server-confirmed Start: **Active until 18:00 IST** with explicit validity and site zone. Keep custody separate. |
| Suspended or elapsed | Red stop symbol and text such as **Work window ended**. Show **Hand-back pending** separately when custody is unresolved. |
| Save response lost | Keep edits visible. Show **Checking whether changes were saved** only while checking. Offer **Check whether saved** before any explicit retry. Never show a success check on a timer. |
| Lost connection | Show **Plant server unreachable**, last-confirmed time and **Status unverified**. Replace live authority cues immediately, disable authoritative actions, retain open edits where allowed and offer **Check connection**. Point to the plant contingency. A cold offline launch shows only the public outage screen. |
| License inactive or clock untrusted | Distinguish not started, ended and clock check from a permit's work window. Remove operational data and navigation. Offer **Import license** or **Export records** only to people with the relevant grant and only when implemented. |
| Recovery or training | Show **Reconciliation required** with the designated next actor. Only recovery roles see comparison and reopening actions. Label training surfaces, registers, PDFs and archives **Training** throughout. |

Use persistent labels and inline errors. After a failed submit, focus a linked summary for multiple invalid fields or the one invalid field for a single error. Announce busy and confirmed results politely without moving focus. Avoid multiple announcements for one failure; never hide essential decisions in transient notifications. Refresh authority at cutoffs and on resume, and clear private content on logout or confirmed restriction. See [shared acceptance rules](requirements.md#shared-acceptance-rules).

## Design verification

Target [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/). Check 320 and 390 px, tablet, wide desktop, 200% text, keyboard-only use, screen reader announcements, contrast, forced colors, reduced motion and print where applicable. Check one realistic permit across [T004–T007](implementation-plan.md#2-one-complete-permit); include restricted export when delivered. On physical phones verify home-screen launch, capture, keyboard overlap, logout, server loss and update prompts during edits. Record what was tested separately from what still requires site qualification.
