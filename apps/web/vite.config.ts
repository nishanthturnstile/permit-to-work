import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import type { LoggerEvent } from "babel-plugin-react-compiler";
import { defineConfig, lazyPlugins } from "vite-plus";
import { VitePWA } from "vite-plugin-pwa";

// Browser chrome and the manifest read the same opaque colors as the two documents.
const foundry = readFileSync(new URL("./src/foundry.css", import.meta.url), "utf8");
function themeColor(token: "card" | "background") {
  const color = foundry.match(new RegExp("^\\s*--" + token + ":\\s*(#[0-9a-f]{6});", "im"))?.[1];
  if (!color) throw new Error("Foundry token --" + token + " must be a six-digit hex color");
  return color;
}

export default defineConfig({
  build: {
    manifest: true,
    rolldownOptions: {
      input: ["index.html", "offline.html"].map((name) =>
        fileURLToPath(new URL(name, import.meta.url)),
      ),
    },
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  plugins: lazyPlugins(() => [
    react(),
    babel({
      presets: [
        reactCompilerPreset({
          logger:
            process.env.PTW_REACT_COMPILER_REPORT === "1"
              ? {
                  logEvent(filename: string | null, event: LoggerEvent) {
                    if (event.kind !== "Timing") console.info("React Compiler", filename, event);
                  },
                }
              : undefined,
        }),
      ],
    }),
    tailwindcss(),
    {
      name: "ptw-foundry-theme-color",
      transformIndexHtml: () => [
        {
          tag: "meta",
          attrs: { name: "theme-color", content: themeColor("card") },
          injectTo: "head",
        },
      ],
    },
    VitePWA({
      disable: process.env.PTW_WATCH_PREVIEW === "1",
      registerType: "prompt",
      manifest: {
        name: "Permit to Work",
        short_name: "Permit to Work",
        start_url: "/",
        display: "standalone",
        theme_color: themeColor("card"),
        background_color: themeColor("background"),
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
        ],
      },
      workbox: {
        importScripts: ["/permit-push.js"],
        // Never precache the navigation response. Online navigations visit the server.
        globPatterns: [
          "offline.html",
          "assets/offline-*.{js,css}",
          "assets/modulepreload-polyfill-*.js",
          "assets/source-sans-3-latin-wght-normal-*.woff2",
          "icon-*.png",
        ],
        navigateFallback: null,
        inlineWorkboxRuntime: true,
        runtimeCaching: [
          {
            urlPattern: ({ request, sameOrigin, url }) =>
              sameOrigin &&
              request.mode === "navigate" &&
              ["/", "/onboarding", "/workspace", "/user-activation"].includes(url.pathname),
            handler: "NetworkOnly",
            options: {
              precacheFallback: { fallbackURL: "/offline.html" },
              plugins: [
                {
                  fetchDidSucceed: async ({ response }) => {
                    if ([502, 503, 504].includes(response.status))
                      throw new Error("Plant navigation unavailable");
                    return response;
                  },
                },
              ],
            },
          },
        ],
      },
    }),
  ]),
  lint: {
    plugins: ["react"],
    options: { typeAware: true, typeCheck: true },
    rules: {
      "react/no-array-index-key": "error",
      "react/rules-of-hooks": "error",
      "react/incompatible-library": "error",
      "react/preserve-manual-memoization": "error",
    },
  },
});
