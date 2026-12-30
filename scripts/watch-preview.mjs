// For the local HTTPS preview only. The production PWA keeps its update prompt.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  watch,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";

const preview = resolve(".local/t001-preview");
const dir = resolve(preview, "watch");
const env = resolve(preview, "compose.env");
process.loadEnvFile(env);
if (process.env.COMPOSE_PROJECT_NAME !== "ptw-t001-preview" || !process.env.PTW_ORIGIN) {
  throw new Error("Expected the local ptw-t001-preview environment");
}
mkdirSync(dir, { recursive: true });
function run(command, ...args) {
  const result = spawnSync(command, args, {
    stdio: "inherit",
    env: { ...process.env, PTW_WATCH_PREVIEW: "1" },
  });
  if (result.status !== 0) throw result.error ?? new Error(command + " failed");
}
const compose = (...args) => run("docker", "compose", "--env-file", env, ...args);
function build(web, api) {
  if (web) {
    run(
      "pnpm",
      "--filter",
      "@ptw/web",
      "exec",
      "vp",
      "build",
      "--outDir",
      dir + "/web-next",
      "--emptyOutDir",
    );
    cpSync("scripts/preview-reload.js", dir + "/web-next/preview-reload.js");
  }
  if (api) {
    rmSync(dir + "/api-next", { recursive: true, force: true });
    run("pnpm", "--filter", "@ptw/api", "exec", "tsc", "--outDir", dir + "/api-next");
    if (existsSync(dir + "/api")) renameSync(dir + "/api", dir + "/api-old");
    renameSync(dir + "/api-next", dir + "/api");
    if (!process.argv.includes("--prepare")) {
      try {
        compose("restart", "--no-deps", "api");
        run(
          "curl",
          "--retry",
          "20",
          "--retry-delay",
          "1",
          "--retry-all-errors",
          "--fail",
          "--silent",
          "--show-error",
          "--cacert",
          preview + "/fixture/tls/ca.crt",
          process.env.PTW_ORIGIN + "/api/health/ready",
        );
      } catch (error) {
        renameSync(dir + "/api", dir + "/api-failed-" + Date.now());
        renameSync(dir + "/api-old", dir + "/api");
        compose("restart", "--no-deps", "api");
        throw error;
      }
    }
    rmSync(dir + "/api-old", { recursive: true, force: true });
  }
  const revision = String(Date.now());
  const webRoot = dir + (web ? "/web-next" : "/web");
  const html = readFileSync(webRoot + "/index.html", "utf8")
    .replace(/<script src="\/preview-reload.js\?\d+"><\/script>/, "")
    .replace("</head>", '<script src="/preview-reload.js?' + revision + '"></script></head>');
  writeFileSync(webRoot + "/index.tmp", html);
  renameSync(webRoot + "/index.tmp", webRoot + "/index.html");
  writeFileSync(webRoot + "/revision.tmp", revision);
  renameSync(webRoot + "/revision.tmp", webRoot + "/preview-revision.txt");
  if (web) {
    if (existsSync(dir + "/web")) renameSync(dir + "/web", dir + "/web-old");
    renameSync(dir + "/web-next", dir + "/web");
    rmSync(dir + "/web-old", { recursive: true, force: true });
  }
  console.log(new Date().toISOString(), "Published", { web, api, revision });
}
if (process.argv.includes("--prepare")) {
  build(true, true);
} else {
  let web = false,
    api = false,
    timer;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const restart = api;
      const rebuild = web;
      web = api = false;
      try {
        build(rebuild, restart);
      } catch (error) {
        console.error(error.message, "Save again to retry.");
      }
    }, 300);
  }
  for (const path of [
    "apps/web",
    "apps/web/src",
    "apps/web/public",
    "packages/api-client/src",
    "apps/api/src",
  ]) {
    watch(path, { recursive: path !== "apps/web" }, (_, file) => {
      if (
        !file ||
        (path === "apps/web" && !/^(index\.html$|offline\.html$|vite\.config\.ts$)/.test(file))
      )
        return;
      if (path === "apps/api/src") api = true;
      else web = true;
      schedule();
    });
  }
  console.log("Watching local preview source files");
}
