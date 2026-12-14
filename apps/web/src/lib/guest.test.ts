import { describe, expect, it, vi } from "vitest";
import { endGuestSession, forgetGuestToken, guestToken, storedGuestToken } from "./guest.js";

vi.mock("./config.js", () => ({
  config: { auth0Domain: "auth.example.test", clientId: "client-1", audience: "https://api.example.test" },
  GUEST_SCOPE: "cart:write",
}));

const KEY = "pmt.guest";
const store = (token: string, expiresAt: number) => window.localStorage.setItem(KEY, JSON.stringify({ token, expiresAt }));

describe("stored guest token", () => {
  it("is returned while it is good", () => {
    store("abc", 10_000_000);
    expect(storedGuestToken(1_000_000)).toBe("abc");
  });

  it("is not returned within a minute of expiry, so a request never starts with one about to lapse", () => {
    store("abc", 1_000_000 + 30_000);
    expect(storedGuestToken(1_000_000)).toBeNull();
  });

  it("ignores junk in storage", () => {
    window.localStorage.setItem(KEY, "not json");
    expect(storedGuestToken()).toBeNull();
    window.localStorage.setItem(KEY, JSON.stringify({ token: 5 }));
    expect(storedGuestToken()).toBeNull();
  });

  it("can be forgotten", () => {
    store("abc", Date.now() + 3_600_000);
    forgetGuestToken();
    expect(storedGuestToken()).toBeNull();
  });
});

describe("guestToken", () => {
  it("fails clearly if Auth0 refuses to start a session", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 403 })));
    await expect(guestToken()).rejects.toThrow(/guest session/);
    expect(storedGuestToken()).toBeNull();
  });

  it("does not call Auth0 when a good token is stored", async () => {
    store("have-one", Date.now() + 3_600_000);
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(await guestToken()).toBe("have-one");
    expect(f).not.toHaveBeenCalled();
  });
});

describe("endGuestSession", () => {
  it("clears the cookie at Auth0 and our copy, when there was a guest session", async () => {
    store("abc", Date.now() + 3_600_000);
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", f);
    await endGuestSession();
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://auth.example.test/anonymous/logout");
    expect(init.credentials).toBe("include");
    expect(storedGuestToken()).toBeNull();
  });

  it("does nothing for someone who was never a guest", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    await endGuestSession();
    expect(f).not.toHaveBeenCalled();
  });

  it("does not fail sign-in if Auth0 can't be reached", async () => {
    store("abc", Date.now() + 3_600_000);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    await expect(endGuestSession()).resolves.toBeUndefined();
  });
});
