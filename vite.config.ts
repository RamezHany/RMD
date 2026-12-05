import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const host = process.env.TAURI_DEV_HOST;
// One UI version source: the Tauri bundle config (Cargo.toml mirrors it for Rust).
const tauriConfig = JSON.parse(
  readFileSync(fileURLToPath(new URL("./src-tauri/tauri.conf.json", import.meta.url)), "utf8")
) as { version: string };

export default defineConfig({
  plugins: [react()],
  define: { __RMD_VERSION__: JSON.stringify(tauriConfig.version) },
  clearScreen: false,
  test: {
    // The node:test script in scripts/ is not a Vitest suite.
    include: ["src/**/*.test.ts"],
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
