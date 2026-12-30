import { spawn, spawnSync } from "node:child_process";
import { createHmac, randomUUID, sign } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

const origin = process.env.PTW_ORIGIN;
const local = process.env.PTW_LOCAL_DIR;
const email = "it-admin@example.test";
const password = "Disposable PTW passphrase 372";
const replacement = "Replacement PTW passphrase 914";
const bootstrap = {
  company: "Utilities Workshop", name: "Test Administrator", email, password, operator: "AC-001",
};

async function captureReview(page, name) {
  if (!process.env.PTW_REVIEW_DIR) return;
  await page.screenshot({
    path: join(process.env.PTW_REVIEW_DIR, `${name}.png`),
    animations: "disabled",
    mask: [page.getByRole("img", { name: "Authenticator setup QR code" }), page.locator("code")],
  });
}

async function recordSetupDisclosure(browser) {
  if (!process.env.PTW_REVIEW_DIR) return;
  const viewport = { width: 390, height: 820 };
  const context = await browser.newContext({
    viewport,
    recordVideo: { dir: process.env.PTW_REVIEW_DIR, size: viewport },
  });
  const page = await context.newPage();
  const video = page.video();
  try {
    await page.goto(origin);
    const help = page.getByRole("button", { name: "Can't sign in?" });
    await expect(help).toBeVisible();
    await help.click();
    await expect(help).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText(/Contact plant IT\. They can reset/)).toBeVisible();
    await page.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
    await help.click();
    await expect(help).toHaveAttribute("aria-expanded", "false");
    await page.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  } finally {
    await context.close();
  }
  if (video) await rename(await video.path(), join(process.env.PTW_REVIEW_DIR, "sign-in-disclosure.webm"));
}

function compose(...args) {
  const output = spawnSync("docker", ["compose", ...args], { encoding: "utf8", timeout: 45000 });
  if (output.status !== 0) throw new Error(`Compose ${args[0]} failed: ${output.stderr}`);
  return output.stdout.trim();
}

function sql(statement) {
  return compose("exec", "-T", "db", "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1",
    "-U", "ptw_owner", "-d", "ptw", "-c", statement);
}

function operator(command, payload) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", ["compose", "--profile", "ops", "run", "-T", "--rm", "operator", command], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (part) => { stdout += part; });
    child.stderr.on("data", (part) => { stderr += part; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(JSON.stringify(payload));
  });
}

function totp(setupKey, time = Date.now()) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let carry = 0;
  let bits = 0;
  const bytes = [];
  for (const character of setupKey.toUpperCase().replace(/=+$/, "")) {
    const symbol = alphabet.indexOf(character);
    if (symbol < 0) throw new Error("Invalid synthetic authenticator key");
    carry = (carry << 5) | symbol;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((carry >> bits) & 255);
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(time / 30000)));
  const digest = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
  return String((digest.readUInt32BE(digest.at(-1) & 15) & 0x7fffffff) % 1000000).padStart(6, "0");
}

async function signIn(page, secret = password, address = email) {
  await page.getByLabel("Administrator email").fill(address);
  await page.getByLabel("Password", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

async function enroll(page, password, testRejection = false) {
  await expect(page.getByRole("heading", { name: "Set up an authenticator" })).toBeVisible();
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Show setup code" }).click();
  if (testRejection) {
    await expect(page.getByRole("img", { name: "Authenticator setup QR code" })).toBeVisible();
    await captureReview(page, "authenticator-phone");
  }
  const disclosure = page.getByRole("button", { name: "Enter the setup key instead" });
  await disclosure.press("Enter");
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
  const key = (await page.locator('[data-slot="collapsible-content"] code').textContent()).trim();
  if (testRejection) {
    const now = Date.now();
    const nearby = new Set([-60000, -30000, 0, 30000, 60000].map((offset) => totp(key, now + offset)));
    const incorrect = ["000000", "111111", "222222", "333333", "444444", "555555"].find((code) => !nearby.has(code));
    await page.getByLabel("Authenticator code").fill(incorrect);
    await page.getByRole("button", { name: "Verify code" }).click();
    await expect(page.getByText("The code could not be verified.", { exact: false })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Access" })).toHaveAttribute("aria-current", "step");
    expect((await read(page, "/api/setup/activation-request")).status()).toBe(403);
  }
  await page.getByLabel("Authenticator code").fill(totp(key));
  await page.getByRole("button", { name: "Verify code" }).click();
  return key;
}

async function completeChallenge(page, key) {
  await expect(page.getByRole("heading", { name: "Verify your authenticator" })).toBeVisible();
  await page.getByLabel("Authenticator code").fill(totp(key));
  await page.getByRole("button", { name: "Verify code" }).click();
}

const headers = { origin };
const read = (page, path) => page.request.get(`${origin}${path}`);
const post = (page, path, data, customHeaders = headers) =>
  page.request.post(`${origin}${path}`, { data, headers: customHeaders });

test("AC-001: first access, local activation, durable settings and recovery", async ({ page, browser }) => {
  let key;
  let binding;

  await test.step("Fresh PostgreSQL, ready PWA, rollback and serialized bootstrap", async () => {
    expect((await read(page, "/api/health/ready")).status()).toBe(200);
    await page.setViewportSize({ width: 320, height: 730 });
    await page.goto("/");
    const installationTitle = page.getByRole("heading", { name: "Provision the installation" });
    await expect(installationTitle).toBeVisible();
    await expect(installationTitle).toHaveCSS("font-family", /Barlow Condensed/);
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(239, 238, 233)");
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", "/icon-192.png");
    const manifest = await read(page, "/manifest.webmanifest");
    expect(manifest.ok()).toBe(true);
    expect(await manifest.json()).toMatchObject({ display: "standalone", start_url: "/" });
    await expect(page.locator(".setup-sheet")).toHaveCSS("width", "320px");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    expect((await read(page, "/api/company-settings")).status()).toBe(401);
    expect((await post(page, "/api/auth/sign-up/email", bootstrap)).status()).toBe(404);
    const blocked = await post(page, "/api/auth/sign-in/email", { email, password }, { origin: "https://other.test" });
    expect(blocked.status()).toBe(403);

    sql(`create function test_bootstrap_failure() returns trigger language plpgsql as $$
      begin raise exception 'synthetic audit failure'; end $$;
      create trigger test_bootstrap_failure before insert on audit_events
      for each row execute function test_bootstrap_failure();`);
    try {
      expect((await operator("bootstrap", bootstrap)).code).not.toBe(0);
      expect(sql('select (select count(*) from "user") + (select count(*) from account) + (select count(*) from installations)')).toBe("0");
    } finally {
      sql("drop trigger test_bootstrap_failure on audit_events; drop function test_bootstrap_failure()");
    }
    const attempts = await Promise.all([operator("bootstrap", bootstrap), operator("bootstrap", bootstrap)]);
    expect(attempts.filter(({ code }) => code === 0)).toHaveLength(1);
    expect(attempts.find(({ code }) => code !== 0).stderr).toContain("ALREADY_BOOTSTRAPPED");
    expect(sql('select count(*) from "user"')).toBe("1");
    expect(sql("select count(*) from audit_events where event = 'installation.bootstrapped'")).toBe("1");
    await page.getByRole("button", { name: "Check setup status" }).click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Administrator email")).toBeFocused();
    await captureReview(page, "sign-in-compact");
    await recordSetupDisclosure(browser);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const errors = page.getByRole("group", { name: "Check your sign-in details" });
    await expect(errors).toBeFocused();
    await expect(errors.getByRole("link", { name: "Enter your administrator email" })).toHaveAttribute("href", "#email");
    await expect(errors.getByRole("link", { name: "Enter your password" })).toHaveAttribute("href", "#password");
  });

  await test.step("Password-only requests denied; enroll MFA and export binding", async () => {
    await page.setViewportSize({ width: 390, height: 820 });
    await signIn(page);
    await expect(page.getByRole("heading", { name: "Set up an authenticator" })).toBeVisible();
    for (const path of ["/api/company-settings", "/api/setup/activation-request"]) {
      expect((await read(page, path)).status()).toBe(403);
    }
    expect((await post(page, "/api/setup/activation", { signed: "not-a-license" })).status()).toBe(403);
    key = await enroll(page, password, true);
    await expect(page.getByRole("heading", { name: "Activate installation" })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Activation" })).toHaveAttribute("aria-current", "step");
    await captureReview(page, "activation-phone");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download activation request" }).click();
    const requestFile = await download;
    expect(requestFile.suggestedFilename()).toBe("activation-request.json");
    binding = JSON.parse(await readFile(await requestFile.path(), "utf8"));
    expect(binding).toMatchObject({ product: "permit-to-work", version: 1 });
    expect(Object.keys(binding).sort()).toEqual(["companyId", "installationId", "product", "version"]);
  });

  await test.step("Offline activation validates IDs, signature and term", async () => {
    compose("exec", "-T", "api", "node", "-e",
      "fetch('https://example.com',{method:'HEAD',signal:AbortSignal.timeout(2500)}).then(()=>process.exit(1)).catch(()=>{})");
    await page.context().route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const privateKey = await readFile(join(local, "fixture-signer.pem"));
    const current = Date.now();
    const makeLicense = (override = {}, corrupt = false) => {
      const protectedHeader = Buffer.from(JSON.stringify({ alg: "ES256", kid: "synthetic-t001" })).toString("base64url");
      const payload = Buffer.from(JSON.stringify({
        ...binding, licenseId: randomUUID(), sequence: 1,
        startsAt: new Date(current - 60000).toISOString(), endsAt: new Date(current + 86400000).toISOString(), ...override,
      })).toString("base64url");
      const input = `${protectedHeader}.${payload}`;
      const signature = sign("sha256", Buffer.from(input), { key: privateKey, dsaEncoding: "ieee-p1363" });
      if (corrupt) signature[0] ^= 1;
      return `${input}.${signature.toString("base64url")}`;
    };
    for (const [signed, code] of [
      [makeLicense({ companyId: randomUUID() }), "LICENSE_BINDING_MISMATCH"],
      [makeLicense({}, true), "INVALID_LICENSE_SIGNATURE"],
      [makeLicense({ startsAt: new Date(current - 120000).toISOString(), endsAt: new Date(current - 60000).toISOString() }), "LICENSE_EXPIRED"],
      [makeLicense({ startsAt: new Date(current + 7200000).toISOString() }), "LICENSE_NOT_STARTED"],
    ]) {
      const response = await post(page, "/api/setup/activation", { signed });
      expect(response.status()).toBe(422);
      expect((await response.json()).code).toBe(code);
    }
    expect(sql("select count(*) from licenses")).toBe("0");

    if (process.env.PTW_REVIEW_DIR) {
      await page.getByLabel("Signed license file").setInputFiles({
        name: "rejected-example.jws", mimeType: "text/plain", buffer: Buffer.from(makeLicense({}, true)),
      });
      await page.getByRole("button", { name: "Import license" }).click();
      await expect(page.getByRole("alert")).toBeVisible();
      await captureReview(page, "rejected-license-phone");
    }

    const signed = makeLicense();
    await page.getByLabel("Signed license file").setInputFiles({
      name: "t001.jws", mimeType: "text/plain", buffer: Buffer.from(signed),
    });
    await page.getByRole("button", { name: "Import license" }).click();
    await expect(page.getByRole("heading", { name: "Company settings" })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Company" })).toHaveAttribute("aria-current", "step");
    await expect(page.locator(".setup-index")).toHaveCSS("transition-duration", "0.14s");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(page.locator(".setup-index")).toHaveCSS("transition-duration", "0s");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    expect((await (await post(page, "/api/setup/activation", { signed })).json()).result).toBe("unchanged");
    expect((await post(page, "/api/setup/activation", { signed: makeLicense({}, true) })).status()).toBe(422);
    expect(sql("select count(*) from licenses")).toBe("1");
    expect(sql("select count(*) from audit_events where event='license.imported'")).toBe("1");
  });

  await test.step("Save company settings and resolve a lost reply exactly once", async () => {
    await expect(page.getByLabel("Company display name")).toHaveValue("Utilities Workshop");
    for (const width of [320, 768]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await expect(page.getByLabel("Company display name")).toBeVisible();
    }
    await page.evaluate(() => { document.documentElement.style.removeProperty("font-size"); });
    await page.getByLabel("Company display name").fill("Utilities North");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Company settings saved.")).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 900 });
    await captureReview(page, "company-desktop");
    let attempt;
    let releaseReply;
    const holdReply = new Promise((resolve) => { releaseReply = resolve; });
    await page.route("**/api/company-settings", async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      attempt = route.request().postDataJSON();
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      await holdReply;
      await route.abort();
    }, { times: 1 });
    await page.getByLabel("Company display name").fill("Utilities North Plant");
    await expect(page.getByText("Company settings saved.")).toHaveCount(0);
    const save = page.getByRole("button", { name: "Save changes" });
    const before = await save.boundingBox();
    await save.click();
    try {
      const saving = page.getByRole("button", { name: "Saving…" });
      await expect(saving).toBeDisabled();
      expect((await saving.boundingBox()).width).toBe(before.width);
      await captureReview(page, "saving-desktop");
    } finally {
      releaseReply();
    }
    await expect(page.getByRole("button", { name: "Check whether saved" })).toBeVisible();
    await captureReview(page, "uncertain-save-desktop");
    await page.getByRole("button", { name: "Check whether saved" }).click();
    await expect(page.getByText("Company settings saved.")).toBeVisible();
    const same = await page.request.put(`${origin}/api/company-settings`, { data: attempt, headers });
    expect(same.status()).toBe(200);
    expect((await same.json()).displayName).toBe("Utilities North Plant");
    expect((await page.request.put(`${origin}/api/company-settings`, {
      data: { ...attempt, displayName: "Different content" }, headers,
    })).status()).toBe(409);
    expect(sql("select count(*) from audit_events where event='company.renamed'")).toBe("2");
    expect(sql("select count(*) from operation_receipts")).toBe("2");
  });

  await test.step("Public offline shell does not cache private API content", async () => {
    await page.reload();
    await expect(page.getByRole("heading", { name: "Company settings" })).toBeVisible();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    const cached = await page.evaluate(async () =>
      (await Promise.all((await caches.keys()).map(async (key) => (await (await caches.open(key)).keys()).map((request) => request.url)))).flat(),
    );
    expect(cached.some((url) => new URL(url).pathname === "/offline.html")).toBe(true);
    expect(cached.some((url) => url.includes("/api/"))).toBe(false);
    await page.context().setOffline(true);
    try {
      await expect(page.getByText(/Plant server unreachable or not ready. Status unverified/)).toBeVisible();
      await expect(page.getByText("License status unverified", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled();
      await page.goto("/");
      const offlineTitle = page.getByRole("heading", { name: "Plant server unreachable" });
      await expect(offlineTitle).toBeVisible();
      await expect(offlineTitle).toHaveCSS("font-family", /Barlow Condensed/);
      await expect(page.locator("body")).toHaveCSS("background-color", "rgb(239, 238, 233)");
      await expect(page.getByRole("link", { name: "Check connection" })).toHaveCSS("background-color", "rgb(184, 56, 8)");
      await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
      await expect(page.getByText("Utilities North Plant")).toHaveCount(0);
    } finally {
      await page.context().setOffline(false);
    }
  });

  await test.step("Recreate containers; settings, license and IDs reopen", async () => {
    compose("down");
    compose("up", "-d", "--wait", "--wait-timeout", "45");
    await page.goto("/");
    await expect(page.getByLabel("Company display name")).toHaveValue("Utilities North Plant");
    await expect(page.getByText("License active")).toBeVisible();
    expect(await (await read(page, "/api/setup/activation-request")).json()).toEqual(binding);
  });

  await test.step("MFA and current clock do not replace a role or a trusted clock", async () => {
    const other = await browser.newContext({ baseURL: origin });
    try {
      sql(`insert into "user" (id, name, email) values ('fixture-no-role', 'No Role', 'no-role@example.test');
        insert into account (id, account_id, provider_id, user_id, password, updated_at)
        select 'fixture-credential', 'fixture-no-role', 'credential', 'fixture-no-role', password, now()
        from account where provider_id = 'credential' limit 1;`);
      const otherPage = await other.newPage();
      await otherPage.goto("/");
      await signIn(otherPage, password, "no-role@example.test");
      await expect(otherPage.getByRole("heading", { name: "Administration unavailable" })).toBeVisible();
      const enrollment = await (await post(otherPage, "/api/auth/two-factor/enable", { password })).json();
      const key = new URL(enrollment.totpURI).searchParams.get("secret");
      expect((await post(otherPage, "/api/auth/two-factor/verify-totp", { code: totp(key) })).status()).toBe(200);
      expect((await read(otherPage, "/api/company-settings")).status()).toBe(403);
      expect((await read(otherPage, "/api/setup/activation-request")).status()).toBe(403);
    } finally {
      await other.close();
      sql(`delete from "user" where id = 'fixture-no-role'`);
    }

    const clockFile = join(local, "clock/status.json");
    const setClock = async (trusted) => {
      const pending = `${clockFile}.test`;
      await writeFile(pending, JSON.stringify({ observedAt: new Date().toISOString(), trusted }));
      await rename(pending, clockFile);
    };
    await setClock(false);
    try {
      const state = await (await read(page, "/api/setup")).json();
      expect(state).toMatchObject({ stage: "restricted", license: { status: "clock-untrusted" } });
      expect((await read(page, "/api/company-settings")).status()).toBe(403);
    } finally {
      await setClock(true);
    }
  });

  await test.step("Incompatible schema and database loss cannot confirm saves", async () => {
    sql("alter table companies alter column display_name type varchar(120)");
    try {
      expect((await read(page, "/api/health/ready")).status()).toBe(503);
    } finally {
      sql("alter table companies alter column display_name type text");
    }
    sql("alter table operation_receipts rename column result to wrong_result");
    try {
      expect((await read(page, "/api/health/ready")).status()).toBe(503);
      expect((await page.request.put(`${origin}/api/company-settings`, {
        data: { displayName: "Not saved", operationId: randomUUID() }, headers,
      })).status()).toBe(503);
    } finally {
      sql("alter table operation_receipts rename column wrong_result to result");
    }
    compose("stop", "db");
    try {
      expect((await read(page, "/api/health/live")).status()).toBe(200);
      expect((await read(page, "/api/health/ready")).status()).toBe(503);
      expect((await page.request.put(`${origin}/api/company-settings`, {
        data: { displayName: "Not saved", operationId: randomUUID() }, headers,
      })).status()).toBe(503);
    } finally {
      compose("start", "db");
      await expect.poll(async () => (await read(page, "/api/health/ready")).status(), { timeout: 20000 }).toBe(200);
    }
    expect((await (await read(page, "/api/company-settings")).json()).displayName).toBe("Utilities North Plant");
  });

  await test.step("Local recovery revokes existing sessions and pending MFA", async () => {
    const second = await browser.newContext({ baseURL: origin });
    const pending = await browser.newContext({ baseURL: origin });
    try {
      const secondPage = await second.newPage();
      const pendingPage = await pending.newPage();
      await secondPage.goto("/");
      await signIn(secondPage);
      await completeChallenge(secondPage, key);
      await expect(secondPage.getByRole("heading", { name: "Company settings" })).toBeVisible();
      await pendingPage.goto("/");
      await signIn(pendingPage);
      await expect(pendingPage.getByRole("heading", { name: "Verify your authenticator" })).toBeVisible();

      const detail = { password: replacement, email, operator: "AC-001", reason: "Synthetic lost authenticator" };
      expect((await operator("recover-admin", detail)).code).not.toBe(0);
      compose("stop", "ingress", "api");
      expect((await operator("recover-admin", detail)).code).toBe(0);
      compose("up", "-d", "--wait", "--wait-timeout", "45");
      expect((await read(page, "/api/company-settings")).status()).toBe(401);
      expect((await read(secondPage, "/api/company-settings")).status()).toBe(401);
      expect((await post(pendingPage, "/api/auth/two-factor/verify-totp", { code: totp(key) })).status()).toBe(401);
      expect(sql("select count(*) from audit_events where event='administrator.recovered'")).toBe("1");

      await page.goto("/");
      await signIn(page, replacement);
      await enroll(page, replacement);
      await expect(page.getByRole("heading", { name: "Company settings" })).toBeVisible();
      await expect(page.getByLabel("Company display name")).toHaveValue("Utilities North Plant");
      expect(await (await read(page, "/api/setup/activation-request")).json()).toEqual(binding);
    } finally {
      await second.close();
      await pending.close();
    }
  });

  await test.step("Repeated wrong passwords are throttled", async () => {
    const outsider = await browser.newContext({ baseURL: origin });
    try {
      const visitor = await outsider.newPage();
      const responses = [];
      for (let attempt = 0; attempt < 12; attempt++) {
        const response = await post(visitor, "/api/auth/sign-in/email", { email, password: "Incorrect synthetic password" });
        responses.push(response.status());
      }
      expect(responses).toContain(429);
      expect((await read(visitor, "/api/company-settings")).status()).toBe(401);
      expect((await read(page, "/api/company-settings")).status()).toBe(200);
    } finally {
      await outsider.close();
    }
  });
});
