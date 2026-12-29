import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// cf uses this to build the Worker and run it locally. The plugin reads cloudflare.config.ts.
export default defineConfig({
  plugins: [cloudflare()],
});
