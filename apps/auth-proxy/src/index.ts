/**
 * auth.plantmeatree.net
 *
 * Auth0 "self-managed" custom domain: Auth0 does not terminate TLS for the domain, this Worker does.
 * It forwards every request unchanged to Auth0's origin for the domain, proving it is the owner of the
 * custom domain with the `cname-api-key` header, and tells Auth0 who the end user is with `true-client-ip`
 * (the domain's custom_client_ip_header, see tf/auth0-domain.tf).
 *
 * It does nothing else: no caching, no rewriting of bodies or redirects. For troubleshooting a browser join, it can also write
 * each /poppy/* request and response to its log, verbatim (LOG_POPPY_REQUESTS, see `dump`).
 */
export interface Env {
  /** Auth0's origin for the custom domain, eg plantmeatree-cd-xxxx.edge.tenants.au.auth0.com (var) */
  AUTH0_ORIGIN: string;
  /** Proves the proxy owns the domain (secret) */
  CNAME_API_KEY: string;
  /**
   * TESTING ONLY. "true": log every /poppy/* request and Auth0's response in full, credentials included (the agent's access
   * token and Poppy-Session JWT, the one-time join code, the join cookie). Terraform variable log_poppy_requests, which
   * defaults to log_credential_headers.
   */
  LOG_POPPY_REQUESTS?: string;
}

/**
 * Headers that are never forwarded. Some belong to Cloudflare's hop; the last three are ours to set, so a
 * client must not be able to supply them (that would let anyone spoof their IP to attack protection, or
 * try to pass the origin's API key).
 */
const DROP_REQUEST_HEADERS = [
  "host",
  "cf-connecting-ip",
  "cf-ipcountry",
  "cf-ray",
  "cf-visitor",
  "cf-worker",
  "x-real-ip",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "true-client-ip",
  "cname-api-key",
];

/** Build the request to send to Auth0 from the one we received. Pure, so it can be tested without a network. */
export function toOrigin(request: Request, env: Env): Request {
  const url = new URL(request.url);
  const target = new URL(url.pathname + url.search, `https://${env.AUTH0_ORIGIN}`);

  const headers = new Headers(request.headers);
  const clientIp = request.headers.get("cf-connecting-ip");
  for (const name of DROP_REQUEST_HEADERS) headers.delete(name);
  headers.set("cname-api-key", env.CNAME_API_KEY);
  if (clientIp) headers.set("true-client-ip", clientIp);

  // `duplex` is required by Node's Request (used in tests) when streaming a body; workerd ignores it
  return new Request(target, {
    method: request.method,
    headers,
    body: request.body,
    redirect: "manual",
    duplex: "half",
  } as RequestInit);
}

/** Auth0's browser join (Poppy §6) lives under /poppy/{client_id}/browser-session. */
export const dumped = (request: Request, env: Env): boolean =>
  env.LOG_POPPY_REQUESTS === "true" && new URL(request.url).pathname.startsWith("/poppy/");

const DUMP_MAX_CHARS = 64 * 1024;

/**
 * Headers as [name, value] pairs, every Set-Cookie on its own. Pairs, not an object: Workers Logs masks the value of a field
 * whose name looks like a credential, and here the credentials are the point.
 */
export function headerPairs(headers: Headers): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (const [name, value] of headers) if (name !== "set-cookie") pairs.push([name, value]);
  for (const cookie of headers.getSetCookie()) pairs.push(["set-cookie", cookie]);
  return pairs;
}

async function bodyOf(message: Request | Response): Promise<string | null> {
  if (!message.body) return null;
  const text = await message.text();
  return text.length > DUMP_MAX_CHARS ? `${text.slice(0, DUMP_MAX_CHARS)}… (${text.length} chars, cut)` : text;
}

/**
 * One log line for the request as the client sent it (before the proxy adds cname-api-key, which is never logged), and one for
 * Auth0's response, with the same id: the Cloudflare ray of the request.
 */
async function dump(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const id = request.headers.get("cf-ray") ?? crypto.randomUUID();
  const started = Date.now();
  console.log({
    msg: "poppy-dump",
    id,
    direction: "request",
    method: request.method,
    url: request.url,
    headers: headerPairs(request.headers),
    body: await bodyOf(request.clone()),
  });
  let response: Response;
  try {
    response = await fetch(toOrigin(request, env));
  } catch (e) {
    console.log({ msg: "poppy-dump", id, direction: "response", error: e instanceof Error ? e.message : String(e), ms: Date.now() - started });
    throw e;
  }
  const copy = response.clone();
  ctx.waitUntil(
    bodyOf(copy).then((body) =>
      console.log({ msg: "poppy-dump", id, direction: "response", status: response.status, headers: headerPairs(response.headers), body, ms: Date.now() - started }),
    ),
  );
  return response;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (!env.AUTH0_ORIGIN || !env.CNAME_API_KEY) {
      return new Response("auth proxy is not configured", { status: 500 });
    }
    if (dumped(request, env)) return dump(request, env, ctx);
    return fetch(toOrigin(request, env));
  },
} satisfies ExportedHandler<Env>;
