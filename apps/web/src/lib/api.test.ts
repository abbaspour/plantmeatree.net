import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, hasSession, isApiError, setUserTokenProvider } from "./api.js";
import { storedGuestToken } from "./guest.js";

// vite.config does not set these, so the guest module talks to this placeholder tenant
vi.mock("./config.js", () => ({
  config: { auth0Domain: "auth.example.test", clientId: "client-1", audience: "https://api.example.test" },
  GUEST_SCOPE: "cart:write",
  USER_SCOPE: "openid",
  isConfigured: true,
}));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function network(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const f = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => handler(String(input), init));
  vi.stubGlobal("fetch", f);
  return f;
}

const guestSessionOk = (token = "guest-1") => json({ access_token: token, expires_in: 86400 });

describe("api client", () => {
  beforeEach(() => setUserTokenProvider(async () => null));

  it("sends an account token when signed in, and never starts a guest session", async () => {
    setUserTokenProvider(async () => "user-token");
    const f = network(() => json({ ok: true }));
    await api("/api/cart");
    expect(f).toHaveBeenCalledTimes(1);
    expect(new Headers(f.mock.calls[0]![1]!.headers).get("authorization")).toBe("Bearer user-token");
  });

  it("starts a guest session on the first guest-ok request, with credentials so the cookie is set", async () => {
    const f = network((url) => (url.includes("/anonymous/token") ? guestSessionOk() : json({ cart: {} })));
    await api("/api/cart");
    const [tokenUrl, tokenInit] = f.mock.calls[0]!;
    expect(String(tokenUrl)).toBe("https://auth.example.test/anonymous/token");
    expect(tokenInit!.credentials).toBe("include");
    expect(JSON.parse(String(tokenInit!.body))).toEqual({ client_id: "client-1", audience: "https://api.example.test", scope: "cart:write" });
    expect(new Headers(f.mock.calls[1]![1]!.headers).get("authorization")).toBe("Bearer guest-1");
    expect(storedGuestToken()).toBe("guest-1");
  });

  it("reuses the guest session, and shares one request between simultaneous calls", async () => {
    const f = network((url) => (url.includes("/anonymous/token") ? guestSessionOk() : json({})));
    await Promise.all([api("/api/cart"), api("/api/cart"), api("/api/cart")]);
    await api("/api/cart");
    expect(f.mock.calls.filter(([u]) => String(u).includes("/anonymous/token"))).toHaveLength(1);
  });

  it("'optional' sends a token only if one exists, and never creates a guest session", async () => {
    const f = network(() => json({ products: [] }));
    await api("/api/products", { auth: "optional" });
    expect(new Headers(f.mock.calls[0]![1]!.headers).has("authorization")).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("'none' sends no token even to a signed-in visitor", async () => {
    setUserTokenProvider(async () => "user-token");
    const f = network(() => json({}));
    await api("/api/orders/x?t=abc", { auth: "none" });
    expect(new Headers(f.mock.calls[0]![1]!.headers).has("authorization")).toBe(false);
  });

  it("'user' refuses without a request when signed out", async () => {
    const f = network(() => json({}));
    await expect(api("/api/orders", { auth: "user" })).rejects.toMatchObject({ status: 401, code: "sign_in_required" });
    expect(f).not.toHaveBeenCalled();
  });

  it("replaces a guest token the API rejects, once", async () => {
    let tokens = 0;
    let cartCalls = 0;
    const f = network((url) => {
      if (url.includes("/anonymous/token")) return guestSessionOk(`guest-${++tokens}`);
      cartCalls++;
      return cartCalls === 1 ? new Response(null, { status: 401, headers: { "www-authenticate": 'Bearer error="invalid_token"' } }) : json({ ok: true });
    });
    await expect(api("/api/cart")).resolves.toEqual({ ok: true });
    expect(tokens).toBe(2);
    expect(new Headers(f.mock.calls.at(-1)![1]!.headers).get("authorization")).toBe("Bearer guest-2");
  });

  it("does not loop if a fresh guest token is rejected too", async () => {
    const f = network((url) => (url.includes("/anonymous/token") ? guestSessionOk() : new Response(null, { status: 401 })));
    await expect(api("/api/cart")).rejects.toBeInstanceOf(ApiError);
    expect(f.mock.calls.filter(([u]) => !String(u).includes("/anonymous/token"))).toHaveLength(2);
  });

  it("turns an error body into an ApiError with the API's code and message", async () => {
    setUserTokenProvider(async () => "t");
    network(() => json({ error: "quantity_limit", error_description: "at most 100 per line" }, 422));
    const e = await api("/api/cart/items", { method: "POST", body: {} }).catch((x) => x);
    expect(isApiError(e, "quantity_limit")).toBe(true);
    expect(e).toMatchObject({ status: 422, message: "at most 100 per line" });
  });

  it("reads the code from a bodiless 401 challenge, and falls back to a plain sentence", async () => {
    setUserTokenProvider(async () => "t");
    network(() => new Response(null, { status: 401, headers: { "www-authenticate": 'Bearer error="invalid_token"' } }));
    expect(await api("/api/me").catch((x) => x)).toMatchObject({ status: 401, code: "invalid_token", message: "Please sign in." });
    network(() => new Response("oops", { status: 503 }));
    expect(await api("/api/me").catch((x) => x)).toMatchObject({ status: 503, message: expect.stringContaining("our side") });
  });

  it("sends JSON bodies with the right method", async () => {
    setUserTokenProvider(async () => "t");
    const f = network(() => json({}));
    await api("/api/cart/items", { method: "POST", body: { product: "waratah", quantity: 2 } });
    const init = f.mock.calls[0]![1]!;
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({ product: "waratah", quantity: 2 });
  });

  it("answers 204 with no body", async () => {
    setUserTokenProvider(async () => "t");
    network(() => new Response(null, { status: 204 }));
    await expect(api("/api/x", { method: "DELETE" })).resolves.toBeUndefined();
  });
});

describe("hasSession", () => {
  it("is false for a stranger and true once they have a guest token or an account", async () => {
    setUserTokenProvider(async () => null);
    expect(await hasSession()).toBe(false);
    network(() => guestSessionOk());
    await api("/api/cart", { auth: "guest-ok" }).catch(() => {});
    expect(await hasSession()).toBe(true);
    window.localStorage.clear();
    setUserTokenProvider(async () => "t");
    expect(await hasSession()).toBe(true);
  });
});
