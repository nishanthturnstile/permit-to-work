import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const dist = new URL("../apps/web/dist/", import.meta.url);
const read = (path) => readFileSync(new URL(path, dist));
const manifest = JSON.parse(read(".vite/manifest.json"));

function startupAssets(screen) {
  const files = new Set();
  const modules = new Set();
  function include(key) {
    if (modules.has(key)) return;
    modules.add(key);
    const entry = manifest[key];
    assert(entry, `Missing production manifest entry ${key}`);
    files.add(entry.file);
    entry.css?.forEach((file) => files.add(file));
    entry.imports?.forEach(include);
  }
  include("index.html");
  include(screen);
  return { files, modules };
}

const deferred = [
  "src/company-onboarding.tsx",
  "src/company-handoff.tsx",
  "src/employee-workspace.tsx",
  "src/permit-workspace.tsx",
  "src/daily-permit-editor.tsx",
  "src/daily-permit-detail.tsx",
  "src/vehicle-entry.tsx",
  "src/permit-pdf.ts",
];

for (const screen of ["src/setup.tsx", "src/user-activation.tsx"]) {
  const { files, modules } = startupAssets(screen);
  const gzipKiB = (extension) => [...files]
    .filter((file) => file.endsWith(extension))
    .reduce((sum, file) => sum + gzipSync(read(file)).length, 0) / 1024;
  const js = gzipKiB(".js");
  const css = gzipKiB(".css");
  assert(js <= 220, `${screen} needs ${js.toFixed(1)} KiB of JavaScript. Budget is 220 KiB gzip.`);
  assert(css <= 30, `${screen} needs ${css.toFixed(1)} KiB of CSS. Budget is 30 KiB gzip.`);
  for (const feature of deferred) {
    assert(manifest[feature]?.isDynamicEntry, `${feature} must have its own lazy entry`);
    assert(!modules.has(feature), `${screen} loads ${feature} on startup`);
  }
  console.log(`${screen} requires ${js.toFixed(1)} KiB JS and ${css.toFixed(1)} KiB CSS (gzip).`);
}

if (process.env.PTW_WATCH_PREVIEW !== "1") {
  const worker = read("sw.js").toString();
  assert(worker.includes("offline.html"), "The service worker must include the public outage screen");
  for (const feature of deferred) {
    assert(!worker.includes(manifest[feature].file), `The service worker precaches ${feature}`);
  }
}
