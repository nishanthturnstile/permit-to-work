# Foundry design decision

Foundry was selected for the installation journey and as the basis for T002 during design review. The [design system](design-system.md) specifies typography, controls, status and motion. The [training permit](http://127.0.0.1:5173/design-system#studio) shows the detail, review and outage states with synthetic data.

## Foundry

A maintenance manual sets the hierarchy. A large condensed work title sits opposite an original pump drawing. A ruled grid holds evidence and a separate column holds the planned window and review action. The drawing is illustrative. The written equipment tag and location identify the asset.

- **Type and icons.** Barlow Condensed 700 for short titles, Source Sans 3 for reading, IBM Plex Mono for IDs and times. Square line ends give 20 px icons a drafting quality.
- **Color and shape.** Ink `#20211E` on warm paper `#FFFEFA`, oxide `#B83808` for interaction. Use a 2 px control radius, 48 px default controls and 8, 16 and 24 px intervals.
- **Motion.** A pointer press moves the label down 1 px. Disclosures take 140 ms. Evidence stays still while it is read.
- **What to watch.** At phone size, check whether the illustration pushes the next action too far down. Reserve it for asset detail pages. For a long register, keep the type and ruled rows.

The [GOV.UK review pattern](https://design-system.service.gov.uk/patterns/check-answers/) informed the grouping of answers for verification. The proposal puts the identifying fields first so the reviewer can spot a wrong revision before opening the note form.

## Archive of evaluated directions

### Relay for shift control

A compact workstation view gives the scheduled window its own time scale. Hatching represents the planned interval. There is no moving clock or implied live authorization. On wide screens a vertical tab rail leaves the equipment drawing visible while the operator checks history.

- **Type and icons.** IBM Plex Sans for interface text and IBM Plex Mono for identifiers and numerals. Fine 18 px outlines leave room for labels.
- **Color and shape.** Slate `#131C28` on midnight `#0C1119`, cyan `#65E0EC` for interaction, amber `#F6C87C` for attention and pink `#FF99A1` for stops. Use 4 px corners and 4, 8, 12 and 16 px intervals. Keep default controls at 48 px.
- **Motion.** Change information immediately, use color feedback on press and fade sheets over 120 ms.
- **What to watch.** Test the actual display under glare. The dark canvas and small annotations make this the most environment-dependent proposal.

[Siemens iX color roles](https://ix.siemens.io/docs/styles/colors) and [sizing guidance](https://ix.siemens.io/docs/styles/sizing) informed the separation of interaction, status and density. [Carbon typography](https://www.carbondesignsystem.com/building-blocks/foundations/typography/overview) helped shape the compact reading hierarchy.

### Canopy for field crews

A site illustration gives the page a recognizable silhouette. The next task gets the strongest contrast and appears before secondary details on a phone. Large segmented controls open one section at a time.

- **Type and icons.** Manrope, with 500 for reading and 750–800 for emphasis. Rounded 22 px outlines use heavier strokes.
- **Color and shape.** Mist `#F3F7F3`, evergreen `#06493E` and lime `#C1FC85` on the review panel. Lime identifies an action. Status always has its own text and icon. Use 16 px corners, 56 px default controls and 12, 20 and 32 px intervals.
- **Motion.** A gentle label press and a 200 ms reveal with up to 4 px of sheet travel.
- **What to watch.** Longer histories cost more scrolling. Test one-handed use and whether users interpret lime as an available action or as permission to begin work.

[Android accessibility guidance](https://developer.android.com/design/ui/mobile/guides/foundations/accessibility) informed the emphasis on target size and scalable text. The CSS values are choices for this web app. Check them on the devices crews actually carry.

## Review exercise

Ask an issuer and a performing lead to try Foundry on their usual phone or workstation. Record first answers, hesitation, wrong taps and unnecessary scrolling.

1. Select **Training · Review**. Identify the revision, equipment, planned window and next reviewer. Open **Review permit**, enter a fictional note, check the revision and save. Verify the status remains awaiting review.
2. Switch to **Training · Stop**. Ask who owns hand-back and when work stopped. Check that the record still reads suspended when opening history.
3. Choose **Training · Outage**. Identify the last check and which action is unavailable. Treat any assumption that the planned window grants permission as a reason to revise the design.
4. Open **Component gallery**. Compare a validation error, a long worker name and keyboard focus. Try larger text and reduced motion. Change the corner radius and target height, then verify both the components and the training permit pick them up.

[WCAG guidance on color](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html) informed the redundant status cues. [Carbon motion guidance](https://www.carbondesignsystem.com/building-blocks/foundations/motion/overview) informed the distinction between feedback for frequent actions and richer reveals. These sources informed the designs. Accessibility conformance and plant suitability require testing with the installed app and field devices.

## Implementation

The [Foundry variables](../../apps/web/src/foundry.css) drive the application and [static offline document](../../apps/web/offline.html). The [Tailwind utility mappings](../../apps/web/src/styles.css) keep shadcn components aligned with the same tokens. The [gallery provider](../../apps/web/src/design-system/theme.tsx) applies temporary overrides to the document so sheets and menus inherit them. **Copy CSS** exports those overrides. The training permit and its artwork run in the development gallery with fictional records.
