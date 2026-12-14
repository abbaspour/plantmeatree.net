import type { Env as AppEnv } from "./env.js";

declare global {
  namespace Cloudflare {
    interface Env extends AppEnv {}
  }
}

export {};
