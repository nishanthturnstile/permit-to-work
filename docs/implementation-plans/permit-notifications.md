# Permit notifications

**Daily Work and Vehicle Entry pilot.** Keep work in [My Work and My Requests](../core/action-inbox.md). The bell lists open actions and recent changes. Employees can opt into phone alerts when the [optional delivery worker](../../README.md#optional-phone-delivery) is configured. A missed, dismissed or delayed alert must never hide a permit that needs action.

[REQ-017 and AC-022](../core/requirements.md#req-017) require durable in-app final approval notices for the Initiator and scoped Safety team. The Daily Work Permit pilot adds earlier handoffs, time-based actions and optional Web Push. The full [T022](../core/implementation-plan.md#5-lifting-vehicle-entry-and-shared-controls) still covers linked decisions, access restrictions and archive verification.

**Pilot defaults and decisions for plant IT**

1. Phone delivery starts off. Verify approved outbound access and phone connectivity on the actual plant network before enabling it. Opt-in applies to the current signed-in session on each device.
2. Issuance updates go to the requester and employees with active Safety approval coverage and record access in that area. Confirm whether the plant needs a smaller audience.
3. Requesters receive phone alerts for issue and rejection as well as tasks and urgent restrictions. Other routine progress stays in the app.

## What an employee sees

Place the bell beside the account menu in the [employee workspace header](../../apps/web/src/permit-frame.tsx). Keep the three existing destinations and the user's current home screen. Open a sheet on phones and a compact panel on desktop.

| In the bell | Example for someone who reviews and requests permits | On tap |
| --- | --- | --- |
| **Needs your action · 3** | **2 reviews** · Earliest window ends at 14:30 | Open the unfiltered Daily Work queue in My Work |
| | **1 returned request** · Edit and resubmit | Open the returned record in My Requests |
| **Recent updates** | **DWP-000418 issued** · Utilities · 10:42 | Open the current permit and approved window |
| | **DWP-000403 rejected** · Workshop · Yesterday | Open the decision and reason if authorized |

- **The number means open actions.** Count distinct actionable records across both queues, including unloaded pages, regardless of search or filters. Urgent interventions come first. Single actions open their records. Groups open an unfiltered Daily Work queue with a way back to the prior view, filters, page and scroll position. Grouped phone alerts open the bell. Blocked work appears separately and does not increase the action count.
- **Reading changes only the update.** Show a dot for unseen updates, including when the action count is zero. Mark an update seen when opened, across devices. Never require marking a task done. The server removes it when resolved, superseded or no longer assigned. A held permit stays visibly restricted on the record even after the alert is read.
- **Keep the list short.** Group routine updates by permit, newest first, with “Show older”. Skip a duplicate update when the same handoff already appears as an action. Keep full history on the permit. Avoid a fourth tab, a separate task tracker and repeated pop-ups.

**Missed alert example.** An Area Owner dismisses a phone alert at 09:00. At 09:30 My Work still lists the permit and the bell still counts it, even after they open it. Once they approve, their count falls and the assigned Safety reviewer gets the action. Reopening the old alert shows the current status. It cannot approve the permit twice.

## Who gets alerted

Use the committed stage and the employee IDs pinned to the revision in [Daily approvals](../../apps/api/src/daily-approvals.ts). Both reviewers are selected at submission. Only alert the reviewer whose stage has opened. The requester is the Initiator in the requirements. Phone delivery below assumes the device is enabled.

| Event | In-app destination and action | Phone default |
| --- | --- | --- |
| Submitted or resubmitted | Named Area Owner → My Work → **Review permit**. Resubmission starts a new revision. | Area Owner only |
| Area Owner approves | Named Safety reviewer → My Work → **Review and add Safety photo** on the ordinary route. Requester sees progress in My Requests. | Safety reviewer only |
| Either reviewer returns it | Original requester → My Requests → **Edit and resubmit** with the reason inside the record. If read-only, show the blocker. | Requester |
| Rejected before issue | Requester → **View decision**. The request has ended. | Requester once |
| Safety issues | Requester and scoped Safety team → **View issued permit**. One update per recipient, including any qualifying signer. | Requester only |
| Issued window ends and closure is still due | Original requester → **Close if work is complete**. Require current closure access and no linked blocker. | Requester once when actionable |
| Requester closes | Remove the closure action and cancel pending reminders. Keep the closed record in history. | None |
| Hold, revocation or cancellation after issue | Show the restriction immediately to affected authorized participants. Route investigation or disposition to eligible Safety or Security staff in My Work. | Urgent alert to affected requester and responsible responders, excluding the actor |

**Safety audience.** For issuance, include employees who have active Safety approval coverage for the area and can read the permit. A person with multiple qualifying roles gets one notice. Company Admin oversight, a role name, a crew entry or a general viewing grant alone never subscribes someone.

**Avoid alert fatigue.** Skip draft saves, photo uploads, routine edits and phone confirmations of the recipient's own actions. During a burst, send the first routine review promptly and group further arrivals for the same person and queue into one short summary, for example over 60 seconds. Tap the summary to see all still-open work. Group simultaneous end-of-shift closures too. Send urgent restrictions separately and immediately. Start without recurring reminders or automatic reassignment.

**Handle gaps in coverage.** If an assignment expires, remove unauthorized items from the employee's view and suppress pending sends. Show the coverage gap to the responsible administrator and follow the [existing coverage process](daily-work-permit-approvals.md#assignment-setup). A notification cannot transfer signing authority. When a grant is restored or a linked blocker clears, recheck any outstanding action. Send once if it has become actionable and the original alert was withheld. Re-evaluate on relevant changes and reconcile after downtime.

## Phone delivery on a plant network

The [current Compose deployment](../../deploy/compose/compose.yaml) puts the API on an internal-only network. The installation can support the full in-app experience over plant HTTPS alone. Background Web Push uses [browser-operated push services](https://web.dev/articles/push-notifications-how-push-works). A fully isolated installation cannot rely on alerts while the app is closed.

1. **Check connectivity first.** Test a generic alert on the actual plant Wi-Fi with an Android phone and an iPhone. Give only the sending worker approved outbound access through plant IT's policy. Keep the API and database private. Phones must reach their push service and separately reach the plant origin to open a permit, for example over plant Wi-Fi or an approved VPN. If outbound access is prohibited, label phone alerts unavailable and retain the in-app queues.
2. **Offer an explicit choice.** After sign-in, explain what will arrive and offer **Enable alerts on this phone**, **Send test alert** and **Turn off** under Account. Request permission on tap. On iPhone and iPad, guide users to install on the Home Screen and open from there on iOS or iPadOS 16.4+. Feature-detect support on Android and desktop. Explain denied permission without repeated prompts. See [Apple's Web Push guidance](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers) and [MDN Push API](https://developer.mozilla.org/en-US/docs/Web/API/Push_API).
3. **Make the entire alert tappable.** For example, “Area Owner review needed” or “Permit on hold · Check current status”. Keep names, site details, reasons, verification results, photos and approvals off the lock screen. Use one opaque notice ID. Display a visible alert immediately on push, including on Safari. Avoid duplicate in-app toasts. [Notification design guidance](https://developer.apple.com/design/human-interface-guidelines/notifications/) and [browser action support](https://developer.mozilla.org/en-US/docs/Web/API/Notification/actions)
4. **Open safely.** Focus or open the PWA, preserve unsaved edits and resolve the notice after sign-in and MFA. Recheck recipient, scope, current revision and actions. Use the existing permit or vehicle detail route. For a superseded request, explain what changed. For lost access, show a generic unavailable message. If unreachable, use the existing public outage screen. No offline approvals or private service worker cache.

Push can be delayed, silenced or lost. A provider accepting a message does not prove anyone saw it. The plant's stop-work and handover procedures remain essential. Never wait for delivery or acknowledgement to enforce a hold.

## Implementation sequence

### 1. Prove the Daily Work Permit handoff in-app

- Derive counts and destinations from the same [queue rules](../../apps/api/src/daily-permit-list.ts) and [dated grants](../../apps/api/src/daily-permit-access.ts) as the records. Reuse requester grouping, including returned drafts and elapsed closures. Exclude reviewed history and unavailable actions. Do not sum visible rows or create a second source of task status.
- In the same PostgreSQL transaction as submission, decision, intervention or closure, write a minimal durable notice for each recipient who needs one. Use a unique installation, event and employee key based on the submission or decision operation ID. Store event kind, record reference, revision, server time and seen time. An exact retry creates no duplicates. A failed fetch can retry from the persisted notices after restart. Resolve display details with current permissions. Keep the audit history separate.
- Add authenticated summary, paged updates, open and mark-seen operations through [Fastify](../../apps/api/src/setup.ts) and the generated API client. Refresh the lightweight summary with the [existing 15-second foreground check](../../apps/web/src/setup.tsx), on actions, resume, reconnect and known cutoffs. Load updates on demand. Clear private state on account change or restricted access. Show an unverified state if disconnected. Existing open permits count immediately on rollout without replaying old alerts.

### 2. Add optional phone delivery

- Keep one service worker. Extend the [current Workbox build](../../apps/web/vite.config.ts) for push and notification clicks, preserving public-only caching, outage fallback and update prompts. Extend [workspace routing](../../apps/web/src/main.tsx) and the sign-in redirect to retain only the validated notice reference until resolution.
- Store authenticated per-device subscriptions, bound to one account at a time. Protect registration with the API's origin checks. Detach on sign-out, account switch, disablement or unsubscribe. Reconcile permission and expired endpoints on launch. Keep subscription secrets and installation VAPID keys out of logs. Restrict destinations to approved HTTPS push providers and block redirects and private-network destinations. [OWASP outbound request guidance](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
- Use PostgreSQL as the outbox, with one delivery per notice and subscribed device. Run a bounded worker from the [same application image](../core/architecture-and-tech-stack.md). Send after commit. Recheck access, license, trusted time, recovery state and relevance before sending. Reclaim interrupted jobs, back off on temporary failures, retire expired subscriptions and expire stale messages. Use a stable replacement tag for retries. Exactly one in-app notice is enforceable. Phone delivery is best effort. [Web Push delivery and expiry](https://web.dev/articles/push-notifications-web-push-protocol)
- Schedule the closure check at the approved finish using server time and a unique permit, revision and cutoff key. Recheck before sending, including after downtime or a changed window. Monitor oldest pending job, failed attempts and expired devices without logging permit content. Keep the in-app path independent of the worker and external services.

### 3. Vehicle Entry, Security and gate handoffs

[Vehicle Entry](../../apps/api/src/vehicle-entry.ts) uses the same employee bell and delivery worker when the Vehicle Entry profile is enabled. Every decision writes at most one notice per employee in the same transaction. Phone alerts carry an opaque reference and a generic title. The app checks access and reads the current vehicle version when the employee opens one.

| Event | In-app action or update | Phone audience |
| --- | --- | --- |
| Request submitted | Named Security officer verifies the arriving vehicle | Assigned officer |
| Security verifies | Named Safety officer reviews all linked work | Assigned officer |
| Safety approves | Requester and scoped Safety staff see approval. The gate checks the entry window and every linked revision. | Requester |
| Admission becomes available | Eligible gate officers share one action. A single admission clears it for everyone. | On-duty gate staff |
| Vehicle admitted | Requester and scoped Safety staff see a separate admission update | In-app only |
| Arrival rejected or cancelled | Requester sees the decision | Requester |
| Vehicle held | Authorized responders resolve the hold. Affected requesters see the interruption once per incident. | Affected requesters and on-duty responders |
| Authorization revoked or cancelled | Eligible Security officers record any outstanding gate disposition for an admitted vehicle | Affected requesters and on-duty responders |
| Gate disposition recorded | Clear the shared action. Dependent work stays blocked until replacement admission. | In-app only |

[Configure duty coverage](../../README.md#vehicle-entry) before enabling shared phone alerts. The worker checks the current duty list and gate assignments while the approved entry window is open. An officer who gains coverage after approval can receive the gate alert while admission is still available. The worker excludes the employee who made the decision.

The approval and admission updates stay available separately in the bell. Each linked requester gets one interruption notice across their affected Daily Work Permits. It opens their own work and stays relevant until that work ends or a replacement is admitted. A new approval is required for replacement entry.

Holiday evidence routing, separate lifting permits, extensions and handovers depend on their respective workflow stages. When the holiday route becomes available, Security must capture the required photo before the Area Owner review is released.

## Pilot checks

- Run separate requester, Area Owner and Safety sessions. Exercise return, resubmission, rejection, issue, early closure, overdue closure and hold. Verify one correct recipient at each review stage and the full scoped audience at issue.
- Use two Security sessions and a separate Safety reviewer. Verify only the assigned officer can verify arrival. Check that approval and admission appear separately. Delay one linked job, open the entry window and confirm admission stays blocked until all work qualifies. When one officer admits the vehicle, both officers should lose the action.
- Hold a vehicle serving multiple jobs. Check that each affected requester gets one alert and can open only permitted records. Resolve the hold and record gate disposition. Verify shared actions clear and work stays blocked until replacement admission.
- Test the worker with no duty list, then with one of the two gate officers on duty. Confirm both officers see the same eligible work in the app and only the on-duty phone receives the shared push.
- Mix requests and reviews across pages and filters. Dismiss alerts, read updates on another device, let a shift's permits arrive together and verify counts against actionable records. Test an old link after a different person resolves a shared task.
- Test rollback, duplicate commands, a worker restart during send, provider outage, revoked access, wrong plant, shared phone sign-out, license cutoff and recovery. Confirm no private data in alerts, logs or offline pages.
- On the built PWA, test real Android and iPhone devices with the app open, closed and locked. Test denied permission, blocked outbound access and a phone that receives a push away from the plant network. Track time to first action, unresolved work at handover and alerts per person per shift before adding reminders.
