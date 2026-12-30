import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, lazyPlugins } from "vite-plus";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  plugins: lazyPlugins(() => [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "prompt",
      manifest: {
        name: "Permit to Work",
        short_name: "Permit to Work",
        start_url: "/",
        display: "standalone",
        theme_color: "#142538",
        background_color: "#f4f6f8",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
        ],
      },
      workbox: {
        // Never precache the navigation response. Online navigations visit the server.
        globPatterns: [
          "assets/**/*.{js,css,woff,woff2}",
          "offline.html",
          "offline.css",
          "icon-*.png",
        ],
        navigateFallback: null,
        inlineWorkboxRuntime: true,
        runtimeCaching: [
          {
            urlPattern: ({ request, sameOrigin, url }) =>
              sameOrigin && request.mode === "navigate" && url.pathname === "/",
            handler: "NetworkOnly",
            options: { precacheFallback: { fallbackURL: "/offline.html" } },
          },
        ],
      },
    }),
  ]),
  lint: { options: { typeAware: true, typeCheck: true } },
});
