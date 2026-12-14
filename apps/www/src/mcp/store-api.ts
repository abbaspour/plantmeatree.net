import { SCOPES } from "@plantmeatree/shared";
import type { Auth } from "../app-context.js";
import { GUEST_TOKEN_HEADER } from "../auth.js";
import { auth0TokenService, type TokenService } from "../auth0-tokens.js";
import type { Deps } from "../deps.js";
import type { Env } from "../env.js";
import { type Dispatch, internalRequest } from "../internal-call.js";
import { storeTokenOnBehalfOf } from "./obo.js";

/** The MCP request's validated bearer token. */
export interface McpCaller {
  auth: Auth;
  raw: string;
  /** the token names the Store API already (a Poppy agent's): it goes on as it is, with no exchange */
  forStore: boolean;
  exp: number | null;
}

export type StoreReply<T> =
  | { ok: true; status: number; body: T }
  | { ok: false; status: number; error: string; description: string };

/** The Store API's answer, and the cart_token a guest should use from now on (null for a signed-in person). */
export interface StoreResult<T> {
  reply: StoreReply<T>;
  cartToken: string | null;
}

/**
 * The MCP server's way into the Store API, which holds every rule: tools only choose the request and word the answer. Who a call
 * is made as:
 *  - a signed-in person: their MCP token exchanged on their behalf for a Store API token (cached), or their Store API token as it
 *    is. A guest cart_token they bring along goes in `Guest-Token`, so the Store API moves that cart and history into the account;
 *  - a guest (no MCP token) with a cart_token: that token, which is an Auth0 anonymous-session token for the Store API. One that
 *    has expired is dropped, as if there were none;
 *  - a guest starting a cart: a new anonymous session, whose token is handed back as the cart_token;
 *  - anyone else: no token, which the Store API answers as it would any signed-out caller.
 */
export class StoreApi {
  private accountToken: Promise<string> | null = null;
  private readonly tokens: TokenService;

  constructor(
    private readonly env: Env,
    deps: Deps,
    private readonly dispatch: Dispatch,
    private readonly caller: McpCaller | null,
    private readonly req: { requestId: string; userAgent: string | null; ip: string | null },
  ) {
    this.tokens = deps.tokens ?? auth0TokenService(env, deps.fetch ?? fetch);
  }

  /** A real signed-in person (not an Auth0 guest token). */
  get signedIn(): boolean {
    return Boolean(this.caller && !this.caller.auth.anonymous);
  }

  /**
   * Calls `/api{path}`. `cartToken` is the guest's, from the tool's arguments; `startGuest` starts an anonymous session for a guest
   * who has none (adding to a cart is the only thing that does). `cart` marks a route only a person or a guest can use: with
   * neither, it isn't called, and the answer is the 401 the Store API would give.
   */
  async call<T>(method: string, path: string, opts: { json?: unknown; cartToken?: string; startGuest?: boolean; cart?: boolean } = {}): Promise<StoreResult<T>> {
    const cartToken = opts.cartToken || undefined;
    if (this.caller) {
      const headers: Record<string, string> = {};
      if (cartToken && this.signedIn) headers[GUEST_TOKEN_HEADER] = cartToken;
      return { reply: await this.send<T>(method, path, await this.personToken(), opts.json, headers), cartToken: null };
    }
    if (cartToken) {
      const reply = await this.send<T>(method, path, cartToken, opts.json);
      if (!(reply.status === 401 && !reply.ok && reply.error === "invalid_token")) return { reply, cartToken };
    }
    if (opts.startGuest) {
      const fresh = (await this.tokens.anonymousSession(SCOPES.cartWrite)).accessToken;
      return { reply: await this.send<T>(method, path, fresh, opts.json), cartToken: fresh };
    }
    if (opts.cart) return { reply: { ok: false, status: 401, error: "sign_in_required", description: "there is no cart without a guest token" }, cartToken: null };
    return { reply: await this.send<T>(method, path, null, opts.json), cartToken: null };
  }

  /** The Store API token for this request's person, worked out once per request. */
  private personToken(): Promise<string> {
    const c = this.caller!;
    if (c.forStore) return Promise.resolve(c.raw);
    if (!this.accountToken) {
      this.accountToken = storeTokenOnBehalfOf(this.tokens, { raw: c.raw, scopes: c.auth.scopes, exp: c.exp });
      // a failed exchange isn't kept: the next tool call in this request tries again
      this.accountToken.catch(() => {
        this.accountToken = null;
      });
    }
    return this.accountToken;
  }

  private async send<T>(method: string, path: string, token: string | null, json: unknown, extra: Record<string, string> = {}): Promise<StoreReply<T>> {
    const headers = new Headers({ accept: "application/json", "x-request-id": this.req.requestId, ...extra });
    if (token) headers.set("authorization", `Bearer ${token}`);
    // the history keeps these as it does for a direct call
    if (this.req.userAgent) headers.set("user-agent", this.req.userAgent);
    if (this.req.ip) headers.set("cf-connecting-ip", this.req.ip);
    let body: string | undefined;
    if (json !== undefined) {
      body = JSON.stringify(json);
      headers.set("content-type", "application/json");
    }
    const res = await this.dispatch(internalRequest(`${this.env.ORIGIN}/api${path}`, { method, headers, body }, { via: "mcp", clientName: this.req.userAgent }));
    const parsed = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.ok) return { ok: true, status: res.status, body: parsed as T };
    return {
      ok: false,
      status: res.status,
      error: typeof parsed?.error === "string" ? parsed.error : "server_error",
      description: typeof parsed?.error_description === "string" ? parsed.error_description : "",
    };
  }
}
