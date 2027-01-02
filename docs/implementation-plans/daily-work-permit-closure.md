# Client Daily Work Permit issuance and closure

## Confirmed workflow

1. The requester submits a Daily Work Permit with the worksite, proposed window, assigned employee, contractor when applicable, crew, safety checks and requester evidence.
2. The Area Owner reviews the current revision. An approval sends it to Safety.
3. Safety reviews the same revision and supplies the required approval photo on the ordinary-day route. Approval changes the permit to **Issued**.
4. The assigned employee and contractor crew coordinate the job at the site. My Work contains approval tasks.
5. When the job is complete, the original requester opens the issued record in **My Requests** and selects **Close permit**. They can attach one optional completion photo. **Confirm closure** records the requester, server time and issued revision and changes the permit to **Closed**.

The issued record retains its approved window and photos. An issued permit with an elapsed window remains visible until closure. The requester can close after the work window ends with a verified operational session and current access to the permit area. Authorized employees and the Company Admin can read closed records through the Register.

## Evidence and recovery

The application prepares the optional completion photo for the existing private evidence store. The permit detail displays it under closure details, with a retry if storage is temporarily unavailable. An invalid or unavailable selected photo leaves the permit open. The requester may remove it and close without an attachment.

The server checks the original requester and the current revision before saving. Closure, the updated status and the audit entry commit together. A retry with the same operation ID returns the original outcome. A separate close attempt on an already closed permit is rejected.

## Upgrade from the earlier preview

The client workflow moves from **Issued** to requester closure when work is completed. The previous preview's lead acceptance, Toolbox Talk, Start and replacement actions have been retired. Existing signed permit revisions and historical work events are retained. A historical hold remains visible and can be closed by the requester. Previously stored drafts can be reopened using the current safety checklist. The upgrade removes the retired role permissions from saved roles.

## Post-issue intervention

Grant **Intervene in Daily Work Permits in this area** to authorized Safety roles and assign them to the applicable areas. Grant **Intervene in Daily Work Permits across this plant** to authorized Security roles and assign them to the plant's Default Area. Open the issued permit from Register and choose **Place permit on hold**. Held permits also appear in My Work for authorized officers. Record rejection or cancellation with a reason and a current issue photo. The decision preserves the original approvals and appears on the permit and its PDF.

Work authority stops on hold. Close and linked vehicle admission are blocked while the intervention is outstanding. Rejection and cancellation end the authorization. Keep the vehicle linkage and existing admission history available for gate disposition and follow the plant hand-back procedure for work already started.

## Verification

Exercise approval and issuance, requester-only closure with and without a photo, closure after the work window, and visibility of the closed record in scoped employee and Company Admin Registers. Verify stale revisions, approval-stage closure, other actors, lost replies, duplicate operations, and invalid photos. See [AC-006 and AC-007](../core/requirements.md#ac-006).
