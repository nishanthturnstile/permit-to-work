import { createECDH, randomBytes } from "node:crypto";
import { expect } from "@playwright/test";

function installTestTransport({ endpoint, keys, publicKey }) {
  if (location.origin === "null") return;
  const shared = Boolean(publicKey);
  const storage = shared ? localStorage : sessionStorage;
  if (publicKey && !storage.getItem("testPhoneInitialized")) {
    storage.setItem("testPhoneInitialized", "true");
    storage.setItem("testPermission", "granted");
    storage.setItem("testSubscribed", publicKey);
  }
  // Headless Chromium denies notifications even after grantPermissions.
  Object.defineProperty(Notification, "permission", {
    configurable: true,
    get: () => storage.getItem("testPermission") || "default",
  });
  Notification.requestPermission = async () => {
    storage.setItem("testPermission", "granted");
    return "granted";
  };
  ServiceWorkerRegistration.prototype.getNotifications = async () => [];
  const subscription = {
    endpoint,
    get options() {
      const value = storage.getItem("testSubscribed").replaceAll("-", "+").replaceAll("_", "/");
      return { applicationServerKey: Uint8Array.from(atob(value), char => char.charCodeAt(0)).buffer };
    },
    toJSON: () => ({ endpoint, keys }),
    unsubscribe: async () => { storage.removeItem("testSubscribed"); return true; },
  };
  PushManager.prototype.getSubscription = async () => storage.getItem("testSubscribed") ? subscription : null;
  PushManager.prototype.subscribe = async ({ userVisibleOnly, applicationServerKey }) => {
    if (!userVisibleOnly || !applicationServerKey) throw new Error("Missing subscription options");
    storage.setItem("testSubscribed", applicationServerKey);
    return subscription;
  };
}

// The disposable Compose network has no external push worker. Exercise its actual
// claims, scope checks, retry receipts and payloads using a deterministic transport.
export async function enableTestPhone(reviewer, post) {
  const endpoint = "https://fcm.googleapis.com/fcm/send/synthetic-reviewer";
  const keys = { p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
    auth: randomBytes(16).toString("base64url") };
  // Keep the built service worker and application. Simulate the browser's
  // permission and subscription transport so this test never contacts a vendor push service.
  await reviewer.addInitScript(installTestTransport, { endpoint, keys });
  await reviewer.evaluate(installTestTransport, { endpoint, keys });
  await expect.poll(() => reviewer.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active)).toBe(true);
  await reviewer.getByRole("button", { name: /^Account menu/ }).click({ timeout: 5000 });
  await reviewer.getByRole("menuitem", { name: "Phone alerts" }).click({ timeout: 5000 });
  const panel = reviewer.getByRole("dialog", { name: "Phone alerts" });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Enable alerts on this phone");
  await panel.getByRole("button", { name: "Enable alerts on this phone" }).click({ timeout: 5000 });
  await expect(panel.getByRole("button", { name: "Send test alert" })).toBeEnabled();
  await panel.getByRole("button", { name: /Turn off/ }).click({ timeout: 5000 });
  await panel.getByRole("button", { name: "Enable alerts on this phone" }).click({ timeout: 5000 });
  await expect(panel.getByRole("button", { name: "Send test alert" })).toBeEnabled();
  await reviewer.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  const device = (action, url = endpoint) => post(reviewer, "/api/notifications/device", { action, endpoint: url, keys });
  expect((await device("enable", "https://example.invalid/device")).status()).toBe(400);
  expect((await device("enable")).status()).toBe(200);
  expect((await device("enable")).status()).toBe(200);
  expect(await (await device("status")).json()).toEqual({ enabled: true });
  return device;
}

export function exerciseDelivery(compose) {
  const output = compose("exec", "-T", "api", "node", "--input-type=module", "-e", `
    import { openDatabase } from "./dist/db/database.js";
    import { deliverNext, enqueueDue } from "./dist/push-delivery.js";
    import { plantClock } from "./dist/license.js";
    import assert from "node:assert/strict";
    const { db, pool } = openDatabase();
    const clock = plantClock(process.env.PTW_CLOCK_STATUS_FILE);
    try {
      await enqueueDue(db, clock);
      await enqueueDue(db, clock);
      const sent = [];
      const simulate = async (_, message) => {
        // A recovery command cannot begin while a delivery is in flight.
        const { rows } = await pool.query("select pg_try_advisory_xact_lock(728641, 3) as acquired");
        sent.push(message);
        assert.equal(rows[0].acquired, false);
        return sent.length === 1 ? 503 : 201;
      };
      assert.equal(await deliverNext(db, async () => ({ now: new Date(), trusted: false }), simulate), false);

      // A decision may commit after a job is claimed and before the worker sends it.
      const { rows: [handoff] } = await pool.query("select d.id, n.permit_id, n.revision from push_deliveries d join daily_notifications n on n.id = d.notice_id where n.kind = 'area_owner' and d.outcome is null");
      let reads = 0;
      try {
        assert.equal(await deliverNext(db, async () => {
          if (++reads === 2) await pool.query("update daily_permit_revisions set status = 'safety' where permit_id = $1 and revision = $2", [handoff.permit_id, handoff.revision]);
          return clock();
        }, simulate), true);
        assert.equal(sent.length, 0);
        const { rows: [completed] } = await pool.query("select outcome from push_deliveries where id = $1", [handoff.id]);
        assert.equal(completed.outcome, "superseded");
      } finally {
        await pool.query("update daily_permit_revisions set status = 'area_owner' where permit_id = $1 and revision = $2", [handoff.permit_id, handoff.revision]);
        await pool.query("update push_deliveries set outcome = null, attempts = 0, next_attempt = now() - interval '1 second' where id = $1", [handoff.id]);
      }

      assert.equal(await deliverNext(db, clock, simulate), true);
      assert.equal(await deliverNext(db, clock, simulate), false);
      await pool.query("update push_deliveries set next_attempt = now() - interval '1 second' where outcome is null");
      assert.equal(await deliverNext(db, clock, simulate), true);
      await enqueueDue(db, clock);
      assert.equal(await deliverNext(db, clock, simulate), false);
      assert.equal(sent.length, 2);
      assert.equal(sent[0].notice, sent[1].notice);
      assert.equal(sent[0].title, "Area Owner review needed");
      assert.deepEqual(Object.keys(sent[0]).sort(), ["notice", "tag", "title", "ttl", "urgent"]);
      console.log("accepted");
    } finally { await pool.end(); }
  `);
  expect(output).toBe("accepted");
}

export async function enableGatePhone(gate, post) {
  const endpoint = "https://web.push.apple.com/synthetic-gate";
  const keys = { p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
    auth: randomBytes(16).toString("base64url") };
  const summary = await gate.request.get("/api/notifications");
  expect(summary.status()).toBe(200);
  const { publicKey } = await summary.json();
  expect(publicKey).toBeTruthy();
  const transport = { endpoint, keys, publicKey };
  // The gate test reloads the workspace and opens a second tab in the same browser.
  // Model a real subscription across those tabs so reconciliation keeps the device.
  await gate.context().addInitScript(installTestTransport, transport);
  if (gate.url() !== "about:blank") await gate.evaluate(installTestTransport, transport);
  const change = action => post(gate, "/api/notifications/device", { action, endpoint, keys });
  expect((await change("enable")).status()).toBe(200);
  return async () => {
    expect((await change("disable")).status()).toBe(200);
    await gate.evaluate(() => {
      localStorage.removeItem("testPermission");
      localStorage.removeItem("testSubscribed");
    });
  };
}

export function exerciseGateDelivery(compose, employeeId, heldWorkId) {
  const result = compose("exec", "-T", "api", "node", "--input-type=module", "-e", `
    import { openDatabase } from "./dist/db/database.js";
    import { deliverNext, enqueueDue } from "./dist/push-delivery.js";
    import { plantClock } from "./dist/license.js";
    import assert from "node:assert/strict";
    const { db, pool } = openDatabase();
    const clock = plantClock(process.env.PTW_CLOCK_STATUS_FILE);
    const sent = [];
    const send = async (_, payload) => { sent.push(payload); return 201; };
    try {
      const [employeeId, workId] = process.argv.slice(1);
      process.env.PTW_VEHICLE_DUTY_IDS = employeeId;
      process.env.PTW_VEHICLE_ENTRIES_ENABLED = "false";
      await enqueueDue(db, clock);
      assert.equal(await deliverNext(db, clock, send), false);
      process.env.PTW_VEHICLE_ENTRIES_ENABLED = "true";
      delete process.env.PTW_VEHICLE_DUTY_IDS;
      await enqueueDue(db, clock);
      await deliverNext(db, clock, send);
      assert.equal(sent.length, 0);
      process.env.PTW_VEHICLE_DUTY_IDS = employeeId;
      await pool.query("update daily_permit_revisions set status = 'held' where permit_id = $1", [workId]);
      try {
        await enqueueDue(db, clock);
        assert.equal(await deliverNext(db, clock, send), true);
        assert.equal(sent.length, 0);
      } finally {
        await pool.query("update daily_permit_revisions set status = 'approved' where permit_id = $1", [workId]);
      }
      await enqueueDue(db, clock);
      await pool.query("update push_deliveries set next_attempt = now() - interval '1 second' where outcome is null");
      assert.equal(await deliverNext(db, clock, send), true);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].title, "Check gate admission");
      assert.ok(sent[0].notice);
      const receipt = await pool.query("select count(*)::integer as count from daily_notifications where kind = 'vehicle_gate' and employee_id = $1", [employeeId]);
      assert.equal(receipt.rows[0].count, 1);
      assert.equal(await deliverNext(db, clock, send), false);
      console.log("accepted");
    } finally { await pool.end(); }
  `, employeeId, heldWorkId);
  expect(result).toBe("accepted");
}

export function exerciseLinkedHoldDelivery(compose, employeeId, vehicleId, responderGrantIds, workIds) {
  const result = compose("exec", "-T", "api", "node", "--input-type=module", "-e", `
    import { eq } from "drizzle-orm";
    import { openDatabase } from "./dist/db/database.js";
    import { companies, companyUsers, pushDevices } from "./dist/db/schema.js";
    import { deliverNext, enqueueDue } from "./dist/push-delivery.js";
    import { resolveNotice } from "./dist/daily-notifications.js";
    import { plantClock } from "./dist/license.js";
    import assert from "node:assert/strict";
    const { db, pool } = openDatabase();
    const clock = plantClock(process.env.PTW_CLOCK_STATUS_FILE);
    const sent = [];
    const send = async (_, payload) => { sent.push(payload); return 201; };
    const [employeeId, vehicleId, grants, jobs] = process.argv.slice(1);
    const grantIds = JSON.parse(grants);
    const workIds = JSON.parse(jobs);
    let changedGrants = [];
    try {
      const { rows: [notice] } = await pool.query("select id from daily_notifications where vehicle_id = $1 and employee_id = $2 and kind = 'vehicle_linked_hold'", [vehicleId, employeeId]);
      const [member] = await db.select().from(companyUsers).where(eq(companyUsers.id, employeeId));
      const [company] = await db.select().from(companies).where(eq(companies.id, member.companyId));
      const [device] = await db.select().from(pushDevices).where(eq(pushDevices.employeeId, employeeId));
      await pool.query("update daily_permit_revisions set status = 'safety' where permit_id = any($1::uuid[])", [workIds]);
      const access = { member, company, sessionId: device.sessionId, now: (await clock()).now,
        licenseStarts: new Date(0), licenseEnds: new Date("2100-01-01") };

      // A single hold notice still reaches the responder before their own job issues.
      process.env.PTW_VEHICLE_DUTY_IDS = employeeId;
      const responder = await resolveNotice(db, access, notice.id);
      assert.equal(responder?.actionable, true);
      assert.equal(responder?.vehicle, true);
      assert.equal(responder?.permit, vehicleId);
      delete process.env.PTW_VEHICLE_DUTY_IDS;
      assert.equal((await resolveNotice(db, access, notice.id))?.vehicle, true);

      // A linked-only requester waits for issue without losing the delivery receipt.
      const { rows: previous } = await pool.query("select id, valid_from::text from permit_area_assignments where id = any($1::uuid[])", [grantIds]);
      changedGrants = previous;
      await pool.query("update permit_area_assignments set valid_from = '2100-01-01' where id = any($1::uuid[])", [grantIds]);
      const pending = await resolveNotice(db, access, notice.id);
      assert.equal(pending?.vehicle, undefined);
      assert.equal(pending?.current, true);
      assert.equal(pending?.actionable, false);
      await enqueueDue(db, clock);
      assert.equal(await deliverNext(db, clock, send), true);
      assert.equal(sent.length, 0);
      const { rows: [deferred] } = await pool.query("select outcome, attempts from push_deliveries where notice_id = $1", [notice.id]);
      assert.deepEqual(deferred, { outcome: null, attempts: 0 });
      await pool.query("update daily_permit_revisions set status = 'approved' where permit_id = $1", [workIds[0]]);
      await pool.query("update push_deliveries set next_attempt = now() - interval '1 second' where notice_id = $1", [notice.id]);
      assert.equal(await deliverNext(db, clock, send), true);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].notice, notice.id);
      assert.equal(sent[0].title, "Linked work on hold");
      await enqueueDue(db, clock);
      assert.equal(await deliverNext(db, clock, send), false);
      console.log("accepted");
    } finally {
      await pool.query("update daily_permit_revisions set status = 'approved' where permit_id = any($1::uuid[])", [workIds]);
      for (const { id, valid_from } of changedGrants)
        await pool.query("update permit_area_assignments set valid_from = $2 where id = $1", [id, valid_from]);
      await pool.end();
    }
  `, employeeId, vehicleId, JSON.stringify(responderGrantIds), JSON.stringify(workIds));
  expect(result).toBe("accepted");
}
