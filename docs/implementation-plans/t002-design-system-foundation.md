# T002 design-system foundation: shadcn/ui with Base UI

**Foundation implemented; T002 business screens have not started.** The shadcn migration first applied Shift Register to T001 and passed AC-001 on the built Linux stack in Chromium. [Foundry](../core/design-system.md) supersedes the visual specification below.

The foundation uses an index mark, the alignment of work details with decisions, and brief feedback that follows the user's actions. **Selection is not authorization.** A tap can change the selected row immediately; it cannot authorize work or confirm a save. Keep one product UI built on official shadcn components, not a second library, standalone showcase or starter app.

## Baseline and migration decisions

| Before | After | Why |
| --- | --- | --- |
| The [masthead](../../apps/web/src/main.tsx) and [global CSS](../../apps/web/src/styles.css) give every step a heavy header, underline and blue-edged panel. | One low-profile masthead, one continuous work surface and one index mark. On wide screens put the step labels beside the form, on phones above it. | The form is the focus. Progress remains visible without a stack of boxes. |
| The [setup feature](../../apps/web/src/setup.tsx) owns its own panels, messages, field errors and button variants. | Source-owned shadcn Base UI controls with shared defaults, composed by the feature. Keep the existing server state, React Hook Form/Zod and Better Auth logic. | The next feature reuses both interaction behavior and appearance. |
| Native disclosures and text changes give little visual feedback. Only some actions have busy states. | Subtle press, disclosure, selection and confirmation feedback. Stable labels and explicit pending, uncertain, denied and confirmed states. | A user can tell a registered press from a committed result. |
| The [outage page](../../apps/web/offline.html) and [offline CSS](../../apps/web/src/offline.css) work independently of React. | Retain that fallback, align its colors, typography and focus treatment, and keep it free of private content. | A disconnected cold launch must not depend on hydration or reveal a cached session. |
| The web package has Vite+, TypeScript 7 and local Source Sans 3, but no shadcn configuration, Base UI, Tailwind or import alias. | Initialize only the web app in the existing pnpm workspace. | No replacement of the build, router, generated client or PWA. |

## Implementation sequence

Each step below is part of T002, not a new product milestone. Check the first five before the new T002 forms and lists. The prior [T001 acceptance evidence](t001-implementation-plan.md#t001-implementation-evidence--2026-12-29) remains the behavioral baseline, not evidence for the redesign.

### 1. Capture the baseline and add the tooling

- [x] On a disposable installation capture sign-in, authenticator enrollment, activation, company settings, a rejected file and an uncertain save. Use synthetic data. Do not include passwords, QR contents, setup secrets, cookies or signed files in review artifacts. Record the current PWA asset sizes so a regression is visible.
- [x] Add Tailwind v4 with its [Vite plugin](https://tailwindcss.com/docs/installation/using-vite) alongside React and Workbox in [vite.config.ts](../../apps/web/vite.config.ts). Match the `@/*` → `./src/*` alias in Vite and the [web tsconfig](../../apps/web/tsconfig.json) without adding `baseUrl`. Follow the [existing Vite project guide](https://ui.shadcn.com/docs/installation/vite#existing-project), not the new-project wizard.
- [x] Run the [CLI sequence below](#cli-and-compatibility-evidence). Check that the CLI reports `base: base`, `style: base-nova`, TypeScript, no RSC, Tailwind v4 and the existing stylesheet. Review the registry source and dependency diff, pin the required additions and keep normal pnpm policies. Preserve Node, TypeScript, React, pnpm, Vite+ and Workbox pins unless a verified conflict requires a change.

### 2. Build one shared visual and motion layer

- [x] Map the [core visual tokens](../core/design-system.md#visual-tokens) through shadcn CSS variables and Tailwind `@theme inline` in [styles.css](../../apps/web/src/styles.css). This is the only app theme. The core document owns the actual values. Remove the generated Geist import and starter colors. Keep local Source Sans 3 and the light appearance. Update HTML, PWA manifest and offline theme colors together. Use [semantic surface/foreground pairs](https://ui.shadcn.com/docs/theming), not raw color classes in feature code.
- [x] Put reviewed shadcn sources in `apps/web/src/components/ui/`, kept with the web app's `components.json`. Change default sizes, radius, focus, density and state variants there. Do not wrap every control just to restyle it. Keep a single class-composition helper; confirm generated helper imports resolve under strict pnpm. Scope legacy global selectors during migration: unlayered CSS can override Tailwind utilities even when the component looks correct in isolation.
- [x] Give the shared controls the following behavior. Compose product-specific patterns from these controls, semantic HTML and application data. The step list is an ordered list, not a tab widget; a selectable record is a real link or button, not a click-only table row.

| Element | Component ownership and required states |
| --- | --- |
| Actions | shadcn `Button` primary, outline and ghost; explicit submit/button types, hover, focus-visible, pointer press, disabled and busy. Keep the label understandable and reserve its width while pending. |
| Forms | `FieldGroup`, `Field`, `FieldLabel`, `Input`, `FieldDescription` and `FieldError`; show invalid states on the field and control. Use the [Field conventions](https://ui.shadcn.com/docs/components/base/field), preserve native field names and link only to mounted help/error IDs. |
| Task sheet | Compose a single `Card` with appropriate header, title, description, content and actions, or a semantic section where no separate surface is needed. Keep one focusable page heading. Preserve the step list, account controls and logical reading order. |
| Help and recovery | `Collapsible` with a named trigger, visible expanded state and keyboard activation. Use [Base UI composition](https://base-ui.com/react/handbook/composition) via `render`, not Radix `asChild` or nested buttons. |
| Notifications | `Alert` variants for warning, destructive, informational and confirmed feedback. Override an assertive default for routine status; one message is announced once. Keep the explicit term and next action inline, not in a toast. |

- [x] Implement the [motion timings](../core/design-system.md#interaction-and-motion) as shared CSS tokens for press, return, reveal, selection, overlay and exit. Use explicit transition properties and Base UI's [starting and ending states](https://base-ui.com/react/handbook/animation) where supported. Use [motion-safe styles](https://tailwindcss.com/docs/hover-focus-and-other-states#prefers-reduced-motion) and gate hover by fine-pointer capability. No additional animation library is needed. Remove any preset animation that competes with these states.
- [x] Keep the index mark local to the current track. A setup change can transition a single decorative element between known step positions. On reflow or a new route, render the destination directly. Use a static leading mark on the selected register row rather than moving an element across a long or virtualized list. Do not key the whole form by stage to force animation, couple focus to transition completion, or delay content removal to finish an exit.

### 3. Prove the direction on Access

- [x] Use the [first-access layout](../core/design-system.md#first-access) for sign-in, confirmation, enrollment and challenge. One compact Access → Activation → Company indicator follows the server-owned stage. Keep Access current through the password and MFA challenge. An invalid code never advances the marker. Do not suggest the application is active when it is not.
- [x] Keep native password manager behavior, a single pasteable six-digit field with one-time-code autocomplete, the static QR, manual setup key and operator recovery help. Replace the current disclosure with an accessible trigger. Preserve existing button names used by the browser journey.
- [x] Review phone and desktop side by side at normal and reduced motion before carrying the pattern forward. A pointer press should feel responsive with slow networking, the content should stay stable when validation appears, and first keyboard focus should not land behind a transition. Capture the chosen layout and a short interaction recording using synthetic, redacted material.

### 4. Complete activation, settings and failure states

- [x] Make outgoing request and signed response distinct actions in one sheet. Keep the native file picker, visible label, selected filename and size errors. Expose **Importing…** while pending. Specific rejections stay in place; show Company only when the server confirms active coverage. Preserve the original binding, term, retry and sign-out semantics.
- [x] Keep term dates and UTC zone readable. Test the complete save sequence: edited → saving → confirmed, or edited → uncertain → check receipt → confirmed or explicit retry. Keep input on a transient failure. Clear an old success message on the next edit. No success animation on click, no auto-retry, and no stale success after a different operation or account change.
- [x] Cover bootstrap, loading, unauthorized, restricted access, update prompt, warm outage, cold outage and reconnect. Replace any live status with **Status unverified** as soon as the connection is uncertain. Disable authoritative actions, retain permitted open edits, and provide a visible connection check. Do not replay motion or steal focus on the 15-second setup refresh. Clear protected data immediately when access ends.
- [x] Remove replaced setup-only helpers and global control rules. Preserve the [PWA cache boundary](../../apps/web/vite.config.ts), local fonts, public-only outage page and existing HTTPS/CSP behavior. No new public routes, operational features, API or database changes are required.

### 5. Verify the migrated app

Run from the repository root. The acceptance command creates its own disposable Compose project, not the running user preview.

```sh
pnpm install --frozen-lockfile --strict-peer-dependencies
pnpm run check
pnpm run build
node scripts/acceptance.mjs
```

| Check | Passing evidence |
| --- | --- |
| Build and dependency changes | TypeScript and Vite+ pass; OpenAPI and generated client remain unchanged. Review dependency advisories and bundle/precache changes relative to baseline. The Linux container serves the PWA, locally bundled fonts and manifest without external asset requests. |
| Existing behavior | [AC-001](../../tests/e2e/first-access.spec.mjs) passes on the built stack. Retain rollback, MFA restrictions, offline activation, direct API denials, recovery, lost-reply, persistence and private-cache checks. Update selectors for changed accessible roles, not to avoid assertions. |
| Responsive and visual | Check 320, 390, 768 and 1280 px, plus 200% text. Test long company and file names, keyboard overlap, the help disclosure, pending and denied states. Confirm the 48 px target, larger type, unclipped outlines, single index mark, no clipped decision text and no horizontal page scroll. |
| Interaction | Compare pointer, keyboard and touch. Interrupt a disclosure mid-transition, submit twice, force a delayed response, navigate back and change focus while a refresh resolves. No duplicate writes, stale success, layout jumps from the busy label or focus loss. Inspect the running transition as well as final screenshots. |
| Motion and accessibility | Emulate reduced motion in Playwright, use keyboard-only input and check forced colors, contrast and announcements. No positional movement or looping loaders in reduced motion. Selection, errors and current authority remain apparent with all transitions disabled. Verify [status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) and [reduced motion](https://www.w3.org/WAI/WCAG22/Techniques/css/C39) with manual checks as well as automation. |
| Review record | Record commands, browser/viewport coverage, before/after references, failures and outstanding device evidence. Treat [Tailwind v4's browser baseline](https://tailwindcss.com/docs/compatibility#browser-support) as a compatibility consideration, not proof of site support. Physical-device and customer-host qualification remain separate. |

### 6. Carry it into daily work

- **T002:** apply the same controls to the plant, area, worker and authority roster. Show the selected area and its exact issuer/alternate coverage together. Check the empty, loading, filled, invalid, revoked and wrong-area cases. Switching areas must not retain the previous area's eligibility while fetching the next one. Verify [AC-002](../core/requirements.md#ac-002) separately from the migration.
- **T003–T007:** reuse the same context and selection pattern for procedures, worklists, register and sign-off. Add registry components such as table, select, combobox or dialog only when used. Verify the [permit summary](../core/design-system.md#plant-setup-and-daily-work) from request through hand-back, including a grayscale print check when the printable view is delivered. A confirmed Start, an elapsed window and outstanding custody must be distinguishable without motion or color.
- **Later slices:** apply the same state model to restricted export, reconciliation, evidence, stop-work and shift change as those tasks arrive. Do not implement them to complete this foundation.

## CLI and compatibility evidence

During planning, shadcn CLI 4.24.1 recognized the existing Vite project after adding the Tailwind plugin and alias in a disposable copy. It accepted `--base base --preset nova` and reported the combined style `base-nova`; using that combined string as the preset argument failed. Run the following during step 1, then review the dry run and repeat the last command without `--dry-run` to add the reviewed sources.

```sh
pnpm dlx shadcn@4.24.1 init --cwd apps/web --base base --preset nova --yes --no-monorepo --no-reinstall
pnpm dlx shadcn@4.24.1 info --json --cwd apps/web
pnpm dlx shadcn@4.24.1 add --cwd apps/web --dry-run button input field alert card collapsible
```

The registry also generated Label and Separator dependencies. The sample used Node 26.15.1, pnpm 12.31.0, TypeScript 7.1.2, Vite+ 1.12.0, Base UI 1.10.0 and Tailwind/Vite plugin 4.3.5. With a generated sign-in button and local Source Sans 3, the strict frozen install, Vite+ checks and TypeScript/PWA build passed. That verified tooling compatibility only. The proposed theme, interactions, Linux build and migrated AC-001 journey have not been tested yet.

## Implementation evidence — 2026-12-29

- The [web configuration](../../apps/web/components.json) used official Base UI registry components, and the [theme stylesheet](../../apps/web/src/styles.css) at the time defined the Shift Register colors, typography, focus and motion tokens. The [setup flow](../../apps/web/src/setup.tsx) used them throughout Access, Activation and Company. The [public offline screen](../../apps/web/offline.html) still works without React.
- Strict frozen install, `pnpm run check`, `pnpm run build`, and the [disposable acceptance runner](../../scripts/acceptance.mjs) passed. The final Chromium AC-001 run passed in 25.9 seconds on the built Linux stack. New assertions verify linked error-summary focus, setup-step changes, reduced motion, the stable busy-button width during a delayed save, clearing stale success on edit, and unverified license status with Save disabled during a warm outage. Existing API and acceptance checks still pass.
- Compared the synthetic before/after screenshots, including compact sign-in, phone MFA and activation, desktop settings, rejection and lost reply. The test's `PTW_REVIEW_DIR` option captures the redacted screenshots and a sign-in disclosure recording without entering credentials. No private keys, authenticator secrets or license contents are captured.
- The main production JS changed from about 509 kB to 572 kB and the main CSS from 8.4 kB to 31.7 kB before compression. The final PWA precaches 18 public entries, about 766 KiB. The build still reports the existing large-chunk warning. The audit reported four moderate tooling advisories already present at T001, with no new high or critical reports.
- Chromium covered the synthetic phone, tablet and desktop journey, keyboard and 200% text checks, and browser-emulated reduced motion. Non-Chromium browsers, manual screen-reader and forced-colors checks, and physical devices were not verified. T002 plant, area and account flows and AC-002 remain ahead.

## Foundry adoption — 2026-12-30

- The [Foundry specification](../core/design-system.md) and [theme tokens](../../apps/web/src/foundry.css) apply to the shared controls, T001 setup and the public offline page. The production build precaches 20 public entries totaling 863.26 KiB. It retains the existing large-chunk warning.
- Build, type and lint checks passed. The gallery passed seven tests each in Chromium and WebKit. AC-001 passed on the built Linux stack after a synthetic clock-trust failure on the first run. Browser checks covered keyboard focus, forced colors, reduced motion and 200% text. Screen-reader and physical-device checks remain pending.

## Phone-first Foundry

- The [phone-first specification](../core/design-system.md#phone-first-layout-and-installed-pwa) covers full-width tasks, touch targets, safe areas, keyboard behavior and reflow. The setup and offline screens use the shared layout, and Base UI overlays follow the visible viewport.
- The gallery passed ten tests each in Chromium and WebKit. The [mobile tests](../../tests/design-system/mobile.spec.mjs) cover touch targets, confirmation action order, safe areas and short viewports. The production build and AC-001 passed, including the standalone manifest, mobile setup width and cold offline screen.
- The Android emulator launched the built preview from its home-screen icon in standalone mode and focused both sign-in fields. Its software keyboard stayed hidden. The iPhone simulator loaded the sign-in screen in Safari, and its input service blocked the home-screen installation. Physical iOS and Android installation and software-keyboard checks remain pending.
