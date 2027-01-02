import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import safetyCatalog from "../../apps/api/src/daily-safety-catalog.json" with { type: "json" };

async function fixture(context) {
  const employeeId = randomUUID();
  const storageScope = randomUUID();
  const areaId = randomUUID();
  const plantId = randomUUID();
  const unitId = randomUUID();
  const area = { id: areaId, name: "Utilities", plant: "Test plant", zone: "Asia/Kolkata",
    owner: "Area Owner", ownerId: null, ownerCovered: true, safety: "Safety", safetyId: null,
    editable: true, canSubmit: true, units: [{ id: unitId, name: "Pump Room", path: ["Pump Room"] }],
  };
  const state = { allowUpload: false, loseReply: false };
  const calls = [];
  const receipts = new Map();
  const accepted = new Map();
  await context.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const now = new Date().toISOString();
    const ok = (json) => route.fulfill({ json, headers: { "cache-control": "no-store" } });
    switch (url.pathname) {
      case "/api/health/ready": return ok({ ready: true });
      case "/api/setup": return ok({
        stage: "member", account: { name: "Test requester", email: "requester@example.test" },
        employeeWorkspace: { companyName: "Test plant", employeeId, storageScope,
          canCreate: true, canReview: false, draftAreaIds: [areaId], vehicleEntry: true,
          offlineDrafts: { installationId: storageScope, enrolled: true, editForMs: 1800000 },
        },
      });
      case "/api/permit-requests": return ok({ employeeId, serverTime: now,
        view: "drafts", counts: { all: 0, drafts: 0, progress: 0 }, page: 1, pageSize: 20, total: 0, records: [],
      });
      case "/api/daily-drafts":
        if (method === "GET") return ok({
          requesterId: employeeId, requester: "Test requester", now, employees: [], contractors: [],
          areas: [area], safetyCatalog, submissionEnabled: true, unavailableDrafts: 0, drafts: [],
        });
        break;
      case "/api/vehicle-permits/options": return ok({
        plants: [{ id: plantId, name: "Test plant", zone: "Asia/Kolkata" }],
        areas: [{ id: areaId, plantId, name: "Utilities" }], contractors: [], works: [], security: [],
      });
      default: break;
    }
    if (method === "PUT" && url.pathname === "/api/daily-drafts" ||
        method === "POST" && url.pathname.endsWith("/actions")) {
      const body = route.request().postDataJSON();
      calls.push(body);
      if (!state.allowUpload) return route.fulfill({ status: 503, json: { title: "Plant unavailable" } });
      const vehicle = body.action === "save";
      const id = vehicle ? url.pathname.split("/")[3] : body.id;
      if (receipts.has(body.operationId)) return ok(receipts.get(body.operationId));
      const revision = (accepted.get(id)?.revision ?? 0) + 1;
      const receipt = vehicle ? { id, version: revision, status: "draft" } : { revision };
      receipts.set(body.operationId, receipt);
      accepted.set(id, { body, revision });
      if (state.loseReply) {
        state.loseReply = false;
        return route.abort("connectionreset");
      }
      return ok(receipt);
    }
    return route.fulfill({ status: 404, json: { title: "Unavailable", code: "NOT_FOUND" } });
  });
  return { accepted, calls, state };
}

async function newPermit(page, name) {
  await page.goto("/workspace#my-requests");
  await page.getByRole("button", { name: "New Permit", exact: true }).click();
  await page.getByRole("dialog", { name: "New Permit" }).getByRole("button", { name, exact: true }).click();
}

test("Managed Daily Work draft survives a reload and safely retries a lost reply", async ({ page, context }) => {
  const { accepted, calls, state } = await fixture(context);
  await context.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 160;
      canvas.height = 120;
      const painter = canvas.getContext("2d");
      const stream = canvas.captureStream(12);
      const timer = setInterval(() => {
        if (stream.getVideoTracks()[0]?.readyState !== "live") return clearInterval(timer);
        painter.fillStyle = "#437267";
        painter.fillRect(0, 0, 160, 120);
      }, 50);
      return stream;
    };
  });
  await newPermit(page, "Daily Work Permit");
  const worksite = page.getByPlaceholder("Bay, line or worksite");
  await expect(worksite).toBeVisible();
  await context.setOffline(true);
  await worksite.fill("Pump bay checkpoint");
  await page.getByRole("button", { name: "Take photo", exact: true }).click();
  await page.getByRole("button", { name: "Capture photo", exact: true }).click();
  const photo = page.getByRole("button", { name: "View worksite photo 1" });
  await expect(photo).toBeVisible();
  await expect(page.getByText("Saved on this device. Waiting for connection.")).toBeVisible();
  expect(accepted.size).toBe(0);

  await context.setOffline(false);
  await page.reload();
  await page.getByRole("button", { name: "Daily Work draft · Pump bay checkpoint · Saved on this device", exact: true }).click();
  await expect(worksite).toHaveValue("Pump bay checkpoint");
  await expect(photo).toBeVisible();
  state.loseReply = true;
  state.allowUpload = true;
  await expect(page.getByText("Synced to plant", { exact: true })).toBeVisible({ timeout: 18000 });
  expect(accepted.size).toBe(1);
  expect([...accepted.values()][0]?.revision).toBe(1);
  expect(calls.filter((body) => body.operationId === [...accepted.values()][0]?.body.operationId).length).toBeGreaterThan(1);
  expect([...accepted.values()][0]?.body.content.spot).toBe("Pump bay checkpoint");
  expect([...accepted.values()][0]?.body.content.photos[0]).toBeTruthy();
});

test("Managed Vehicle Entry draft keeps requester details and excludes driver data from sync", async ({ page, context }) => {
  const { accepted, state } = await fixture(context);
  await newPermit(page, "Vehicle Entry Permit");
  await page.getByRole("button", { name: "Select areas", exact: true }).click();
  await page.getByRole("checkbox", { name: /Utilities/ }).check();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("navigation", { name: "Draft sections" }).getByRole("button", { name: "Vehicle", exact: true }).click();
  const purpose = page.getByLabel("Purpose of entry");
  await page.getByLabel("Driver name (if known)").fill("Driver identity fixture");
  await context.setOffline(true);
  await purpose.fill("Receive parts at the gate");
  await expect(page.getByText("Saved on this device. Waiting for connection.")).toBeVisible();
  await expect(purpose).toHaveValue("Receive parts at the gate");
  const section = page.getByRole("navigation", { name: "Draft sections" });
  await section.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByRole("button", { name: "Submit to Security" })).toBeDisabled();
  await section.getByRole("button", { name: "Vehicle", exact: true }).click();
  await context.setOffline(false);
  state.allowUpload = true;
  await expect(page.getByText("Synced to plant", { exact: true })).toBeVisible({ timeout: 18000 });
  await expect(purpose).toHaveValue("Receive parts at the gate");
  expect([...accepted.values()][0]?.body.draft.arrival.driver).toBe("");
  expect([...accepted.values()][0]?.body.draft.purpose).toBe("Receive parts at the gate");
});
