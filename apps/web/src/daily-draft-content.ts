import type { ListDailyDrafts200 as Directory, SaveDailyDraftBody as Draft } from "@ptw/api-client";

export function plantTime(now: string, zone: string) {
  const local = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(new Date(now))
    .replace(" ", "T");
  const today = local.slice(0, 10);
  const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
  const start = new Date(Math.ceil(Date.parse(local + "Z") / 1800000) * 1800000)
    .toISOString()
    .slice(0, 16);
  return { local, days: [today, tomorrow], start, finish: suggestFinish(start, [today, tomorrow]) };
}
export function suggestFinish(start: string, days: string[]) {
  return days.flatMap((day) => [day + "T06:00", day + "T18:00"]).find((time) => time > start) ?? "";
}
export function worker(name = "") {
  return { id: crypto.randomUUID(), name, insurer: "", policy: "", expiry: "" };
}
export function blankDailyDraft(directory: Directory, now: string): Draft {
  const area = directory.areas.length === 1 ? directory.areas[0] : undefined;
  const time = area && plantTime(now, area.zone);
  return {
    id: crypto.randomUUID(),
    revision: 0,
    areaId: area?.id ?? "",
    requesterId: directory.requesterId,
    content: {
      employeeId: "",
      contractorId: "",
      spot: "",
      unitId: "",
      photo: "",
      description: "",
      tools: "",
      workers: [worker()],
      activities: [],
      answers: [],
      catalog: directory.safetyCatalog.version,
      step: 0,
      start: time?.start ?? "",
      finish: time?.finish ?? "",
      finishOverridden: false,
    },
  };
}
