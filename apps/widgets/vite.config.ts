import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// The pages are built by scripts/build.mjs (one single-file page per widget). This file is for the tests.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/testing/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
  },
});
