import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// `make -C apps dev` runs the Worker on :8787. Vite serves the site on :5173 and forwards the API to it,
// so the browser sees one origin, exactly as in production.
const worker = "http://localhost:8787";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { "/api": worker, "/images": worker },
  },
  build: { sourcemap: true },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/testing/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
    // a placeholder tenant, so code that builds Auth0 URLs works in tests
    env: { VITE_AUTH0_DOMAIN: "auth.example.test", VITE_AUTH0_CLIENT_ID: "client-test", VITE_API_AUDIENCE: "https://api.example.test" },
  },
});
