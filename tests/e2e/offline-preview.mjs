import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

const draftsPath = "/api/daily-drafts";
const vehiclesPath = "/api/vehicle-permits";

function editableDraft({ sampleChecksReplaced, unitNeedsSelection, ...draft }) {
  return draft;
}

export async function exerciseManagedOfflinePreview({
  browser, member, origin, deviceKey, sample, sql, operator, areaName, withVehicles, plantClock,
}) {
  const context = await browser.newContext({
    baseURL: origin, storageState: await member.context().storageState(),
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const id = randomUUID();
  const vehicleIds = new Set();
  const realRead = (path) => member.request.get(origin + path);
  const realPut = (draft) => member.request.put(origin + draftsPath, { headers: { origin }, data: draft });
  const getDraft = async () => {
    const response = await realRead(draftsPath + "/" + id);
    await expect(response).toBeOK();
    return editableDraft(await response.json());
  };
  const draftRow = "#permit-row-" + id;
  const openRequests = async () => {
    const destination = new URL("/workspace#my-requests", origin).href;
    if (page.url() === destination) await page.reload();
    else await page.goto(destination);
  };
  const dailyAttempts = [];
  let dailyNetwork = "available";
  const vehicleAttempts = [];
  let vehicleNetwork = "unavailable";
  let setupWait;
  let simulateRestricted = false;
  const attemptedDecisions = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && path === "/api/daily-permits")
      attemptedDecisions.push(path);
  });
  await context.route("**/api/daily-drafts", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    const draft = route.request().postDataJSON();
    if (draft.id !== id) return route.continue();
    dailyAttempts.push(draft);
    if (dailyNetwork === "unavailable")
      return route.fulfill({ status: 503, json: { code: "TEST_OUTAGE", title: "Draft endpoint unavailable" } });
    if (dailyNetwork === "drop-reply") {
      dailyNetwork = "available";
      const response = await route.fetch();
      await expect(response).toBeOK();
      return route.abort("connectionreset");
    }
    return route.continue();
  });
  await context.route("**/api/setup", async (route) => {
    if (setupWait) await setupWait;
    if (simulateRestricted)
      return route.fulfill({ json: { stage: "member-restricted", license: { status: "clock-untrusted" } } });
    return route.continue();
  });
  await page.route("**/api/vehicle-permits/*/actions", async (route) => {
    const body = route.request().postDataJSON();
    vehicleAttempts.push(body);
    vehicleIds.add(new URL(route.request().url()).pathname.split("/")[3]);
    if (vehicleNetwork === "unavailable")
      return route.fulfill({ status: 503, json: { code: "TEST_OUTAGE", title: "Vehicle endpoint unavailable" } });
    return route.continue();
  });

  try {
    await test.step("Enroll the managed browser over local HTTPS", async () => {
      await openRequests();
      const enrollment = page.getByText("Enable offline drafts on a managed device", { exact: true });
      await enrollment.click();
      const field = page.getByLabel("Enrollment code from plant IT");
      const enable = page.getByRole("button", { name: "Enable offline drafts", exact: true });
      await field.fill("incorrect-fixture-key");
      await enable.click();
      await expect(page.getByText("Use the enrollment code supplied by plant IT.")).toBeVisible();
      await field.fill(deviceKey);
      await enable.click();
      await expect(enrollment).toHaveCount(0);
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      await page.reload();
      await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    });

    await test.step("Recover a Daily Work draft and its photos after an offline reload", async () => {
      const original = "Managed preview Daily Work";
      const changed = "Managed preview Daily Work after disconnect";
      const existingPhotos = sample.content.photos.slice(0, 1);
      await expect(await realPut({
        ...sample, id, revision: 0,
        content: { ...sample.content, description: original, step: 1, photos: existingPhotos },
      })).toBeOK();
      await openRequests();
      await page.getByRole("button", { name: new RegExp(original + ".*Draft") }).click();
      const description = page.getByLabel("Work description");
      await expect(description).toHaveValue(original);
      await page.evaluate(() => {
        navigator.mediaDevices.getUserMedia = async () => {
          const canvas = document.createElement("canvas");
          canvas.width = 160;
          canvas.height = 120;
          const painter = canvas.getContext("2d");
          const stream = canvas.captureStream(10);
          requestAnimationFrame(() => {
            painter.fillStyle = "#295681";
            painter.fillRect(0, 0, canvas.width, canvas.height);
          });
          return stream;
        };
      });
      dailyNetwork = "unavailable";
      await context.setOffline(true);
      await description.fill(changed);
      const steps = page.getByRole("navigation", { name: "Draft sections" });
      await steps.getByRole("button", { name: "Location", exact: true }).click();
      await page.getByRole("button", { name: "Take photo", exact: true }).click();
      await page.getByRole("button", { name: "Capture photo", exact: true }).click();
      const capture = page.getByRole("img", { name: `Worksite photo ${existingPhotos.length + 1}`, exact: true });
      await expect(capture).toBeVisible();
      const photoSrc = await capture.getAttribute("src");
      const capturedPhoto = photoSrc.split(",")[1];
      await steps.getByRole("button", { name: "Job & crew", exact: true }).click();
      await expect(page.getByText("Saved on this device. Waiting for connection.")).toBeVisible();
      expect((await getDraft()).content).toMatchObject({ description: original, photos: existingPhotos });
      await page.reload();
      await expect(page.getByRole("heading", { name: "Plant server unreachable" })).toBeVisible();
      await expect(page.getByText(changed, { exact: false })).toHaveCount(0);
      const cookies = await context.cookies();
      await context.clearCookies();
      await context.addCookies(cookies.filter(({ name }) => name === "__Host-ptw-managed-drafts"));
      await context.setOffline(false);
      await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
      await expect(page.getByText(changed, { exact: false })).toHaveCount(0);
      await context.addCookies(cookies);
      await openRequests();
      await page.getByRole("button", { name: `Daily Work draft · ${changed} · Saved on this device` }).click();
      await expect(description).toHaveValue(changed);
      await steps.getByRole("button", { name: "Location", exact: true }).click();
      await expect(capture).toHaveAttribute("src", photoSrc);
      dailyNetwork = "drop-reply";
      await expect(page.getByText("Synced to plant", { exact: true })).toBeVisible({ timeout: 25000 });
      const synced = await getDraft();
      expect(synced.content).toMatchObject({ description: changed, photos: [...existingPhotos, capturedPhoto] });
      const operations = new Map(dailyAttempts.filter(({ operationId }) => operationId)
        .map(({ operationId, revision }) => [operationId, revision]));
      expect(operations.size).toBeGreaterThan(0);
      expect(sql(`select count(*) from daily_permit_revisions where permit_id = '${id}'`)).toBe("0");
      expect(sql(`select count(*) from daily_draft_receipts where draft_id = '${id}'`)).toBe(String(synced.revision - 1));
      expect(new Set(dailyAttempts.map(({ operationId }) => operationId)).size).toBeLessThan(dailyAttempts.length);
      const { draftCheckpoint } = dailyAttempts.at(-1);
      for (const [request, scope] of [
        [member.request, draftCheckpoint],
        [page.request, { ...draftCheckpoint, storageScope: randomUUID() }],
      ]) {
        const rejected = await request.put(origin + draftsPath, {
          headers: { origin }, data: { ...synced, operationId: randomUUID(), draftCheckpoint: scope },
        });
        expect(rejected.status()).toBe(403);
        expect(await rejected.json()).toMatchObject({ code: "DRAFT_DEVICE_SCOPE" });
      }
    });

    await test.step("Reopen an acknowledged draft, reverify after reconnect, and recover from temporary clock distrust", async () => {
      const steps = page.getByRole("navigation", { name: "Draft sections" });
      await steps.getByRole("button", { name: "Job & crew", exact: true }).click();
      await expect(page.getByText("Synced to plant", { exact: true })).toBeVisible({ timeout: 25000 });
      await page.getByRole("button", { name: "Save draft", exact: true }).click();
      await page.locator(draftRow).click();
      const description = page.getByLabel("Work description");
      await expect(description).toBeEditable();
      const started = dailyAttempts.length;
      const changed = "Second offline save after reopening";
      await context.setOffline(true);
      await description.fill(changed);
      await expect(page.getByText("Saved on this device. Waiting for connection.")).toBeVisible();
      const previous = (await getDraft()).content.description;
      let allowSetup;
      setupWait = new Promise((resolve) => { allowSetup = resolve; });
      const setupRequest = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/setup");
      await context.setOffline(false);
      await setupRequest;
      try {
        await expect(page.getByText("Saved on this device. Waiting for connection.")).toBeVisible();
        expect(dailyAttempts).toHaveLength(started);
        expect((await getDraft()).content.description).toBe(previous);
        if (plantClock) await plantClock(false);
        else simulateRestricted = true;
      } finally {
        setupWait = undefined;
        allowSetup();
      }
      try {
        await expect(page.getByRole("heading", { name: "Access restricted", exact: true })).toBeVisible();
        await expect(page.getByText(changed, { exact: false })).toHaveCount(0);
      } finally {
        if (plantClock) await plantClock(true);
        simulateRestricted = false;
      }
      await openRequests();
      await expect.poll(async () => (await getDraft()).content.description, { timeout: 25000 }).toBe(changed);
    });

    await test.step("Reject a stale editor's write when a newer edit exists in the same browser", async () => {
      dailyNetwork = "unavailable";
      await openRequests();
      await page.locator(draftRow).click();
      const description = page.getByLabel("Work description");
      await description.fill("First tab saved this device version");
      await expect(page.getByText("Saved on this device. Waiting to sync.")).toBeVisible();
      const second = await context.newPage();
      try {
        await second.goto("/workspace#my-requests");
        await second.getByRole("button", { name: /Daily Work draft · First tab saved/ }).click();
        await second.getByLabel("Work description").fill("Second tab saved newer edits");
        await expect(second.getByText("Saved on this device. Waiting to sync.")).toBeVisible();
        await page.getByRole("button", { name: "Save draft", exact: true }).click();
        await expect(page.getByText("This draft changed in another tab. Reopen it to review the saved changes.").first()).toBeVisible();
        expect((await getDraft()).content.description).toBe("Second offline save after reopening");
      } finally {
        await second.close();
        dailyNetwork = "available";
      }
      await expect.poll(async () => (await getDraft()).content.description, { timeout: 25000 }).toBe("Second tab saved newer edits");
      await openRequests();
      await page.locator(draftRow).click();
      await expect(page.getByLabel("Work description")).toHaveValue("Second tab saved newer edits");
    });

    await test.step("Keep both versions and apply reviewed device edits after a conflict", async () => {
      const steps = page.getByRole("navigation", { name: "Draft sections" });
      await steps.getByRole("button", { name: "Job & crew", exact: true }).click();
      await expect.poll(async () => (await getDraft()).content.step).toBe(1);
      const current = await getDraft();
      const description = page.getByLabel("Work description");
      await context.setOffline(true);
      await description.fill("Device version retained after conflict");
      await expect(page.getByText("Saved on this device. Waiting for connection.")).toBeVisible();
      await expect(await realPut({ ...current, content: { ...current.content, description: "Plant version from another editor" } })).toBeOK();
      await context.setOffline(false);
      await expect(page.getByText("Needs review", { exact: true })).toBeVisible({ timeout: 25000 });
      await expect(description).toHaveValue("Device version retained after conflict");
      expect((await getDraft()).content.description).toBe("Plant version from another editor");
      expect(attemptedDecisions).toEqual([]);
      await openRequests();
      await page.getByText("Compare with plant version", { exact: true }).click();
      await expect(page.getByText(/Plant version .*Plant version from another editor/)).toBeVisible();
      page.once("dialog", (dialog) => dialog.accept());
      await page.getByRole("button", { name: "Use device version", exact: true }).click();
      await expect.poll(async () => (await getDraft()).content.description, { timeout: 25000 }).toBe("Device version retained after conflict");
    });

    if (withVehicles) await test.step("Sync Vehicle Entry preparation without driver details or a gate action", async () => {
      await openRequests();
      await page.getByRole("button", { name: "New Permit", exact: true }).click();
      await page.getByRole("dialog", { name: "New Permit" })
        .getByRole("button", { name: "Vehicle Entry Permit" }).click();
      await page.getByRole("button", { name: "Select areas", exact: true }).click();
      await page.getByRole("checkbox", { name: areaName }).check();
      await page.getByRole("button", { name: "Done", exact: true }).click();
      const steps = page.getByRole("navigation", { name: "Draft sections" });
      await steps.getByRole("button", { name: "Vehicle", exact: true }).click();
      await page.getByLabel("Driver name (if known)").fill("Transient driver details");
      await context.setOffline(true);
      await page.getByLabel("Purpose of entry").fill("Managed preview vehicle delivery");
      await expect(page.getByText("Saved on this device. Waiting for connection.")).toBeVisible();
      await steps.getByRole("button", { name: "Review", exact: true }).click();
      await expect(page.getByRole("button", { name: "Submit to Security" })).toBeDisabled();
      await steps.getByRole("button", { name: "Vehicle", exact: true }).click();
      vehicleNetwork = "available";
      await context.setOffline(false);
      await expect(page.getByText("Synced to plant", { exact: true })).toBeVisible({ timeout: 25000 });
      await expect(page.getByLabel("Purpose of entry")).toHaveValue("Managed preview vehicle delivery");
      expect(vehicleIds.size).toBe(1);
      const vehicleId = [...vehicleIds][0];
      const path = vehiclesPath + "/" + vehicleId;
      const response = await realRead(path);
      await expect(response).toBeOK();
      const plantDraft = await response.json();
      expect(plantDraft).toMatchObject({
        status: "draft", content: { purpose: "Managed preview vehicle delivery", arrival: { driver: "" } },
      });
      expect(vehicleAttempts.every(({ action, draft }) => action === "save" && draft.arrival.driver === "")).toBe(true);

      const post = (request, id, data) => request.post(origin + vehiclesPath + "/" + id + "/actions", { headers: { origin }, data });
      const checkpoint = { ...vehicleAttempts.at(-1), operationId: randomUUID(), version: 0 };
      for (const invalid of [
        [member.request, checkpoint.draftCheckpoint],
        [page.request, { ...checkpoint.draftCheckpoint, requesterId: randomUUID() }],
        [page.request, { ...checkpoint.draftCheckpoint, storageScope: randomUUID() }],
      ]) {
        const rejected = await post(invalid[0], randomUUID(), { ...checkpoint, draftCheckpoint: invalid[1] });
        expect(rejected.status()).toBe(403);
        expect(await rejected.json()).toMatchObject({ code: "DRAFT_DEVICE_SCOPE" });
      }
      await page.getByLabel("Driver name (if known)").fill("Driver already saved at the plant");
      await page.getByRole("button", { name: "Save draft", exact: true }).click();
      await expect(page.getByRole("heading", { name: "My Requests", exact: true })).toBeVisible();
      await page.locator("#permit-row-" + vehicleId).click();
      await page.getByRole("button", { name: "Vehicle", exact: true }).click();
      await expect(page.getByLabel("Driver name (if known)")).toHaveValue("Driver already saved at the plant");
      await context.setOffline(true);
      const revisedPurpose = "Vehicle purpose recovered without replacing driver data";
      await page.getByLabel("Purpose of entry").fill(revisedPurpose);
      await expect(page.getByText("Saved on this device. Waiting for connection.")).toBeVisible();
      vehicleNetwork = "unavailable";
      await context.setOffline(false);
      await openRequests();
      let allowDetail;
      const delayedDetail = new Promise((resolve) => { allowDetail = resolve; });
      await page.route("**" + path, async (route) => { await delayedDetail; await route.continue(); });
      try {
        await page.getByRole("button", { name: new RegExp("Vehicle Entry draft · " + revisedPurpose) }).click();
        await expect(page.getByLabel("Purpose of entry")).toHaveValue(revisedPurpose);
      } finally {
        allowDetail();
        vehicleNetwork = "available";
      }
      await expect(page.getByLabel("Driver name (if known)")).toHaveValue("Driver already saved at the plant");
      await page.getByRole("button", { name: "Save draft", exact: true }).click();
      await expect(page.getByRole("heading", { name: "My Requests", exact: true })).toBeVisible({ timeout: 25000 });
      expect(await (await realRead(path)).json()).toMatchObject({
        content: { purpose: revisedPurpose, arrival: { driver: "Driver already saved at the plant" } },
      });
    });

    await test.step("Pause writes while reads remain available during a plant contingency", async () => {
      const metadata = { operator: "Preview operator", lead: "Preview plant lead", reason: "Offline preview rehearsal F-1" };
      const paused = await operator("pause-digital-permits", metadata);
      expect(paused.code, paused.stderr).toBe(0);
      try {
        const current = await getDraft();
        const response = await realPut(current);
        expect(response.status()).toBe(409);
        expect(await response.json()).toMatchObject({ code: "PLANT_CONTINGENCY" });
        await openRequests();
        await expect(page.getByText("Digital permit actions paused")).toBeVisible();
        await expect(page.locator(draftRow)).toBeVisible();
        await expect(page.getByRole("button", { name: "New Permit", exact: true })).toBeDisabled();
      } finally {
        const reopened = await operator("reopen-digital-permits", {
          ...metadata, verifier: "Preview verifier", reconciliation: "Preview rehearsal F-1 verified",
        });
        expect(reopened.code, reopened.stderr).toBe(0);
      }
      await openRequests();
      await expect(page.getByRole("heading", { name: "My Requests", exact: true })).toBeVisible();
    });
  } finally {
    await context.close();
    for (const vehicleId of vehicleIds) {
      sql(`delete from vehicle_events where vehicle_id = '${vehicleId}';
        delete from vehicle_permits where id = '${vehicleId}'`);
    }
    sql(`delete from daily_draft_receipts where draft_id = '${id}';
      delete from daily_drafts where id = '${id}'`);
  }
}
