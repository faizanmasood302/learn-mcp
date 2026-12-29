import { defineConfig } from "cf/config";
// The Worker's entry point. Importing it (instead of writing its path) lets
// `cf workers types` give the tests the right types. cf doesn't run it here.
import * as entrypoint from "./src/index" with { type: "cf-worker" };

// Cloudflare config for the step 02 Worker.
// The Worker name ends in the step number, so each step deploys beside the earlier ones.
export default defineConfig({
  worker: {
    name: "learn-mcp-step-02",
    entrypoint,
    // Today's date in UTC when this step was created. No nodejs_compat flag:
    // Node.js compatibility is on by default for dates from 2026-08-04.
    compatibilityDate: "2026-12-29",
    observability: { enabled: true },
  },
});
