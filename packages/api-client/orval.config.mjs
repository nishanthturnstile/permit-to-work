import { defineConfig } from "orval";

export default defineConfig({
  ptw: {
    input: process.env.PTW_API_SPEC ?? "./openapi.json",
    output: {
      client: "fetch",
      target: process.env.PTW_API_CLIENT ?? "./src/generated/client.ts",
      override: { fetch: { includeHttpResponseReturnType: true } },
    },
  },
});
