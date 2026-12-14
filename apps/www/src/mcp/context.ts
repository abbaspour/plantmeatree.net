import type { Auth } from "../app-context.js";
import type { Deps } from "../deps.js";
import type { Env } from "../env.js";
import type { StoreApi } from "./store-api.js";

/**
 * Everything a tool needs to know about the request it is serving. One per HTTP request. Tools hold no rules of their own: they
 * call the Store API through `store`, as this request's person, and word the answer for the assistant.
 */
export class McpContext {
  constructor(
    readonly env: Env,
    readonly deps: Deps,
    /** the validated MCP access token, or null for someone browsing without signing in */
    readonly auth: Auth | null,
    readonly store: StoreApi,
    private readonly req: {
      requestId: string;
      /** the HTTP request, for the echo tool. Only its method, URL and headers are read: the MCP server reads the body */
      request?: Request;
    },
  ) {}

  get requestId(): string {
    return this.req.requestId;
  }

  /** The HTTP request without its body (the MCP server has read it), for the echo tool. */
  requestHeadersOnly(): Request {
    const r = this.req.request;
    return r ? new Request(r.url, { method: r.method, headers: r.headers }) : new Request(`${this.env.ORIGIN}/mcp`, { method: "POST" });
  }
}
