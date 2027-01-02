export function validateWorkspaceSearch(search: Record<string, unknown>) {
  const permit = search.permit;
  const revision = Number(search.revision);
  const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  const work =
    typeof permit === "string" &&
    id.test(permit) &&
    Number.isInteger(revision) &&
    revision > 0 &&
    revision <= 999999999
      ? { permit, revision }
      : {};
  const vehicle =
    typeof search.vehicle === "string" && (id.test(search.vehicle) || search.vehicle === "new")
      ? search.vehicle
      : undefined;
  const fromVehicle =
    typeof search.fromVehicle === "string" && id.test(search.fromVehicle)
      ? search.fromVehicle
      : undefined;
  const submission = Number(search.vehicleSubmission);
  const vehicleSubmission =
    (vehicle || fromVehicle) &&
    Number.isInteger(submission) &&
    submission > 0 &&
    submission <= 999999999
      ? submission
      : undefined;
  const requestView =
    search.requestView === "drafts" || search.requestView === "progress"
      ? search.requestView
      : undefined;
  const returnedDraft =
    typeof search.returnedDraft === "string" && id.test(search.returnedDraft)
      ? search.returnedDraft
      : undefined;
  const notificationQueue =
    search.notificationQueue === "reviews" || search.notificationQueue === "requests"
      ? search.notificationQueue
      : undefined;
  return {
    ...work,
    vehicle,
    vehicleSubmission,
    fromVehicle,
    requestView,
    returnedDraft,
    notificationQueue,
    changed: search.changed === true || undefined,
  };
}

export type WorkspaceSearch = ReturnType<typeof validateWorkspaceSearch>;
