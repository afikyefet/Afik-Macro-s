import { defineConfig } from "vitest/config";
import path from "path";

// Separate from vite.config.ts so tests don't load the web-extension build plugin.
export default defineConfig({
  root: path.resolve(__dirname, ".."),
  resolve: {
    alias: { "~": path.resolve(__dirname, "../src") },
  },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
  },
});
