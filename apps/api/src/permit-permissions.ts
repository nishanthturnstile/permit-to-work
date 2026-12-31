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
    name: "Review and close permits",
    permissions: [
      // Keep the stored ID so existing roles retain their ability to return a permit.
      { id: "permit.review", name: "Return for changes", description: "Send a submitted permit back for correction and resubmission." },
      { id: "permit.approve", name: "Approve permit", description: "Record approval at an assigned approval stage." },
      { id: "permit.reject", name: "Reject permit", description: "End an unissued request at your assigned approval stage. A reason is required." },
      { id: "permit.close", name: "Close permit", description: "Confirm closure after the required hand-back and checks." },
    ],
  },
];

export const roleExamples = [
  { name: "Requester", permissions: ["permit.view", "permit.create", "permit.edit_draft", "permit.submit", "permit.discard_draft"] },
  { name: "Supervisor", permissions: ["permit.view", "permit.review"] },
  { name: "Approver", permissions: ["permit.view", "permit.approve"] },
];
