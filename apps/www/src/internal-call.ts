/**
 * The MCP server calls the Store API in-process: it builds an ordinary HTTP request (with a bearer token) and hands it to this
 * Worker's own app, so the Store API's middleware (tokens, scopes, account sync, history) runs exactly as for any other caller.
 * A Worker can't fetch its own custom domain, and needn't: this is the same app without the network hop.
 *
 * What the Store API can't read from the token, the channel the request came through, travels beside the request rather than in
 * a header, so nobody outside can claim it: only a `Request` object made here is in the map.
 */
export type Dispatch = (req: Request) => Promise<Response>;

export interface InternalCall {
  via: "mcp";
  /** the MCP client's User-Agent ("openai-mcp", "Claude-User"): the best hint of which assistant a guest is using */
  clientName: string | null;
}

const calls = new WeakMap<Request, InternalCall>();

export function internalRequest(url: string, init: RequestInit, call: InternalCall): Request {
  const req = new Request(url, init);
  calls.set(req, call);
  return req;
}

/** Set only for a request the MCP server made; null for everything from outside. */
export const internalCallOf = (req: Request): InternalCall | null => calls.get(req) ?? null;
