import { enableTestPhone, exerciseDelivery, enableGatePhone, exerciseGateDelivery, exerciseLinkedHoldDelivery } from "./phone-alerts.mjs";
import { spawn, spawnSync } from "node:child_process";
import { createHmac, randomUUID, sign } from "node:crypto";
import { readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { expect, test as base } from "@playwright/test";
import { exerciseManagedOfflinePreview } from "./offline-preview.mjs";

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
    await expect(page.getByText(/Contact plant IT for help with your account/)).toBeVisible();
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
  await page.getByLabel("Email").fill(address);
  await page.getByLabel("Password", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

async function waitForAuthenticatorEnrollmentLimit(response) {
  const retryAfter = Number(response.headers()["retry-after"]) || 60;
  await new Promise(resolve => setTimeout(resolve, Math.min(retryAfter, 60) * 1000 + 1000));
}

const test = base.extend({
  plantClock: async ({}, use) => {
    await use(async (trusted) => {
      compose("exec", "-T", "fixture-clock", "node", "-e", trusted
        ? "require('node:fs').rmSync('/clock/untrusted', { force: true })"
        : "require('node:fs').writeFileSync('/clock/untrusted', '')");
      await expect.poll(() => JSON.parse(compose("exec", "-T", "fixture-clock", "cat", "/clock/status.json")).trusted)
        .toBe(trusted);
    });
  },
});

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
const retainsProvider = process.env.PTW_INTERNAL_RETAIN_PROVIDER_ADMIN === "true";
const read = (page, path) => page.request.get(`${origin}${path}`);
const post = (page, path, data, customHeaders = headers) =>
  page.request.post(`${origin}${path}`, { data, headers: customHeaders });

async function configureMfa(page, required) {
  process.env.PTW_MFA_REQUIRED = String(required);
  compose("up", "-d", "--no-deps", "--force-recreate", "--wait", "--wait-timeout", "30", "api");
  await expect.poll(async () => (await read(page, "/api/health/ready")).status()).toBe(200);
}

test("AC-001: first access, local activation, durable settings and recovery", async ({ page, browser, plantClock }) => {
  // The whole journey includes deliberate auth rate-limit waits, the live
  // offline drills and multiple container restarts. Individual checks stay bounded.
  test.setTimeout(420000);
  let key;
  let binding;
  let registerExample;

  await test.step("Fresh PostgreSQL, ready PWA, rollback and serialized bootstrap", async () => {
    expect((await read(page, "/api/health/ready")).status()).toBe(200);
    await page.setViewportSize({ width: 320, height: 730 });
    await page.goto("/");
    const installationTitle = page.getByRole("heading", { name: "Provision the installation" });
    await expect(installationTitle).toBeVisible();
    await expect(installationTitle).toHaveCSS("font-family", /Source Sans 3/);
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(239, 245, 244)");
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
    await expect(page.getByLabel("Email")).toBeFocused();
    await captureReview(page, "sign-in-compact");
    await recordSetupDisclosure(browser);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const errors = page.getByRole("group", { name: "Check your sign-in details" });
    await expect(errors).toBeFocused();
    await expect(errors.getByRole("link", { name: "Enter your company email" })).toHaveAttribute("href", "#email");
    await expect(errors.getByRole("link", { name: "Enter your password" })).toHaveAttribute("href", "#password");
  });

  await test.step("Default deployment allows password-only first access", async () => {
    const context = await browser.newContext({ baseURL: origin });
    try {
      const admin = await context.newPage();
      await admin.goto("/");
      await signIn(admin);
      await expect(admin.getByRole("heading", { name: "Activate installation" })).toBeVisible();
      expect((await read(admin, "/api/setup/activation-request")).status()).toBe(200);
      expect((await read(admin, "/api/company-settings")).status()).toBe(403);
      expect((await post(admin, "/api/auth/two-factor/enable", { password })).status()).toBe(404);

      await configureMfa(admin, true);
      expect((await read(admin, "/api/setup/activation-request")).status()).toBe(401);
    } finally {
      await context.close();
    }
  });

  await test.step("Required MFA blocks password-only requests before enrollment", async () => {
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

  await test.step("A policy round trip retires earlier sessions and pending challenges", async () => {
    const pendingContext = await browser.newContext({ baseURL: origin });
    const passwordContext = await browser.newContext({ baseURL: origin });
    const activationPath = "/api/setup/activation-request";
    try {
      const pending = await pendingContext.newPage();
      await pending.goto("/");
      await signIn(pending);
      await expect(pending.getByRole("heading", { name: "Verify your authenticator" })).toBeVisible();

      await configureMfa(page, false);
      expect((await read(page, activationPath)).status()).toBe(401);
      const passwordAdmin = await passwordContext.newPage();
      await passwordAdmin.goto("/");
      await signIn(passwordAdmin);
      await expect(passwordAdmin.getByRole("heading", { name: "Activate installation" })).toBeVisible();
      expect((await read(passwordAdmin, activationPath)).status()).toBe(200);

      await configureMfa(page, true);
      expect((await read(page, activationPath)).status()).toBe(401);
      expect((await read(passwordAdmin, activationPath)).status()).toBe(401);
      expect((await post(pending, "/api/auth/two-factor/verify-totp", { code: totp(key) })).status()).toBe(401);
      await page.goto("/");
      await signIn(page);
      await completeChallenge(page, key);
      await expect(page.getByRole("heading", { name: "Activate installation" })).toBeVisible();
      expect(await (await read(page, activationPath)).json()).toEqual(binding);
    } finally {
      await pendingContext.close();
      await passwordContext.close();
    }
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
        startsAt: new Date(current - 60000).toISOString(), endsAt: new Date(current + 3 * 86400000).toISOString(), ...override,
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
    await expect(page.getByRole("heading", { name: "Company details" })).toBeVisible();
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(page.getByLabel("Go to setup step")).toHaveValue("company");
    expect((await (await post(page, "/api/setup/activation", { signed })).json()).result).toBe("unchanged");
    expect((await post(page, "/api/setup/activation", { signed: makeLicense({}, true) })).status()).toBe(422);
    expect(sql("select count(*) from licenses")).toBe("1");
    expect(sql("select count(*) from audit_events where event='license.imported'")).toBe("1");
  });

  await test.step("Save company settings and resolve a lost reply exactly once", async () => {
    await expect(page.getByLabel("Company display name")).toHaveValue("Utilities Workshop");
    await page.setViewportSize({ width: 1440, height: 1000 });
    const rail = await page.getByRole("complementary", { name: "Company onboarding steps" }).boundingBox();
    const context = await page.getByRole("complementary", { name: "Onboarding context" }).boundingBox();
    const field = await page.getByLabel("Company display name").boundingBox();
    expect(rail.x).toBe(0);
    expect(context.x + context.width).toBe(1440);
    expect(field.width).toBeLessThanOrEqual(512);
    expect(field.x).toBeGreaterThan(rail.width);
    expect(field.x + field.width).toBeLessThan(context.x);
    await captureReview(page, "onboarding-entry");
    const navigation = page.getByRole("navigation", { name: "Company setup" });
    await navigation.getByRole("button", { name: "Hierarchy levels" }).press("Enter");
    await expect(page.getByText("Save company details first")).toBeVisible();
    await page.getByRole("button", { name: "Back to company details" }).click();
    await expect(page.getByLabel("Company display name")).toHaveValue("Utilities Workshop");
    for (const width of [320, 768]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await expect(page.getByLabel("Company display name")).toBeVisible();
    }
    await page.evaluate(() => { document.documentElement.style.removeProperty("font-size"); });
    await page.getByLabel("Company display name").fill("Utilities North");
    await page.getByLabel("Legal name (optional)").fill("Utilities North Engineering");
    await page.getByLabel("Parent company (optional)").fill("North Engineering Group");
    await page.getByLabel("Main contact (optional)").fill("Site Operations");
    await page.getByLabel("Business address (optional)").fill("14 Foundry Road\nNorth Works");
    await page.getByRole("button", { name: "Save company details" }).click();
    await expect(page.getByText("Company details saved.", { exact: true })).toBeVisible();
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
    await expect(page.getByText("Company details saved.", { exact: true })).toHaveCount(0);
    const save = page.getByRole("button", { name: "Save company details" });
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
    await expect(page.getByText("Company details saved.", { exact: true })).toBeVisible();
    const same = await page.request.put(`${origin}/api/company-settings`, { data: attempt, headers });
    expect(same.status()).toBe(200);
    expect((await same.json()).displayName).toBe("Utilities North Plant");
    expect((await page.request.put(`${origin}/api/company-settings`, {
      data: { ...attempt, displayName: "Different content" }, headers,
    })).status()).toBe(409);
    expect(sql("select count(*) from audit_events where event='company.details_saved'")).toBe("2");
    expect(sql("select count(*) from operation_receipts")).toBe("2");
  });

  await test.step("Return to saved onboarding after sign-out and MFA", async () => {
    await page.getByRole("button", { name: /^Account menu/ }).click();
    await expect(page.getByRole("menu", { name: "Account" }).getByText(email)).toBeVisible();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Account menu/ })).toHaveCount(0);
    expect((await read(page, "/api/company-settings")).status()).toBe(401);
    await signIn(page);
    await completeChallenge(page, key);
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(page.getByLabel("Company display name")).toHaveValue("Utilities North Plant");
    await expect(page.getByLabel("Legal name (optional)")).toHaveValue("Utilities North Engineering");
    await expect(page.getByLabel("Parent company (optional)")).toHaveValue("North Engineering Group");
    await expect(page.getByLabel("Main contact (optional)")).toHaveValue("Site Operations");
    await expect(page.getByLabel("Business address (optional)")).toHaveValue("14 Foundry Road\nNorth Works");
    await expect(page.getByText(/Company details saved. You can return/)).toBeVisible();
    await captureReview(page, "onboarding-resumed");
  });

  await test.step("Edit, reorder and reopen organization levels", async () => {
    await page.getByRole("button", { name: "Continue to hierarchy levels" }).click();
    const plant = page.getByLabel("Plant level", { exact: true });
    await expect(plant).toBeVisible();
    await captureReview(page, "hierarchy-levels");
    await page.getByLabel("Level 2", { exact: true }).fill("Site");
    await page.getByRole("button", { name: "Move level 2 down" }).click();
    await expect(plant.locator("option:checked")).toHaveText("Level 3 · Site");
    await page.getByRole("button", { name: "Add level" }).click();
    await page.getByLabel("Level 5", { exact: true }).fill("site");
    const save = page.getByRole("button", { name: "Save hierarchy levels" });
    await expect(save).toBeDisabled();
    await page.getByLabel("Level 5", { exact: true }).fill("Workshop");
    await save.click();
    await expect(page.getByText("Hierarchy levels saved.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Level 5", { exact: true })).toHaveValue("Workshop");
    await expect(page.getByText("Hierarchy levels saved.", { exact: true })).toBeVisible();
    await expect(plant.locator("option:checked")).toHaveText("Level 3 · Site");
    const button = name => page.getByRole("button", { name, exact: true });
    await button("Remove level 5").click();
    await button("Move level 3 up").click();
    await button("Save hierarchy levels").click();
    await button("Continue to organization structure").click();
    const tree = page.getByRole("list", { name: "Organization units" });
    const select = name => tree.getByRole("button").filter({hasText:name}).click();
    async function add(label, name) {
      await button("Add " + label).click();
      await page.getByLabel(label + " name", {exact:true}).fill(name);
      if (label === "Site") await page.getByLabel("Plant time zone").selectOption("UTC");
      await button("Save " + label).click();
      await expect(page.getByText(name + " saved.", {exact:true})).toBeVisible();
    }
    await add("Site", "East Works");
    await add("Department", "Utilities");
    await add("Sub-department", "Pumps");
    await tree.getByText("Utilities", {exact:true}).click();
    await add("Sub-department", "Electrical");
    await select("East Works");
    await add("Department", "Assembly");
    await select("Utilities North Plant");
    await add("Site", "West Works");
    await add("Department", "Utilities");
    await expect(page.getByText("Utilities North Plant / West Works / Utilities")).toBeVisible();
    await captureReview(page, "organization-structure");
    await button("Edit Department").click();
    await page.getByLabel("Department name").fill("Water");
    await button("Save Department").click();
    await expect(page.getByText("Water saved.")).toBeVisible();
    await page.reload();
    await expect(tree.getByText("Water")).toBeVisible();
    await button("Collapse East Works").click();
    await expect(tree.getByText("Pumps")).toBeHidden();
    await page.getByLabel("Search units").fill("pump");
    await expect(tree.getByText("Pumps")).toBeVisible();
    await expect(tree.getByText("West Works")).toBeHidden();
    const url = "/api/company-settings/structure";
    const {hierarchy,units} = await (await read(page,url)).json();
    const utility = units.find(u=>u.name==="Utilities");
    const put = unit => page.request.put(origin+url,{headers,data:{unit,hierarchyRevision:hierarchy.revision}});
    expect((await put({...utility,id:randomUUID(),revision:0,parentId:null})).status()).toBe(400);
    expect((await put({...utility,id:randomUUID(),revision:0,name:" utilities "})).status()).toBe(400);
    expect((await put({...utility,revision:0,name:"Stale"})).status()).toBe(409);
    expect((await put({...utility,revision:0})).status()).toBe(200);
    expect((await put({...utility,timeZone:"UTC"})).status()).toBe(400);
    const site = units.find(u => u.name === "West Works");
    expect((await put({...site,timeZone:"Invalid/Zone"})).status()).toBe(400);
    expect((await put({...utility,parentId:site.id})).status()).toBe(400);
    expect((await page.request.put(origin+"/api/company-settings/hierarchy", {
      headers, data:{...hierarchy,levels:hierarchy.levels.slice(0,2)},
    })).status()).toBe(400);
    await button("Back to hierarchy levels").click();
    await page.getByRole("button", { name: "Back to company details" }).click();
    await expect(page).toHaveURL(/\/onboarding$/);
  });

  await test.step("Create and edit company-defined roles with catalog permissions", async () => {
    const button = name => page.getByRole("button", { name, exact: true });
    await button("Continue to hierarchy levels").click();
    await button("Continue to organization structure").click();
    await button("Continue to roles and permissions").click();
    await button("Requester").click();
    await expect(page.getByRole("checkbox", { name: "Create permit" })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Approve permit" })).not.toBeChecked();
    await page.getByLabel("Role name").fill("Maintenance Requester");
    await button("Save role").click();
    await expect(page.getByText("Maintenance Requester saved.")).toBeVisible();

    await button("Supervisor").click();
    await expect(page.getByRole("checkbox", { name: "Return for changes" })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Reject permit" })).not.toBeChecked();
    await button("Save role").click();
    await expect(page.getByText("Supervisor saved.")).toBeVisible();

    await button("Approver").click();
    await page.getByLabel("Role name").fill("Plant Approver");
    await button("Save role").click();
    await expect(page.getByText("Plant Approver saved.")).toBeVisible();
    await page.reload();
    const library = page.getByRole("list", { name: "Saved roles" });
    await library.getByRole("button", { name: /Plant Approver/ }).click();
    await expect(page.getByRole("checkbox", { name: "Approve permit" })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Reject permit" })).not.toBeChecked();
    await page.getByRole("checkbox", { name: "Reject permit" }).check();
    await expect(page.getByRole("checkbox", { name: "Return for changes" })).not.toBeChecked();
    await button("Save role").click();
    await expect(page.getByText("Plant Approver saved.")).toBeVisible();
    await captureReview(page, "roles-and-permissions");

    const path = "/api/company-settings/roles";
    const { roles } = await (await read(page, path)).json();
    const approver = roles.find(role => role.name === "Plant Approver");
    expect(approver.permissions).toEqual(["permit.view", "permit.approve", "permit.reject"]);
    const put = role => page.request.put(origin + path, { data: role, headers });
    expect((await put({ ...approver, id: randomUUID(), revision: 0, name: " plant approver " })).status()).toBe(400);
    expect((await put({ ...approver, permissions: ["installation.admin"] })).status()).toBe(400);
    expect((await put({ ...approver, revision: 1, permissions: ["permit.view"] })).status()).toBe(409);
    expect((await put({ ...approver, revision: 1 })).status()).toBe(200);
    const extra = { id: randomUUID(), revision: 0, name: "Temporary role", permissions: ["permit.view"] };
    expect((await put(extra)).status()).toBe(200);
    const remove = (id, revision) => page.request.delete(origin + path + "/" + id + "?revision=" + revision, { headers });
    expect((await remove(extra.id, 2)).status()).toBe(409);
    await page.reload();
    await expect(library.getByRole("button", { name: /Temporary role/ })).toBeVisible();
    await library.getByRole("button", { name: /Temporary role/ }).click();
    await button("Delete role").click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(library.getByRole("button", { name: /Temporary role/ })).toBeVisible();
    await button("Delete role").click();
    await dialog.getByRole("button", { name: "Delete role" }).click();
    await expect(page.getByText("Temporary role deleted.")).toBeVisible();
    await expect(library.getByRole("button", { name: /Temporary role/ })).toHaveCount(0);
    expect((await remove(extra.id, 1)).status()).toBe(200);
    expect((await put(extra)).status()).toBe(409);
    expect(sql("select count(*) from audit_events where event='permit_role.deleted'")).toBe("1");

    const visitor = await page.context().browser().newContext({ ignoreHTTPSErrors: true });
    try {
      expect((await visitor.request.get(origin + path)).status()).toBe(401);
      expect((await visitor.request.put(origin + path, { data: approver, headers })).status()).toBe(401);
      expect((await visitor.request.delete(origin + path + "/" + approver.id + "?revision=" + approver.revision, { headers })).status()).toBe(401);
    } finally {
      await visitor.close();
    }

    await button("Back to organization structure").click();
    await button("Back to hierarchy levels").click();
    await button("Back to company details").click();
  });

  await test.step("Provision and disable an employee account without granting setup access", async () => {
    const button = name => page.getByRole("button", { name, exact: true });
    const employeeEmail = "alex.morgan@example.test";
    const employeePassword = "Synthetic employee password 264";
    await button("Continue to hierarchy levels").click();
    await button("Continue to organization structure").click();
    await button("Continue to roles and permissions").click();
    await button("Continue to users").click();
    await page.getByLabel("Full name").fill("Alex Morgan");
    await page.getByLabel("Email", { exact: true }).fill(employeeEmail);
    await page.getByLabel("Default role").selectOption({ label: "Maintenance Requester" });
    await page.getByLabel("Search organization units").fill("East Works");
    await page.getByLabel("Department or unit").selectOption({ label: "Utilities North Plant / East Works / Utilities" });
    await page.getByLabel(/Job title/).fill("Maintenance Technician");
    await page.getByLabel(/Phone/).fill("+1 555 0100");
    await page.getByLabel(/Location/).fill("East Works");
    await button("Save user").click();
    await expect(page.getByText("Alex Morgan saved.")).toBeVisible();
    const { roles: assignedRoles } = await (await read(page, "/api/company-settings/roles")).json();
    const requesterRole = assignedRoles.find(role => role.name === "Maintenance Requester");
    const blockedDelete = await page.request.delete(
      origin + "/api/company-settings/roles/" + requesterRole.id + "?revision=" + requesterRole.revision,
      { headers },
    );
    expect(blockedDelete.status()).toBe(409);
    expect((await blockedDelete.json()).code).toBe("ROLE_IN_USE");


    const path = "/api/company-settings/users";
    const { users: profiles } = await (await read(page, path)).json();
    const { status: accountStatus, ...profile } = profiles.find(row => row.email === employeeEmail);
    expect(accountStatus).toBe("pending");
    const put = (data, context = page) => context.request.put(origin + path, { data, headers });
    expect((await put({ ...profile, id: randomUUID(), revision: 0, email: employeeEmail.toUpperCase() })).status()).toBe(409);
    expect((await put({ ...profile, roleId: randomUUID() })).status()).toBe(400);
    expect((await put({ ...profile, unitId: randomUUID() })).status()).toBe(400);
    await page.reload();
    const directory = page.getByRole("list", { name: "Saved users" });
    const selectEmployee = () => directory.getByRole("button", { name: new RegExp(employeeEmail) }).click();
    await selectEmployee();
    await expect(page.getByLabel(/Job title/)).toHaveValue("Maintenance Technician");
    await captureReview(page, "users");

    await button("Create setup link").click();
    const link = page.getByLabel("One-time setup link");
    await expect(link).toHaveValue(/user-activation#/);
    const originalToken = new URL(await link.inputValue()).hash.slice(1);
    sql("update company_users set invitation_expires_at = '2000-01-01T00:00:00Z' where email = 'alex.morgan@example.test'");
    expect((await post(page, "/api/user-activation", { token: originalToken, password: employeePassword })).status()).toBe(404);
    await button("Create setup link").click();
    await expect(link).toHaveValue(/user-activation#/);
    const invite = await link.inputValue();
    const token = new URL(invite).hash.slice(1);
    expect(token).not.toBe(originalToken);

    const visitor = await browser.newContext({ ignoreHTTPSErrors: true });
    try {
      const member = await visitor.newPage();
      expect((await post(member, "/api/user-activation", { token: originalToken, password: employeePassword })).status()).toBe(404);
      await member.goto(invite);
      await member.getByLabel("New password", { exact: true }).fill(employeePassword);
      await member.getByLabel("Confirm password", { exact: true }).fill(employeePassword);
      await member.getByRole("button", { name: "Activate account", exact: true }).click();
      await expect(member.getByText("Your password is set.", { exact: false })).toBeVisible();
      expect((await post(member, "/api/user-activation", { token, password: employeePassword })).status()).toBe(404);
      await member.getByRole("link", { name: "Go to sign in" }).click();
      await signIn(member, employeePassword, employeeEmail);
      await enroll(member, employeePassword);
      await expect(member.getByRole("heading", { name: "My Work", exact: true })).toBeVisible();
      expect((await read(member, path)).status()).toBe(403);
      expect((await put(profile, member)).status()).toBe(403);

      await test.step("Open the mobile permit workspace using active area permissions", async () => {
        const nav = member.getByRole("navigation", { name: "Permit workspace" });
        await member.setViewportSize({ width: 390, height: 844 });
        const profileTrigger = member.getByRole("button", { name: "Account menu for Alex Morgan" });
        await expect(profileTrigger.getByText("AM", { exact: true })).toBeVisible();
        await expect(profileTrigger.getByText("Alex Morgan", { exact: true })).toBeHidden();
        await profileTrigger.click();
        const account = member.getByRole("menu", { name: "Account" });
        await expect(account).toBeInViewport({ ratio: 1 });
        await expect(account.getByText(employeeEmail)).toBeVisible();
        await expect(account.getByRole("menuitem", { name: "Company settings" })).toHaveCount(0);
        await expect(account.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
        await member.keyboard.press("Escape");
        await expect(account).toBeHidden();
        await expect(profileTrigger).toBeFocused();
        const names = ["My Work", "My Requests", "Register"];
        await expect(nav.getByRole("link")).toHaveText(names);
        await nav.getByRole("link", { name: "My Requests", exact: true }).click();
        await expect(member.getByRole("button", { name: "New Permit", exact: true })).toHaveCount(0);

        const { plants } = await (await read(page, "/api/company-settings/areas")).json();
        const east = plants.find(plant => plant.name === "East Works");
        const west = plants.find(plant => plant.name === "West Works");
        const assignments = "/api/company-settings/assignments/" + east.id;
        const { today } = await (await read(page, assignments)).json();
        const requesterGrant = randomUUID();
        const assign = (roleId, id = randomUUID(), employeeId = profile.id, plantId = east.id) =>
          post(page, `/api/company-settings/assignments/${plantId}/${plantId}`, {
            id, employeeId, roleId, validFrom: today, validTo: null,
        });
        const revoke = (id) => post(page, `${assignments}/${east.id}/${id}/revoke`, { reason: "Test rotation completed" });
        expect((await assign(requesterRole.id, requesterGrant)).status()).toBe(200);
        const secondary = { ...profile, id: randomUUID(), revision: 0, email: "alex.secondary@example.test" };
        expect((await put(secondary)).status()).toBe(200);
        const contractorName = "Register Fixture Services";
        const contractorFixture = { areaId: east.id, name: contractorName, vendorCode: "REG-FIXTURE" };
        expect((await post(member, "/api/daily-drafts/contractors", contractorFixture)).status()).toBe(200);
        await member.goto("/");
        await expect(member).toHaveURL(/\/workspace#my-requests$/);
        const create = member.getByRole("button", { name: "New Permit", exact: true });
        async function startDailyWork() {
          await create.click();
          if (process.env.PTW_VEHICLE_ENTRIES_ENABLED === "true")
            await member.getByRole("dialog", { name: "New Permit" })
              .getByRole("button", { name: "Daily Work Permit" }).click();
        }
        await expect(create).toBeInViewport();
        await expect(create).toBeEnabled();
        await expect(nav).toBeInViewport();
        await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
        await expect(nav.getByRole("link", { name: "My Requests" })).toHaveAttribute("aria-current", "page");
        await expect(member.getByRole("region", { name: "No requests yet" })).toBeVisible();
        await expect(member.locator(".permit-brand-text")).toContainText("Permit to Work");
        expect(await member.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
        await captureReview(member, "my-requests-mobile");
        await startDailyWork();
        const sections = member.getByRole("navigation", { name: "Draft sections" });
        const employeeLookup = member.getByRole("combobox", { name: "Employee assigned to the work" });
        await expect(employeeLookup).toHaveAttribute("aria-required", "true");
        const employeeOptions = await member.locator(".dw-employee-lookup").first().getByRole("button", { name: "Show options", exact: true }).boundingBox();
        expect(employeeOptions.width).toBeGreaterThanOrEqual(48);
        expect(employeeOptions.height).toBeGreaterThanOrEqual(48);
        await member.getByRole("button", { name: "Continue", exact: true }).click();
        const locationWarning = member.locator(".dw footer").getByRole("alert");
        await expect(locationWarning).toHaveText("Complete Assigned person, Work unit, Worksite photo before continuing.");
        await expect(employeeLookup).toBeFocused();
        await employeeLookup.fill("Alex Morgan");
        await expect(member.getByRole("option", { name: /Alex Morgan/ })).toHaveCount(2);
        await employeeLookup.fill(employeeEmail);
        const employeeOption = member.getByRole("option", { name: new RegExp(employeeEmail) });
        await expect(employeeOption.getByText("Utilities", { exact: true })).toBeVisible();
        await expect(employeeOption.getByText(employeeEmail, { exact: true })).toBeVisible();
        await employeeOption.click();
        await expect(employeeLookup).toHaveValue("Alex Morgan");
        await member.getByRole("button", { name: "Add a name for this permit" }).click();
        await member.getByLabel("Assigned person’s name").fill("Jordan Temporary");
        await expect(locationWarning).toHaveText("Complete Work unit, Worksite photo before continuing.");
        await member.getByRole("button", { name: "Search employee directory" }).click();
        await employeeLookup.fill(employeeEmail);
        await employeeOption.click();
        await expect(member.getByRole("button", { name: "Add contractor", exact: true })).toHaveCount(0);
        const contractorLookup = member.getByRole("combobox", { name: "Contractor (optional)" });
        await contractorLookup.fill("Register Fixture");
        await member.getByRole("option", { name: contractorName, exact: true }).click();
        await expect(contractorLookup).toHaveValue(contractorName);
        const repeatContractor = await post(member, "/api/daily-drafts/contractors", contractorFixture);
        expect(repeatContractor.status()).toBe(200);
        expect(sql("select count(*) from contractors where reference_number = 'REG-FIXTURE'")).toBe("1");
        await expect(locationWarning).toHaveText("Complete Work unit, Worksite photo before continuing.");
        await captureReview(member, "daily-location");
        const workUnit = member.getByRole("combobox", { name: /^Work unit/ });
        await expect(workUnit).toHaveAttribute("required", "");
        await workUnit.selectOption(profile.unitId);
        await member.getByRole("button", { name: "View full work unit path" }).click();
        const workUnitPath = member.getByRole("dialog", { name: "Work unit path" });
        await expect(workUnitPath).toContainText(/East Works \/ Utilities/);
        await member.keyboard.press("Escape");
        await expect(locationWarning).toHaveText("Complete Worksite photo before continuing.");
        const spot = member.getByLabel("Exact location");
        await spot.fill("Pump bay");
        await member.evaluate(() => {
          Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
            configurable: true,
            value: async () => {
              const canvas = document.createElement("canvas");
              canvas.width = 96;
              canvas.height = 64;
              const context = canvas.getContext("2d");
              const stream = canvas.captureStream(10);
              window.worksiteTestTrack = stream.getVideoTracks()[0];
              requestAnimationFrame(() => {
                context.fillStyle = "#13575e";
                context.fillRect(0, 0, canvas.width, canvas.height);
              });
              return stream;
            },
          });
        });
        await member.getByRole("button", { name: "Take photo" }).click();
        const capture = member.getByRole("button", { name: "Capture photo" });
        await expect(capture).toBeEnabled();
        await spot.fill("Pump bay west");
        await expect(capture).toHaveCount(0);
        await expect.poll(() => member.evaluate(() => window.worksiteTestTrack.readyState)).toBe("ended");
        await member.getByRole("button", { name: "Take photo" }).click();
        await capture.click();
        await expect(member.getByRole("img", { name: "Worksite photo 1" })).toBeVisible();
        await expect(locationWarning).toHaveCount(0);
        const photoButtons = member.getByRole("button", { name: /View worksite photo/ });
        const photoPositions = () => photoButtons.evaluateAll(elements => elements.map(element => {
          const { x, y, width } = element.getBoundingClientRect();
          return { x, y, width };
        }));
        const [singlePhoto] = await photoPositions();
        await sections.getByRole("button", { name: "Safety", exact: true }).click();
        await expect(member.getByText(/Complete Work description/)).toBeVisible();
        await sections.getByRole("button", { name: "Location", exact: true }).click();
        await member.getByRole("button", { name: "Take photo" }).click();
        await capture.click();
        const [leftPhoto, rightPhoto] = await photoPositions();
        expect(leftPhoto.y).toBe(rightPhoto.y);
        expect(rightPhoto.x).toBeGreaterThan(leftPhoto.x);
        expect(leftPhoto.width).toBeLessThan(singlePhoto.width);
        await member.getByRole("button", { name: "Take photo" }).click();
        await capture.click();
        await expect(member.getByText("Worksite photos · 3 of 3")).toBeVisible();
        await expect(member.getByRole("button", { name: "Take photo" })).toHaveCount(0);
        const threePhotos = await photoPositions();
        expect(threePhotos).toHaveLength(3);
        expect(new Set(threePhotos.map(photo => photo.y)).size).toBe(1);
        expect(threePhotos[2].x).toBeGreaterThan(threePhotos[1].x);
        const secondPhoto = member.getByRole("button", { name: "View worksite photo 2" });
        await secondPhoto.click();
        const photoViewer = member.getByRole("dialog", { name: "Worksite photo 2" });
        await expect(photoViewer.getByRole("img")).toBeVisible();
        expect((await photoViewer.boundingBox()).width).toBeGreaterThan(threePhotos[1].width);
        await member.mouse.click(2, 2);
        await expect(photoViewer).toBeHidden();
        await expect(secondPhoto).toBeFocused();
        await member.setViewportSize({ width: 412, height: 915 });
        const plannedWorkers = member.getByRole("spinbutton", { name: "Workers planned" });
        await expect(plannedWorkers).toHaveValue("1");
        await plannedWorkers.fill("3");
        await sections.getByRole("button", { name: "Job & crew", exact: true }).click();
        await expect(member.getByRole("textbox", { name: /^Worker \d+ name$/ })).toHaveCount(3);
        await expect(member.getByLabel("Worker 3 name")).toHaveAttribute("required", "");
        await sections.getByRole("button", { name: "Location", exact: true }).click();
        await expect(plannedWorkers).toHaveValue("3");
        await plannedWorkers.fill("1");
        await sections.getByRole("button", { name: "Job & crew", exact: true }).click();
        await expect(member.getByRole("textbox", { name: /^Worker \d+ name$/ })).toHaveCount(1);
        await expect(member.getByLabel("Work description")).toHaveAttribute("required", "");
        await expect(member.getByLabel("Worker 1 name")).toHaveAttribute("required", "");
        const tools = member.getByLabel("Tools and equipment (optional)");
        await expect(tools).toBeVisible();
        await expect(tools).not.toHaveAttribute("required");
        const bounds = async (field) => (await member.getByLabel(field).boundingBox()).y;
        expect(await bounds("Work description")).toBeLessThan(await bounds("Tools and equipment (optional)"));
        expect(await bounds("Tools and equipment (optional)")).toBeLessThan(await bounds("Start date"));
        await tools.fill("Spanner and work light");
        await captureReview(member, "daily-job");
        await member.getByLabel("Work description").fill("Check pump guard");
        await member.getByLabel("Worker 1 name").fill("Alex Morgan");
        await member.getByLabel("Start date").selectOption({ index: 2 });
        await member.getByLabel("Start time").fill("05:00");
        for (const width of [320, 360, 390, 412, 600, 834, 1024]) {
          await member.setViewportSize({ width, height: 844 });
          for (const name of ["Location", "Job & crew", "Safety", "Review"]) {
            await sections.getByRole("button", { name, exact: true }).click();
            expect(await member.getByRole("main").evaluate(main => {
              const { left, right } = main.getBoundingClientRect();
              return { left, right, scrollWidth: document.documentElement.scrollWidth };
            })).toEqual({ left: 0, right: width, scrollWidth: width });
          }
        }
        await member.setViewportSize({ width: 412, height: 915 });
        await sections.getByRole("button", { name: "Safety", exact: true }).click();
        const requiredPpe = member.getByRole("list", { name: "Required PPE" });
        await expect(requiredPpe.getByRole("listitem")).toHaveCount(3);
        await expect(member.locator(".dw-activity-checks [aria-live]").first()).toHaveText("0 of 9 complete");
        const activity = name => member.getByRole("button", { name, exact: true });
        const activityGrid = member.getByRole("group", { name: "Activities", exact: true });
        await expect(activityGrid.locator("button > svg")).toHaveCount(6);
        expect((await activityGrid.boundingBox()).height).toBeLessThanOrEqual(210);
        await captureReview(member, "daily-activities");
        await activity("Hot work").click();
        await expect(member.getByText("0 of 16 complete", { exact: true })).toBeVisible();
        await expect(activity("Hot work")).toHaveAttribute("aria-pressed", "true");
        await captureReview(member, "daily-hot-work");
        await activity("Work at height").click();
        await expect(member.getByText("0 of 27 complete", { exact: true })).toBeVisible();
        await activity("Work at height").click();
        await expect(requiredPpe.getByText("Daily work · Hot work")).toBeVisible();
        const dailyChecklist = member.getByRole("button", { name: /Daily Work Permit checklist/ });
        const hotChecklist = member.getByRole("button", { name: /Hot work checklist/ });
        await expect(dailyChecklist).toHaveAttribute("aria-expanded", "false");
        await dailyChecklist.click();
        await expect(dailyChecklist).toHaveAttribute("aria-expanded", "true");
        const basicQuestion = member.getByRole("group", { name: /Surrounding area, equipment/ });
        await expect(basicQuestion).toBeVisible();
        await expect(member.locator("#dw-checklist-daily fieldset").first()).toContainText("Critical");
        await hotChecklist.click();
        await expect(dailyChecklist).toHaveAttribute("aria-expanded", "false");
        await expect(basicQuestion).toBeHidden();
        const hotPanel = member.locator("#dw-checklist-hot_work");
        await expect(hotPanel.getByRole("button", { name: "Yes", exact: true })).toHaveCount(7);
        await hotChecklist.click();
        await expect(hotPanel).toBeHidden();
        await activity("Hot work").click();
        const confirmsPpe = member.getByRole("group", { name: /Required PPE issued/ }).getByRole("button", { name: "Yes", exact: true });
        await member.getByRole("button", { name: "Next unresolved" }).first().click();
        await expect(member.locator("#dw-checklist-daily fieldset").first()).toBeFocused();
        const firstCheck = member.getByRole("group", { name: /Surrounding area, equipment/ });
        await firstCheck.getByRole("button", { name: "No", exact: true }).click();
        await expect(firstCheck.getByText("Add a reason for No.")).toBeVisible();
        await firstCheck.getByLabel("Reason for No").fill("Temporary barrier pending");
        await expect(firstCheck.getByText("Add a reason for No.")).toHaveCount(0);
        // A single outstanding response should be reachable directly from Review.
        const dailyYes = member.getByRole("button", { name: "Yes", exact: true });
        for (const button of await dailyYes.all()) await button.click();
        await confirmsPpe.click();
        await sections.getByRole("button", { name: "Review", exact: true }).click();
        await expect(member.getByText("1 unanswered safety check")).toBeVisible();
        await member.getByRole("button", { name: /Edit check: Required PPE issued/ }).click();
        await expect(member.getByRole("group", { name: /Required PPE issued/ })).toBeFocused();
        await confirmsPpe.click();
        await member.getByRole("button", { name: "Review draft", exact: true }).click();
        await expect(member.getByText("1 unanswered safety check")).toHaveCount(0);
        await sections.getByRole("button", { name: "Safety", exact: true }).click();
        await dailyChecklist.click();
        for (const button of await dailyYes.all()) await button.click();
        await confirmsPpe.click();
        for (const name of ["Work at height", "Hot work", "Electrical work or isolation", "Excavation", "Confined space entry", "Lifting and rigging"]) {
          await activity(name).click();
        }
        await expect(confirmsPpe).toHaveAttribute("aria-pressed", "false");
        await expect(requiredPpe.getByRole("listitem")).toHaveCount(10);
        await expect(member.getByRole("button", { name: /checklist/ })).toHaveCount(7);
        await expect(member.getByText("0 of 51 complete", { exact: true })).toBeVisible();
        await expect(member.getByText(/Crew or PPE changed/)).toBeVisible();
        for (const [width, height] of [[320, 720], [844, 390], [1440, 900]]) {
          await member.setViewportSize({ width, height });
          expect(await member.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
          const targets = await activityGrid.getByRole("button").evaluateAll(buttons =>
            buttons.map(button => button.getBoundingClientRect().height));
          expect(Math.min(...targets)).toBeGreaterThanOrEqual(48);
        }
        await captureReview(member, "daily-safety-desktop");
        await member.setViewportSize({ width: 390, height: 844 });
        await member.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        expect(await member.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
        await member.evaluate(() => { document.documentElement.style.removeProperty("font-size"); });
        await member.setViewportSize({ width: 412, height: 915 });
        for (const name of ["Electrical work or isolation", "Excavation", "Lifting and rigging"]) {
          await activity(name).click();
        }
        await expect(requiredPpe.getByRole("listitem")).toHaveCount(8);
        await member.getByLabel("Working height (metres)").fill("4.5");
        member.once("dialog", dialog => dialog.dismiss());
        await activity("Work at height").click();
        await expect(member.getByLabel("Working height (metres)")).toHaveValue("4.5");
        member.once("dialog", dialog => dialog.accept());
        await activity("Work at height").click();
        await expect(requiredPpe.getByText("Full body harness")).toBeVisible();
        await expect(member.getByLabel("Working height (metres)")).toHaveCount(0);
        await activity("Work at height").click();
        await expect(member.getByLabel("Working height (metres)")).toHaveValue("");
        await member.getByLabel("Working height (metres)").fill("4.5");
        const additional = member.getByRole("button", { name: "Add additional PPE", exact: true });
        await additional.click();
        const sheet = member.getByRole("dialog", { name: "Additional PPE" });
        await expect(sheet).toBeInViewport();
        const ear = sheet.getByRole("checkbox", { name: "Ear protection" });
        await ear.check();
        await captureReview(member, "daily-ppe");
        await sheet.getByRole("button", { name: "Cancel" }).click();
        await additional.click();
        await expect(ear).not.toBeChecked();
        await ear.check();
        await member.getByLabel("Other PPE (optional)").fill("Task-specific visor");
        await sheet.getByRole("button", { name: "Done" }).click();
        const extras = member.getByRole("list", { name: "Additional PPE", exact: true });
        await expect(extras.getByRole("listitem")).toHaveCount(2);
        await expect(extras.getByText("Ear protection", { exact: true })).toBeVisible();
        await expect(extras.getByText("Task-specific visor", { exact: true })).toBeVisible();
        await expect(member.getByRole("button", { name: "Edit additional PPE" })).toBeVisible();
        await confirmsPpe.click();

        const criticalCheck = member.getByRole("group", { name: /At least two persons present/ });
        for (const answer of ["No", "N/A"]) {
          await criticalCheck.getByRole("button", { name: answer, exact: true }).click();
          await expect(criticalCheck.getByText("Blocked. This critical check requires Yes.")).toBeVisible();
        }
        await criticalCheck.locator("summary").click();
        await criticalCheck.getByLabel("Remark (optional)").fill("Crew confirmation pending");
        const remark = await criticalCheck.getByLabel("Remark (optional)").boundingBox();
        expect(remark.y + remark.height).toBeLessThanOrEqual((await member.locator(".dw footer").boundingBox()).y);
        await captureReview(member, "daily-checks");
        await member.getByRole("button", { name: /Confined space entry checklist/ }).click();
        await expect(member.getByRole("button",{ name: /Daily Work Permit checklist/ })).toContainText("1 blocked");
        const gasCheck = member.getByRole("group", { name: /Gas test done/ });
        await gasCheck.getByRole("button", { name: "Yes", exact: true }).click();
        await gasCheck.getByLabel("Oxygen (%)").fill("19.5");
        await gasCheck.getByLabel("LEL (%)").fill("10");
        await gasCheck.getByLabel("Toxic gas reading with units").fill("H₂S 0 ppm");
        await expect(gasCheck.getByText(/up to, but below, 10%/)).toBeVisible();
        await gasCheck.getByLabel("LEL (%)").fill("0");
        await expect(gasCheck.getByText(/up to, but below, 10%/)).toHaveCount(0);
        expect(await member.evaluate(() => document.documentElement.scrollWidth)).toBe(412);

        await sections.getByRole("button", { name: "Job & crew", exact: true }).click();
        const description = member.getByLabel("Work description");
        await description.fill("Check pump guard");
        await member.getByLabel("Start date").selectOption({ index: 2 });
        await member.getByLabel("Start time").fill("05:00");
        await expect(member.getByLabel("Finish time")).toHaveValue("06:00");
        await visitor.setOffline(true);
        await expect(member.getByText("Plant server unreachable")).toBeVisible();
        await visitor.setOffline(false);
        await expect(description).toHaveValue("Check pump guard");
        const draftsPath = "/api/daily-drafts";
        const dropSaveResponse = async route => {
          if (route.request().method() !== "PUT") return route.continue();
          const response = await route.fetch();
          expect(response.status()).toBe(200);
          await route.abort();
        };
        await member.route(`**${draftsPath}`, dropSaveResponse);
        await member.getByRole("button", { name: "Save draft" }).click();
        await expect(member.getByRole("button", { name: "Retry save" })).toBeVisible({ timeout: 20000 });
        await expect(description).toBeDisabled();
        await member.unroute(`**${draftsPath}`, dropSaveResponse);
        await member.getByRole("button", { name: "Retry save" }).click();
        await expect(member.getByText("Draft saved")).toBeVisible();
        const { drafts } = await (await read(member, draftsPath)).json();
        const savedPath = `${draftsPath}/${drafts.find(draft => draft.description === "Check pump guard").id}`;
        const { sampleChecksReplaced, unitNeedsSelection, ...saved } = await (await read(member, savedPath)).json();
        expect(sampleChecksReplaced).toBe(false);
        expect(unitNeedsSelection).toBe(false);
        expect(saved.content.photos[0].length).toBeGreaterThan(0);
        expect(saved.content.photos).toHaveLength(3);
        expect(sql(`select count(*) from daily_drafts where id = '${saved.id}' and content->>'photo' = '' and jsonb_array_length(content->'photos') = 3 and content->'photos'->>0 like 'seaweed:%'`)).toBe("1");
        expect(saved.content.evidenceSite).toEqual({ areaId: east.id, unitId: profile.unitId, spot: "Pump bay west" });
        expect(saved.content).toMatchObject({ workingHeightM: 4.5, optionalPpe: ["ear_protection"], otherPpe: "Task-specific visor" });
        expect(saved.content.answers).toEqual(expect.arrayContaining([
          { id: "gen_two_persons", value: "N/A", remark: "Crew confirmation pending" },
          { id: "cs_gas_test", value: "Yes", remark: "", gas: { oxygenPct: 19.5, lelPct: 0, toxicReading: "H₂S 0 ppm" } },
        ]));
        await test.step("Recover a durable draft receipt after a later save", async () => {
          const id = randomUUID();
          const operationId = randomUUID();
          const body = { ...saved, id, revision: 0, operationId,
            content: { ...saved.content, description: "Receipt fixture", photos: [] } };
          const put = (data) => member.request.put(origin + draftsPath, { data, headers });
          const receiptPath = `/api/permit-operations/daily/${id}/${operationId}`;
          try {
            expect(await (await put(body)).json()).toEqual({ revision: 1 });
            expect(await (await put({ ...body, revision: 1, operationId: randomUUID() })).json()).toEqual({ revision: 2 });
            expect(await (await put(body)).json()).toEqual({ revision: 1 });
            expect((await put({ ...body, content: { ...body.content, description: "Changed request" } })).status()).toBe(409);
            expect(await (await read(member, receiptPath)).json()).toEqual({ revision: 1, action: "save" });
            expect((await read(page, receiptPath)).status()).toBe(403);
          } finally {
            sql(`delete from daily_draft_receipts where draft_id = '${id}';
              delete from daily_drafts where id = '${id}'`);
          }
        });
        const putDraft = (content) => member.request.put(origin + draftsPath, { data: { ...saved, content }, headers });
        const invalidPhoto = await member.evaluate(() => document.createElement("canvas").toDataURL("image/png").split(",")[1]);
        expect((await putDraft({ ...saved.content, photos: [invalidPhoto] })).status()).toBe(400);
        expect((await putDraft({ ...saved.content, spot: "Another bay" })).status()).toBe(400);
        expect((await putDraft({ ...saved.content, optionalPpe: [] })).status()).toBe(400);
        for (const invalid of [
          { activities: ["unknown"] },
          { optionalPpe: ["safety_shoes"] },
          { answers: [...saved.content.answers, saved.content.answers[0]] },
          { activities: ["work_at_height"] },
          { answers: [{ id: "gen_ppe_issued", value: "Yes", remark: "", gas: { oxygenPct: 19.5 } }] },
        ]) {
          expect((await putDraft({ ...saved.content, ...invalid })).status()).toBe(400);
        }
        if (process.env.PTW_TEST_OFFLINE_DEVICE_KEY_FILE) {
          await exerciseManagedOfflinePreview({
            browser, member, origin, sample: saved, sql, operator, plantClock,
            deviceKey: (await readFile(process.env.PTW_TEST_OFFLINE_DEVICE_KEY_FILE, "utf8")).trim(),
            areaName: /Default Area.*East Works/,
            withVehicles: process.env.PTW_VEHICLE_ENTRIES_ENABLED === "true",
          });
        }
        await member.setViewportSize({ width: 1440, height: 900 });
        await member.reload();
        await expect(member.getByRole("region", { name: "Drafts", exact: true })
          .getByRole("button", { name: /Check pump guard.*Draft.*Saved/ })).toBeVisible();
        await test.step("Reopen previously visited permit queues from cache", async () => {
          const requests = member.getByRole("navigation", { name: "Request status" });
          const draftsTab = requests.getByRole("button", { name: /^Drafts/ });
          const progressTab = requests.getByRole("button", { name: /^In progress/ });
          const navigateTo = name => nav.getByRole("link", { name, exact: true }).click();
          const ready = name => expect(member.getByRole("region", { name, exact: true })
            .getByRole("status").first()).toHaveText(/^(0 permits|\d+–\d+ of \d+)$/);
          await progressTab.click();
          await ready("In progress");
          await navigateTo("My Work");
          await ready("Assigned");
          await navigateTo("Register");
          await ready("Open permits");
          const historyTab = member.getByRole("navigation", { name: "Register views" })
            .getByRole("button", { name: /^History/ });
          await historyTab.click();
          await ready("History");

          const reads = [];
          const trackRead = request => {
            const path = new URL(request.url()).pathname;
            if (request.method() === "GET" &&
                ["/api/permit-requests", "/api/permit-queues", draftsPath].includes(path))
              reads.push(path);
          };
          member.on("request", trackRead);
          try {
            await navigateTo("My Requests");
            await expect(progressTab).toHaveAttribute("aria-pressed", "true");
            await draftsTab.click();
            await expect(member.getByRole("button", { name: /Check pump guard.*Draft.*Saved/ })).toBeVisible();
            await progressTab.click();
            await ready("In progress");
            await navigateTo("My Work");
            await ready("Assigned");
            await navigateTo("Register");
            await expect(historyTab).toHaveAttribute("aria-pressed", "true");
            await ready("History");
            await navigateTo("My Requests");
            await draftsTab.click();
            await ready("Drafts");
            expect(reads).toEqual([]);
          } finally {
            member.off("request", trackRead);
          }
        });
        await captureReview(member, "my-requests-desktop");
        await member.getByText("Check pump guard").click();
        await expect(member.getByLabel("Work description")).toHaveValue("Check pump guard");
        await expect(member.getByLabel("Start date")).toHaveAttribute("id", "dw-start-date");
        await expect(member.getByLabel("Finish date")).toHaveAttribute("id", "dw-finish-date");
        await member.getByLabel("Start time").fill("07:00");
        await expect(member.getByLabel("Finish time")).toHaveValue("18:00");
        await member.getByLabel("Finish time").fill("20:30");
        await member.getByLabel("Start time").fill("06:30");
        await expect(member.getByLabel("Finish time")).toHaveValue("20:30");
        const desktopRail = await sections.boundingBox();
        const desktopFields = await description.boundingBox();
        expect(desktopRail.x + desktopRail.width).toBeLessThan(desktopFields.x);
        await member.getByRole("button", { name: "Review", exact: true }).click();
        await expect(member.getByRole("heading", { name: "Review draft" })).toBeVisible();
        await expect(member.getByText("Working height · 4.5 m")).toBeVisible();
        await expect(member.getByText("Additional PPE · Ear protection")).toBeVisible();
        await expect(member.getByText("Spanner and work light")).toBeVisible();
        await expect(member.getByText("Other PPE · Task-specific visor")).toBeVisible();
        await expect(member.getByText("Blocked. This critical check requires Yes.").first()).toBeVisible();
        await member.getByRole("button", { name: /Edit check: At least two persons present/ }).click();
        await expect(criticalCheck).toBeFocused();
        await expect(criticalCheck.getByRole("button", { name: "N/A", exact: true })).toHaveAttribute("aria-pressed", "true");
        await member.getByRole("button", { name: "Review draft", exact: true }).click();
        await expect(member.locator("#dw-review-2")).toBeFocused();
        await member.evaluate(()=>window.scrollTo(0,0));
        await captureReview(member, "daily-permit-review-desktop");
        await member.setViewportSize({ width: 412, height: 915 });
        await expect(member.getByRole("heading", { name: "Review draft" })).toBeVisible();
        expect(await member.evaluate(() => document.documentElement.scrollWidth)).toBe(412);
        await captureReview(member,"daily-review-mobile");
        await member.reload();

        const legacyId = randomUUID();
        const legacy = JSON.stringify({
          ...saved.content, catalog: 1, description: "Legacy sample permit", step: 2,
          activities: ["height", "hot", "electrical", "ground", "space", "lifting"],
          optionalPpe: undefined, otherPpe: undefined, workingHeightM: undefined, ppeConfirmation: undefined,
          evidenceSite: undefined, finishOverridden: undefined, unitId: randomUUID(),
          answers: [{ id: "height-plan", value: "Yes", remark: "" }],
        }).replaceAll("'", "''");
        sql(`insert into daily_drafts (id, requester_id, area_id, revision, updated_at, content)
          select '${legacyId}', requester_id, area_id, 1, now(), '${legacy}'::jsonb from daily_drafts where id = '${saved.id}'`);
        await member.setViewportSize({ width: 1440, height: 900 });
        await member.reload();
        await member.getByRole("button", { name: /Legacy sample permit/ }).click();
        await expect(member.getByText(/This draft used sample checks/)).toBeVisible();
        await expect(requiredPpe.getByRole("listitem")).toHaveCount(10);
        await expect(member.getByRole("button", {name:/Work at height checklist/ })).toContainText("0 of 11 complete");
        expect((await requiredPpe.boundingBox()).x).toBeGreaterThan((await sections.boundingBox()).x + (await sections.boundingBox()).width);
        await expect(member.getByText(/The saved work unit moved/)).toBeVisible();
        await sections.getByRole("button", { name: "Location", exact: true }).click();
        await expect(member.getByRole("img", { name: /Worksite photo/ })).toHaveCount(0);
        await workUnit.selectOption(profile.unitId);
        await member.getByRole("button", { name: "Save draft" }).click();
        await expect(member.getByText("Draft saved")).toBeVisible();
        const upgraded = await (await read(member, `${draftsPath}/${legacyId}`)).json();
        expect(upgraded).toMatchObject({ sampleChecksReplaced: false, content: { catalog: saved.content.catalog, answers: [], description: "Legacy sample permit" } });

        await nav.getByRole("link", { name: "Register", exact: true }).click();
        await expect(member.getByRole("heading", { name: "No permits to display" })).toBeVisible();
        await startDailyWork();
        await expect(member.getByRole("heading", { name: "Daily Work Permit", exact: true })).toBeVisible();
        await member.getByRole("button", { name: "Register", exact: true }).click();
        await expect(create).toBeFocused();
        await member.reload();
        await expect(member.getByRole("heading", { name: "Register", exact: true })).toBeVisible();
        await captureReview(member, "register-mobile");

        const approver = assignedRoles.find(role => role.name === "Plant Approver");
        expect((await assign(approver.id)).status()).toBe(200);
        await member.goto("/");
        await expect(member).toHaveURL(/\/workspace#my-work$/);
        await expect(member.getByRole("heading", { name: "My Work", exact: true })).toBeVisible();
        await startDailyWork();
        await expect(member.getByRole("heading", { name: "Daily Work Permit", exact: true })).toBeVisible();
        await member.getByRole("button", { name: "My Work", exact: true }).click();
        await expect(create).toBeFocused();
        await captureReview(member, "my-work-mobile");
        await member.setViewportSize({ width: 320, height: 720 });
        await nav.getByRole("link", { name: "My Requests", exact: true }).click();
        expect(await member.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
        await expect(create).toBeInViewport();
        await expect(nav).toBeInViewport();

        const onlyCreate = { id: randomUUID(), revision: 0, name: "Create-only requester", permissions: ["permit.create"] };
        const safetyRole = { id: randomUUID(), revision: 0, name: "Field Safety Duty", permissions: ["permit.approve", "permit.safety_approve"] };
        for (const role of [onlyCreate, safetyRole]) {
          expect((await page.request.put(`${origin}/api/company-settings/roles`, { headers, data: role })).status()).toBe(200);
        }
        expect((await assign(onlyCreate.id, randomUUID(), secondary.id)).status()).toBe(200);
        expect((await assign(approver.id, randomUUID(), secondary.id)).status()).toBe(200);
        const inviteOther = await post(page, `/api/company-settings/users/${secondary.id}/invitation`, {});
        expect(inviteOther.status()).toBe(200);
        const secondaryContext = await browser.newContext({ ignoreHTTPSErrors: true });
        try {
          const other = await secondaryContext.newPage();
          await other.goto((await inviteOther.json()).url);
          await other.getByLabel("New password", { exact: true }).fill(employeePassword);
          await other.getByLabel("Confirm password", { exact: true }).fill(employeePassword);
          await other.getByRole("button", { name: "Activate account", exact: true }).click();
          await expect(other.getByText("Your password is set.", { exact: false })).toBeVisible();
          await other.getByRole("link", { name: "Go to sign in" }).click();
          await signIn(other, employeePassword, secondary.email);
          await enroll(other, employeePassword);
          await expect(other.getByRole("heading", { name: "My Work", exact: true })).toBeVisible();

          const approvalPreview = async () => (await (await read(member, draftsPath)).json()).areas.find(area => area.id === east.id);
          expect((await approvalPreview()).safety).toBe("");
          expect((await assign(safetyRole.id, randomUUID(), secondary.id)).status()).toBe(200);
          expect((await approvalPreview()).safetyId).toBe(secondary.id);

          const createOnly = {
            id: randomUUID(), areaId: east.id, revision: 0, requesterId: secondary.id,
            content: {
              ...upgraded.content, employeeId: "", description: "Create-only draft", step: 3, activities: [],
              unitId: saved.content.unitId, spot: saved.content.spot,
              evidenceSite: saved.content.evidenceSite, photos: saved.content.photos.slice(0, 1),
            },
          };
          const putOther = (data) => other.request.put(origin + draftsPath, { data, headers });
          expect((await putOther({ ...createOnly, requesterId: profile.id })).status()).toBe(403);
          for (let i = 0; i < 2; i++) {
            const receipt = await putOther(createOnly);
            expect(receipt.status(), await receipt.text()).toBe(200);
            expect(await receipt.json()).toEqual({ revision: 1 });
          }
          await other.getByRole("link", { name: "My Requests", exact: true }).first().click();
          await other.getByRole("button", { name: /Create-only draft/ }).click();
          await expect(other.getByText(/Editing requires an Edit draft assignment/)).toBeVisible();
          await expect(other.getByRole("button", { name: "Save draft" })).toHaveCount(0);
          for (const section of ["Review", "Location"]) {
            await other.getByRole("navigation", { name: "Draft sections" })
              .getByRole("button", { name: section, exact: true }).click();
            const preview = other.getByRole("button", { name: "View worksite photo 1", exact: true });
            await preview.click();
            await expect(other.getByRole("dialog", { name: "Worksite photo 1" })).toBeVisible();
            await other.keyboard.press("Escape");
            await expect(preview).toBeFocused();
            await expect(other.getByRole("button", { name: "Take photo" })).toHaveCount(0);
          }
          await other.getByRole("button", { name: "My Requests", exact: true }).click();
          await expect(other.getByRole("button", { name: /Create-only draft/ })).toBeFocused();

          expect((await assign(requesterRole.id, randomUUID(), profile.id, west.id)).status()).toBe(200);
          await member.getByRole("button", { name: /Check pump guard/ }).click();
          await expect(description).toHaveValue("Check pump guard");
          expect((await revoke(requesterGrant)).status()).toBe(200);
          await expect(member.getByText(/drafts need an active assignment/)).toBeVisible({ timeout: 20000 });
          await expect(member.getByText("Check pump guard")).toHaveCount(0);
          expect((await read(member, savedPath)).status()).toBe(403);
          expect((await assign(requesterRole.id)).status()).toBe(200);
          await member.reload();
          await member.getByRole("button", { name: /Check pump guard/ }).click();
          await expect(description).toHaveValue("Check pump guard");

          const originalSession = await visitor.cookies(origin);
          await visitor.addCookies(await secondaryContext.cookies(origin));
          await expect(member.getByRole("button", { name: /Create-only draft/ })).toBeVisible({ timeout: 20000 });
          await expect(member.getByText("Check pump guard")).toHaveCount(0);
          await visitor.addCookies(originalSession);
          await member.reload();
          await expect(member.getByRole("button", { name: /Check pump guard/ })).toBeVisible();

          await test.step("Submit, return, resubmit, and approve through independent Area Owner and Safety sessions", async () => {
            const directoryPath = "/api/company-settings";
            const structure = await (await read(page, directoryPath + "/structure")).json();
            const westPlant = structure.units.find(unit => unit.id === west.id);
            const sibling = structure.units.find(unit => unit.parentId === west.id);
            const unitId = randomUUID();
            expect((await page.request.put(origin + directoryPath + "/structure", {
              headers, data: {
                hierarchyRevision: structure.hierarchy.revision,
                unit: { id: unitId, name: "Approval Bay", levelId: sibling.levelId, parentId: west.id, timeZone: null, revision: 0 },
              },
            })).status()).toBe(200);
            const ownerRole = {
              id: randomUUID(), name: "Permit Area Owner", revision: 0,
              permissions: ["permit.view", "permit.approve", "permit.review", "permit.reject"],
            };
            expect((await page.request.put(origin + directoryPath + "/roles", { headers, data: ownerRole })).status()).toBe(200);
            const owner = { ...secondary, id: randomUUID(), name: "Area Owner Example", email: "approval-owner@example.test", revision: 0, unitId, roleId: ownerRole.id };
            expect((await put(owner)).status()).toBe(200);
            const invitation = await post(page, directoryPath + "/users/" + owner.id + "/invitation", {});
            expect(invitation.status()).toBe(200);
            const areaId = randomUUID();
            expect((await post(page, directoryPath + "/areas/" + west.id, {
              id: areaId, name: "Approval Test Area", unitIds: [unitId], ownerId: owner.id, secondApproverId: secondary.id,
            })).status()).toBe(200);
            const grantPath = directoryPath + "/assignments/" + west.id + "/" + areaId;
            const plantTime = Temporal.Now.zonedDateTimeISO(westPlant.timeZone);
            const grant = async (employeeId, roleId) => {
              const id = randomUUID();
              const response = await post(page, grantPath, { id, employeeId, roleId, validFrom: plantTime.toPlainDate().toString(), validTo: null });
              expect(response.status()).toBe(200);
              return id;
            };
            let approvalRequesterGrant = await grant(profile.id, requesterRole.id);
            await grant(owner.id, ownerRole.id);
            let safetyGrant = await grant(secondary.id, safetyRole.id);
            const ownerContext = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
            try {
              const reviewer = await ownerContext.newPage();
              const token = new URL((await invitation.json()).url).hash.slice(1);
              expect((await post(reviewer, "/api/user-activation", { token, password: employeePassword })).status()).toBe(200);
              await reviewer.goto(origin);
              await signIn(reviewer, employeePassword, owner.email);
              await enroll(reviewer, employeePassword);
              const permitPath = "/api/daily-permits";
              const submit = (draft, submissionId = randomUUID()) => post(member, permitPath, { draft, submissionId });
              const decide = (reviewer, id, revision, body) => post(reviewer, `${permitPath}/${id}/${revision}/decision`, body);
              const readPermit = (reviewer, id, revision) => read(reviewer, `${permitPath}/${id}/${revision}`);
              const today = plantTime.toPlainDate();
              let start = plantTime.add({ minutes: 5 });
              let finish = start.add({ hours: 1 });
              if (start.dayOfWeek === 7 || finish.dayOfWeek === 7) {
                if (today.dayOfWeek === 6 && start.dayOfWeek !== 7) finish = plantTime.with({ hour: 23, minute: 59 });
                else {
                  start = today.add({ days: 1 }).toZonedDateTime({ timeZone: westPlant.timeZone, plainTime: "06:00" });
                  finish = start.add({ hours: 1 });
                }
              }
              const localTime = value => value.toPlainDateTime().toString({ smallestUnit: "minute" });
              const catalog = (await (await read(member, draftsPath)).json()).safetyCatalog;
              const contractorId = saved.content.contractorId;
              const request = {
                id: randomUUID(), areaId, requesterId: profile.id, revision: 0,
                content: {
                  ...saved.content, description: "Approve pump inspection", step: 3,
                  unitId, contractorId, employeeId: "", adHocEmployeeName: "Jordan Temporary",
                  evidenceSite: { areaId, unitId, spot: saved.content.spot }, photos: saved.content.photos.slice(0, 1),
                  workers: saved.content.workers.map(worker => ({ ...worker, insurer: "Private fixture insurer", policy: "QA-POLICY-22" })),
                  start: localTime(start), finish: localTime(finish), finishOverridden: true,
                  activities: [], optionalPpe: [], otherPpe: "", workingHeightM: undefined,
                  answers: catalog.base.checks.map(check => ({ id: check.id, value: "Yes", remark: "" })),
                  ppeConfirmation: {
                    ids: [...catalog.base.ppe].sort(), other: "",
                    crew: saved.content.workers.map(worker => worker.name.trim()).filter(Boolean),
                  },
                },
              };
              for (const content of [
                { ...request.content, description: " " },
                { ...request.content, photos: [] },
                { ...request.content, workers: [...request.content.workers, { id: randomUUID(), name: "", insurer: "", policy: "", expiry: "" }] },
                { ...request.content, answers: request.content.answers.filter(answer => answer.id !== "gen_two_persons") },
                ...["No", "N/A"].map(value => ({
                  ...request.content, answers: request.content.answers.map(answer => answer.id === "gen_two_persons" ? { ...answer, value } : answer),
                })),
              ]) {
                expect((await submit({ ...request, content })).status()).toBe(400);
              }
              const originalLicenseEnd = sql("select ends_at from licenses order by sequence desc limit 1");
              sql("update licenses set ends_at = now() + interval '1 minute'");
              try {
                const outsideLicense = await submit(request);
                expect(outsideLicense.status()).toBe(409);
                expect((await outsideLicense.json()).code).toBe("WINDOW_LICENSE");
              } finally {
                sql(`update licenses set ends_at = '${originalLicenseEnd}'`);
              }
              expect((await submit({ ...request, content: { ...request.content, employeeId: owner.id, adHocEmployeeName: undefined } })).status()).toBe(409);
              expect((await submit({ ...request, content: { ...request.content, adHocEmployeeName: owner.name } })).status()).toBe(400);
              expect(sql(`select count(*) from daily_drafts where id = '${request.id}'`)).toBe("0");

              expect((await member.request.put(origin + draftsPath, { headers, data: request })).status()).toBe(200);
              await member.goto("/workspace#my-requests");
              await member.getByRole("button", { name: /Approve pump inspection/ }).click();
              await expect(member.getByRole("heading", { name: "Review draft" })).toBeVisible();
              await expect(member.getByText("Jordan Temporary · Permit-only name", { exact: true })).toBeVisible();
              expect(sql("select count(*) from company_users where name = 'Jordan Temporary'")).toBe("0");
              const submitButton = member.getByRole("button", { name: "Submit permit", exact: true });
              await expect(submitButton).toBeEnabled();
              const testPhone = process.env.PTW_TEST_PUSH ? await enableTestPhone(reviewer, post) : undefined;
              let submissionWrites = 0;
              const dropSubmission = async route => {
                if (++submissionWrites > 1) return route.continue();
                const response = await route.fetch();
                expect(response.status()).toBe(200);
                await route.abort();
              };
              await member.route(`**${permitPath}`, dropSubmission);
              await submitButton.click();
              await expect(member.getByRole("button", { name: "Retry submission" })).toBeVisible();
              await member.getByRole("button", { name: "Retry submission" }).click();
              await expect(member.getByText("Permit submitted to the Area Owner.")).toBeVisible();
              expect(submissionWrites).toBe(1);
              await member.unroute(`**${permitPath}`, dropSubmission);
              await expect(member.getByRole("button", { name: /Approve pump inspection.*Awaiting Area Owner/ })).toBeVisible();
              await expect(member.getByRole("region", { name: "In progress", exact: true })).toContainText("Approve pump inspection");
              expect((await read(member, `${draftsPath}/${request.id}`)).status()).toBe(409);

              const initial = await (await readPermit(member, request.id, 2)).json();
              expect(initial.number).toMatch(/^DWP-\d{6,}$/);
              expect((await read(page, permitPath + "?queue=company-register")).status()).toBe(403);
              expect((await read(member, permitPath + "?queue=company-register")).status()).toBe(403);
              expect((await read(member, `${permitPath}/${request.id}/2?scope=company-register`)).status()).toBe(403);

              const approve = { operationId: randomUUID(), stage: "area_owner", action: "approve", reason: "", photos: [] };
              expect((await decide(member, request.id, 2, approve)).status()).toBe(403);
              expect((await decide(other, request.id, 2, approve)).status()).toBe(403);
              expect((await decide(other, request.id, 2, { ...approve, stage: "safety" })).status()).toBe(409);
              expect((await readPermit(other, request.id, 2)).status()).toBe(404);
              expect((await read(page, permitPath + "?queue=my-work")).status()).toBe(403);
              const returnDecision = { ...approve, operationId: randomUUID(), action: "return", reason: "   " };
              expect((await decide(reviewer, request.id, 2, returnDecision)).status()).toBe(400);
              await reviewer.goto("/workspace#my-work");
              const notifications = async viewer => {
                const result = await read(viewer, "/api/notifications?pages=1");
                expect(result.status()).toBe(200);
                return result.json();
              };
              expect((await read(page, "/api/notifications")).status()).toBe(403);
              expect((await notifications(other)).total).toBe(0);
              expect(await notifications(reviewer)).toMatchObject({
                total: 1, tasks: [{ permit: request.id, revision: 2, action: "Area Owner review" }],
              });
              expect(sql(`select count(*) from daily_notifications where permit_id = '${request.id}'`)).toBe("1");
              if (testPhone) {
                exerciseDelivery(compose);
                expect((await testPhone("test")).status()).toBe(200);
                expect((await testPhone("test")).status()).toBe(429);
                expect((await testPhone("disable")).status()).toBe(200);
                expect(await (await testPhone("status")).json()).toEqual({ enabled: false });
              }
              const ownerBell = reviewer.getByRole("button", { name: /^Notifications, 1 open action/ });
              await ownerBell.click();
              const notificationSheet = reviewer.getByRole("dialog", { name: "Notifications" });
              await expect(notificationSheet.getByText(initial.number, { exact: false })).toBeVisible();
              await captureReview(reviewer, "notifications-review");
              await notificationSheet.getByRole("button", { name: /Area Owner review/ }).click();
              await expect(reviewer).toHaveURL(/permit=.*revision=2#my-work$/);
              await reviewer.getByRole("button", { name: "My Work", exact: true }).click();
              await expect(ownerBell).toBeVisible();
              const myWorkSearch = reviewer.getByRole("searchbox", { name: "Search permits" });
              await myWorkSearch.fill("no matching work");
              await expect(reviewer.getByText("No assigned reviews match these filters.")).toBeVisible();
              await expect(ownerBell).toBeVisible();
              await myWorkSearch.fill(initial.number);
              const myWorkRow = reviewer.getByRole("button", { name: /Approve pump inspection.*Awaiting Area Owner.*Review by/ });
              await expect(myWorkRow).toContainText("Your review is needed");
              await myWorkRow.click();
              await expect(reviewer).toHaveURL(/permit=.*revision=2#my-work$/);
              await reviewer.getByRole("button", { name: "My Work", exact: true }).click();
              await expect(myWorkSearch).toHaveValue(initial.number);
              await myWorkRow.click();
              await expect(reviewer.getByRole("img", { name: "Worksite photo 1", exact: true })).toBeVisible();
              const jumpToDecision = reviewer.getByRole("button", { name: "Go to decision" });
              await expect(jumpToDecision).toBeInViewport();
              await jumpToDecision.click();
              await expect(reviewer.getByRole("region", { name: "Permit decision" })).toBeFocused();
              const choiceBounds = await Promise.all(["Approve permit", "Return for changes", "Reject permit"].map(name =>
                reviewer.getByRole("button", { name, exact: true }).boundingBox()));
              expect(choiceBounds.map(bounds => bounds.y)).toEqual(Array(3).fill(choiceBounds[0].y));
              await expect(reviewer.getByRole("button", { name: "Return for changes" })).toBeInViewport();
              await reviewer.getByRole("button", { name: "Return for changes" }).click();
              await reviewer.getByLabel("Reason for returning the permit").fill("Confirm guard clearance.");
              const pendingRow = member.getByRole("button", { name: /Approve pump inspection.*Awaiting Area Owner/ });
              await pendingRow.focus();
              await reviewer.getByRole("button", { name: "Return for changes" }).click();
              await expect(reviewer.getByText("Returned to the requester for changes.")).toBeVisible();
              expect((await notifications(reviewer)).total).toBe(0);
              expect(await notifications(member)).toMatchObject({
                total: 1, tasks: [{ permit: request.id, action: "Edit and resubmit" }],
              });
              const reviewHistory = reviewer.getByRole("region", { name: "Review history", exact: true });
              const returnedReview = reviewHistory.getByRole("button", { name: /Approve pump inspection.*You returned/ });
              await expect(returnedReview).toBeFocused();
              expect((await decide(reviewer, request.id, 2, approve)).status()).toBe(409);

              const needsAction = member.getByRole("region", { name: "Needs action", exact: true });
              await expect(needsAction).toContainText("Edit and resubmit", { timeout: 3000 });
              await expect(needsAction.getByRole("button", { name: /Approve pump inspection.*Returned for changes/ })).toBeFocused();
              await expect(member.getByRole("button", { name: /Approve pump inspection/ })).toHaveCount(1);
              await captureReview(member, "action-inbox-requests-phone");
              await needsAction.getByRole("button", { name: /Approve pump inspection.*Returned for changes/ }).click();
              await expect(member.locator(".dw-permit-status").getByText("Confirm guard clearance.", { exact: true })).toBeInViewport();
              await member.getByRole("button", { name: "Edit and resubmit" }).click();
              await member.getByRole("button", { name: "Edit Job and crew" }).click();
              await member.getByLabel("Work description").fill("Approve pump inspection and guard clearance");
              await member.getByRole("button", { name: "Review draft", exact: true }).click();
              await submitButton.click();
              await expect(member.getByText("Permit submitted to the Area Owner.")).toBeVisible();

              expect((await post(page, grantPath + "/" + safetyGrant + "/revoke", { reason: "Safety rotation before handoff" })).status()).toBe(200);
              const coverageBlocked = await decide(reviewer, request.id, 3, approve);
              expect(coverageBlocked.status()).toBe(409);
              expect((await coverageBlocked.json()).code).toBe("APPROVAL_COVERAGE_CHANGED");
              expect((await (await readPermit(member, request.id, 3)).json()).coverageNeeded).toBe("safety");
              const attentionQueue = await read(reviewer, "/api/permit-queues?queue=my-work&view=attention");
              expect(attentionQueue.status()).toBe(200);
              expect((await attentionQueue.json()).records).toEqual(expect.arrayContaining([
                expect.objectContaining({ kind: "permit", view: "attention",
                  permit: expect.objectContaining({ id: request.id, coverageNeeded: "safety" }) }),
              ]));
              safetyGrant = await grant(secondary.id, safetyRole.id);
              const revisionScope = `permit_id = '${request.id}' and revision = 3`;
              const [originalStart, originalFinish] = sql(`select starts_at::text || '|' || finishes_at::text from daily_permit_revisions where ${revisionScope}`).split("|");
              sql(`update daily_permit_revisions set starts_at = now() - interval '1 hour', finishes_at = now() where ${revisionScope}`);
              try {
                const elapsed = await decide(reviewer, request.id, 3, approve);
                expect(elapsed.status()).toBe(409);
                expect((await elapsed.json()).code).toBe("WINDOW_ELAPSED");
              } finally {
                sql(`update daily_permit_revisions set starts_at = '${originalStart}', finishes_at = '${originalFinish}' where ${revisionScope}`);
              }
              sql(`update daily_permit_revisions set snapshot = jsonb_set(snapshot, '{content,photos,0}', to_jsonb('seaweed:${"0".repeat(64)}'::text)) where ${revisionScope}`);
              await reviewer.reload();
              const assignedReviews = reviewer.getByRole("region", { name: "Assigned", exact: true });
              const assignedReview = assignedReviews.getByRole("button", { name: /Approve pump inspection.*Awaiting Area Owner/ });
              await expect(assignedReview).toBeVisible();
              const workViews = reviewer.getByRole("navigation", { name: "My Work views" });
              await workViews.getByRole("button", { name: /^Review history/ }).click();
              await expect(returnedReview).toBeVisible();
              await expect(assignedReview).toHaveCount(0);
              await workViews.getByRole("button", { name: /^Assigned/ }).click();
              await assignedReview.click();
              await expect(reviewer.getByText("Some worksite photos could not be loaded.")).toBeVisible();
              await expect(reviewer.getByRole("button", { name: "Return for changes" })).toBeEnabled();
              await expect(reviewer.getByRole("button", { name: "Reject permit" })).toBeEnabled();
              await expect(reviewer.getByRole("button", { name: "Approve permit", exact: true })).toHaveCount(0);
              expect((await decide(reviewer, request.id, 3, approve)).status()).toBe(503);
              sql(`update daily_permit_revisions set snapshot = jsonb_set(snapshot, '{content,photos}', (select content->'photos' from daily_drafts where id = '${request.id}')) where ${revisionScope}`);
              await reviewer.getByRole("button", { name: "Retry photos" }).click();
              await reviewer.getByRole("button", { name: "Approve permit", exact: true }).click();
              await expect(reviewer.getByText("Approved and sent to Safety.")).toBeVisible();
              const completedReview = reviewHistory.getByRole("button", { name: /Approve pump inspection.*Awaiting Safety.*You approved/ });
              await expect(completedReview).toBeFocused();
              await expect(assignedReview).toHaveCount(0);
              await completedReview.click();
              await expect(reviewer.getByRole("heading", { name: "Awaiting Safety", exact: true })).toBeVisible();
              await expect(reviewer.getByRole("button", { name: "Approve permit", exact: true })).toHaveCount(0);
              await reviewer.getByRole("button", { name: "My Work", exact: true }).click();
              await expect(completedReview).toBeFocused();
              await test.step("Filter and page both My Work queues with 30 records each on a phone", async () => {
                sql(`with fixtures as materialized (
                  select gen_random_uuid() as id, n from generate_series(1, 60) as n
                ), copied as (
                  insert into daily_drafts (id, requester_id, area_id, revision, updated_at, content)
                  select f.id, d.requester_id, d.area_id, 1, d.updated_at, d.content
                  from daily_drafts d cross join fixtures f where d.id = '${request.id}' returning id
                ), numbered as (
                  insert into daily_permit_numbers (permit_id) select id from copied returning permit_id
                ), records as (
                  insert into daily_permit_revisions
                    (permit_id, revision, area_id, submission_id, submission_digest, status, owner_id, safety_id,
                      submitted_at, updated_at, starts_at, finishes_at, snapshot)
                  select f.id, 1, r.area_id, gen_random_uuid(), r.submission_digest,
                    case when f.n <= 30 then 'area_owner' else 'safety' end, r.owner_id, r.safety_id,
                    r.submitted_at, r.updated_at, r.starts_at, r.finishes_at,
                    jsonb_set(r.snapshot, '{content,description}', to_jsonb('Queue load fixture ' || f.n))
                  from fixtures f join numbered n on n.permit_id = f.id cross join daily_permit_revisions r
                  where r.permit_id = '${request.id}' and r.revision = 3 returning permit_id, status
                )
                insert into daily_permit_decisions (operation_id, permit_id, revision, stage, action, actor_id, decided_at, detail)
                select gen_random_uuid(), records.permit_id, 1, d.stage, d.action, d.actor_id, d.decided_at, d.detail
                from records cross join daily_permit_decisions d
                where records.status = 'safety' and d.permit_id = '${request.id}' and d.revision = 3 and d.stage = 'area_owner'`);
                try {
                  const response = await read(reviewer, `${permitPath}?queue=my-work&q=Queue+load+fixture&page=4&reviewPage=99`);
                  const result = await response.json();
                  expect(response.status()).toBe(200);
                  expect(result).toMatchObject({ page: 4, total: 30, pageSize: 8, hasMore: false,
                    reviewHistory: { page: 4, total: 30, hasMore: false } });
                  expect(result.permits).toHaveLength(6);
                  expect(result.reviewHistory.permits).toHaveLength(6);

                  // The bell counts all assigned records, independently of queue filters and history.
                  const summary = await (await read(reviewer, "/api/notifications")).json();
                  expect(summary).toMatchObject({ total: 30, tasks: [], updates: [] });
                  const firstTen = await notifications(reviewer);
                  expect(firstTen).toMatchObject({ total: 30, moreTasks: true });
                  expect(firstTen.tasks).toHaveLength(10);
                  const expanded = await (await read(reviewer, "/api/notifications?pages=3")).json();
                  expect(expanded).toMatchObject({ total: 30, moreTasks: false });
                  expect(new Set(expanded.tasks.map(item => item.permit)).size).toBe(30);
                  expect(expanded.tasks.slice(0, 10)).toEqual(firstTen.tasks);

                  await reviewer.setViewportSize({ width: 412, height: 915 });
                  await reviewer.reload();
                  const assignedQueue = reviewer.getByRole("region", { name: "Assigned", exact: true });
                  await expect(assignedQueue.getByRole("list").getByRole("button")).toHaveCount(5);
                  await myWorkSearch.fill("no matching work");
                  await expect(assignedQueue.getByRole("list").getByRole("button")).toHaveCount(0);
                  await reviewer.getByRole("button", { name: /^Notifications, 30 open actions/ }).click();
                  await notificationSheet.getByRole("button", { name: /^30 reviews/ }).click();
                  await expect(assignedQueue.getByRole("list").getByRole("button")).toHaveCount(5);
                  await expect(myWorkSearch).toHaveValue("");
                  await reviewer.getByRole("button", { name: "Back to previous view" }).click();
                  await expect(myWorkSearch).toHaveValue("no matching work");
                  await myWorkSearch.fill("");
                  await expect(assignedQueue.getByRole("list").getByRole("button")).toHaveCount(5);
                  const queueHeading = reviewer.locator(".permit-queue-result-heading");
                  const before = await queueHeading.boundingBox();
                  await reviewer.getByRole("button", { name: "Filters", exact: true }).click();
                  const filterSheet = reviewer.getByRole("dialog", { name: "Filter My Work" });
                  await expect(filterSheet).toBeInViewport();
                  expect((await queueHeading.boundingBox()).y).toBeCloseTo(before.y, 0);
                  await filterSheet.getByRole("button", { name: "Cancel" }).click();
                  await workViews.getByRole("button", { name: /^Review history/ }).click();
                  await expect(workViews.getByRole("button", { name: /^Review history/ })).toBeFocused();
                  const historyPages = reviewer.getByRole("navigation", { name: "Review history result pages" });
                  await expect(reviewHistory.locator(".permit-queue-result-heading").getByRole("status")).toHaveText("1–5 of 31");
                  await historyPages.getByRole("button", { name: "Next" }).click();
                  await expect(reviewHistory.locator(".permit-queue-result-heading").getByRole("status")).toHaveText("6–10 of 31");
                  const secondPageReview = reviewHistory.getByRole("button", { name: /Queue load fixture/ }).first();
                  await secondPageReview.click();
                  await reviewer.getByRole("button", { name: "My Work", exact: true }).click();
                  await expect(secondPageReview).toBeFocused();
                  await expect(historyPages).toContainText("Page 2 of 7");
                  await workViews.getByRole("button", { name: /^Assigned/ }).click();
                  await expect(assignedQueue.locator(".permit-queue-result-heading").getByRole("status")).toHaveText("1–5 of 30");
                  expect(await reviewer.evaluate(() => document.documentElement.scrollWidth)).toBe(412);
                } finally {
                  sql(`create temp table queue_layout_fixture as select permit_id from daily_permit_revisions
                    where snapshot->'content'->>'description' like 'Queue load fixture %';
                    delete from daily_permit_decisions where permit_id in (select permit_id from queue_layout_fixture);
                    delete from daily_permit_revisions where permit_id in (select permit_id from queue_layout_fixture);
                    delete from daily_permit_numbers where permit_id in (select permit_id from queue_layout_fixture);
                    delete from daily_drafts where id in (select permit_id from queue_layout_fixture)`);
                }
              });
              expect((await decide(reviewer, request.id, 3, approve)).status()).toBe(409);
              expect(await notifications(other)).toMatchObject({ total: 1, tasks: [{ permit: request.id, action: "Safety review" }] });
              expect((await notifications(reviewer)).total).toBe(0);
              const safetyDecision = { ...approve, stage: "safety", operationId: randomUUID() };
              expect((await decide(other, request.id, 3, safetyDecision)).status()).toBe(400);
              const copiedPhoto = await decide(other, request.id, 3, { ...safetyDecision, photos: request.content.photos });
              expect(copiedPhoto.status()).toBe(400);
              expect((await copiedPhoto.json()).code).toBe("FRESH_SAFETY_PHOTO");
              expect((await post(page, grantPath + "/" + safetyGrant + "/revoke", { reason: "Confirm current area authority" })).status()).toBe(200);
              expect((await decide(other, request.id, 3, safetyDecision)).status()).toBe(403);
              expect((await readPermit(other, request.id, 3)).status()).toBe(404);
              safetyGrant = await grant(secondary.id, safetyRole.id);

              await other.goto("/workspace#my-work");
              await other.setViewportSize({ width: 390, height: 844 });
              await other.getByRole("button", { name: /Approve pump inspection.*Awaiting Safety/ }).click();
              await expect(other.getByText("Area Owner · Approved", { exact: true })).toBeVisible();
              const approveSafety = other.getByRole("button", { name: "Approve permit", exact: true });
              await expect(approveSafety).toBeDisabled();
              const wrongPhoto = await other.evaluate(() => document.createElement("canvas").toDataURL("image/png").split(",")[1]);
              expect((await decide(other, request.id, 3, { ...safetyDecision, photos: [wrongPhoto] })).status()).toBe(400);
              await other.evaluate(() => {
                Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
                  value: async () => {
                    const canvas = document.createElement("canvas");
                    const draw = canvas.getContext("2d");
                    const stream = canvas.captureStream(10);
                    requestAnimationFrame(() => {
                      draw.fillStyle = "#51350b";
                      draw.fillRect(0, 0, canvas.width, canvas.height);
                    });
                    return stream;
                  },
                });
              });
              await other.getByRole("button", { name: "Take photo" }).click();
              await other.getByRole("button", { name: "Capture photo" }).click();
              const capturedPhoto = other.getByRole("group", { name: /Safety approval photos/ }).getByRole("img");
              const photoSrc = await capturedPhoto.getAttribute("src");
              const safetyPhoto = photoSrc.split(",")[1];
              const decisionRoute = `**${permitPath}/*/*/decision`;
              const showDuplicateRejection = (route) => route.fulfill({ response: copiedPhoto });
              await other.route(decisionRoute, showDuplicateRejection);
              const duplicateResponse = other.waitForResponse(response =>
                response.request().method() === "POST" && response.url().endsWith("/3/decision")
              );
              await approveSafety.click();
              expect((await duplicateResponse).status()).toBe(400);
              const photoFailure = other.getByRole("alert").filter({ hasText: "Capture a new worksite photo for Safety approval" });
              await expect(photoFailure).toBeInViewport();
              await expect(photoFailure.locator("..")).toBeFocused();
              await other.unroute(decisionRoute, showDuplicateRejection);
              await secondaryContext.setOffline(true);
              await expect(other.getByText("Plant server unreachable")).toBeVisible();
              await secondaryContext.setOffline(false);
              await expect(capturedPhoto).toHaveAttribute("src", photoSrc);
              let signedBody;
              await other.route(decisionRoute, async route => {
                signedBody = route.request().postDataJSON();
                await route.continue();
              });
              await approveSafety.click();
              await expect(other.getByText(/Permit issued after Safety approval/)).toBeVisible();
              expect(signedBody.photos).toEqual([safetyPhoto]);
              const repeat = await decide(other, request.id, 3, signedBody);
              expect(repeat.status()).toBe(200);
              expect(await repeat.json()).toEqual({ status: "approved" });
              expect(sql(`select count(*) from daily_permit_decisions where permit_id = '${request.id}'`)).toBe("3");
              expect(sql(`select detail->'photos'->>0 from daily_permit_decisions where permit_id = '${request.id}' and stage = 'safety'`)).toMatch(/^seaweed:/);
              const issuance = await notifications(member);
              expect(issuance).toMatchObject({ total: 0, unseen: true, updates: [{ kind: "approved", number: initial.number }] });
              expect((await notifications(other)).updates).toMatchObject([{ kind: "approved" }]);
              expect(sql(`select count(*) from daily_notifications where permit_id = '${request.id}' and kind = 'approved'`)).toBe("2");
              const openUpdate = "/api/notifications/" + issuance.updates[0].id + "/open";
              expect((await post(reviewer, openUpdate, {})).status()).toBe(404);
              await test.step("Show a phone alert over an unsaved Daily Work draft", async () => {
                const working = await member.context().newPage();
                try {
                  await working.setViewportSize({ width: 390, height: 844 });
                  await working.goto("/workspace#my-requests", { timeout: 10_000 });
                  await working.getByRole("button", { name: "New Permit", exact: true }).click({ timeout: 5000 });
                  if (process.env.PTW_VEHICLE_ENTRIES_ENABLED === "true")
                    await working.getByRole("dialog", { name: "New Permit" })
                      .getByRole("button", { name: "Daily Work Permit" }).click({ timeout: 5000 });
                  await working.getByRole("button", { name: "Add a name for this permit" }).click({ timeout: 5000 });
                  const unsavedName = working.getByLabel("Assigned person’s name");
                  await unsavedName.fill("Unsaved draft employee", { timeout: 5000 });
                  const draftUrl = working.url();
                  const acknowledged = await working.evaluate(notice => new Promise(resolve => {
                    const channel = new MessageChannel();
                    const timeout = setTimeout(() => {
                      channel.port1.close();
                      resolve(false);
                    }, 1000);
                    channel.port1.onmessage = ({ data }) => {
                      clearTimeout(timeout);
                      channel.port1.close();
                      resolve(data === "received");
                    };
                    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
                      origin: location.origin, source: navigator.serviceWorker.controller,
                      data: { type: "open-permit-notice", notice }, ports: [channel.port2],
                    }));
                  }), issuance.updates[0].id);
                  expect(acknowledged).toBe(true);
                  const alert = working.getByRole("dialog", { name: "Phone alert", exact: true });
                  await expect(alert).toBeVisible();
                  await expect(alert.getByRole("link", { name: "Open alert in a new tab" })).toHaveAttribute(
                    "href", "/workspace#notice=" + issuance.updates[0].id,
                  );
                  await alert.getByRole("button", { name: "Keep working" }).click({ timeout: 5000 });
                  await expect(alert).toBeHidden();
                  await expect(unsavedName).toHaveValue("Unsaved draft employee");
                  await expect(working).toHaveURL(draftUrl);
                  expect((await notifications(member)).updates[0].seen).toBe(false);
                } finally {
                  await working.close();
                }
              });
              // A new PWA window receives the opaque reference in the fragment.
              await member.goto("about:blank");
              await member.goto("/workspace#notice=" + issuance.updates[0].id);
              await expect(member).toHaveURL(/permit=.*revision=3#my-requests$/);
              expect((await notifications(member)).unseen).toBe(false);
              expect((await notifications(other)).unseen).toBe(true);
              const issued = await (await readPermit(member, request.id, 3)).json();
              expect(issued).toMatchObject({ number: initial.number, status: "approved", history: [{ revision: 3 }, { revision: 2 }], decisions: [{ stage: "area_owner", photos: [] }, { stage: "safety", photos: [safetyPhoto] }] });
              expect((await (await readPermit(member, request.id, 2)).json()).decisions).toMatchObject([{ action: "return", reason: "Confirm guard clearance." }]);

              await member.goto("/workspace#register");
              const searchBounds = await member.getByRole("searchbox", { name: "Search permits" }).boundingBox();
              const filterBounds = await member.getByRole("button", { name: "Filters", exact: true }).boundingBox();
              expect(filterBounds.x).toBeGreaterThan(searchBounds.x);
              expect(Math.abs(filterBounds.y - searchBounds.y)).toBeLessThan(4);
              await member.getByRole("button", { name: "Filters", exact: true }).click();
              const contractorFilter = member.getByRole("searchbox", { name: "Contractor Name" });
              await contractorFilter.fill("Unknown contractor");
              await member.getByRole("button", { name: "Apply filters", exact: true }).click();
              await expect(member.getByText(/No permits match this view/)).toBeVisible();
              await member.getByRole("button", { name: /Filters.*active/ }).click();
              await contractorFilter.fill("Register Fixture");
              await member.getByLabel("Work dates from").fill(request.content.start.slice(0, 10));
              await member.getByLabel("Work dates through").fill(request.content.finish.slice(0, 10));
              await member.getByRole("button", { name: "Apply filters", exact: true }).click();
              const issuedRow = member.getByRole("button", { name: /Approve pump inspection.*Issued/ });
              await expect(issuedRow).toHaveAttribute("data-permit-tone", "issued");
              await expect(issuedRow).toContainText("Area Owner and Safety approved");
              await issuedRow.click();
              await expect(member.getByRole("heading", { name: "Issued", exact: true })).toBeVisible();
              const recordedApprovals = member.getByRole("region", { name: "Recorded approvals", exact: true });
              await expect(recordedApprovals).toContainText("Area Owner approved");
              await expect(recordedApprovals).toContainText("Safety approved");
              await expect(recordedApprovals).toContainText(owner.name);
              await expect(member.getByRole("navigation", { name: "Permit sections" })).toHaveCount(0);
              const documentMenu = member.getByRole("button", { name: "Document", exact: true });
              await documentMenu.click();
              const pendingPdf = member.waitForEvent("download");
              await member.getByRole("menuitem", { name: "Download PDF", exact: true }).click();
              const pdf = await pendingPdf;
              expect(pdf.suggestedFilename()).toBe(`${initial.number}.pdf`);
              expect((await readFile(await pdf.path())).subarray(0, 5).toString()).toBe("%PDF-");
              expect(sql(`select count(*) from audit_events where event = 'daily_permit.pdf_requested' and target = '${request.id}'`)).toBe("1");
              if (process.env.PTW_REVIEW_DIR) await pdf.saveAs(join(process.env.PTW_REVIEW_DIR, "submitted-permit.pdf"));
              await member.evaluate(() => {
                const open = window.open;
                window.open = (...args) => {
                  const preview = open.apply(window, args);
                  if (preview) preview.print = () => { preview.document.body.dataset.printInvoked = "true"; };
                  window.open = open;
                  return preview;
                };
              });
              await documentMenu.click();
              const printWindow = member.waitForEvent("popup");
              await member.getByRole("menuitem", { name: "Print", exact: true }).click();
              const printPreview = await printWindow;
              await expect(printPreview.getByRole("heading", { name: "Daily Work Permit", exact: true, level: 1 })).toBeVisible();
              await expect(printPreview.getByRole("heading", { name: "Approval history" })).toHaveCSS("color", "rgb(0, 95, 89)");
              await expect(printPreview.locator("main")).toContainText("Approval history");
              await expect(printPreview.locator("main")).toContainText("Issued");
              await expect(printPreview.locator("body")).toHaveAttribute("data-print-invoked", "true");
              expect(sql(`select count(*) from audit_events where event = 'daily_permit.print_requested' and target = '${request.id}'`)).toBe("1");
              await printPreview.close();
              await expect(member.getByRole("img", { name: "Safety approval photo 1" })).toBeVisible();
              expect(await member.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
              await member.getByText("Other submissions", { exact: true }).click();
              await member.getByRole("button", { name: /Returned for changes ·/ }).click();
              await expect(member.getByRole("heading", { level: 1, name: /Approve pump inspection/ })).toBeFocused();
              await expect(member.locator(".dw-permit-status").getByText("Confirm guard clearance.", { exact: true })).toBeInViewport();

              let noPhotoId;
              await test.step("Only the requester closes an issued permit with an optional completion photo", async () => {
                const closePath = `${permitPath}/${request.id}/3/close`;
                const command = () => ({ operationId: randomUUID() });
                expect(issued.canClose).toBe(true);
                expect(issued.work).toBeUndefined();
                expect(issued.snapshot.catalog.base.checks.some(({ id }) => id === "gen_hazard_briefing")).toBe(false);
                expect((await post(member, `${permitPath}/${request.id}/3/work`, { ...command(), action: "start" })).status()).toBe(404);
                expect((await post(member, `${permitPath}/${request.id}/2/close`, command())).status()).toBe(409);
                expect((await post(reviewer, closePath, command())).status()).toBe(403);
                expect((await post(other, closePath, command())).status()).toBe(403);
                expect((await post(page, closePath, command())).status()).toBe(403);
                expect((await post(member, closePath, { ...command(), photo: wrongPhoto })).status()).toBe(400);
                await member.goto(`/workspace?permit=${request.id}&revision=3#register`);
                await member.getByRole("button", { name: "Close permit", exact: true }).click();
                const attachment = member.getByLabel("Completion photo (optional)");
                await attachment.setInputFiles({ name: "completed.jpg", mimeType: "image/jpeg", buffer: Buffer.from(safetyPhoto, "base64") });
                await expect(member.getByRole("img", { name: "Selected completion photo" })).toBeVisible();
                let closeBody;
                let closureWrites = 0;
                const dropClosure = async route => {
                  if (++closureWrites > 1) return route.continue();
                  closeBody = route.request().postDataJSON();
                  const result = await route.fetch();
                  expect(result.status()).toBe(200);
                  await route.abort();
                };
                await member.route("**" + closePath, dropClosure);
                await member.getByRole("button", { name: "Confirm closure" }).click();
                await member.getByRole("button", { name: "Retry closure" }).click();
                await expect(member.getByRole("heading", { name: "Closed", exact: true })).toBeVisible();
                expect(closureWrites).toBe(1);
                await member.unroute("**" + closePath, dropClosure);
                await expect(member.locator(".permit-detail-state")).toHaveAttribute("data-permit-tone", "closed");
                await expect(member.getByRole("region", { name: "Recorded approvals", exact: true })).toContainText("Safety approved");
                await expect(member.getByRole("region", { name: "Closure details" })).toContainText("Closed by");
                await expect(member.getByRole("img", { name: "Completion photo", exact: true })).toBeVisible();
                expect(await member.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
                const closed = await (await readPermit(member, request.id, 3)).json();
                expect(closed).toMatchObject({ status: "closed", canClose: false, closure: { photo: closeBody.photo } });
                expect((await post(member, closePath, closeBody)).status()).toBe(200);
                expect((await post(member, closePath, command())).status()).toBe(409);
                expect(sql(`select count(*) from daily_permit_closures where permit_id = '${request.id}'`)).toBe("1");
                expect(sql(`select photo from daily_permit_closures where permit_id = '${request.id}'`)).toMatch(/^seaweed:/);
                const safetyIssue = (await notifications(other)).updates.find(update => update.number === initial.number);
                expect(safetyIssue).toMatchObject({ kind: "approved", seen: false });
                expect(await (await post(other, "/api/notifications/" + safetyIssue.id + "/open", {})).json())
                  .toMatchObject({ permit: request.id, revision: 3, current: false });

                noPhotoId = randomUUID();
                const noPhoto = { ...request, id: noPhotoId, content: { ...request.content, description: "Close without completion photo" } };
                expect((await submit(noPhoto)).status()).toBe(200);
                const noPhotoPath = `${permitPath}/${noPhotoId}/1/close`;
                expect((await post(member, noPhotoPath, command())).status()).toBe(409);
                expect((await decide(reviewer, noPhotoId, 1, { ...approve, operationId: randomUUID() })).status()).toBe(200);
                expect(await (await readPermit(member, noPhotoId, 1)).json()).toMatchObject({ requesterActions: [] });
                for (const action of ["recall", "cancel"]) {
                  expect((await post(member, `${permitPath}/${noPhotoId}/1/requester-action`, {
                    action, operationId: randomUUID(), reason: "Area Owner already approved",
                  })).status()).toBe(409);
                }
                expect((await post(member, noPhotoPath, command())).status()).toBe(409);
                expect((await decide(other, noPhotoId, 1, { ...safetyDecision, operationId: randomUUID(), photos: [safetyPhoto] })).status()).toBe(200);
                expect((await post(page, grantPath + "/" + approvalRequesterGrant + "/revoke", { reason: "Verify closure requires current area access" })).status()).toBe(200);
                expect((await post(member, noPhotoPath, command())).status()).toBe(403);
                approvalRequesterGrant = await grant(profile.id, requesterRole.id);
                sql(`update daily_permit_revisions set starts_at = now() - interval '2 minutes', finishes_at = now() + interval '5 seconds' where permit_id = '${noPhotoId}'`);
                const elapsedRegister = await read(member, "/api/permit-queues?queue=register&status=elapsed&permitType=daily");
                expect(elapsedRegister.status()).toBe(200);
                expect(Number(elapsedRegister.headers()["x-ptw-permit-recheck-in"])).toBeGreaterThan(0);
                await member.goto("/workspace#my-requests");
                await expect(member.getByRole("region", { name: "In progress", exact: true })
                  .getByRole("button", { name: /Close without completion photo.*Issued/ })).toBeVisible();
                const elapsedGroup = member.getByRole("region", { name: "Needs action", exact: true });
                await expect(elapsedGroup.getByRole("button", { name: /Close without completion photo.*Work window elapsed/ }))
                  .toBeVisible({ timeout: 8000 });
                expect((await notifications(member)).tasks).toContainEqual(expect.objectContaining({
                  permit: noPhotoId, action: "Close if work is complete",
                }));
                const openWork = await (await read(member, permitPath + "?queue=register&status=open")).json();
                expect(openWork.permits).toEqual([expect.objectContaining({ id: noPhotoId, windowElapsed: true })]);
                await elapsedGroup.getByRole("button", { name: /Close without completion photo.*Work window elapsed.*Close if work is complete/ }).click();
                await expect(member.getByRole("heading", { name: "Issued · Work window elapsed" })).toBeVisible();
                await member.getByRole("button", { name: "Close permit", exact: true }).click();
                await member.getByRole("button", { name: "Confirm closure" }).click();
                await expect(member.getByRole("heading", { name: "Closed", exact: true })).toBeVisible();
                await expect(member.getByRole("img", { name: "Completion photo", exact: true })).toHaveCount(0);
                await member.getByRole("button", { name: "My Requests", exact: true }).click();
                await expect(member.getByRole("button", { name: /Close without completion photo.*Closed/ })).toBeFocused();
              });

              const rejected = { ...request, id: randomUUID(), content: { ...request.content, description: "Rejected test permit" } };
              expect((await submit(rejected)).status()).toBe(200);
              expect((await decide(reviewer, rejected.id, 1, { ...approve, action: "reject", reason: " " })).status()).toBe(400);
              const reasons = ["Job scope withdrawn.", "Use a separate permit for this job."];
              const conflicting = await Promise.all(reasons.map(reason =>
                decide(reviewer, rejected.id, 1, { ...approve, operationId: randomUUID(), action: "reject", reason })
              ));
              expect(conflicting.map(response => response.status()).sort()).toEqual([200, 409]);
              expect((await submit({ ...rejected, revision: 1 })).status()).toBe(409);
              expect((await (await readPermit(member, rejected.id, 1)).json()).decisions).toMatchObject([{
                action: "reject", reason: reasons[conflicting.findIndex(response => response.status() === 200)],
              }]);

              const pending = { ...request, id: randomUUID(), content: { ...request.content, description: "Pending company oversight" } };
              expect((await submit(pending)).status()).toBe(200);
              await test.step("Requester recalls, revises and cancels a Daily Work Permit", async () => {
                const id = randomUUID();
                const original = { ...request, id, content: { ...request.content, description: "Recall workflow fixture" } };
                const actionPath = revision => `${permitPath}/${id}/${revision}/requester-action`;
                expect((await submit(original)).status()).toBe(200);
                const before = await (await readPermit(member, id, 1)).json();
                expect(before.requesterActions).toEqual(["recall", "cancel"]);
                expect((await post(reviewer, actionPath(1), {
                  operationId: randomUUID(), action: "recall", reason: "",
                })).status()).toBe(404);
                await member.goto(`/workspace?permit=${id}&revision=1#my-requests`);
                await member.getByRole("button", { name: "More actions" }).click();
                await member.getByRole("menuitem", { name: "Recall Permit" }).click();
                const dialog = member.getByRole("dialog", { name: "Recall permit?" });
                await dialog.getByLabel("Recall note (optional)").fill("Revise work details");
                const sent = member.waitForRequest(req => req.url().endsWith(actionPath(1)));
                await dialog.getByRole("button", { name: "Recall and edit" }).click();
                const body = (await sent).postDataJSON();
                await expect(member.getByRole("heading", { name: "Review draft" })).toBeVisible();
                const recalled = await (await readPermit(member, id, 1)).json();
                expect(recalled).toMatchObject({ number: before.number, status: "recalled", requesterActions: ["cancel"],
                  requesterHistory: [{ action: "recall", reason: "Revise work details" }] });
                expect((await decide(reviewer, id, 1, { ...approve, operationId: randomUUID() })).status()).toBe(409);
                expect((await post(member, actionPath(1), body)).status()).toBe(200);
                const editable = await (await read(member, `${draftsPath}/${id}`)).json();
                expect(editable.content.description).toBe(original.content.description);
                const revised = { ...original, revision: editable.revision, content: { ...original.content, description: "Revised recall workflow fixture" } };
                expect((await submit(revised)).status()).toBe(200);
                expect((await post(member, actionPath(1), body)).status()).toBe(200);
                const next = await (await readPermit(member, id, 2)).json();
                expect(next).toMatchObject({ number: before.number, status: "area_owner",
                  description: revised.content.description, history: [{ revision: 2 }, { revision: 1, status: "recalled" }] });
                await member.goto(`/workspace?permit=${id}&revision=2#my-requests`);
                await member.getByRole("button", { name: "More actions" }).click();
                await member.getByRole("menuitem", { name: "Cancel Permit" }).click();
                const cancelDialog = member.getByRole("dialog", { name: "Cancel permit?" });
                await expect(cancelDialog.getByRole("button", { name: "Confirm cancellation" })).toBeDisabled();
                await cancelDialog.getByLabel("Reason for cancellation").fill("Work deferred");
                await cancelDialog.getByRole("button", { name: "Confirm cancellation" }).click();
                await expect(member.getByRole("heading", { name: "Cancelled", exact: true })).toBeVisible();
                expect(await (await readPermit(member, id, 2)).json()).toMatchObject({
                  requesterActions: [], requesterHistory: [{ action: "cancel", reason: "Work deferred" }],
                });
                expect((await submit({ ...revised, revision: 2 })).status()).toBe(409);
              });
              const employeeRegister = await (await read(member, permitPath + "?queue=register")).json();
              expect(employeeRegister.permits.map(permit => permit.id).sort()).toEqual([request.id, noPhotoId].sort());
              expect(employeeRegister.permits.every(permit => permit.status === "closed")).toBe(true);
              registerExample = {
                pending: pending.id, rejected: rejected.id, closed: request.id, number: initial.number,
                ownerEmail: owner.email, ownerPassword: employeePassword,
              };

              const intervene = (actor, id, fields) => post(actor, `${permitPath}/${id}/1/intervention`, {
                operationId: randomUUID(), ...fields,
              });
              const issuePhoto = await other.evaluate(() => {
                const canvas = document.createElement("canvas");
                const draw = canvas.getContext("2d");
                draw.fillStyle = "#be4656";
                draw.fillRect(0, 0, canvas.width, canvas.height);
                return canvas.toDataURL("image/jpeg").split(",")[1];
              });
              await test.step("Safety holds and rejects an issued Daily Work Permit", async () => {
                const id = randomUUID();
                const heldWork = { ...request, id, content: { ...request.content, description: "Isolate work after issue" } };
                const role = { id: randomUUID(), name: "Area Safety intervention", revision: 0, permissions: ["permit.intervene_area"] };
                expect((await page.request.put(origin + directoryPath + "/roles", { headers, data: role })).status()).toBe(200);
                const interventionGrant = await grant(secondary.id, role.id);
                try {
                  expect((await submit(heldWork)).status()).toBe(200);
                  expect((await intervene(other, id, { action: "hold" })).status()).toBe(409);
                  expect((await decide(reviewer, id, 1, { ...approve, operationId: randomUUID() })).status()).toBe(200);
                  expect((await decide(other, id, 1, { ...safetyDecision, operationId: randomUUID(), photos: [safetyPhoto] })).status()).toBe(200);
                  expect((await intervene(reviewer, id, { action: "hold" })).status()).toBe(403);
                  expect((await intervene(member, id, { action: "cancel", reason: "Out of scope", photo: issuePhoto })).status()).toBe(403);
                  expect((await intervene(other, id, { action: "reject", reason: "Worksite conditions changed", photo: issuePhoto })).status()).toBe(409);

                  await other.goto(`/workspace?permit=${id}&revision=1#register`);
                  await other.getByRole("button", { name: "Place permit on hold" }).click();
                  await expect(other.getByRole("heading", { name: "On hold", exact: true })).toBeVisible();
                  expect((await post(member, `${permitPath}/${id}/1/close`, { operationId: randomUUID() })).status()).toBe(409);
                  expect((await notifications(other)).tasks).toContainEqual(expect.objectContaining({ permit: id, action: "Resolve hold" }));
                  expect((await notifications(member)).updates[0].kind).toBe("held");
                  expect((await intervene(other, id, { action: "reject", reason: "Worksite conditions changed" })).status()).toBe(400);
                  expect((await intervene(other, id, { action: "reject", reason: "Worksite conditions changed", photo: safetyPhoto })).status()).toBe(400);
                  await other.getByRole("button", { name: "Reject issued permit" }).click();
                  await other.getByLabel("Reason for rejection").fill("Worksite conditions changed");
                  await expect(other.getByRole("button", { name: "Confirm rejection" })).toBeDisabled();

                  await other.evaluate(() => {
                    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
                      configurable: true,
                      value: async () => {
                        const canvas = document.createElement("canvas");
                        const context = canvas.getContext("2d");
                        const stream = canvas.captureStream(10);
                        requestAnimationFrame(() => {
                          context.fillStyle = "#94332e";
                          context.fillRect(0, 0, canvas.width, canvas.height);
                        });
                        return stream;
                      },
                    });
                  });
                  await other.getByRole("button", { name: "Take photo" }).click();
                  await other.getByRole("button", { name: "Capture photo" }).click();
                  await other.getByRole("button", { name: "Confirm rejection" }).click();
                  await expect(other.getByRole("heading", { name: "Rejected after issue", exact: true, level: 2 })).toBeVisible();
                  const record = await (await readPermit(member, id, 1)).json();
                  expect(record).toMatchObject({
                    status: "revoked", canClose: false, interventionActions: [],
                    decisions: [{ stage: "area_owner", action: "approve" }, { stage: "safety", action: "approve" }],
                    interventions: [{ action: "hold" }, { action: "reject", reason: "Worksite conditions changed", photos: [expect.any(String)] }],
                  });
                  expect((await intervene(other, id, { action: "cancel", reason: "Duplicate outcome", photo: issuePhoto })).status()).toBe(409);
                  const register = await (await read(other, permitPath + "?queue=register&status=rejected")).json();
                  expect(register.permits).toEqual(expect.arrayContaining([expect.objectContaining({ id, status: "revoked" })]));
                } finally {
                  sql(`delete from permit_area_assignments where id = '${interventionGrant}';
                    delete from daily_permit_decisions where permit_id = '${id}';
                    delete from daily_permit_revisions where permit_id = '${id}';
                    delete from daily_permit_numbers where permit_id = '${id}';
                    delete from daily_drafts where id = '${id}'`);
                }
              });

              if (process.env.PTW_VEHICLE_ENTRIES_ENABLED === "true") await test.step("Select two areas and six work permits before the gate handoff", async () => {
                await expect.poll(async () => (await read(member, "/api/notifications")).status()).toBe(200);
                const vehicleApi = "/api/vehicle-permits";
                const gateRole = { id: randomUUID(), name: "Gate Security", revision: 0, permissions: ["permit.view", "permit.vehicle_gate", "permit.intervene_plant"] };
                expect((await page.request.put(origin + directoryPath + "/roles", { headers, data: gateRole })).status()).toBe(200);
                const relief = { ...owner, id: randomUUID(), name: "Relief Gate Officer", email: "relief-gate@example.test", roleId: gateRole.id };
                expect((await put(relief)).status()).toBe(200);
                const shift = (employeeId, id = randomUUID()) => post(page, directoryPath + "/assignments/" + west.id + "/" + west.id, {
                  id, employeeId, roleId: gateRole.id, validFrom: today.toString(), validTo: null,
                });
                expect((await shift(owner.id)).status()).toBe(200);
                const reliefInvite = await post(page, directoryPath + "/users/" + relief.id + "/invitation", {});
                expect(reliefInvite.status()).toBe(200);
                const reliefContext = await browser.newContext({ ignoreHTTPSErrors: true });
                const workIds = Array.from({ length: 6 }, () => randomUUID());
                const blockedWorkId = randomUUID();
                const blockedVehicleId = randomUUID();
                const replacementVehicleId = randomUUID();
                const cancelledVehicleId = randomUUID();
                const recalledVehicleId = randomUUID();
                const recalledWorkId = randomUUID();
                const eastReviewWorkId = randomUUID();
                const reviewedCancellationId = randomUUID();
                const blockedAdmissionId = randomUUID();
                const eastGateGrant = randomUUID();
                let vehicleId;
                let extraAreaGrant;
                let vehicleSafetyGrant;
                let linkedRequesterGrant;
                try {
                  const gate = await reliefContext.newPage();
                  const invitationToken = new URL((await reliefInvite.json()).url).hash.slice(1);
                  expect((await post(gate, "/api/user-activation", { token: invitationToken, password: employeePassword })).status()).toBe(200);
                  expect((await post(gate, "/api/auth/sign-in/email", { email: relief.email, password: employeePassword })).status()).toBe(200);
                  let enrollment = await post(gate, "/api/auth/two-factor/enable", { password: employeePassword });
                  const waitedForEnrollment = enrollment.status() === 429;
                  if (enrollment.status() === 429) {
                    await waitForAuthenticatorEnrollmentLimit(enrollment);
                    enrollment = await post(gate, "/api/auth/two-factor/enable", { password: employeePassword });
                  }
                  expect(enrollment.status()).toBe(200);
                  const enrolledAt = Date.now();
                  const reliefKey = new URL((await enrollment.json()).totpURI).searchParams.get("secret");
                  expect((await post(gate, "/api/auth/two-factor/verify-totp", { code: totp(reliefKey), trustDevice: false })).status()).toBe(200);
                  const reliefShiftId = randomUUID();
                  expect((await shift(relief.id, reliefShiftId)).status()).toBe(200);
                  for (let index = 0; index < workIds.length; index++) {
                    const workId = workIds[index];
                    const entry = { ...request, id: workId, content: {
                      ...request.content, externalVehicleRequired: true, description: "Vehicle linked job " + (index + 1),
                    } };
                    expect((await submit(entry)).status()).toBe(200);
                    expect((await decide(reviewer, workId, 1, { ...approve, operationId: randomUUID() })).status()).toBe(200);
                    expect((await decide(other, workId, 1, { ...safetyDecision, operationId: randomUUID(), photos: [safetyPhoto] })).status()).toBe(200);
                    sql(`update daily_permit_revisions set starts_at = now() - interval '${30 - index * 4} seconds',
                      finishes_at = now() + interval '${[40, 70, 60, 55, 45, 50][index]} minutes' where permit_id = '${workId}'`);
                  }
                  const beforeAreaGrant = await (await read(member, vehicleApi + "/options")).json();
                  if (!beforeAreaGrant.areas.some(area => area.id === west.id)) {
                    extraAreaGrant = randomUUID();
                    expect((await post(page, directoryPath + "/assignments/" + west.id + "/" + west.id, {
                      id: extraAreaGrant, employeeId: profile.id, roleId: requesterRole.id,
                      validFrom: today.toString(), validTo: null,
                    })).status()).toBe(200);
                  }
                  const optionsResponse = await read(member, vehicleApi + "/options?plantId=" + west.id);
                  expect(optionsResponse.status()).toBe(200);
                  const options = await optionsResponse.json();
                  expect(options.works.filter(work => workIds.includes(work.id))).toHaveLength(6);
                  expect(options.security.map(person => person.id)).toEqual(expect.arrayContaining([owner.id, relief.id]));
                  const expected = {
                    start: options.works.find(work => work.id === workIds[0]).start,
                    finish: options.works.find(work => work.id === workIds[1]).finish,
                  };

                  await member.goto("/workspace#my-requests");
                  await member.getByRole("button", { name: "New Permit", exact: true }).click();
                  await member.getByRole("dialog", { name: "New Permit" }).getByRole("button", { name: "Vehicle Entry Permit" }).click();
                  await expect(member.getByRole("heading", { name: "Vehicle Entry Permit" })).toBeVisible();
                  await expect(member.getByRole("button", { name: "Select areas", exact: true })).toBeEnabled();
                  const vehicleSections = member.getByRole("navigation", { name: "Draft sections" });
                  await vehicleSections.getByRole("button", { name: "Review", exact: true }).click();
                  await expect(member.getByRole("button", { name: "Submit to Security" })).toBeDisabled();
                  await member.getByRole("button", { name: "Select work areas", exact: true }).click();
                  await expect(member.getByRole("button", { name: "Select areas", exact: true })).toBeFocused();
                  await expect(member.getByLabel("Plant", { exact: true })).toHaveCount(0);
                  await member.getByRole("button", { name: "Select areas", exact: true }).click();
                  const areas = member.getByRole("list", { name: "Available areas" });
                  await expect(member.getByRole("searchbox", { name: "Search areas" })).toHaveCount(0);
                  await areas.getByRole("checkbox", { name: /Approval Test Area/ }).check();
                  await areas.getByRole("checkbox", { name: /Default Area.*West Works/ }).check();
                  await member.getByRole("button", { name: "Done", exact: true }).click();
                  await expect(member.getByRole("button", { name: "Areas, 2 selected" })).toBeVisible();
                  await member.getByRole("button", { name: "Select Daily Work Permits", exact: true }).click();
                  const permitPicker = member.getByRole("dialog", { name: "Select Daily Work Permits" });
                  for (let index = 0; index < 5; index++)
                    await permitPicker.getByRole("checkbox", { name: new RegExp("Vehicle linked job " + (index + 1)) }).check();
                  const permitSearch = permitPicker.getByRole("searchbox", { name: "Search Daily Work Permits" });
                  await permitSearch.fill("Vehicle linked job 6");
                  await expect(permitPicker.getByRole("checkbox")).toHaveCount(1);
                  const sixth = permitPicker.getByRole("checkbox", { name: /Vehicle linked job 6/ });
                  await sixth.check();
                  const sixthLabel = permitPicker.locator("label").filter({ hasText: "Vehicle linked job 6" });
                  const [checkboxBounds, labelBounds] = await Promise.all([sixth.boundingBox(), sixthLabel.boundingBox()]);
                  expect(labelBounds.x).toBeGreaterThan(checkboxBounds.x);
                  expect(checkboxBounds.y + checkboxBounds.height / 2).toBeGreaterThan(labelBounds.y);
                  expect(checkboxBounds.y + checkboxBounds.height / 2).toBeLessThan(labelBounds.y + labelBounds.height);
                  await permitSearch.clear();
                  await permitPicker.getByRole("button", { name: "Selected (6)", exact: true }).click();
                  await expect(permitPicker.getByRole("checkbox", { checked: true })).toHaveCount(6);
                  await permitPicker.getByRole("button", { name: "Done", exact: true }).click();
                  await expect(member.getByRole("button", { name: "6 permits selected", exact: true })).toBeVisible();
                  const entryWindow = member.getByRole("group", { name: "Entry window", exact: true });
                  await expect(entryWindow.locator("time").first()).toHaveAttribute("datetime", expected.start);
                  await expect(entryWindow.locator("time").last()).toHaveAttribute("datetime", expected.finish);
                  await member.getByRole("button", { name: "Review", exact: true }).last().click();
                  await member.getByRole("button", { name: "Enter the purpose of entry" }).click();
                  await expect(member.getByLabel("Purpose of entry")).toBeFocused();
                  await member.getByLabel("Purpose of entry").fill("Synthetic forklift visit");
                  await member.getByLabel("Vehicle type or equipment").fill("Forklift");
                  await member.getByLabel("Contractor or carrier").selectOption(contractorId);
                  await member.getByRole("button", { name: "Review", exact: true }).last().click();
                  await member.getByRole("button", { name: "Choose the Security officer", exact: true }).click();
                  await member.getByLabel("Security officer").selectOption(owner.id);
                  const waitForVehicle = () => member.waitForResponse(response =>
                    response.request().method() === "POST" && response.url().includes(vehicleApi + "/"));
                  const saving = waitForVehicle();
                  await member.getByRole("button", { name: "Save draft", exact: true }).click();
                  const savedVehicle = await saving;
                  expect(savedVehicle.status()).toBe(200);
                  vehicleId = (await savedVehicle.json()).id;
                  expect(sql(`select count(*) from daily_notifications where vehicle_id = '${vehicleId}'`)).toBe("0");
                  const vehicleDraft = (await (await read(member, vehicleApi + "/" + vehicleId)).json()).content;
                  const cancelPath = vehicleApi + "/" + cancelledVehicleId;
                  expect((await post(member, cancelPath + "/actions", {
                    operationId: randomUUID(), version: 0, action: "submit",
                    draft: { ...vehicleDraft, purpose: "Failed gate inspection" },
                  })).status()).toBe(200);
                  const cancelAction = { version: 1, action: "cancel", reason: "Vehicle condition check failed" };
                  expect((await post(gate, cancelPath + "/actions", {
                    ...cancelAction, operationId: randomUUID(),
                  })).status()).toBe(403);
                  expect((await post(reviewer, cancelPath + "/actions", {
                    ...cancelAction, operationId: randomUUID(), reason: " ",
                  })).status()).toBe(409);
                  await reviewer.goto("/workspace?vehicle=" + cancelledVehicleId + "#my-work");
                  await reviewer.getByRole("button", { name: "Cancel vehicle permit" }).click();
                  await reviewer.getByLabel("Reason for cancellation").fill(cancelAction.reason);
                  await reviewer.getByRole("button", { name: "Confirm cancellation" }).click();
                  await expect(reviewer.getByText("Vehicle permit cancelled.", { exact: true })).toBeVisible();
                  const cancelled = await (await read(member, cancelPath)).json();
                  expect(cancelled).toMatchObject({
                    status: "cancelled",
                    decisions: [{ action: "cancel", actorName: owner.name, reason: cancelAction.reason }],
                  });
                  const gateHistory = await (await read(reviewer, vehicleApi + "?queue=my-work")).json();
                  expect(gateHistory.history).toEqual(expect.arrayContaining([
                    expect.objectContaining({ id: cancelledVehicleId, status: "cancelled" }),
                  ]));
                  const actAt = (id, user, version, action, fields = {}) => post(user, vehicleApi + "/" + id + "/actions", {
                    operationId: randomUUID(), version, action, ...fields,
                  });
                  const recalledPath = vehicleApi + "/" + recalledVehicleId;
                  const recalledWork = { ...request, id: recalledWorkId, content: {
                    ...request.content, externalVehicleRequired: true, description: "Recall linked work fixture",
                  } };
                  const westDraft = {
                    ...vehicleDraft, workIds: [recalledWorkId], purpose: "Recall vehicle fixture", securityId: relief.id,
                    arrival: { ...vehicleDraft.arrival, registration: "REQUESTED 001" },
                  };
                  const verifiedArrival = {
                    ...vehicleDraft.arrival, registration: "VERIFIED 002", driver: "Temporary Driver",
                    licence: "TEST-LIC", licenceUntil: today.add({ days: 2 }).toString(), registrationRecord: "TEST-REG",
                    insurance: "TEST-INS", insuranceUntil: today.add({ days: 2 }).toString(),
                    checks: { identity: true, documents: true, condition: true, lifting: false, capacity: false },
                  };
                  const recallWork = (revision) => post(member, `${permitPath}/${recalledWorkId}/${revision}/requester-action`, {
                    operationId: randomUUID(), action: "recall", reason: "Replace work details",
                  });
                  expect((await submit(recalledWork)).status()).toBe(200);
                  expect((await actAt(recalledVehicleId, member, 0, "submit", { draft: westDraft })).status()).toBe(200);
                  expect((await actAt(recalledVehicleId, reviewer, 1, "recall")).status()).toBe(404);
                  const beforeRecall = await (await read(member, recalledPath)).json();
                  expect(beforeRecall.requesterActions).toEqual(["recall", "cancel"]);
                  const gateDetail = await (await read(gate, recalledPath)).json();
                  expect(gateDetail).toMatchObject({ action: "verify", works: [{ id: recalledWorkId, canOpen: false }] });
                  for (const purpose of ["pdf", "print"]) {
                    const exported = await (await read(gate, recalledPath + "?purpose=" + purpose)).json();
                    expect(exported.works).toEqual(gateDetail.works);
                    expect(exported.action).toBeUndefined();
                    expect(exported.content).toBeUndefined();
                  }
                  expect((await actAt(recalledVehicleId, gate, 1, "verify", { arrival: verifiedArrival })).status()).toBe(200);
                  expect((await recallWork(1)).status()).toBe(200);
                  expect(await (await read(member, recalledPath)).json()).toMatchObject({
                    linkedWorkChanged: true, works: [{ id: recalledWorkId, changed: true, status: "recalled" }],
                  });
                  expect((await actAt(recalledVehicleId, other, 2, "approve")).status()).toBe(409);
                  expect((await actAt(recalledVehicleId, member, 2, "recall")).status()).toBe(200);
                  const editable = await (await read(member, recalledPath)).json();
                  expect(editable).toMatchObject({ status: "recalled", number: beforeRecall.number, registration: "VERIFIED 002",
                    content: { arrival: { driver: westDraft.arrival.driver, registration: "REQUESTED 001" } },
                    decisions: [{ action: "verify" }, { action: "recall" }] });
                  expect((await actAt(recalledVehicleId, other, 2, "approve")).status()).toBe(409);

                  const editorTab = await visitor.newPage();
                  try {
                    await editorTab.goto("/workspace?vehicle=" + recalledVehicleId + "#my-requests");
                    await editorTab.getByRole("button", { name: "Edit and resubmit" }).click();
                    const editorNav = editorTab.getByRole("navigation", { name: "Draft sections" });
                    await editorNav.getByRole("button", { name: "Vehicle", exact: true }).click();
                    const registration = editorTab.getByLabel("Vehicle registration (if known)", { exact: true });
                    await expect(registration).toHaveValue("REQUESTED 001");
                    await registration.fill("UNSAVED 003");
                    await editorNav.getByRole("button", { name: "Work", exact: true }).click();
                    const backToPermit = editorTab.getByRole("button", { name: "Vehicle Entry Permit", exact: true });
                    const confirmation = editorTab.waitForEvent("dialog");
                    const backAttempt = backToPermit.click();
                    const dialog = await confirmation;
                    expect(dialog.message()).toBe("Leave without saving changes?");
                    await dialog.dismiss();
                    await backAttempt;
                    await editorNav.getByRole("button", { name: "Vehicle", exact: true }).click();
                    await expect(registration).toHaveValue("UNSAVED 003");
                    await editorNav.getByRole("button", { name: "Work", exact: true }).click();
                    editorTab.once("dialog", dialog => dialog.accept());
                    await backToPermit.click();
                    await expect(editorTab.getByRole("button", { name: "Edit and resubmit" })).toBeVisible();
                  } finally {
                    await editorTab.close();
                  }

                  expect((await assign(gateRole.id, eastGateGrant, owner.id, east.id)).status()).toBe(200);
                  // The east work fixture isolates Vehicle Entry's unchanged DWP prerequisites from area onboarding.
                  sql(`begin;
                    insert into daily_drafts (id, requester_id, area_id, revision, updated_at, content)
                    select '${eastReviewWorkId}', requester_id, '${east.id}', 1, updated_at, content
                    from daily_drafts where id = '${recalledWorkId}';
                    insert into daily_permit_revisions
                      (permit_id, revision, submission_id, submission_digest, area_id, owner_id, safety_id, status, submitted_at, updated_at, starts_at, finishes_at, snapshot)
                    select '${eastReviewWorkId}', 1, '${randomUUID()}', submission_digest, '${east.id}', owner_id, safety_id, 'area_owner',
                      submitted_at, updated_at, starts_at, finishes_at, snapshot || '{"plantName":"East Works","areaName":"Default Area"}'
                    from daily_permit_revisions where permit_id = '${recalledWorkId}' and revision = 1;
                    insert into daily_permit_numbers (permit_id) values ('${eastReviewWorkId}');
                    commit`);
                  const eastDraft = {
                    ...editable.content, plantId: east.id, areaIds: [east.id], workIds: [eastReviewWorkId],
                    securityId: owner.id, purpose: "Unsubmitted East Works visit",
                    arrival: { ...editable.content.arrival, registration: "DRAFT 004" },
                  };
                  expect((await actAt(recalledVehicleId, member, 3, "save", { draft: eastDraft })).status()).toBe(200);
                  const reviewedQueue = "/api/permit-queues?queue=my-work&view=reviewed&permitType=vehicle";
                  const reviewedWest = async () => (await (await read(gate, reviewedQueue)).json()).records
                    .find(entry => entry.vehicle.id === recalledVehicleId)?.vehicle;
                  expect(await reviewedWest()).toMatchObject({
                    status: "recalled", title: westDraft.purpose, registration: "VERIFIED 002", reviewedSubmission: 1, plant: "West Works",
                  });
                  const changedDraft = { ...eastDraft, purpose: "Resubmitted East Works visit" };
                  expect((await actAt(recalledVehicleId, member, 4, "submit", { draft: changedDraft })).status()).toBe(200);
                  const fresh = await (await read(member, recalledPath)).json();
                  expect(fresh).toMatchObject({ status: "security", number: beforeRecall.number,
                    history: [{ version: 5 }, { version: 1, status: "recalled" }], decisions: [] });
                  expect((await read(gate, recalledPath)).status()).toBe(404);
                  expect((await read(gate, recalledPath + "?submission=5")).status()).toBe(404);
                  const earlier = await (await read(gate, recalledPath + "?submission=1&purpose=pdf")).json();
                  expect(earlier).toMatchObject({
                    status: "recalled", isCurrentSubmission: false, canReadCurrentSubmission: false, title: westDraft.purpose,
                    registration: "VERIFIED 002", history: [{ version: 1 }], works: [{ id: recalledWorkId }],
                  });
                  expect(earlier.content).toBeUndefined();
                  expect(await reviewedWest()).toMatchObject({ reviewedSubmission: 1, title: westDraft.purpose });
                  await gate.goto("/workspace#my-work");
                  await gate.getByRole("button", { name: /^Review history/ }).click();
                  await gate.getByRole("button", { name: /Recall vehicle fixture.*Recalled/ }).click();
                  await expect(gate).toHaveURL(/vehicleSubmission=1/);
                  await expect(gate.getByText(beforeRecall.number + " · Earlier submission", { exact: true })).toBeVisible();
                  expect((await actAt(recalledVehicleId, member, 5, "requester_cancel", { reason: "Visit deferred" })).status()).toBe(200);

                  expect((await submit({ ...recalledWork, revision: 1 })).status()).toBe(200);
                  expect((await actAt(reviewedCancellationId, member, 0, "submit", { draft: westDraft })).status()).toBe(200);
                  expect((await actAt(reviewedCancellationId, gate, 1, "verify", { arrival: verifiedArrival })).status()).toBe(200);
                  expect((await actAt(reviewedCancellationId, member, 2, "requester_cancel", { reason: "Visit deferred" })).status()).toBe(200);
                  expect(await (await read(member, vehicleApi + "/" + reviewedCancellationId + "?purpose=pdf")).json()).toMatchObject({
                    status: "cancelled", registration: "VERIFIED 002", requesterActions: [], decisions: [{ action: "verify" }, { action: "requester_cancel" }],
                  });

                  expect((await actAt(blockedAdmissionId, member, 0, "submit", { draft: westDraft })).status()).toBe(200);
                  expect((await actAt(blockedAdmissionId, gate, 1, "verify", { arrival: verifiedArrival })).status()).toBe(200);
                  expect((await actAt(blockedAdmissionId, other, 2, "approve")).status()).toBe(200);
                  expect((await recallWork(2)).status()).toBe(200);
                  expect((await actAt(blockedAdmissionId, gate, 3, "admit")).status()).toBe(409);
                  const admissionDocumentPath = vehicleApi + "/" + blockedAdmissionId;
                  expect(await (await read(member, admissionDocumentPath + "?purpose=pdf")).json()).toMatchObject({
                    status: "ready", admission: "blocked", linkedWorkChanged: true,
                    works: [{ id: recalledWorkId, status: "recalled", changed: true }],
                  });
                  const documentTab = await visitor.newPage();
                  try {
                    await documentTab.goto("/workspace?vehicle=" + blockedAdmissionId + "#my-requests");
                    await documentTab.getByRole("button", { name: "Document", exact: true }).click();
                    const pendingDownload = documentTab.waitForEvent("download");
                    await documentTab.getByRole("menuitem", { name: "Download PDF", exact: true }).click();
                    const exported = await pendingDownload;
                    expect((await readFile(await exported.path())).subarray(0, 5).toString()).toBe("%PDF-");
                    await documentTab.evaluate(() => {
                      const open = window.open;
                      window.open = (...args) => {
                        const preview = open.apply(window, args);
                        if (preview) preview.print = () => { preview.document.body.dataset.printInvoked = "true"; };
                        window.open = open;
                        return preview;
                      };
                    });
                    await documentTab.getByRole("button", { name: "Document", exact: true }).click();
                    const pendingPrint = documentTab.waitForEvent("popup");
                    await documentTab.getByRole("menuitem", { name: "Print", exact: true }).click();
                    const print = await pendingPrint;
                    await expect(print.locator("body")).toHaveAttribute("data-print-invoked", "true");
                    await expect(print.getByText("Admission blocked", { exact: true })).toBeVisible();
                    await expect(print.getByText(/Recalled.*Linked work changed/)).toBeVisible();
                    await expect(print.getByText("Ready for entry", { exact: true })).toHaveCount(0);
                    await print.close();
                  } finally {
                    await documentTab.close();
                  }
                  for (const id of [recalledVehicleId, reviewedCancellationId, blockedAdmissionId]) {
                    sql(`delete from vehicle_events where vehicle_id = '${id}';
                      delete from vehicle_work_links where vehicle_id = '${id}';
                      delete from vehicle_permits where id = '${id}'`);
                  }

                  await member.getByRole("button", { name: /Synthetic forklift visit.*Draft/ }).click();
                  await expect(member.getByRole("button", { name: "Areas, 2 selected" })).toBeVisible();
                  await expect(member.getByRole("button", { name: "6 permits selected", exact: true })).toBeVisible();
                  await vehicleSections.getByRole("button", { name: "Review", exact: true }).click();
                  await expect(member.getByText("Complete at gate", { exact: true }).filter({ visible: true })).toHaveCount(2);
                  const sending = waitForVehicle();
                  await member.getByRole("button", { name: "Submit to Security" }).click();
                  const submittedVehicle = await sending;
                  expect(submittedVehicle.status(), await submittedVehicle.text()).toBe(200);
                  const vehicleTasks = async user => (await notifications(user)).tasks.filter(t => t.vehicle && t.permit === vehicleId);
                  expect(await vehicleTasks(reviewer)).toMatchObject([{ action: "Verify arriving vehicle" }]);
                  expect(await vehicleTasks(other)).toEqual([]);
                  expect(await vehicleTasks(gate)).toEqual([]);
                  const securityAlert = sql(`select id from daily_notifications where vehicle_id = '${vehicleId}' and kind = 'vehicle_verify'`);
                  expect((await post(gate, "/api/notifications/" + securityAlert + "/open", {})).status()).toBe(404);
                  const mixedRequests = member.getByRole("region", { name: "In progress", exact: true });
                  await expect(mixedRequests.getByRole("button", { name: /Synthetic forklift visit.*Vehicle Entry.*Awaiting Security/ })).toBeVisible();
                  await expect(mixedRequests.getByRole("button", { name: /Vehicle linked job.*Daily Work/ }).first()).toBeVisible();
                  const requestType = member.getByLabel("Permit type", { exact: true });
                  await requestType.selectOption("vehicle");
                  await expect(mixedRequests.getByRole("button", { name: /Synthetic forklift visit/ })).toBeVisible();
                  await expect(mixedRequests.getByRole("button", { name: /Vehicle linked job/ })).toHaveCount(0);
                  const requestSearch = member.getByRole("searchbox", { name: "Search all requests" });
                  await requestSearch.fill("Failed gate inspection");
                  const cancelledRequest = member.getByRole("region", { name: "Search results", exact: true })
                    .getByRole("button", { name: /Failed gate inspection.*Cancelled/ });
                  await cancelledRequest.click();
                  await expect(member.getByRole("heading", { name: "Vehicle Entry Permit" })).toBeVisible();
                  await member.getByRole("button", { name: "My Requests", exact: true }).click();
                  await expect(requestType).toHaveValue("vehicle");
                  await expect(requestSearch).toHaveValue("Failed gate inspection");
                  await expect(cancelledRequest).toBeFocused();

                  const command = (user, version, action, fields = {}) =>
                    post(user, vehicleApi + "/" + vehicleId + "/actions", { version, action, operationId: randomUUID(), ...fields });
                  const vehicleDetail = async user => (await read(user, vehicleApi + "/" + vehicleId)).json();
                  const inspection = {
                    registration: "TEST 0001", driver: "Synthetic Driver", licence: "TEST-LIC",
                    licenceUntil: today.add({ days: 2 }).toString(), registrationRecord: "TEST-REG",
                    insurance: "TEST-INS", insuranceUntil: today.add({ days: 2 }).toString(),
                    pollution: "", pollutionUntil: "", load: "", rating: "", notes: "",
                    checks: { identity: true, documents: true, condition: true, lifting: false, capacity: false },
                  };
                  expect(await vehicleDetail(reviewer)).toMatchObject({ version: 2, status: "security", action: "verify", window: expected });
                  expect((await command(gate, 2, "verify", { arrival: inspection })).status()).toBe(403);
                  expect((await command(other, 2, "approve")).status()).toBe(404);
                  expect((await command(reviewer, 2, "verify", { arrival: { ...inspection, checks: { ...inspection.checks, condition: false } } })).status()).toBe(409);
                  const lifting = { ...inspection, load: "100", rating: "80",
                    checks: { ...inspection.checks, lifting: true, capacity: true } };
                  expect((await command(reviewer, 2, "verify", { arrival: lifting })).status()).toBe(409);
                  const reviewerViewport = reviewer.viewportSize();
                  await reviewer.setViewportSize({ width: 320, height: 740 });
                  await reviewer.goto("/workspace#my-work");
                  await reviewer.getByRole("button", { name: /^Notifications,/ }).click();
                  await notificationSheet.getByRole("button", { name: /Verify arriving vehicle/ }).click();
                  await expect(reviewer).toHaveURL(new RegExp("vehicle=" + vehicleId + "#my-work$"));
                  const arrivalSections = reviewer.getByRole("navigation", { name: "Arrival verification sections" });
                  await reviewer.getByRole("textbox", { name: "Vehicle registration", exact: true }).fill(inspection.registration);
                  await reviewer.getByRole("textbox", { name: "Driver name", exact: true }).fill(inspection.driver);
                  await reviewer.getByRole("checkbox", { name: "Vehicle and driver match" }).check();
                  await arrivalSections.getByRole("button", { name: "Documents", exact: true }).click();
                  await reviewer.getByLabel("Registration document reference").fill(inspection.registrationRecord);
                  await reviewer.getByLabel("Driving licence reference").fill(inspection.licence);
                  await reviewer.getByLabel("Driving licence valid until").fill(inspection.licenceUntil);
                  await reviewer.getByLabel("Insurance reference").fill(inspection.insurance);
                  await reviewer.getByLabel("Insurance valid until").fill(inspection.insuranceUntil);
                  await reviewer.getByRole("checkbox", { name: "Applicable documents verified" }).check();
                  await arrivalSections.getByRole("button", { name: "Checks", exact: true }).click();
                  await reviewer.getByRole("checkbox", { name: "Vehicle condition verified" }).check();
                  await reviewer.getByRole("checkbox", { name: "Lifting or rigging applies" }).check();
                  await reviewer.getByLabel("Planned load (kg)").fill(lifting.load);
                  await reviewer.getByLabel("Documented equipment rating (kg)").fill(lifting.rating);
                  await reviewer.getByRole("checkbox", { name: "Capacity check passed" }).check();
                  await arrivalSections.getByRole("button", { name: "Review", exact: true }).click();
                  await expect(reviewer.getByRole("button", { name: "Verify and send to Safety" })).toBeDisabled();
                  await reviewer.getByRole("button", { name: "Equipment rating must exceed the planned load" }).click();
                  await expect(reviewer.getByLabel("Documented equipment rating (kg)")).toBeFocused();
                  await reviewer.getByLabel("Documented equipment rating (kg)").fill("150");
                  await reviewer.getByRole("checkbox", { name: "Capacity check passed" }).check();
                  await reviewer.getByRole("button", { name: "Review", exact: true }).last().click();
                  expect(await reviewer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
                  const verifyVehicle = reviewer.getByRole("button", { name: "Verify and send to Safety" });
                  await expect(verifyVehicle).toBeEnabled();
                  await verifyVehicle.click();
                  await expect(reviewer.getByText("Verified and sent to Safety.", { exact: true })).toBeVisible();
                  expect(await vehicleDetail(reviewer)).toMatchObject({ status: "safety" });
                  expect(await vehicleTasks(reviewer)).toEqual([]);
                  expect(await vehicleTasks(other)).toMatchObject([{ action: "Review Vehicle Entry" }]);
                  expect(await vehicleTasks(gate)).toEqual([]);
                  expect(await (await post(reviewer, "/api/notifications/" + securityAlert + "/open", {})).json())
                    .toMatchObject({ current: false, vehicle: true, permit: vehicleId, revision: 3 });
                  if (reviewerViewport) await reviewer.setViewportSize(reviewerViewport);
                  await other.goto("/workspace#my-work");
                  await other.reload();
                  const safetyRow = other.getByRole("button", { name: /Synthetic forklift visit.*Awaiting Safety/ });
                  await expect(safetyRow).toBeVisible();
                  await safetyRow.click();
                  const disableGatePhone = process.env.PTW_TEST_PUSH ? await enableGatePhone(gate, post) : undefined;
                  sql(`update permit_area_assignments set valid_from='2100-01-01' where id='${reliefShiftId}'`);
                  try {
                    await other.getByRole("button", { name: "Approve vehicle entry", exact: true }).click();
                    await expect(other.getByText("Approved and sent to Security.", { exact: true })).toBeVisible();
                    expect(await vehicleTasks(gate)).toEqual([]);
                  } finally {
                    sql(`update permit_area_assignments set valid_from='${today}' where id='${reliefShiftId}'`);
                  }
                  expect(await vehicleDetail(member)).toMatchObject({ status: "ready", requesterActions: [] });
                  expect((await command(member, 4, "requester_cancel", { reason: "Already approved" })).status()).toBe(409);
                  expect((await command(member, 4, "admit")).status()).toBe(403);
                  expect(await vehicleTasks(other)).toEqual([]);
                  for (const officer of [gate, reviewer])
                    expect(await vehicleTasks(officer)).toMatchObject([{ action: "Record admission", blocked: false }]);
                  for (const recipient of [member, other])
                    expect((await notifications(recipient)).updates[0]).toMatchObject({ kind: "vehicle_ready" });
                  await test.step("Refresh open gate screens when the admission window starts and linked work expires", async () => {
                    const detail = await reliefContext.newPage();
                    const firstWork = options.works.find(work => work.id === workIds[0]);
                    const snapshot = sql(`select snapshot from vehicle_permits where id='${vehicleId}'`);
                    const start = new Date(Date.now() + 9000).toISOString();
                    const linkedFinish = new Date(Date.now() + 15000).toISOString();
                    const timedSnapshot = JSON.parse(snapshot);
                    timedSnapshot.window.start = start;
                    timedSnapshot.works.find(work => work.id === workIds[0]).finish = linkedFinish;
                    const setWindow = (windowSnapshot, finish) => sql(`begin;
                      update daily_permit_revisions set finishes_at='${finish}' where permit_id='${workIds[0]}' and revision=1;
                      update vehicle_permits set snapshot='${windowSnapshot.replaceAll("'", "''")}'::jsonb where id='${vehicleId}';
                      commit`);
                    setWindow(JSON.stringify(timedSnapshot), linkedFinish);
                    try {
                      const [queueResponse, detailResponse] = await Promise.all([
                        gate.waitForResponse(response => response.url().includes("/api/permit-queues?") && response.status() === 200),
                        detail.waitForResponse(response => response.url().endsWith(vehicleApi + "/" + vehicleId) && response.status() === 200),
                        gate.goto("/workspace#my-work"),
                        detail.goto("/workspace?vehicle=" + vehicleId + "#my-work"),
                      ]);
                      for (const response of [queueResponse, detailResponse])
                        expect(Number(response.headers()["x-ptw-permit-recheck-in"])).toBeGreaterThan(0);
                      const queueRow = gate.getByRole("button", { name: /Synthetic forklift visit.*Ready for entry/ });
                      const admit = detail.getByRole("button", { name: "Record admission", exact: true });
                      expect(await vehicleTasks(gate)).toEqual([]);
                      await expect(queueRow).toHaveCount(0);
                      await expect(admit).toHaveCount(0);
                      expect((await command(gate, 4, "admit")).status()).toBe(409);
                      await Promise.all([
                        expect(queueRow).toContainText("Record admission", { timeout: 12_000 }),
                        expect(admit).toBeVisible({ timeout: 12_000 }),
                      ]);
                      await Promise.all([
                        expect(queueRow).toContainText("Admission blocked", { timeout: 10_000 }),
                        expect(detail.getByText(/Admission is blocked/)).toBeVisible({ timeout: 10_000 }),
                      ]);
                      await expect(admit).toHaveCount(0);
                    } finally {
                      setWindow(snapshot, firstWork.finish);
                      await detail.close();
                    }
                  });
                  sql(`update daily_permit_revisions set status='held' where permit_id='${workIds[0]}'`);
                  try {
                    expect(await vehicleTasks(gate)).toMatchObject([{ blocked: true }]);
                    expect((await command(gate, 4, "admit")).status()).toBe(409);
                  } finally {
                    sql(`update daily_permit_revisions set status='approved' where permit_id='${workIds[0]}'`);
                  }
                  if (disableGatePhone) {
                    exerciseGateDelivery(compose, relief.id, workIds[0]);
                    await disableGatePhone();
                  }
                  await gate.goto("/workspace#my-work");
                  await gate.reload();
                  const gateRow = gate.getByRole("button", { name: /Synthetic forklift visit.*Ready for entry/ });
                  await expect(gateRow).toBeVisible();
                  await gateRow.click();
                  await expect(gate.getByText("TEST 0001 · Synthetic Driver", { exact: true })).toBeVisible();
                  await gate.getByRole("button", { name: "Record admission", exact: true }).click();
                  await expect(gate.getByText("Vehicle admission recorded.", { exact: true })).toBeVisible();
                  for (const officer of [gate, reviewer]) expect(await vehicleTasks(officer)).toEqual([]);
                  const admission = (await notifications(member)).updates[0];
                  expect(admission.kind).toBe("vehicle_admitted");
                  const approvalNotice = (await notifications(member)).updates.find(update =>
                    update.kind === "vehicle_ready" && update.number === admission.number);
                  expect(approvalNotice).toBeDefined();
                  expect(await (await post(member, "/api/notifications/" + approvalNotice.id + "/open", {})).json())
                    .toMatchObject({ current: false, vehicle: true, requester: true, permit: vehicleId, revision: 5 });
                  expect((await notifications(other)).updates).toEqual(expect.arrayContaining([
                    expect.objectContaining({ number: admission.number, kind: "vehicle_ready" }),
                    expect.objectContaining({ number: admission.number, kind: "vehicle_admitted" }),
                  ]));
                  await test.step("Page mixed updates past newer notices without access", async () => {
                    const vehicleUpdates = Array.from({ length: 12 }, () => randomUUID()).sort();
                    const unreadVehicle = vehicleUpdates.at(-1);
                    const hidden = Array.from({ length: 34 }, () => randomUUID());
                    const dailyUpdate = randomUUID();
                    const visible = [dailyUpdate, ...vehicleUpdates];
                    const uuidList = ids => ids.map(id => `'${id}'`).join(",");
                    const previouslyUnread = sql(`update daily_notifications set seen_at=now()
                      where employee_id='${secondary.id}' and seen_at is null returning id`).split("\n").filter(Boolean);
                    try {
                      const visibleAt = "date_trunc('milliseconds', now()) + interval '100 microseconds'";
                      const dailyAt = "date_trunc('milliseconds', now()) + interval '200 microseconds'";
                      const hiddenAt = "date_trunc('milliseconds', now()) + interval '900 microseconds'";
                      const vehicleNotices = (ids, kind, dueAt) => ids.map(id => {
                        const seenAt = kind === "vehicle_linked_hold" || id === unreadVehicle ? "null" : "now()";
                        return `('${id}', '${secondary.id}', null, '${vehicleId}', 5, '${kind}', '${id}', ${dueAt}, ${seenAt}, false)`;
                      });
                      sql(`insert into daily_notifications
                        (id, employee_id, permit_id, vehicle_id, revision, kind, event_id, due_at, seen_at, push)
                        values ${[
                          ...vehicleNotices(hidden, "vehicle_linked_hold", hiddenAt),
                          ...vehicleNotices(vehicleUpdates, "vehicle_admitted", visibleAt),
                          `('${dailyUpdate}', '${secondary.id}', '${request.id}', null, 3, 'approved', '${dailyUpdate}', ${dailyAt}, now(), false)`,
                        ].join(",")}`);
                      const firstPage = await notifications(other);
                      expect(firstPage).toMatchObject({ moreUpdates: true, unseen: true });
                      expect(firstPage.updates.map(update => update.id)).toEqual(visible.slice(0, 10));
                      expect(firstPage.updates.every(update => update.seen)).toBe(true);
                      const expanded = await read(other, "/api/notifications?pages=2");
                      expect(expanded.status()).toBe(200);
                      expect((await expanded.json()).updates.slice(0, visible.length).map(update => update.id)).toEqual(visible);
                      expect((await post(other, "/api/notifications/" + unreadVehicle + "/open", {})).status()).toBe(200);
                      expect((await notifications(other)).unseen).toBe(false);
                      expect((await (await read(other, "/api/notifications")).json()).unseen).toBe(false);
                    } finally {
                      sql(`delete from daily_notifications where id in (${uuidList([...visible, ...hidden])})`);
                      if (previouslyUnread.length)
                        sql(`update daily_notifications set seen_at=null where id in (${uuidList(previouslyUnread)})`);
                    }
                  });
                  expect(await (await post(member, "/api/notifications/" + admission.id + "/open", {})).json())
                    .toMatchObject({ current: true, vehicle: true, requester: true, permit: vehicleId });
                  const admitted = await vehicleDetail(member);
                  expect(admitted).toMatchObject({ status: "admitted", window: expected, workCount: 6,
                    decisions: [{ action: "verify", actorName: owner.name }, { action: "approve" }, { action: "admit", actorName: relief.name }] });
                  expect(admitted.content).toBeUndefined();
                  for (const workId of workIds)
                    expect(await (await readPermit(member, workId, 1)).json()).toMatchObject({
                      status: "approved", vehicle: { id: vehicleId, status: "admitted" },
                    });
                  await member.goto("/workspace#register");
                  const registerViews = member.getByRole("navigation", { name: "Register views" });
                  await expect(registerViews.getByRole("button", { name: /^Open permits/ })).toHaveAttribute("aria-pressed", "true");
                  const openPermits = member.getByRole("region", { name: "Open permits", exact: true });
                  await expect(openPermits.getByRole("button", { name: /Synthetic forklift visit.*Vehicle Entry.*Admitted/ })).toBeVisible();
                  await expect(openPermits.getByRole("button", { name: /Vehicle linked job.*Daily Work/ }).first()).toBeVisible();
                  await registerViews.getByRole("button", { name: /^History/ }).click();
                  await expect(member.getByRole("region", { name: "History", exact: true })
                    .getByRole("button", { name: /Failed gate inspection.*Cancelled/ })).toBeVisible();
                  await registerViews.getByRole("button", { name: /^Open permits/ }).click();
                  await expect(member.getByLabel("Status", { exact: true })).toHaveCount(0);
                  await expect(member.getByLabel("Permit type", { exact: true })).toHaveCount(0);
                  const registerFilters = member.getByRole("button", { name: /^Filters/ });
                  const filterSheet = member.getByRole("dialog", { name: "Filter Register" });
                  await registerFilters.click();
                  await expect(filterSheet.getByLabel("Status", { exact: true })).toHaveValue("");
                  await expect(filterSheet.getByLabel("Permit type", { exact: true })).toHaveValue("");
                  await filterSheet.getByLabel("Permit type", { exact: true }).selectOption("vehicle");
                  await filterSheet.getByLabel("Status", { exact: true }).selectOption("issued");
                  await filterSheet.getByRole("button", { name: "Cancel", exact: true }).click();
                  await registerFilters.click();
                  await expect(filterSheet.getByLabel("Status", { exact: true })).toHaveValue("");
                  await expect(filterSheet.getByLabel("Permit type", { exact: true })).toHaveValue("");
                  await filterSheet.getByLabel("Permit type", { exact: true }).selectOption("vehicle");
                  await filterSheet.getByLabel("Status", { exact: true }).selectOption("issued");
                  await filterSheet.getByRole("button", { name: "Apply filters", exact: true }).click();
                  await expect(member.getByRole("button", { name: /Filters.*2 active/ })).toBeVisible();
                  await member.getByRole("searchbox", { name: "Search permits" }).fill(inspection.registration);
                  await member.getByRole("button", { name: /Synthetic forklift visit.*Admitted/ }).click();
                  await member.getByRole("link", { name: /Vehicle linked job 1/ }).click();
                  await expect(member.getByRole("region", { name: "Vehicle entry", exact: true })).toContainText("Admitted");
                  await member.getByRole("link", { name: new RegExp("Open " + admitted.number) }).click();
                  await expect(member.getByRole("heading", { name: "Vehicle Entry Permit" })).toBeVisible();
                  const linkedWork = { ...request, id: blockedWorkId, content: {
                    ...request.content, externalVehicleRequired: true, description: "Work interrupted before vehicle entry",
                  } };
                  expect((await submit(linkedWork)).status()).toBe(200);
                  expect((await decide(reviewer, blockedWorkId, 1, { ...approve, operationId: randomUUID() })).status()).toBe(200);
                  expect((await decide(other, blockedWorkId, 1, { ...safetyDecision, operationId: randomUUID(), photos: [safetyPhoto] })).status()).toBe(200);
                  sql(`update daily_permit_revisions set starts_at = now() - interval '1 minute',
                    finishes_at = now() + interval '40 minutes' where permit_id = '${blockedWorkId}'`);
                  const blockedPath = vehicleApi + "/" + blockedVehicleId;
                  const advanceBlocked = (actor, version, action, fields = {}) => post(actor, blockedPath + "/actions", {
                    operationId: randomUUID(), version, action, ...fields,
                  });
                  expect((await advanceBlocked(member, 0, "submit", {
                    draft: { ...vehicleDraft, workIds: [blockedWorkId] },
                  })).status()).toBe(200);
                  expect((await advanceBlocked(reviewer, 1, "verify", { arrival: inspection })).status()).toBe(200);
                  expect((await advanceBlocked(other, 2, "approve")).status()).toBe(200);
                  const hold = { action: "hold", operationId: randomUUID() };
                  expect((await intervene(gate, blockedWorkId, hold)).status()).toBe(200);
                  expect((await intervene(gate, blockedWorkId, hold)).status()).toBe(200);
                  expect((await advanceBlocked(gate, 3, "admit")).status()).toBe(409);
                  expect((await (await read(gate, blockedPath)).json()).workInterrupted).toBe(true);
                  expect((await intervene(gate, blockedWorkId, { action: "cancel", reason: "Site access withdrawn", photo: issuePhoto })).status()).toBe(200);
                  const cancelledWork = await (await readPermit(member, blockedWorkId, 1)).json();
                  expect(cancelledWork).toMatchObject({
                    status: "cancelled", canClose: false,
                    interventions: [{ action: "hold", actorName: relief.name }, { action: "cancel", reason: "Site access withdrawn" }],
                  });
                  expect((await advanceBlocked(gate, 3, "admit")).status()).toBe(409);

                  expect((await advanceBlocked(other, 3, "hold")).status()).toBe(403);
                  const vehicleSafetyRole = { id: randomUUID(), name: "Vehicle intervention Safety", revision: 0, permissions: ["permit.intervene_area"] };
                  expect((await page.request.put(origin + directoryPath + "/roles", { headers, data: vehicleSafetyRole })).status()).toBe(200);
                  vehicleSafetyGrant = await grant(secondary.id, vehicleSafetyRole.id);
                  expect((await advanceBlocked(other, 3, "cancel", { reason: "Vehicle withdrawn", photo: issuePhoto })).status()).toBe(409);
                  expect((await advanceBlocked(other, 3, "hold")).status()).toBe(200);
                  expect((await advanceBlocked(gate, 4, "admit")).status()).toBe(403);
                  expect((await advanceBlocked(other, 4, "cancel", { reason: "Vehicle withdrawn" })).status()).toBe(400);
                  expect((await advanceBlocked(other, 4, "cancel", { reason: "Vehicle withdrawn", photo: issuePhoto })).status()).toBe(200);
                  expect(await (await read(member, blockedPath)).json()).toMatchObject({
                    status: "cancelled", gateDispositionPending: false,
                    decisions: [{ action: "verify" }, { action: "approve" }, { action: "hold" },
                      { action: "cancel", reason: "Vehicle withdrawn", intervention: { photo: issuePhoto } }],
                  });
                  expect(sql(`select count(*) from vehicle_work_links where vehicle_id = '${blockedVehicleId}' and released_at is null`)).toBe("0");

                  // Use two linked jobs owned by a second requester so the incident must
                  // deduplicate independently of the vehicle requester and responder roles.
                  const linkedRole = { id: randomUUID(), name: "Linked requester only", revision: 0, permissions: ["permit.submit"] };
                  expect((await page.request.put(origin + directoryPath + "/roles", { headers, data: linkedRole })).status()).toBe(200);
                  linkedRequesterGrant = await grant(secondary.id, linkedRole.id);
                  sql(`update daily_drafts set requester_id='${secondary.id}' where id in ('${workIds[2]}','${workIds[3]}')`);
                  const linkedShift = randomUUID();
                  const disableLinkedPhone = process.env.PTW_TEST_PUSH ? await enableGatePhone(other, post) : undefined;
                  if (disableLinkedPhone) expect((await shift(secondary.id, linkedShift)).status()).toBe(200);
                  expect((await command(member, 5, "hold")).status()).toBe(403);
                  await gate.goto("/workspace?vehicle=" + vehicleId + "#register");
                  await gate.getByRole("button", { name: "Place permit on hold" }).click();
                  await expect(gate.getByText("Vehicle permit placed on hold.", { exact: true })).toBeVisible();
                  expect(await vehicleTasks(reviewer)).toMatchObject([{ action: "Resolve vehicle hold" }]);
                  expect((await notifications(member)).updates[0].kind).toBe("vehicle_held");
                  expect(sql(`select count(*) from daily_notifications where vehicle_id='${vehicleId}' and employee_id='${profile.id}' and revision=6`)).toBe("1");
                  if (disableLinkedPhone) {
                    try {
                      exerciseLinkedHoldDelivery(compose, secondary.id, vehicleId,
                        [linkedShift, vehicleSafetyGrant, safetyGrant], workIds.slice(2, 4));
                    } finally {
                      await disableLinkedPhone();
                      sql(`delete from permit_area_assignments where id='${linkedShift}'`);
                    }
                  }
                  const linkedNoticePath = "/api/notifications/" + sql(`select id from daily_notifications
                    where vehicle_id='${vehicleId}' and employee_id='${secondary.id}' and kind='vehicle_linked_hold'`) + "/open";
                  sql(`update permit_area_assignments set valid_from='2100-01-01' where id in ('${safetyGrant}','${vehicleSafetyGrant}')`);
                  try {
                    expect((await read(other, vehicleApi + "/" + vehicleId)).status()).toBe(404);
                    expect((await post(reviewer, linkedNoticePath, {})).status()).toBe(404);
                    const affected = await post(other, linkedNoticePath, {});
                    expect(affected.status()).toBe(200);
                    const target = await affected.json();
                    expect(target).toMatchObject({ current: true, requester: true, revision: 1 });
                    expect(target.vehicle).toBeUndefined();
                    expect(workIds.slice(2, 4)).toContain(target.permit);
                    expect((await readPermit(other, target.permit, target.revision)).status()).toBe(200);
                  } finally {
                    sql(`update permit_area_assignments set valid_from='${today}' where id in ('${safetyGrant}','${vehicleSafetyGrant}')`);
                  }
                  await expect(gate.getByText("This vehicle was admitted. Gate disposition is pending.", { exact: true })).toBeVisible();
                  expect(await (await readPermit(member, workIds[0], 1)).json()).toMatchObject({
                    status: "approved", canClose: false, vehicleWorkBlocked: true, vehicle: { id: vehicleId, status: "held" },
                  });
                  expect((await (await read(member, permitPath + "?queue=register&status=held")).json()).permits).toEqual(
                    expect.arrayContaining([expect.objectContaining({ id: workIds[0], vehicleWorkBlocked: true })]),
                  );
                  expect((await post(member, `${permitPath}/${workIds[0]}/1/close`, { operationId: randomUUID() })).status()).toBe(409);
                  expect((await command(gate, 6, "reject", { photo: issuePhoto })).status()).toBe(400);
                  expect((await command(gate, 6, "reject", { reason: "Issue discovered after entry", photo: issuePhoto })).status()).toBe(200);
                  expect(await vehicleTasks(gate)).toMatchObject([{ action: "Record gate disposition" }]);
                  expect(await vehicleTasks(reviewer)).toMatchObject([{ action: "Record gate disposition" }]);
                  const revokedVehicle = await vehicleDetail(member);
                  expect(revokedVehicle).toMatchObject({
                    status: "revoked", gateDispositionPending: true,
                    decisions: [{ action: "verify" }, { action: "approve" }, { action: "admit" }, { action: "hold" },
                      { action: "reject", reason: "Issue discovered after entry", intervention: { photo: issuePhoto } }],
                  });
                  const replacement = (version, action, fields = {}, actor = member) => post(actor, vehicleApi + "/" + replacementVehicleId + "/actions", {
                    operationId: randomUUID(), version, action, ...fields,
                  });
                  const replacementDraft = { ...vehicleDraft, workIds: [workIds[0], workIds[2], workIds[3]], purpose: "Replacement after gate disposition" };
                  expect((await replacement(0, "submit", { draft: replacementDraft })).status()).toBe(409);
                  expect((await command(other, 7, "disposition", { reason: "Vehicle departed" })).status()).toBe(403);
                  await gate.reload();
                  await gate.getByLabel("Gate disposition", { exact: true }).fill("Vehicle departed via the plant gate");
                  await gate.getByRole("button", { name: "Record gate disposition" }).click();
                  await expect(gate.getByText("Gate disposition recorded.", { exact: true })).toBeVisible();
                  expect(await vehicleDetail(member)).toMatchObject({ status: "revoked", gateDispositionPending: false });
                  for (const officer of [gate, reviewer]) expect(await vehicleTasks(officer)).toEqual([]);
                  expect(await (await readPermit(member, workIds[0], 1)).json()).toMatchObject({
                    vehicleWorkBlocked: true, vehicle: { id: vehicleId, status: "revoked" },
                  });
                  expect(sql(`select count(*) from daily_notifications where vehicle_id='${vehicleId}'
                    and employee_id='${secondary.id}' and kind='vehicle_linked_hold' and push`)).toBe("1");

                  expect((await replacement(0, "submit", { draft: replacementDraft })).status()).toBe(200);
                  expect((await replacement(1, "verify", { arrival: inspection }, reviewer)).status()).toBe(200);
                  expect((await replacement(2, "approve", {}, other)).status()).toBe(200);
                  expect(await (await readPermit(member, workIds[0], 1)).json()).toMatchObject({
                    vehicleWorkBlocked: true, vehicle: { id: replacementVehicleId, status: "ready" },
                  });
                  expect((await replacement(3, "admit", {}, gate)).status()).toBe(200);
                  expect(await (await readPermit(member, workIds[0], 1)).json()).toMatchObject({
                    vehicleWorkBlocked: false, vehicle: { id: replacementVehicleId, status: "admitted" },
                  });
                  expect(await (await post(other, linkedNoticePath, {})).json()).toMatchObject({ current: false, requester: true });
                  // Let the extra fixture enrollment leave the shared rate-limit window.
                  if (!waitedForEnrollment)
                    await new Promise(resolve => setTimeout(resolve, Math.max(0, enrolledAt + 61_000 - Date.now())));
                } finally {
                  if (extraAreaGrant) sql(`delete from permit_area_assignments where id = '${extraAreaGrant}'`);
                  if (vehicleSafetyGrant) sql(`delete from permit_area_assignments where id = '${vehicleSafetyGrant}'`);
                  if (linkedRequesterGrant) sql(`delete from permit_area_assignments where id = '${linkedRequesterGrant}'`);
                  sql(`delete from vehicle_events where vehicle_id = '${replacementVehicleId}';
                    delete from vehicle_work_links where vehicle_id = '${replacementVehicleId}';
                    delete from vehicle_permits where id = '${replacementVehicleId}'`);
                  sql(`delete from vehicle_events where vehicle_id = '${blockedVehicleId}';
                    delete from vehicle_work_links where vehicle_id = '${blockedVehicleId}';
                    delete from vehicle_permits where id = '${blockedVehicleId}'`);
                  sql(`delete from vehicle_events where vehicle_id = '${cancelledVehicleId}';
                    delete from vehicle_work_links where vehicle_id = '${cancelledVehicleId}';
                    delete from vehicle_permits where id = '${cancelledVehicleId}'`);
                  sql(`delete from permit_area_assignments where id = '${eastGateGrant}'`);
                  for (const id of [recalledVehicleId, reviewedCancellationId, blockedAdmissionId]) {
                    sql(`delete from vehicle_events where vehicle_id = '${id}';
                      delete from vehicle_work_links where vehicle_id = '${id}';
                      delete from vehicle_permits where id = '${id}'`);
                  }
                  if (vehicleId) sql(`delete from vehicle_events where vehicle_id = '${vehicleId}';
                    delete from vehicle_work_links where vehicle_id = '${vehicleId}';
                    delete from vehicle_permits where id = '${vehicleId}'`);
                  const workSelection = [...workIds, blockedWorkId, recalledWorkId, eastReviewWorkId].map(id => "'"+id+"'").join(",");
                  sql(`delete from daily_permit_decisions where permit_id in (${workSelection});
                    delete from daily_permit_revisions where permit_id in (${workSelection});
                    delete from daily_permit_numbers where permit_id in (${workSelection});
                    delete from daily_drafts where id in (${workSelection})`);
                  await reliefContext.close();
                }
                await expect.poll(async () => (await (await read(member, "/api/setup")).json()).stage)
                  .toBe("member");
              });

              const moved = { ...request, id: randomUUID(), content: { ...request.content, description: "Return before changing the area" } };
              const movedResponse = await submit(moved);
              expect(movedResponse.status(), await movedResponse.text()).toBe(200);
              expect((await decide(reviewer, moved.id, 1, { ...returnDecision, reason: "Change the work area." })).status()).toBe(200);
              expect((await member.request.put(origin + draftsPath, { headers, data: {
                ...moved, areaId: west.id, revision: 1,
                content: {
                  ...moved.content, unitId: sibling.id, description: "Corrected draft in the new area",
                  photos: [], answers: [], evidenceSite: undefined, ppeConfirmation: undefined, step: 0,
                },
              } })).status()).toBe(200);
              expect((await post(page, grantPath + "/" + approvalRequesterGrant + "/revoke", { reason: "Requester moved to new area" })).status()).toBe(200);
              expect((await readPermit(member, moved.id, 1)).status()).toBe(404);
              const extraIds = sql(`with extras as materialized (
                  select gen_random_uuid() as id, n from generate_series(1, 25) as n
                ), copied as (
                  insert into daily_drafts (id, requester_id, area_id, revision, updated_at, content)
                  select e.id, d.requester_id, d.area_id, d.revision, d.updated_at + e.n * interval '1 second',
                    jsonb_set(d.content, '{description}', to_jsonb('Action page fixture ' || e.n))
                  from daily_drafts d cross join extras e where d.id = '${moved.id}'
                  returning id, area_id, updated_at
                ), numbered as (
                  insert into daily_permit_numbers (permit_id) select id from copied returning permit_id
                )
                insert into daily_permit_revisions
                  (permit_id, revision, area_id, submission_id, submission_digest, status,
                    owner_id, safety_id, submitted_at, updated_at, starts_at, finishes_at, snapshot)
                select c.id, 1, case when e.n = 25 then r.area_id else c.area_id end,
                  gen_random_uuid(), r.submission_digest, 'returned', r.owner_id, r.safety_id,
                  r.submitted_at, c.updated_at, r.starts_at, r.finishes_at, r.snapshot
                from copied c join numbered n on c.id = n.permit_id join extras e on e.id = c.id
                cross join daily_permit_revisions r where r.permit_id = '${moved.id}' returning permit_id`).split("\n");
              const selection = extraIds.map((id) => `'${id}'`).join(",");
              try {
                const [firstPage, secondPage] = await Promise.all([1, 2].map(async (action) => {
                  const response = await read(member, permitPath + "/my-requests?action=" + action);
                  expect(response.status()).toBe(200);
                  return (await response.json()).action;
                }));
                expect(firstPage).toMatchObject({ page: 1, total: 26, hasMore: true });
                expect(firstPage.records).toHaveLength(25);
                expect(firstPage.records[0]).toMatchObject({ kind: "draft", draft: { description: "Action page fixture 25" } });
                expect(firstPage.records.slice(1).every(record => record.kind === "permit")).toBe(true);
                expect(secondPage).toMatchObject({ page: 2, total: 26, hasMore: false,
                  records: [{ kind: "draft", draft: { id: moved.id } }] });
                const compactPage = await read(member, "/api/permit-requests?view=action&page=6");
                expect(compactPage.status()).toBe(200);
                expect(await compactPage.json()).toMatchObject({
                  view: "action", page: 6, pageSize: 5, total: 26, counts: { action: 26 },
                  records: [{ kind: "draft", draft: { id: moved.id } }],
                });

                await member.goto("/workspace#my-requests");
                await member.reload();
                const actionPages = member.getByRole("navigation", { name: "Needs action result pages" });
                for (let page = 2; page <= 6; page++) {
                  await actionPages.getByRole("button", { name: "Next", exact: true }).click();
                  await expect(actionPages.getByText(`Page ${page} of 6`, { exact: true })).toBeVisible();
                }
                const movedDraft = member.getByRole("button", { name: /Corrected draft in the new area.*Returned draft/ });
                await movedDraft.click();
                await expect(member.getByRole("combobox", { name: /^Work unit/ })).toHaveValue(sibling.id);
                await member.getByRole("button", { name: "My Requests", exact: true }).click();
                await expect(actionPages.getByText("Page 6 of 6", { exact: true })).toBeVisible();
                await expect(movedDraft).toBeFocused();
              } finally {
                sql(`delete from daily_permit_revisions where permit_id in (${selection});
                  delete from daily_permit_numbers where permit_id in (${selection});
                  delete from daily_drafts where id in (${selection})`);
              }
            } finally {
              await ownerContext.close();
            }
          });
        } finally {
          await secondaryContext.close();
        }
      });

      await page.reload();
      await page.getByRole("navigation", { name: "Company setup" }).getByRole("button", { name: "Users", exact: true }).click();
      await selectEmployee();
      await expect(page.getByLabel("Email", { exact: true })).toHaveAttribute("readonly", "");
      page.once("dialog", dialog => dialog.accept());
      await button("Disable user").click();
      await expect(page.getByText("Alex Morgan disabled.")).toBeVisible();
      expect((await (await read(member, "/api/setup")).json()).stage).toBe("sign-in");
      expect((await post(member, "/api/auth/sign-in/email", { email: employeeEmail, password: employeePassword })).ok()).toBe(false);
    } finally {
      await visitor.close();
    }
    await button("Back to roles and permissions").click();
    await button("Back to organization structure").click();
    await button("Back to hierarchy levels").click();
    await button("Back to company details").click();
  });

  await test.step("Move units out of a single plant's Default Area without overlaps", async () => {
    const button = name => page.getByRole("button", { name, exact: true });
    const areasPath = "/api/company-settings/areas";
    const { plants } = await (await read(page, areasPath)).json();
    const { hierarchy, units } = await (await read(page, "/api/company-settings/structure")).json();
    const east = plants.find(plant => plant.name === "East Works");
    const west = plants.find(plant => plant.name === "West Works");
    const url = areasPath + "/" + east.id;
    const eastUnits = await (await read(page, url)).json();
    const id = name => units.find(unit => unit.name === name).id;
    const { roles } = await (await read(page, "/api/company-settings/roles")).json();
    async function addOwner(name, email, unitId) {
      const result = await page.request.put(origin + "/api/company-settings/users", {
        headers, data: { id: randomUUID(), revision: 0, name, email, unitId, roleId: roles[0].id, jobTitle: "", phone: "", location: "" },
      });
      expect(result.status()).toBe(200);
      return (await result.json()).id;
    }
    const ownerId = await addOwner("Mira Shah", "mira@example.test", east.id);
    const secondApproverId = await addOwner("Dev Patel", "dev@example.test", east.id);
    expect(eastUnits.units.every(unit => unit.areaId === east.id)).toBe(true);

    await button("Continue to hierarchy levels").click();
    await button("Continue to organization structure").click();
    await button("Continue to roles and permissions").click();
    await button("Continue to users").click();
    await button("Continue to areas").click();
    const choosePlant = page.getByRole("combobox", { name: "Plant", exact: true });
    await choosePlant.selectOption(east.id);

    await button("New area").click();
    await page.getByRole("checkbox", {name:"Electrical", exact:true}).check();
    await page.getByLabel("Area name").fill("Site Electrical");
    await page.getByRole("combobox", { name: "Area owner", exact: true }).selectOption(ownerId);
    await button("Save area").click();
    await expect(page.getByText("Site Electrical created.", {exact:false})).toBeVisible();

    await button("New area").click();
    const utilities = page.getByRole("checkbox", { name: "Utilities", exact: true });
    const pumps = page.getByRole("checkbox", { name: "Pumps", exact: true });
    const electrical = page.getByRole("checkbox", { name: "Electrical", exact: true });
    await expect(electrical).toBeDisabled();
    await utilities.check();
    await expect(pumps).toBeChecked();
    await expect(electrical).not.toBeChecked();
    await pumps.uncheck();
    await expect(utilities).toHaveJSProperty("indeterminate", true);
    await expect(page.getByRole("list", {name:"Units to move"}).getByRole("listitem")).toHaveCount(1);
    await page.getByLabel("Area name").fill("Utilities East");
    await page.getByRole("combobox", { name: "Area owner", exact: true }).selectOption(ownerId);
    await page.getByRole("combobox", { name: /Second approver/ }).selectOption(secondApproverId);
    page.once("dialog", dialog => dialog.dismiss());
    await button("Employee assignments").click();
    await expect(page.getByLabel("Area name")).toHaveValue("Utilities East");
    await expect(utilities).toHaveJSProperty("indeterminate", true);
    await expect(page.getByRole("list", {name:"Units to move"}).getByRole("listitem")).toHaveCount(1);
    await captureReview(page, "areas");
    await button("Save area").click();
    await expect(page.getByText("Utilities East created.", {exact:false})).toBeVisible();

    const scope = await (await read(page, url)).json();
    const utilitiesArea = scope.areas.find(area => area.name === "Utilities East");
    expect(utilitiesArea).toMatchObject({ ownerId, secondApproverId });
    await button("Employee assignments").click();
    await expect(choosePlant).toHaveValue(east.id);
    await expect(page.getByRole("combobox", { name: "Area", exact: true })).toHaveValue(utilitiesArea.id);
    await button("Areas").click();
    expect(scope.units.find(unit => unit.id === id("Pumps")).areaId).toBe(east.id);
    expect(scope.units.find(unit => unit.id === id("Utilities")).areaId).toBe(utilitiesArea.id);
    const create = (name, unitIds, extras = {}) => post(page, url, { id: randomUUID(), name, ownerId, secondApproverId: null, unitIds, ...extras });
    expect((await create("Cross-plant area", [id("Water")])).status()).toBe(400);
    expect((await create("Same person twice", [id("Pumps")], { secondApproverId: ownerId })).status()).toBe(400);
    expect((await create("Duplicate unit", [id("Pumps"), id("Pumps")])).status()).toBe(400);
    expect((await create("Utilities East", [id("Pumps")])).status()).toBe(409);
    const replay = { id: utilitiesArea.id, name: utilitiesArea.name, ownerId, secondApproverId, unitIds: [id("Utilities")] };
    expect((await post(page, url, replay)).status()).toBe(200);

    await page.reload();
    await button("New area").click();
    await expect(utilities).toBeDisabled();
    await expect(electrical).toBeDisabled();
    await pumps.check();
    await page.getByRole("checkbox", { name:"Assembly", exact:true }).check();
    await page.getByLabel("Area name").fill("Stale move");
    await page.getByRole("combobox", { name: "Area owner", exact: true }).selectOption(ownerId);
    const [first, second] = await Promise.all([
      create("Pump Area A", [id("Pumps")]), create("Pump Area B", [id("Pumps")]),
    ]);
    expect([first.status(), second.status()].sort()).toEqual([200, 409]);
    await button("Save area").click();
    await expect(page.getByText("Some selected units are already assigned.", {exact:false})).toBeVisible();
    await expect(button("Save area")).toBeDisabled();
    await expect(pumps).toBeDisabled();
    const after = await (await read(page, url)).json();
    expect(after.areas.some(area => area.name === "Stale move")).toBe(false);
    expect(after.units.find(unit => unit.id === id("Assembly")).areaId).toBe(east.id);
    await button("Remove unavailable units").click();

    page.once("dialog", dialog => dialog.accept());
    await choosePlant.selectOption(west.id);
    await expect(page.getByText("Water", {exact:true})).toBeVisible();
    await expect(pumps).toHaveCount(0);
    await expect(page.getByRole("complementary", {name:"Area details"})).toHaveCount(0);
    const newUnit = { id: randomUUID(), parentId: west.id, levelId: units.find(unit => unit.name === "Water").levelId, name: "Stores", timeZone: null, revision: 0 };
    expect((await page.request.put(origin + "/api/company-settings/structure", {
      headers, data: { hierarchyRevision: hierarchy.revision, unit: newUnit },
    })).status()).toBe(200);
    const westAreas = await (await read(page, areasPath + "/" + west.id)).json();
    expect(westAreas.units.find(unit => unit.id === newUnit.id).areaId).toBe(west.id);

    await button("Back to users").click();
    await button("Back to roles and permissions").click();
    await button("Back to organization structure").click();
    await button("Back to hierarchy levels").click();
    await button("Back to company details").click();
  });

  await test.step("Assign employees to a permit area with plant-local dates and retain grant history", async () => {
    const button = name => page.getByRole("button", { name, exact: true });
    const { plants } = await (await read(page, "/api/company-settings/areas")).json();
    const east = plants.find(plant => plant.name === "East Works");
    const west = plants.find(plant => plant.name === "West Works");
    const { areas } = await (await read(page, "/api/company-settings/areas/" + east.id)).json();
    const area = areas.find(item => item.name === "Utilities East");
    const { roles } = await (await read(page, "/api/company-settings/roles")).json();
    const approver = roles.find(role => role.name === "Plant Approver");
    const { users } = await (await read(page, "/api/company-settings/users")).json();
    const mira = users.find(user => user.id === area.ownerId);
    const dev = users.find(user => user.id === area.secondApproverId);
    const disabled = users.find(user => user.status === "disabled");

    const structure = await (await read(page, "/api/company-settings/structure")).json();
    const eastUnit = structure.units.find(unit => unit.id === east.id);
    const timeZone = "Pacific/Pago_Pago";
    expect((await page.request.put(origin + "/api/company-settings/structure", {
      headers, data: { hierarchyRevision: structure.hierarchy.revision, unit: { ...eastUnit, timeZone } },
    })).status()).toBe(200);

    const inviteResponse = await post(page, "/api/company-settings/users/" + mira.id + "/invitation", {});
    expect(inviteResponse.status()).toBe(200);
    const token = new URL((await inviteResponse.json()).url).hash.slice(1);
    const employeePassword = "Synthetic area owner password 926";
    const memberContext = await browser.newContext({ ignoreHTTPSErrors: true });
    try {
      const member = await memberContext.newPage();
      expect((await post(member, "/api/user-activation", { token, password: employeePassword })).status()).toBe(200);
      await member.goto(origin);
      await signIn(member, employeePassword, mira.email);
      await enroll(member, employeePassword);
      await expect(member.getByRole("heading", { name: "My Work", exact: true })).toBeVisible();
      const url = "/api/company-settings/assignments/" + east.id;
      expect((await read(member, url)).status()).toBe(403);
    } finally {
      await memberContext.close();
    }

    const url = "/api/company-settings/assignments/" + east.id;
    const areaUrl = url + "/" + area.id;
    const roster = async () => (await (await read(page, url + "?areaId=" + area.id)).json());
    const initial = await roster();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const date = ["year", "month", "day"].map(part => today.find(item => item.type === part).value).join("-");
    expect(initial.today).toBe(date);
    expect(initial.owner.covered).toBe(false);

    await button("Continue to hierarchy levels").click();
    await button("Continue to organization structure").click();
    await button("Continue to roles and permissions").click();
    await button("Continue to users").click();
    await button("Continue to areas").click();
    await button("Continue to employee assignments").click();
    await page.getByRole("combobox", { name: "Plant", exact: true }).selectOption(east.id);
    await page.getByRole("combobox", { name: "Area", exact: true }).selectOption(area.id);
    await button("Add assignment").click();
    await page.getByRole("searchbox", { name: "Search employees" }).fill("Mira");
    await page.getByRole("combobox", { name: "Employee", exact: true }).selectOption(mira.id);
    const role = page.getByRole("combobox", { name: "Role in this area", exact: true });
    await expect(role).toHaveValue(mira.roleId);
    await role.selectOption(approver.id);
    await expect(page.getByLabel("Valid from", { exact: true })).toHaveValue(initial.today);
    await expect(page.getByLabel("Valid to", { exact: true })).toHaveValue(initial.today.slice(0, 4) + "-12-31");
    await page.getByLabel("Valid to", { exact: true }).fill(initial.today);
    await button("Save assignment").click();
    await expect(page.getByText("Assignment saved.")).toBeVisible();
    await expect(page.getByText("Active approval assignment")).toBeVisible();

    const offset = days => new Date(Date.parse(initial.today + "T00:00:00Z") + days * 86400000).toISOString().slice(0,10);
    const make = (fields = {}) => ({ id: randomUUID(), employeeId: mira.id, roleId: approver.id,
      validFrom: initial.today, validTo: initial.today, ...fields });
    expect((await post(page, areaUrl, make())).status()).toBe(409);
    expect((await post(page, areaUrl, make({ employeeId: disabled.id }))).status()).toBe(400);
    expect((await post(page, areaUrl, make({ validFrom: "2026-02-30" }))).status()).toBe(400);
    expect((await post(page, "/api/company-settings/assignments/" + west.id + "/" + area.id, make())).status()).toBe(404);
    expect((await post(page, areaUrl, make({ validFrom: offset(-1), validTo: offset(-1) }))).status()).toBe(200);
    expect((await post(page, areaUrl, make({ validFrom: offset(1), validTo: null }))).status()).toBe(200);
    const current = (await roster()).assignments;
    expect(current.map(row => row.status).sort()).toEqual(["active", "expired", "scheduled"]);

    await page.reload();
    await page.getByRole("combobox", { name: "Area", exact: true }).selectOption(area.id);
    await button("Add assignment").click();
    await page.getByRole("combobox", { name: "Employee", exact: true }).selectOption(dev.id);
    await role.selectOption(approver.id);
    await page.getByRole("checkbox", { name: "No expiry" }).check();
    await expect(page.getByLabel("Valid to", { exact: true })).toBeDisabled();
    await button("Save assignment").click();
    await expect(page.getByText("Employee account setup pending")).toBeVisible();
    expect((await roster()).assignments.find(row => row.employeeId === dev.id).validTo).toBeNull();

    const list = page.getByRole("list", { name: "Area roster" });
    await captureReview(page, "employee-area-assignments");
    await list.getByRole("listitem").filter({ hasText: /Mira Shah.*Active/s })
      .getByRole("button", { name: /Revoke Plant Approver/ }).click();
    await page.getByLabel("Reason for revoking").fill("Shift coverage changed");
    await button("Revoke assignment").click();
    await expect(page.getByText("Assignment revoked.")).toBeVisible();
    const last = await roster();
    expect(last.owner.covered).toBe(false);
    expect(last.assignments.find(row => row.status === "revoked").revocationReason).toBe("Shift coverage changed");

    const protectedRole = await page.request.delete(
      origin + "/api/company-settings/roles/" + approver.id + "?revision=" + approver.revision,
      { headers },
    );
    expect(protectedRole.status()).toBe(409);
    expect((await protectedRole.json()).title).toContain("area assignment history");

    await button("Back to areas").click();
    await button("Back to users").click();
    await button("Back to roles and permissions").click();
    await button("Back to organization structure").click();
    await button("Back to hierarchy levels").click();
    await button("Back to company details").click();
  });

  await test.step("Edit an existing area mapping and preserve its employee roster", async () => {
    const button = name => page.getByRole("button", { name, exact: true });
    const nav = page.getByRole("navigation", { name: "Company setup" });
    const areasPath = "/api/company-settings/areas";
    const plantsResponse = await read(page, areasPath);
    await expect(plantsResponse).toBeOK();
    const { plants } = await plantsResponse.json();
    const east = plants.find(plant => plant.name === "East Works");
    const west = plants.find(plant => plant.name === "West Works");
    const path = areasPath + "/" + east.id;
    const before = await (await read(page, path)).json();
    const area = before.areas.find(row => row.name === "Utilities East");
    const unit = name => before.units.find(row => row.name === name);
    const westData = await (await read(page, areasPath + "/" + west.id)).json();
    const roster = "/api/company-settings/assignments/" + east.id + "?areaId=" + area.id;
    const assignments = (await (await read(page, roster)).json()).assignments;
    expect(assignments.length).toBeGreaterThan(0);
    const body = { name: area.name, ownerId: area.ownerId, secondApproverId: area.secondApproverId,
      unitIds: [unit("Utilities").id], revision: area.revision };
    const edit = (patch = {}, plantId = east.id, areaId = area.id) => page.request.put(
      origin + areasPath + "/" + plantId + "/" + areaId, { headers, data: { ...body, ...patch } },
    );
    expect((await edit({}, east.id, east.id)).status()).toBe(400);
    expect((await edit({}, west.id)).status()).toBe(404);
    expect((await edit({ unitIds: [westData.units[0].id] })).status()).toBe(400);
    expect((await edit({ unitIds: [unit("Electrical").id] })).status()).toBe(409);
    expect((await edit({ secondApproverId: area.ownerId })).status()).toBe(400);
    expect((await edit({ name: "Default Area" })).status()).toBe(409);

    await nav.getByRole("button", { name: "Areas", exact: true }).click();
    await page.getByRole("combobox", { name: "Plant", exact: true }).selectOption(east.id);
    await button("Edit area Utilities East").click();
    const utilities = page.getByRole("checkbox", { name: "Utilities", exact: true });
    const assembly = page.getByRole("checkbox", { name: "Assembly", exact: true });
    await expect(utilities).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Electrical", exact: true })).toBeDisabled();
    await expect(button("Save area changes")).toBeDisabled();
    await utilities.uncheck();
    await assembly.check();
    await expect(page.getByRole("list", { name: "Units returning to Default Area" })).toContainText("Utilities");
    await expect(page.getByRole("list", { name: "Units to move" })).toContainText("Assembly");
    await captureReview(page, "edit-area-mapping");
    await button("Save area changes").click();
    await expect(page.getByText(/Utilities East updated.*Returned 1 unit/)).toBeVisible();

    const mapped = await (await read(page, path)).json();
    expect(mapped.areas.find(row => row.id === area.id)).toMatchObject({ name: area.name, revision: area.revision + 1 });
    expect(mapped.units.find(row => row.id === unit("Utilities").id).areaId).toBe(east.id);
    expect(mapped.units.find(row => row.id === unit("Assembly").id).areaId).toBe(area.id);
    expect((await (await read(page, roster)).json()).assignments).toEqual(assignments);
    expect((await edit({ unitIds: [unit("Assembly").id] })).status()).toBe(200);
    expect((await edit({ name: "Stale change" })).status()).toBe(409);
    expect(sql("select count(*) from audit_events where event='permit_area.updated'")).toBe("1");

    await button("Edit area Utilities East").click();
    await expect(assembly).toBeChecked();
    await page.getByLabel("Area name").fill("Unsaved rename");
    const renamed = await edit({ name: "Utilities East updated", unitIds: [], revision: area.revision + 1 });
    expect(renamed.status()).toBe(200);
    await button("Save area changes").click();
    await expect(page.getByText("This area changed elsewhere. Cancel and reopen it to load the latest mapping.")).toBeVisible();
    await expect(button("Save area changes")).toBeDisabled();
    page.once("dialog", dialog => dialog.accept());
    await button("Cancel").click();
    await button("Edit area Utilities East updated").click();
    await expect(assembly).not.toBeChecked();
    await expect(utilities).not.toBeChecked();
    await expect(page.getByLabel("Area name")).toHaveValue("Utilities East updated");
    await button("Cancel").click();
    expect((await edit({ revision: area.revision + 2 })).status()).toBe(200);

    await nav.getByRole("button", { name: "Company details", exact: true }).click();
  });

  await test.step("Save, find and retire a contractor without losing its directory identity", async () => {
    const button = name => page.getByRole("button", { name, exact: true });
    const path = "/api/company-settings/contractors";
    const lookup = async item => (await (await read(page, path + "/lookup?q=" + encodeURIComponent(item))).json()).options;

    await button("Continue to hierarchy levels").click();
    await button("Continue to organization structure").click();
    await button("Continue to roles and permissions").click();
    await button("Continue to users").click();
    await button("Continue to areas").click();
    await button("Continue to employee assignments").click();
    await button("Continue to contractors").click();
    await page.getByLabel("Contractor name").fill("Apex Plant Services");
    await page.getByRole("combobox", { name: /Reference type/ }).selectOption("vendor-code");
    await expect(button("Save contractor")).toBeDisabled();
    await page.getByLabel("Reference number").fill("VEN-041");
    await page.getByLabel("Contact person").fill("Jordan Rao");
    await page.getByLabel("Contact email").fill("jordan@example.test");
    await page.getByLabel("Contact phone").fill("+1 555 0110");
    await button("Save contractor").click();
    await expect(page.getByText("Apex Plant Services saved.")).toBeVisible();

    const [option] = await lookup("ven-041");
    expect(option).toEqual({ id: expect.any(String), name: "Apex Plant Services", referenceType: "vendor-code", referenceNumber: "VEN-041" });
    const { contractors: list } = await (await read(page, path)).json();
    const saved = list.find(record => record.id === option.id);
    expect(saved.contactEmail).toBe("jordan@example.test");
    const put = data => page.request.put(origin + path, { data, headers });
    const duplicate = await put({ ...saved, id: randomUUID(), revision: 0, name: "Duplicate", referenceNumber: " ven-041 " });
    expect(duplicate.status()).toBe(409);
    expect((await put({ ...saved, referenceType: null })).status()).toBe(400);

    await button("Add contractor").click();
    await page.getByLabel("Contractor name").fill("Lift Services");
    await button("Save contractor").click();
    await expect(page.getByText("Lift Services saved.")).toBeVisible();
    expect((await lookup("lift")).length).toBe(1);

    await page.reload();
    const search = page.getByRole("searchbox", { name: "Search contractors" });
    await search.fill("ven-041");
    const directory = page.getByRole("list", { name: "Saved contractors" });
    await expect(directory.getByRole("listitem")).toHaveCount(1);
    await directory.getByRole("button", { name: /Apex Plant Services/ }).click();
    await expect(page.getByLabel("Contact person")).toHaveValue("Jordan Rao");
    await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("inactive");
    await button("Save contractor").click();
    await expect(directory.getByText("Inactive", { exact: true })).toBeVisible();
    expect(await lookup("ven-041")).toEqual([]);
    expect((await put({ ...saved, contactName: "Stale edit" })).status()).toBe(409);
    const response = await (await read(page, path)).json();
    expect(response.contractors.find(record => record.id === option.id)).toMatchObject({ active: false, revision: 2 });
    const visitor = await browser.newContext({ ignoreHTTPSErrors: true });
    try {
      expect((await visitor.request.get(origin + path + "/lookup")).status()).toBe(401);
    } finally {
      await visitor.close();
    }
    await search.clear();
    await expect(page.getByText("Apex Plant Services saved.")).toBeInViewport({ ratio: 0.99 });
    await captureReview(page, "contractors");

    await button("Back to employee assignments").click();
    await button("Back to areas").click();
    await button("Back to users").click();
    await button("Back to roles and permissions").click();
    await button("Back to organization structure").click();
    await button("Back to hierarchy levels").click();
    await button("Back to company details").click();
  });

  await test.step("Navigate directly through all setup steps and protect an unsaved draft", async () => {
    const rail = page.getByRole("navigation", { name: "Company setup" });
    const jump = name => rail.getByRole("button", { name, exact: true }).click();
    const actions = page.locator("footer[aria-label='Step actions']");
    const steps = [
      ["Contractors", "contractors"], ["Roles and permissions", "roles"],
      ["Users", "users"], ["Organization structure", "structure"], ["Hierarchy levels", "levels"],
      ["Areas", "areas"], ["Employee assignments", "assignments"], ["Review and handoff", "review"],
      ["Company details", ""],
    ];
    await page.setViewportSize({ width: 1280, height: 760 });
    for (const [label, hash] of steps) {
      await jump(label);
      await expect(page).toHaveURL(origin + "/onboarding" + (hash ? "#" + hash : ""));
      await expect(rail.locator('[aria-current="step"]')).toHaveAccessibleName(label);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expect(actions).toBeInViewport({ ratio: 0.99 });
      await expect(rail.locator('[aria-current="step"]')).toBeInViewport({ ratio: 0.99 });
      if (hash !== "review") await expect(actions.getByRole("button", { name: /^Continue to/ })).toBeVisible();
      if (hash) await expect(actions.getByRole("button", { name: /^Back to/ })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
    }
    const company = page.getByLabel("Company display name");
    await company.fill("Draft only");
    await expect(actions.getByRole("button", { name: /^Continue to/ })).toBeDisabled();
    page.once("dialog", dialog => dialog.dismiss());
    await jump("Contractors");
    await expect(company).toHaveValue("Draft only");
    page.once("dialog", dialog => dialog.accept());
    await jump("Contractors");
    await expect(page.getByLabel("Contractor name")).toBeVisible();
    await page.setViewportSize({ width: 768, height: 900 });
    await page.getByLabel("Go to setup step").selectOption("company");
    await expect(company).toHaveValue("Utilities North Plant");
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  await test.step("Public offline shell does not cache private API content", async () => {
    await page.reload();
    await expect(page.getByRole("heading", { name: "Company details" })).toBeVisible();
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
      await expect(page.getByRole("button", { name: "Save company details" })).toBeDisabled();
      await page.goto("/onboarding");
      const offlineTitle = page.getByRole("heading", { name: "Plant server unreachable" });
      await expect(offlineTitle).toBeVisible();
      await expect(offlineTitle).toHaveCSS("font-family", /Source Sans 3/);
      await expect(page.locator("body")).toHaveCSS("background-color", "rgb(239, 245, 244)");
      await expect(page.getByRole("link", { name: "Check connection" })).toHaveCSS("background-color", "rgb(0, 99, 91)");
      await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
      await expect(page.getByText("Utilities North Plant")).toHaveCount(0);
    } finally {
      await page.context().setOffline(false);
    }
  });

  await test.step("The local preview recovers after the plant API stops", async () => {
    const companyDetails = page.getByRole("heading", { name: "Company details" });
    await expect(companyDetails).toBeVisible({ timeout: 15000 });
    compose("stop", "api");
    try {
      await page.reload();
      await expect(page.getByRole("heading", { name: "Plant server unreachable" })).toBeVisible();
      await expect(page.getByText("Utilities North Plant")).toHaveCount(0);
    } finally {
      compose("start", "api");
    }
    await expect(companyDetails).toBeVisible({ timeout: 25000 });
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

    await plantClock(false);
    try {
      const state = await (await read(page, "/api/setup")).json();
      expect(state).toMatchObject({ stage: "restricted", license: { status: "clock-untrusted" } });
      expect((await read(page, "/api/company-settings")).status()).toBe(403);
    } finally {
      await plantClock(true);
    }
  });

  await test.step("Incompatible schema and database loss cannot confirm saves", async () => {
    const sessionCount = sql("select count(*) from session");
    sql("alter table companies alter column display_name type varchar(120)");
    try {
      expect((await read(page, "/api/health/ready")).status()).toBe(503);
      process.env.PTW_MFA_REQUIRED = "false";
      compose("up", "-d", "--no-deps", "--force-recreate", "api");
      await expect.poll(async () => (await read(page, "/api/health/live")).status(), { timeout: 20000 }).toBe(200);
      expect((await read(page, "/api/health/ready")).status()).toBe(503);
      expect(sql("select mfa_required from authentication_policy")).toBe("t");
      expect(sql("select count(*) from session")).toBe(sessionCount);
    } finally {
      compose("stop", "api");
      sql("alter table companies alter column display_name type text");
      await configureMfa(page, true);
    }
    expect((await read(page, "/api/company-settings")).status()).toBe(200);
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
      await expect(secondPage.getByRole("heading", { name: "Company details" })).toBeVisible();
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
      await expect(page.getByRole("heading", { name: "Company details" })).toBeVisible();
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

  await test.step("Transfer setup access to the named client administrator under the installation policy", async () => {
    // Reset in-memory sign-in throttling exercised by the preceding step.
    compose("restart", "api");
    await expect.poll(async () => (await read(page, "/api/health/ready")).status(), { timeout: 20000 }).toBe(200);
    const reviewPath = "/api/company-settings/review";
    const offerPath = "/api/company-settings/handoff";
    const acceptPath = "/api/setup/handoff/accept";
    const { users } = await (await read(page, "/api/company-settings/users")).json();
    const client = users.find(user => user.name === "Dev Patel");
    const disabled = users.find(user => user.status === "disabled");
    await page.goto("/onboarding#review");
    await expect(page.getByRole("heading", { name: "Review and handoff" })).toBeVisible();
    await expect(page.getByText("Thaarei Ventures · Super Admin", { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Installation status" }))
      .toContainText("Ready for handoff");
    const review = await (await read(page, reviewPath)).json();
    expect(review.ready).toBe(true);
    expect(review.areas.some(area => area.owner.name && !area.owner.covered)).toBe(true);
    expect((await post(page, offerPath, { recipientId: disabled.id })).status()).toBe(400);
    await captureReview(page, "review-and-handoff");

    await page.getByRole("button", { name: "Review assignments for East Works / Utilities East", exact: true }).click();
    const utilities = review.areas.find(area => area.plant === "East Works" && area.name === "Utilities East");
    await expect(page.getByRole("combobox", { name: "Plant", exact: true })).toHaveValue(utilities.plantId);
    await expect(page.getByRole("combobox", { name: "Area", exact: true })).toHaveValue(utilities.id);
    await page.getByRole("navigation", { name: "Company setup" })
      .getByRole("button", { name: "Review and handoff", exact: true }).click();

    const nominee = page.getByRole("combobox", { name: "Client administrator", exact: true });
    const decision = page.getByRole("alertdialog");
    await nominee.selectOption(client.id);
    await page.getByRole("button", { name: "Prepare handoff", exact: true }).click();
    await expect(decision).toContainText(client.name);
    await decision.getByRole("button", { name: "Go back", exact: true }).click();
    await expect(decision).toBeHidden();
    expect((await (await read(page, reviewPath)).json()).offer).toBeNull();
    await page.getByRole("button", { name: "Prepare handoff", exact: true }).click();
    await decision.getByRole("button", { name: "Confirm handoff", exact: true }).click();
    await expect(page.getByText("Waiting for the client administrator to accept.")).toBeVisible();
    const original = (await (await read(page, reviewPath)).json()).offer;
    expect((await post(page, acceptPath, { id: original.id })).status()).toBe(404);
    expect((await read(page, "/api/company-settings/users")).status()).toBe(200);
    await page.goto("/");
    await expect(page).toHaveURL(/\/onboarding#review$/);
    await expect(page.getByText("Waiting for the client administrator to accept.")).toBeVisible();
    await expect(page.getByText("Account setup needed", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Cancel handoff", exact: true }).click();
    await decision.getByRole("button", { name: "Confirm cancellation", exact: true }).click();
    await expect(nominee).toBeVisible();
    await nominee.selectOption(client.id);
    await page.getByRole("button", { name: "Prepare handoff", exact: true }).click();
    await decision.getByRole("button", { name: "Confirm handoff", exact: true }).click();
    await expect(page.getByText("Waiting for the client administrator to accept.")).toBeVisible();
    const current = (await (await read(page, reviewPath)).json()).offer;
    expect(current.id).not.toBe(original.id);
    await page.getByRole("button", { name: "Create client setup link", exact: true }).click();
    const link = page.getByRole("textbox", { name: "Client setup link", exact: true });
    await expect(link).toHaveValue(/user-activation#/);
    const firstLink = await link.inputValue();
    await page.getByRole("button", { name: "Replace setup link", exact: true }).click();
    await expect(link).not.toHaveValue(firstLink);
    await expect(link).toHaveValue(/user-activation#/);
    const token = new URL(await link.inputValue()).hash.slice(1);
    const clientPassword = "Synthetic client admin passphrase 717";
    const clientContext = await browser.newContext({ baseURL: origin, ignoreHTTPSErrors: true });
    clientContext.setDefaultTimeout(12000);
    try {
      const recipient = await clientContext.newPage();
      expect((await post(recipient, "/api/user-activation", { token: new URL(firstLink).hash.slice(1), password: clientPassword })).status()).toBe(404);
      expect((await post(recipient, "/api/user-activation", { token, password: clientPassword })).status()).toBe(200);
      await recipient.goto("/");
      await signIn(recipient, clientPassword, client.email);
      await expect(recipient.getByRole("heading", { name: "Set up an authenticator" })).toBeVisible();
      expect((await post(recipient, acceptPath, { id: current.id })).status()).toBe(403);

      await configureMfa(page, false);
      await page.goto("/");
      await signIn(page, replacement);
      await expect(page.getByRole("heading", { name: "Review and handoff" })).toBeVisible();
      await expect(page.getByText("Ask the client administrator to sign in and accept the handoff.")).toBeVisible();
      const passwordOnlyReview = await (await read(page, reviewPath)).json();
      expect(passwordOnlyReview.mfaRequired).toBe(false);
      expect(passwordOnlyReview.areas.find(area => area.id === utilities.id).secondApprover.covered).toBe(true);

      await recipient.goto("/");
      await signIn(recipient, clientPassword, client.email);
      await expect(recipient.getByRole("heading", { name: "Accept company handoff" })).toBeVisible();
      expect((await read(recipient, "/api/company-settings/users")).status()).toBe(403);
      expect((await read(recipient, "/api/daily-permits?queue=company-register")).status()).toBe(403);
      expect((await read(recipient, "/api/daily-permits?queue=my-work")).status()).toBe(200);
      expect((await post(recipient, acceptPath, { id: original.id })).status()).toBe(409);
      await recipient.getByRole("button", { name: "Accept handoff", exact: true }).click({ timeout: 8000 });
      await expect(recipient).toHaveURL(/\/workspace$/);
      await expect(recipient.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
      await expect(recipient.getByText("Thaarei Ventures · Super Admin", { exact: true })).toHaveCount(0);
      await expect(recipient.getByText("Commissioning pending", { exact: true })).toBeVisible();
      await expect(recipient.getByRole("heading", { name: "Approval coverage", exact: true })).toBeVisible();
      const adminProfile = recipient.getByRole("button", { name: `Account menu for ${client.name}` });
      await expect(adminProfile.getByText(client.name, { exact: true })).toBeVisible();
      await adminProfile.focus();
      await recipient.keyboard.press("Enter");
      const adminMenu = recipient.getByRole("menu", { name: "Account" });
      await expect(adminMenu.getByText(client.email, { exact: true })).toBeVisible();
      const companySettings = adminMenu.getByRole("menuitem", { name: "Company settings" });
      await expect(companySettings).toBeFocused();
      await recipient.keyboard.press("Enter");
      await expect(recipient).toHaveURL(/\/onboarding$/);
      await expect(recipient.getByRole("heading", { name: "Company details", exact: true })).toBeVisible();
      await recipient.getByRole("link", { name: "Back to dashboard" }).click();
      await expect(recipient).toHaveURL(/\/workspace$/);

      const workspaceNav = recipient.getByRole("navigation", { name: "Permit workspace" });
      await recipient.setViewportSize({ width: 390, height: 820 });
      await expect(workspaceNav).toBeInViewport();
      expect(await recipient.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
      await captureReview(recipient, "client-dashboard-phone");
      await expect(workspaceNav.getByRole("link", { name: "My Work", exact: true })).toHaveCount(0);
      await workspaceNav.getByRole("link", { name: "Register", exact: true }).click();
      const companyRegister = await (await read(recipient, "/api/daily-permits?queue=company-register")).json();
      expect(companyRegister.permits).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: registerExample.pending, status: "area_owner" }),
        expect.objectContaining({ id: registerExample.rejected, status: "rejected" }),
        expect.objectContaining({ id: registerExample.closed, status: "closed", number: registerExample.number }),
      ]));
      expect(companyRegister.activity).toEqual({ pending: 1, issued: 0, closed: 2, rejected: 1 });
      expect((await read(recipient, "/api/daily-permits?queue=my-work")).status()).toBe(403);
      expect((await read(recipient, "/api/permit-queues?queue=my-work")).status()).toBe(403);
      const companyViews = recipient.getByRole("navigation", { name: "Register views" });
      await companyViews.getByRole("button", { name: /^Pending/ }).click();
      await expect(recipient.getByRole("region", { name: "Pending", exact: true })).toContainText("Pending company oversight");
      await companyViews.getByRole("button", { name: /^All submissions/ }).click();
      await expect(recipient.getByRole("button", { name: /Pending company oversight.*Awaiting Area Owner/ })).toBeVisible();
      const registerFilters = recipient.getByRole("button", { name: /^Filters/ });
      const filterSheet = recipient.getByRole("dialog", { name: "Filter Register" });
      await registerFilters.click();
      await filterSheet.getByLabel("Status", { exact: true }).selectOption("rejected");
      await filterSheet.getByRole("button", { name: "Apply filters", exact: true }).click();
      await expect(recipient.getByRole("button", { name: /Pending company oversight/ })).toHaveCount(0);
      await recipient.getByRole("button", { name: /Rejected test permit.*Rejected/ }).click();
      await expect(recipient.getByRole("heading", { name: "Reason for rejection" })).toBeVisible();
      await expect(recipient.getByRole("button", { name: "Go to decision" })).toHaveCount(0);
      expect((await post(recipient, `/api/daily-permits/${registerExample.pending}/1/decision`, {
        operationId: randomUUID(), stage: "area_owner", action: "approve", reason: "", photos: [],
      })).status()).toBe(403);
      const pendingRecord = await (await read(recipient, `/api/daily-permits/${registerExample.pending}/1?scope=company-register`)).json();
      expect(pendingRecord.actions).toEqual([]);
      expect((await post(recipient, `/api/daily-permits/${registerExample.closed}/3/close`, { operationId: randomUUID() })).status()).toBe(403);
      expect(pendingRecord.snapshot.content.workers[0]).toMatchObject({ insurer: "", policy: "" });
      await recipient.getByRole("button", { name: "Register", exact: true }).click();
      await registerFilters.click();
      await expect(filterSheet.getByLabel("Status", { exact: true })).toHaveValue("rejected");
      await filterSheet.getByLabel("Status", { exact: true }).selectOption("pending");
      await filterSheet.getByRole("button", { name: "Apply filters", exact: true }).click();
      await recipient.setViewportSize({ width: 1440, height: 900 });
      await recipient.getByRole("button", { name: /Pending company oversight.*Awaiting Area Owner/ }).click();
      await expect.poll(async () => {
        const [listBox, detailsBox] = await Promise.all([
          recipient.locator(".permit-browse-grid .permit-browse-list").boundingBox(),
          recipient.locator(".permit-browse-grid .dw").boundingBox(),
        ]);
        return listBox && detailsBox ? detailsBox.x >= listBox.x + listBox.width : false;
      }).toBe(true);
      await recipient.getByRole("button", { name: /Pending company oversight.*Awaiting Area Owner/ }).click();
      await expect(recipient.locator(".permit-browse-grid .dw")).toContainText("Pending company oversight");
      await captureReview(recipient, "action-inbox-register-desktop");
      await recipient.reload();
      await expect(recipient.locator(".permit-browse-grid .dw")).toContainText("Pending company oversight");
      await expect(recipient.getByRole("button", { name: "Go to decision" })).toHaveCount(0);
      await recipient.getByRole("button", { name: "Register", exact: true }).click();
      await recipient.setViewportSize({ width: 390, height: 820 });
      await expect(workspaceNav.locator('[aria-current="page"]')).toHaveCount(1);
      await expect(workspaceNav.getByRole("link", { name: "Register", exact: true })).toHaveAttribute("aria-current", "page");
      await workspaceNav.getByRole("link", { name: "Company", exact: true }).click();
      await recipient.getByRole("link", { name: "Permit procedures", exact: true }).click();
      await expect(recipient.getByRole("heading", { name: "Permit procedures", exact: true })).toBeVisible();
      await expect(workspaceNav.getByRole("link", { name: "Company", exact: true })).toHaveAttribute("aria-current", "page");
      await recipient.getByRole("link", { name: "Review area coverage" }).click();
      await expect(recipient.getByText("Handoff complete.")).toBeVisible();
      await recipient.getByRole("link", { name: "Back to dashboard", exact: true }).click();
      await expect(recipient).toHaveURL(/\/workspace$/);
      await recipient.setViewportSize({ width: 320, height: 720 });
      expect(await recipient.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      await recipient.setViewportSize({ width: 1440, height: 900 });
      await captureReview(recipient, "client-dashboard-desktop");
      expect((await read(page, "/api/company-settings")).status()).toBe(retainsProvider ? 200 : 401);
      expect((await read(recipient, "/api/company-settings/users")).status()).toBe(200);
      expect((await post(recipient, "/api/company-settings/users/" + client.id + "/disable", {})).status()).toBe(409);
      expect((await post(recipient, acceptPath, { id: current.id })).status()).toBe(200);
      expect(sql("select count(*) from audit_events where event='company.handoff_accepted'")).toBe("1");
      expect((await operator("assign-provider-setup", {
        email: client.email, operator: "AC-001", reason: "Verify completed handoff is protected",
      })).code).not.toBe(0);
      const providerLogin = await browser.newContext({ baseURL: origin });
      try {
        const providerPage = await providerLogin.newPage();
        expect((await post(providerPage, "/api/auth/sign-in/email", { email, password: replacement })).ok()).toBe(retainsProvider);
        if (retainsProvider) {
          const setup = await (await read(providerPage, "/api/setup")).json();
          expect(setup).toMatchObject({ stage: "company", providerSetup: { clientName: passwordOnlyReview.companyName } });
          expect((await read(providerPage, "/api/company-settings/users")).status()).toBe(200);
        }
      } finally {
        await providerLogin.close();
      }

      compose("restart", "api");
      await expect.poll(async () => (await read(recipient, "/api/health/ready")).status(), { timeout: 20000 }).toBe(200);
      await recipient.goto("/");
      await expect(recipient).toHaveURL(/\/workspace$/);
      await expect(recipient.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
      expect((await read(recipient, reviewPath)).status()).toBe(200);
      expect((await read(page, reviewPath)).status()).toBe(retainsProvider ? 200 : 401);

      if (!retainsProvider) {
        await page.goto("/workspace#register");
        await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
        await expect(page.getByRole("navigation", { name: "Permit workspace" })).toHaveCount(0);
        await expect(page.getByText("Activation", { exact: true })).toHaveCount(0);
        await expect(page.getByText("Company", { exact: true })).toHaveCount(0);
        await page.getByRole("button", { name: "Can't sign in?" }).click();
        await expect(page.getByRole("link", { name: client.email, exact: true })).toHaveAttribute("href", "mailto:" + client.email);
      }
      await adminProfile.click();
      await recipient.getByRole("menuitem", { name: "Sign out", exact: true }).click();
      await expect(recipient.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
      await expect(recipient.getByText("Utilities North Plant", { exact: true })).toHaveCount(0);
    } finally {
      await clientContext.close();
    }
  });

  await test.step("An assigned Area Owner can record a permit decision with MFA off", async () => {
    const context = await browser.newContext({ baseURL: origin });
    try {
      const reviewer = await context.newPage();
      await reviewer.goto("/");
      await signIn(reviewer, registerExample.ownerPassword, registerExample.ownerEmail);
      await expect(reviewer.getByRole("heading", { name: "My Work", exact: true })).toBeVisible();
      const permit = `/api/daily-permits/${registerExample.pending}/1`;
      const reason = "The work request was withdrawn.";
      const response = await post(reviewer, `${permit}/decision`, {
        operationId: randomUUID(), stage: "area_owner", action: "reject", reason, photos: [],
      });
      expect(response.status()).toBe(200);
      expect(await response.json()).toEqual({ status: "rejected" });
      expect((await (await read(reviewer, permit)).json()).decisions).toMatchObject([
        { stage: "area_owner", action: "reject", reason },
      ]);
    } finally {
      await context.close();
    }
  });
});
