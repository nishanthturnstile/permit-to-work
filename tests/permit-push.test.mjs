import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";

const script = readFileSync(new URL("../apps/web/public/permit-push.js", import.meta.url), "utf8");
const origin = "https://plant.example.test";

function pushWorker(windows = []) {
  const handlers = new Map();
  const displayed = [];
  const opened = [];
  runInNewContext(script, { URL, URLSearchParams, MessageChannel, clearTimeout, setTimeout, self: {
    location: { origin },
    registration: {
      showNotification: async (title, options) => displayed.push({ title, ...options }),
    },
    clients: {
      matchAll: async () => windows,
      openWindow: async url => opened.push(new URL(url)),
    },
    addEventListener: (name, listener) => handlers.set(name, listener),
  } });
  async function dispatch(type, data) {
    let done;
    handlers.get(type)({ ...data, waitUntil(promise) { done = promise; } });
    assert.ok(done);
    await done;
  }
  return {
    displayed, opened,
    push: message => dispatch("push", { data: { json: () => message } }),
    malformedPush: () => dispatch("push", { data: { json: () => { throw new Error("Invalid JSON"); } } }),
    click: () => dispatch("notificationclick", { notification: { ...displayed.at(-1), close() {} } }),
  };
}

test("an alert opens the plant workspace with only its opaque notice reference", async () => {
  const worker = pushWorker();
  const notice = randomUUID();
  await worker.push({ title: "Safety review needed", notice, tag: "reviews", reason: "private", url: "https://example.org" });
  assert.equal(worker.displayed[0].title, "Safety review needed");
  assert.doesNotMatch(JSON.stringify(worker.displayed), /private|example.org/);
  await worker.click();
  assert.equal(worker.opened[0].origin, origin);
  assert.equal(worker.opened[0].pathname, "/workspace");
  assert.equal(worker.opened[0].search, "");
  assert.equal(worker.opened[0].hash, "#notice=" + notice);
});

test("a grouped notification focuses the existing app without reloading an edit", async () => {
  let focused = false;
  const messages = [];
  const client = {
    url: origin + "/workspace#my-requests",
    focus: async () => { focused = true; return client; },
    postMessage: (message, [port]) => {
      messages.push(message);
      port.postMessage("received");
      port.close();
    },
  };
  const worker = pushWorker([client]);
  await worker.push({ title: "Permits need review", tag: "reviews" });
  await worker.click();
  assert.ok(focused);
  assert.equal(worker.opened.length, 0);
  assert.equal(messages[0].notice, "inbox");
});

test("an unresponsive tab and an invalid notice reference fall back to the inbox", async () => {
  const worker = pushWorker([{ url: origin + "/workspace", postMessage(_, [port]) { port.close(); } }]);
  await worker.push({ title: "Check permits", tag: "reviews", notice: "https://example.org" });
  await worker.click();
  assert.equal(worker.opened[0].href, origin + "/workspace#notice=inbox");
});

test("malformed push data still produces a generic visible alert", async () => {
  const worker = pushWorker();
  await worker.malformedPush();
  assert.equal(worker.displayed[0].title, "Permit to Work");
  assert.equal(worker.displayed[0].data.notice, "inbox");
});
