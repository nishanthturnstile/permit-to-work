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
    await expect(page.getByLabel("Email")).toBeFocused();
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
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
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
    await page.getByRole("checkbox", { name: "Close permit" }).check();
    await button("Save role").click();
    await expect(page.getByText("Plant Approver saved.")).toBeVisible();
    await captureReview(page, "roles-and-permissions");

    const path = "/api/company-settings/roles";
    const { roles } = await (await read(page, path)).json();
    const approver = roles.find(role => role.name === "Plant Approver");
    expect(approver.permissions).toEqual(["permit.view", "permit.approve", "permit.reject", "permit.close"]);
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
    const selectEmployee = () => directory.getByRole("button", { name: /Alex Morgan/ }).click();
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
      await expect(member.getByRole("heading", { name: "Account ready" })).toBeVisible();
      expect((await read(member, path)).status()).toBe(403);
      expect((await put(profile, member)).status()).toBe(403);

      await page.reload();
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
      await expect(member.getByRole("heading", { name: "Account ready" })).toBeVisible();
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
    const plants = (await (await read(page, areasPath)).json()).plants;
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

  await test.step("Transfer setup access only after the named client administrator accepts with MFA", async () => {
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
    try {
      const recipient = await clientContext.newPage();
      expect((await post(recipient, "/api/user-activation", { token: new URL(firstLink).hash.slice(1), password: clientPassword })).status()).toBe(404);
      expect((await post(recipient, "/api/user-activation", { token, password: clientPassword })).status()).toBe(200);
      await recipient.goto("/");
      await signIn(recipient, clientPassword, client.email);
      await expect(recipient.getByRole("heading", { name: "Set up an authenticator" })).toBeVisible();
      expect((await post(recipient, acceptPath, { id: current.id })).status()).toBe(403);
      await enroll(recipient, clientPassword);
      await expect(recipient.getByRole("heading", { name: "Accept company handoff" })).toBeVisible();
      expect((await read(recipient, "/api/company-settings/users")).status()).toBe(403);
      expect((await post(recipient, acceptPath, { id: original.id })).status()).toBe(409);
      await recipient.getByRole("button", { name: "Accept handoff", exact: true }).click({ timeout: 8000 });
      await expect(recipient).toHaveURL(/\/workspace$/);
      await expect(recipient.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
      await expect(recipient.getByText("Thaarei Ventures · Super Admin", { exact: true })).toHaveCount(0);
      await expect(recipient.getByText("Commissioning pending", { exact: true })).toBeVisible();
      await expect(recipient.getByRole("heading", { name: "Approval coverage", exact: true })).toBeVisible();

      const workspaceNav = recipient.getByRole("navigation", { name: "Permit workspace" });
      await recipient.setViewportSize({ width: 390, height: 820 });
      await expect(workspaceNav).toBeInViewport();
      expect(await recipient.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
      await captureReview(recipient, "client-dashboard-phone");
      await expect(workspaceNav.getByRole("link", { name: "My Work", exact: true })).toHaveCount(0);
      await workspaceNav.getByRole("link", { name: "Register", exact: true }).click();
      await expect(recipient.getByRole("heading", { name: "Permit register", exact: true })).toBeVisible();
      await expect(recipient.getByText(/read-only register/)).toBeVisible();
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
      expect((await read(page, "/api/company-settings")).status()).toBe(401);
      expect((await read(recipient, "/api/company-settings/users")).status()).toBe(200);
      expect((await post(recipient, "/api/company-settings/users/" + client.id + "/disable", {})).status()).toBe(409);
      expect((await post(recipient, acceptPath, { id: current.id })).status()).toBe(200);
      expect(sql("select count(*) from audit_events where event='company.handoff_accepted'")).toBe("1");
      expect((await operator("assign-provider-setup", {
        email: client.email, operator: "AC-001", reason: "Verify completed handoff is protected",
      })).code).not.toBe(0);
      expect((await post(page, "/api/auth/sign-in/email", { email, password: replacement })).ok()).toBe(false);

      compose("restart", "api");
      await expect.poll(async () => (await read(recipient, "/api/health/ready")).status(), { timeout: 20000 }).toBe(200);
      await recipient.goto("/");
      await expect(recipient).toHaveURL(/\/workspace$/);
      await expect(recipient.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
      expect((await read(recipient, reviewPath)).status()).toBe(200);
      expect((await read(page, reviewPath)).status()).toBe(401);

      await page.goto("/workspace#register");
      await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Permit workspace" })).toHaveCount(0);
      await recipient.getByRole("button", { name: "Sign out", exact: true }).click();
      await expect(recipient.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
      await expect(recipient.getByText("Utilities North Plant", { exact: true })).toHaveCount(0);
    } finally {
      await clientContext.close();
    }
  });

});
