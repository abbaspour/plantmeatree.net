import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router";
import { vi } from "vitest";
import { type ActingAgent, type Session, SessionContext } from "../auth/session.js";
import { CartUiProvider } from "../components/CartDrawer.js";
import { setUserTokenProvider } from "../lib/api.js";
import { isApiError } from "../lib/api.js";

export const guestSession = (over: Partial<Session> = {}): Session => ({
  status: "guest",
  user: null,
  agent: null,
  login: vi.fn(async () => {}),
  logout: vi.fn(),
  ...over,
});

/** An AI agent driving the browser after a join: Muse, as a guest, with the guest's scope, unless told otherwise. */
export const actingAgent = (over: Partial<ActingAgent> = {}): ActingAgent => ({
  id: "https://muse.example/agent.json",
  name: "Muse",
  state: "guest",
  scopes: ["cart:write"],
  ended: false,
  ...over,
});

export const userSession = (over: Partial<Session> = {}): Session =>
  guestSession({ status: "user", user: { sub: "auth0|alice", name: "Alice Example", email: "alice@example.com", picture: null }, ...over });

/** Renders a page the way the app does: router, query cache, cart drawer and a session, with no Auth0 involved. */
export function renderPage(ui: ReactElement, opts: { route?: string; session?: Session; token?: string | null } = {}) {
  const session = opts.session ?? guestSession();
  // the login's token (an account's, or an agent's browser after a join), or null for someone signed out
  setUserTokenProvider(async () => (session.status === "user" || session.agent ? (opts.token ?? "user-token") : null));
  const client = new QueryClient({
    defaultOptions: { queries: { retry: (n, e) => !(isApiError(e) && e.status < 500) && n < 1, retryDelay: 1 }, mutations: { retry: false } },
  });
  const view = render(
    <MemoryRouter initialEntries={[opts.route ?? "/"]}>
      <QueryClientProvider client={client}>
        <SessionContext.Provider value={session}>
          <CartUiProvider>{ui}</CartUiProvider>
        </SessionContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { ...view, session, client };
}

export interface RecordedCall {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  headers: Headers;
}

type Handler = (call: RecordedCall) => unknown;

/**
 * Stands in for the network. Keys are "METHOD /path". A handler returns a body (sent as 200 JSON), a Response, or
 * throws to fail. Anything not listed fails the test, so a page can't quietly call something unexpected.
 */
export function mockApi(handlers: Record<string, Handler>) {
  const calls: RecordedCall[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    const call: RecordedCall = {
      method,
      path: url.pathname,
      query: url.searchParams,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      headers: new Headers(init?.headers),
    };
    calls.push(call);
    const handler = handlers[`${method} ${url.pathname}`];
    if (!handler) throw new Error(`unmocked request: ${method} ${url.pathname}`);
    const out = await handler(call);
    return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

export const apiError = (status: number, error: string, error_description?: string) =>
  new Response(JSON.stringify({ error, error_description }), { status, headers: { "content-type": "application/json" } });
