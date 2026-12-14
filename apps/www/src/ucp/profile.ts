import { ECHO_CAPABILITY, echoEnabled } from "../echo.js";
import type { Env } from "../env.js";
import { sha256Hex } from "../tokens.js";
import { businessKey } from "./keys.js";
import type { PlatformProfile } from "./platform.js";
import { UcpError } from "./errors.js";

export const UCP_VERSION = "2026-08-25";
const SPEC = "https://ucp.dev/2026-08-25";

export const CAPABILITY = {
  checkout: "dev.ucp.shopping.checkout",
  order: "dev.ucp.shopping.order",
  identityLinking: "dev.ucp.common.identity_linking",
} as const;

export const UCP_SCOPES = {
  checkoutManage: "dev.ucp.shopping.checkout:manage",
  orderRead: "dev.ucp.shopping.order:read",
} as const;

/**
 * Our payment handler. UCP requires a handler's schema to be hosted on the host its name starts with (reversed), and the
 * apex `plantmeatree.net` only redirects to `www`, so the name carries the `www` label: `net.plantmeatree.www.…`.
 */
export const HANDLER_NAME = "net.plantmeatree.www.stripe_test";
export const HANDLER_ID = "stripe_test";

const CAPABILITIES = [
  { name: CAPABILITY.checkout, spec: `${SPEC}/specification/shopping/checkout`, schema: `${SPEC}/schemas/shopping/checkout.json` },
  { name: CAPABILITY.order, spec: `${SPEC}/specification/shopping/order`, schema: `${SPEC}/schemas/shopping/order.json` },
] as const;

export function paymentHandlers(env: Env, full: boolean) {
  const entry = { id: HANDLER_ID, version: UCP_VERSION, available_instruments: [{ type: "card" }] };
  return {
    [HANDLER_NAME]: [
      full
        ? { ...entry, spec: `${env.ORIGIN}/ucp/handlers/stripe_test`, schema: `${env.ORIGIN}/ucp/handlers/stripe_test/schema.json`, config: { environment: "sandbox" } }
        : entry,
    ],
  };
}

/** The business profile, served at `/.well-known/ucp`. */
export async function buildProfile(env: Env) {
  const key = await businessKey(env);
  return {
    ucp: {
      version: UCP_VERSION,
      services: {
        "dev.ucp.shopping": [
          {
            version: UCP_VERSION,
            spec: `${SPEC}/specification/overview/`,
            transport: "rest",
            endpoint: `${env.ORIGIN}/ucp`,
            schema: `${SPEC}/services/shopping/rest.openapi.json`,
          },
        ],
      },
      capabilities: {
        ...Object.fromEntries(CAPABILITIES.map((c) => [c.name, [{ version: UCP_VERSION, spec: c.spec, schema: c.schema }]])),
        [CAPABILITY.identityLinking]: [
          {
            version: UCP_VERSION,
            spec: `${SPEC}/specification/common/identity-linking/`,
            schema: `${SPEC}/schemas/common/identity_linking.json`,
            // Only reading an order needs an account. Checkout works for guests.
            config: { scopes: { [UCP_SCOPES.orderRead]: {} } },
          },
        ],
        // Troubleshooting, while ECHO_ENABLED: GET /ucp/echo (src/echo.ts). Its schema is on www, the host its name starts with
        ...(echoEnabled(env)
          ? { [ECHO_CAPABILITY]: [{ version: "2026-12-07", spec: `${env.ORIGIN}/ucp/capabilities/echo`, schema: `${env.ORIGIN}/ucp/capabilities/echo/schema.json` }] }
          : {}),
      },
      payment_handlers: paymentHandlers(env, true),
    },
    keys: key ? [key.publicJwk] : [],
  };
}

export async function profileResponse(env: Env): Promise<Response> {
  const body = JSON.stringify(await buildProfile(env));
  const etag = `"${(await sha256Hex(body)).slice(0, 32)}"`;
  // No redirects, and cacheable for at least a minute: UCP requires both of a published profile.
  return new Response(body, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300", etag } });
}

/** What the two sides agreed to use for this request. */
export interface Negotiated {
  platform: PlatformProfile;
  /** the capabilities both declared at our version */
  capabilities: Set<string>;
}

/**
 * Version and capability negotiation. The platform must be on our version (we publish no older ones), and a capability is
 * in play only if both sides declare it at that version. Whether *this operation's* capability is among them is checked by
 * the caller, which answers `capabilities_incompatible` if not.
 */
export function negotiate(platform: PlatformProfile): Negotiated {
  if (platform.version !== UCP_VERSION) {
    throw new UcpError(422, "version_unsupported", `Protocol version ${platform.version} is not supported. This business supports version ${UCP_VERSION}.`);
  }
  const capabilities = new Set<string>();
  for (const c of [...CAPABILITIES.map((x) => x.name), CAPABILITY.identityLinking]) {
    if (platform.capabilities[c]?.some((v) => v.version === UCP_VERSION)) capabilities.add(c);
  }
  return { platform, capabilities };
}

/** The `ucp` member every response carries: the version, and the capabilities relevant to this response. */
export function envelope(env: Env, n: Negotiated, names: string[], opts: { error?: boolean; handlers?: boolean } = {}) {
  return {
    version: UCP_VERSION,
    ...(opts.error ? { status: "error" } : {}),
    capabilities: Object.fromEntries(names.filter((x) => n.capabilities.has(x)).map((x) => [x, [{ version: UCP_VERSION }]])),
    ...(opts.handlers ? { payment_handlers: paymentHandlers(env, false) } : {}),
  };
}
