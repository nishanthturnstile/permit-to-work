import { createECDH, randomBytes } from "node:crypto";
import { expect } from "@playwright/test";

// The disposable Compose network has no external push worker. Exercise its actual
// claims, scope checks, retry receipts and payloads using a deterministic transport.
export async function enableTestPhone(reviewer, post) {
  const endpoint = "https://fcm.googleapis.com/fcm/send/synthetic-reviewer";
  const keys = { p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
    auth: randomBytes(16).toString("base64url") };
  // Keep the built service worker and application. Simulate the browser's
  // permission and subscription transport so this test never contacts a vendor push service.
  const installTestTransport = ({ endpoint, keys }) => {
    // Headless Chromium denies notifications even after grantPermissions.
    Object.defineProperty(Notification, "permission", {
      configurable: true,
      get: () => sessionStorage.getItem("testPermission") || "default",
    });
    Notification.requestPermission = async () => {
      sessionStorage.setItem("testPermission", "granted");
      return "granted";
    };
    ServiceWorkerRegistration.prototype.getNotifications = async () => [];
    const subscription = {
      endpoint,
      get options() {
        const value = sessionStorage.getItem("testSubscribed").replaceAll("-", "+").replaceAll("_", "/");
        return { applicationServerKey: Uint8Array.from(atob(value), char => char.charCodeAt(0)).buffer };
      },
      toJSON: () => ({ endpoint, keys }),
      unsubscribe: async () => { sessionStorage.removeItem("testSubscribed"); return true; },
    };
    PushManager.prototype.getSubscription = async () => sessionStorage.getItem("testSubscribed") ? subscription : null;
    PushManager.prototype.subscribe = async ({ userVisibleOnly, applicationServerKey }) => {
      if (!userVisibleOnly || !applicationServerKey) throw new Error("Missing subscription options");
      sessionStorage.setItem("testSubscribed", applicationServerKey);
      return subscription;
    };
  };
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
  const change = action => post(gate, "/api/notifications/device", { action, endpoint, keys });
  expect((await change("enable")).status()).toBe(200);
  return async () => expect((await change("disable")).status()).toBe(200);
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
