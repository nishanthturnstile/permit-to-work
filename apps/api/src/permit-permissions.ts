export const permitPermissions = [
  {
    name: "Prepare permits",
    permissions: [
      { id: "permit.view", name: "View permits", description: "See permits and their details." },
      { id: "permit.create", name: "Create permit", description: "Start a new permit draft." },
      { id: "permit.edit_draft", name: "Edit draft", description: "Change a permit before submission." },
      { id: "permit.submit", name: "Submit permit", description: "Send a draft for review." },
      { id: "permit.discard_draft", name: "Discard draft", description: "Remove an unsubmitted draft." },
    ],
  },
  {
    name: "Review permits",
    permissions: [
      // Keep the stored ID so existing roles retain their ability to return a permit.
      { id: "permit.review", name: "Return for changes", description: "Send a submitted permit back for correction and resubmission." },
      { id: "permit.approve", name: "Approve permit", description: "Record approval at an assigned approval stage." },
      { id: "permit.safety_approve", name: "Cover Safety approval", description: "Qualify for the Safety stage with an active Approve permit assignment in the same area." },
      { id: "permit.reject", name: "Reject permit", description: "End an unissued request at your assigned approval stage. A reason is required." },
      { id: "permit.vehicle_gate", name: "Verify and admit vehicles", description: "Verify or cancel assigned Vehicle Entry Permits during arrival review, and record admission within the plant's gate scope." },
      { id: "permit.intervene_area", name: "Intervene in issued permits in this area", description: "Hold, reject or cancel issued Daily Work Permits in scope and approved Vehicle Entry Permits when all linked areas are covered." },
      { id: "permit.intervene_plant", name: "Intervene in issued permits across this plant", description: "Hold, reject or cancel issued Daily Work and approved Vehicle Entry Permits when assigned to the plant's Default Area." },
    ],
  },
];

export const roleExamples = [
  { name: "Requester", permissions: ["permit.view", "permit.create", "permit.edit_draft", "permit.submit", "permit.discard_draft"] },
  { name: "Supervisor", permissions: ["permit.view", "permit.review"] },
  { name: "Approver", permissions: ["permit.view", "permit.approve"] },
];
