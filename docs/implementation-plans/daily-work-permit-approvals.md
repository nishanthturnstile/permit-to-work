# Daily Work Permit submission and approval

This slice implements the ordinary-day **Requester → Area Owner → Safety** route from the current draft editor. It uses the existing form, catalog, area assignments, camera and SeaweedFS.

1. In Review, show **Submit permit** when the required fields, photos and checks are complete. Save the submitted content and assign both independent reviewers in one transaction. Keep incomplete drafts available. Require a valid plant-local window inside the installed license, current area and unit, requester permission, and eligible approval coverage.
2. Put the submitted revision in the named Area Owner's **My Work** queue. Show the work, crew, controls, requester photos and planned window. The owner can approve without a new photo. When the owner approves, put the same revision in Safety's queue.
3. Safety reviews the same submission and the owner's decision. Safety captures at least one photo for its own stage, then approves and issues the permit. Show **Issued** in **My Requests** and the scoped **Register**. The requester later uses **Close permit**, with one optional completion photo. [Client issuance and closure](daily-work-permit-closure.md)
4. At either pending stage, a reviewer with the appropriate permission can return the request for changes or reject it with a reason. On return, the requester can edit and resubmit, producing a new revision that starts at the Area Owner. Retain the earlier submissions, evidence and decisions. Rejection ends the request.
5. Verify the flow with separate requester, owner and Safety sessions. Test incomplete submissions, wrong actors and stages, revoked grants, stale and repeated requests, a returned revision, final approval evidence and visibility. Review the changes independently after the implementation and fixes.

The ordinary-day preview uses a fixed profile version and snapshots its catalog and route at submission. Set `PTW_DAILY_APPROVALS_ENABLED=true` in approved preview installations until plant procedure publication and holiday configuration are available. Leave Sunday's Security photo route for [T020](../core/implementation-plan.md). A proposed window that includes Sunday cannot use the ordinary-day route. The approval route ends at issuance. Security evidence substitution and final approval notifications remain separate roadmap items.

## Assignment setup

- Give the requester **Create permit**, **Edit draft** and **Submit permit** in the area. Select the work unit mapped to that area.
- Name the Area Owner in the area settings and give them **Approve permit** in the area. Configure a second approver with **Approve permit** and **Cover Safety approval** in the area, or give both permissions to one eligible independent Safety reviewer when the area has no configured second approver.
- **Return for changes** and **Reject permit** control those actions separately at the assigned stage. **View permits** gives operational users a Register for their assigned areas. A current grant is required when acting on a pinned assignment. Restore eligible coverage if it expires or is revoked.

When evidence storage is unavailable, the record still shows its history and permits an authorized return or rejection. Approval waits for all requester evidence to load. Safety must capture its own evidence. An exact copy of a requester photo is rejected.

The ordinary-day route pins both reviewers to the revision. Area Owner approval checks Safety coverage again before handoff. If a pinned reviewer loses coverage after submission, restore their grant if they remain eligible. If they are permanently unavailable, have plant Safety coordinate a replacement request and retain the blocked revision for audit. Reviewer reassignment needs its own audited workflow.
