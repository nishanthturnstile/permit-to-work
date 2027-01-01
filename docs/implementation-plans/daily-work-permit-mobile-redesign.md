# Daily Work Permit · Mobile redesign

The requester can see what applies, answer each safety question deliberately and return to an unfinished item from Review. The design keeps the four tabs, the [Foundry design system](../core/design-system.md), the [draft workflow](daily-work-permit-draft.md) and the [safety catalog](daily-work-permit-safety-parity.md). Permissions, safety rules, evidence storage and approval routing stay the same.

## Baseline before the redesign

At 412 × 915 CSS pixels, the tabs and main actions already have roughly 48–50 px touch targets. The current layout spends considerable space on repeated information. Measurements below are from one draft at default text size. Proposed heights are targets for that same case, with room to grow for larger text.

| Area | Observed | Proposed test |
| --- | --- | --- |
| Location | The plant and area repeat in a 114 px block. The work unit choices repeat as a list. | Keep the owner visible and show mapped units through the picker. Bring the camera action higher. |
| Job & crew | Optional tools and asset fields precede the work window. The first worker input falls below the initial view. | Put the required fields first. Fit the first worker input above the footer on this phone with the keyboard closed. |
| Activities | Six stacked choices take 360 px. | Aim for about 190–210 px across three rows, with every full label visible. |
| Additional PPE | The open section takes 586 px. Each 44 px choice has another 12 px of bottom margin. | Keep a 48 px entry row and a wrapping summary of chosen extras. Open the picker separately. |
| Checklist | The first question starts at about 1,544 px with extras open. Typical questions occupy 132–160 px each. | Get the first checklist heading above the footer on general work. Preserve readable questions and 48 px answers. |
| Review | The warning says “Safety checks”. The missing PPE confirmation is inside a collapsed checklist. The first photo comes before job, time and crew. | Show the exact issue and its edit link on the first screen, alongside enough information to identify the job. |

## Options considered

The usual permit has **one or two additional activities**. That gives the requester two or three checklist groups and 15–28 questions. Keep the short list of groups together above the active questions so the next group is visible from the start. Show each group's progress and any blockers, with a clear active selection. When the user finishes a group, offer the next group by name.

1. **Keep one continuous form and tighten the spacing.** Easy to scan on desktop and simple to build. Even with shorter rows, six activities produce 52 checks across seven groups. Finding a missed answer would still involve searching.
2. **Show one question per screen.** Good focus for a single question. Repeated navigation makes a long permit slow and makes it hard to compare nearby answers or revisit a group.
3. **Recommended · Keep the four tabs and work through one checklist group at a time.** Show all activity choices and required equipment up front. Let the requester scan related questions together. Give every incomplete or blocked group a visible count and a direct route back.

## The four tabs

### 1. Location

- Keep the requester line, employee search, optional contractor and conditional area selector. Preserve the name-only employee selection. Show the area owner in one line below the area, including any coverage warning. Keep the mapped units in the work unit picker and show an explicit empty state when there are none.
- Keep work unit and exact location together. Follow with **Worksite photos · 1 of 3**, a clear camera action and the existing one-, two- or three-photo row with tap-to-enlarge. Preserve the minimum of one photo. Warn before a site change clears photos, safety answers and working height.

### 2. Job & crew

- Put work description, start, finish and the first worker in that order. Keep date and time paired, stacking when text or a narrow screen would clip a value. Keep plant time visible and make a next-day finish explicit.
- Keep one required named worker and the existing limit of ten. Show the count beside **Workers**. Keep insurance inside each worker row. Use one **Additional job details** disclosure for tools, affected asset and risk reference. Summarize populated fields when folded.

### 3. Safety

Each activity has a small line icon alongside its full name. A ladder, flame, lightning bolt, shovel, enclosed container and lifting hook identify the six options. A separate tick indicates selection. The activity grid takes about 185 px at 412 px wide with default text. For general work, the first question and all three answer choices fit above the footer at 412 × 915.

- **Activities.** Use six full-label toggle buttons in a two-column grid on phones and three columns when space permits. Let labels wrap and fall back to one column at high zoom. Use a tick, a strong outline and a selected background, with a programmatic pressed state. No horizontal scrolling. Zero selections means general work. Keep working height directly below the choices when applicable. Warn before deselecting an activity with recorded answers or measurements.
- **Required PPE.** List each required item once in a compact, read-only list. Show the three daily items together and group additions by activity where practical. A **Why required?** disclosure shows all sources, including overlaps. Avoid green completion marks on derived equipment. The separate critical check confirms actual issue and use.
- **Additional PPE.** Show an **Add** or **Edit** row and the names of selected extras, including Other PPE. Open a mobile bottom sheet with two columns of full-label choices, an Other PPE field and Done / Cancel. Use a dialog on wide screens. Apply changes once on Done. Cancel leaves the draft and any earlier confirmation untouched. When crew or equipment changes invalidate the PPE answer, say what changed and link to that check.
- **Checklist.** Show overall progress, then the daily group and selected activity groups in catalog order. Open the first unfinished group initially. **Next group** moves deliberately, and **Next unresolved** jumps to the next issue, expanding and focusing it below the sticky tabs. Keep access to completed groups and all answers. Avoid unexpected jumps after a tap.
- **Answer rows.** Keep the full question, inline critical label and three equal-width Yes / No / N/A targets. Use dividers and compact spacing. Show required reasons and gas readings inline, with an optional remark action where applicable. Keep critical No and N/A blocked and visible even when folded. Never prefill answers or offer “Yes to all”.

### 4. Review

1. Lead with the job description, work unit and spot, start and finish in plant time, and crew count. Use readable dates with both days shown for overnight work.
2. Put **Needs attention** immediately below the job summary. Prioritize critical blockers, then missing or invalid fields. Show one exact issue with an action when only one remains. For many, show counts by group and a way to open every issue. For example, **PPE confirmation missing → Answer check** should open that question directly. Distinguish an unanswered critical check from a critical No or N/A.
3. Group the rest into ruled sections for people and place, job and crew, safety, worksite photos and approval preview. Use aligned labels and values with a section-level Edit action. Show activity names, required and additional PPE, dimensions, gas readings and group progress. Surface exceptions and keep all answers and remarks available. Keep large photos at their current review size, below the essential facts.
4. Show Area Owner followed by Safety. Separate missing approver coverage from issues the requester can fix. Return from an edit to the relevant review section and refresh the issue list. Keep **Save draft** available for incomplete drafts under existing rules. Never imply that a complete draft is approved or authorized for work.

## Delivery and validation

1. Reuse the catalog calculations and build a shared list of issues with section, field, severity and focus target. Use it for Review, checklist counts and error navigation. Keep the existing required-field gates, draft save and reopen behavior. No database change is expected.
2. Build Safety first, then Review using the same issue list. Refine Location and Job & crew, retaining red required markers, sticky tabs and the existing action bar. On desktop keep the navigation rail, place PPE beside the checklist, and place evidence and approval beside the review summary.
3. Verify general work (10 checks), Hot work (17 total), Work at height plus Hot work (28 total), and all six (52 total, 23 critical, 10 unique required PPE items). Test activity removal, overlapping PPE, Other PPE, crew changes, height and gas validation, noncritical No reasons, both critical blockers, partial save, reopen and read-only drafts.
4. Test 320, 360, 390 and 412 px widths, landscape, tablet, desktop and 200% text. Check long names, ten workers, three photos, keyboard and screen reader navigation. Verify 48 px touch targets, no sideways scrolling and no focus hidden behind sticky controls. Check the camera, keyboard and safe areas separately on actual iOS and Android phones. Record measurements against the targets above before release.
