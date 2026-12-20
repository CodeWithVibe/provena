import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The assistant and the platform are code-split into separate bundles.
// Heavy libraries are pre-bundled at start so the dev server never reloads the page mid-session.
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const api = `http://127.0.0.1:${env.PROVENA_API_PORT || "18080"}`;
export default defineConfig({
  plugins: [react()],
  optimizeDeps: { include: ["pdfjs-dist", "3d-force-graph"] },
  server: { proxy: { "/api": { target: api, timeout: 180000, proxyTimeout: 180000 } } },
});
