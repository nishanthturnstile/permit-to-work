import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:5173";

export default defineConfig({
  testDir: ".",
  outputDir: "../../test-results/design-system",
  reporter: "line",
  webServer: {
    reuseExistingServer: true,
    command: "pnpm --filter @ptw/web dev --host 127.0.0.1 --port 5173 --strictPort",
    cwd: "../..",
    url: baseURL + "/design-system",
  },
  use: { baseURL, reducedMotion: "reduce" },
});
