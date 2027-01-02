import { createECDH } from "node:crypto";
import { lookup } from "node:dns";
import { readFileSync } from "node:fs";
import { Agent } from "node:https";
import { BlockList } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { getVapidHeaders, sendNotification, WebPushError } from "web-push";
import { required } from "./config.js";
import { databaseReady, openDatabase } from "./db/database.js";
import { plantClock } from "./license.js";
import { deliverNext, enqueueDue, type Sender } from "./push-delivery.js";

const vapidDetails = {
  subject: required("PTW_PUSH_SUBJECT"),
  publicKey: required("PTW_PUSH_PUBLIC_KEY"),
  privateKey: readFileSync(required("PTW_PUSH_PRIVATE_KEY_FILE"), "utf8").trim(),
};
// Catch misconfigured installation secrets before claiming any live deliveries.
try {
  const { publicKey, privateKey, subject } = vapidDetails;
  const pair = createECDH("prime256v1");
  pair.setPrivateKey(Buffer.from(privateKey, "base64url"));
  if (pair.getPublicKey().toString("base64url") !== publicKey) throw new Error();
  getVapidHeaders("https://push.example.invalid", subject, publicKey, privateKey, "aes128gcm");
} catch {
  throw new Error("Check the installation's VAPID key pair and push contact");
}

const blockedIPv4 = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blockedIPv4.addSubnet(address, prefix);
const publicIPv6 = new BlockList();
publicIPv6.addSubnet("2000::", 3, "ipv6");
const blockedIPv6 = new BlockList();
blockedIPv6.addSubnet("2001::", 23, "ipv6");
blockedIPv6.addSubnet("2001:db8::", 32, "ipv6");
blockedIPv6.addSubnet("2002::", 16, "ipv6");
blockedIPv6.addSubnet("3fff::", 20, "ipv6");
const agent = new Agent({ lookup(host, options, callback) {
  lookup(host, { family: options.family, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    const allowed = addresses.filter(({ address, family }) => family === 4 ? !blockedIPv4.check(address) :
      publicIPv6.check(address, "ipv6") && !blockedIPv6.check(address, "ipv6"));
    const first = allowed[0];
    if (!first) return callback(new Error("Push provider address unavailable"), "", 0);
    if (options.all) callback(null, allowed);
    else callback(null, first.address, first.family);
  });
} });
const send: Sender = async (device, { ttl, urgent, ...payload }) => {
  try {
    const result = await sendNotification({ endpoint: device.endpoint, keys: device.keys }, JSON.stringify(payload), {
      vapidDetails, agent, TTL: ttl, urgency: urgent ? "high" : "normal", timeout: 8000,
      topic: payload.tag.replaceAll("-", ""),
    });
    return result.statusCode;
  } catch (error) {
    return error instanceof WebPushError ? error.statusCode : 0;
  }
};

const { db, pool } = openDatabase();
const clock = plantClock(required("PTW_CLOCK_STATUS_FILE"));
let stopping = false;
process.once("SIGTERM", () => { stopping = true; });
process.once("SIGINT", () => { stopping = true; });
try {
  while (!stopping) {
    try {
      if (await databaseReady(db)) {
        await enqueueDue(db, clock);
        for (let i = 0; i < 25 && !stopping; i++) {
          if (!await deliverNext(db, clock, send)) break;
        }
      }
    } catch {
      console.warn("Push worker unavailable. Retrying.");
    }
    if (!stopping) await delay(3000);
  }
} finally {
  agent.destroy();
  await pool.end();
}
