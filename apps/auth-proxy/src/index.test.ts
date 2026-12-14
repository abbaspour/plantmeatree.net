import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { toOrigin, type Env } from "./index.js";

const env: Env = { AUTH0_ORIGIN: "tenant-cd-abc.edge.tenants.au.auth0.com", CNAME_API_KEY: "the-real-key" };

describe("auth proxy", () => {
  it("sends the request to Auth0's origin, keeping method, path and query", () => {
    const out = toOrigin(new Request("https://auth.plantmeatree.net/authorize?client_id=x&state=a%20b", { method: "GET" }), env);
    expect(out.url).toBe("https://tenant-cd-abc.edge.tenants.au.auth0.com/authorize?client_id=x&state=a%20b");
    expect(out.method).toBe("GET");
  });

  it("proves ownership with the cname-api-key and passes the end user's IP as true-client-ip", () => {
    const out = toOrigin(
      new Request("https://auth.plantmeatree.net/u/login", { headers: { "cf-connecting-ip": "203.0.113.9" } }),
      env,
    );
    expect(out.headers.get("cname-api-key")).toBe("the-real-key");
    expect(out.headers.get("true-client-ip")).toBe("203.0.113.9");
    expect(out.headers.get("cf-connecting-ip")).toBeNull();
  });

  it("never lets a caller choose their own IP or supply the api key", () => {
    const out = toOrigin(
      new Request("https://auth.plantmeatree.net/oauth/token", {
        headers: {
          "cf-connecting-ip": "203.0.113.9",
          "true-client-ip": "1.2.3.4",
          "cname-api-key": "attacker-key",
          "x-forwarded-for": "5.6.7.8",
        },
      }),
      env,
    );
    expect(out.headers.get("true-client-ip")).toBe("203.0.113.9");
    expect(out.headers.get("cname-api-key")).toBe("the-real-key");
    expect(out.headers.get("x-forwarded-for")).toBeNull();
  });

  it("sets no true-client-ip when Cloudflare gave no client address, rather than trusting the caller's", () => {
    const out = toOrigin(new Request("https://auth.plantmeatree.net/x", { headers: { "true-client-ip": "1.2.3.4" } }), env);
    expect(out.headers.get("true-client-ip")).toBeNull();
  });

  it("keeps the headers and cookies Auth0 needs, and the request body", async () => {
    const out = toOrigin(
      new Request("https://auth.plantmeatree.net/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: "auth0=abc; auth0_anon=def", authorization: "Bearer t", "user-agent": "ua" },
        body: JSON.stringify({ grant_type: "x" }),
      }),
      env,
    );
    expect(out.method).toBe("POST");
    expect(out.headers.get("content-type")).toBe("application/json");
    expect(out.headers.get("cookie")).toBe("auth0=abc; auth0_anon=def");
    expect(out.headers.get("authorization")).toBe("Bearer t");
    expect(await out.json()).toEqual({ grant_type: "x" });
  });

  it("does not follow redirects: the browser must see them", () => {
    expect(toOrigin(new Request("https://auth.plantmeatree.net/authorize"), env).redirect).toBe("manual");
  });

  it("always talks to Auth0's host, whatever the request URL says", () => {
    const out = toOrigin(new Request("https://evil.example/@attacker.test/path?x=1"), env);
    expect(new URL(out.url).host).toBe("tenant-cd-abc.edge.tenants.au.auth0.com");
  });
});

describe("the /poppy/* dump (LOG_POPPY_REQUESTS, testing only)", () => {
  type Line = { msg: string; id: string; direction: string; headers: Array<[string, string]>; body: string | null; [k: string]: unknown };
  let lines: Line[];
  let sent: Request[];
  let waits: Promise<unknown>[];
  const ctx = { waitUntil: (p: Promise<unknown>) => waits.push(p), passThroughOnException: () => {} } as unknown as ExecutionContext;

  beforeEach(() => {
    lines = [];
    sent = [];
    waits = [];
    vi.spyOn(console, "log").mockImplementation((line: Line) => void lines.push(line));
    // Auth0's answer to the form POST: the Session's cookie, the join cookie cleared, and a redirect to the website's login
    vi.stubGlobal("fetch", async (req: Request) => {
      sent.push(req);
      const headers = new Headers({ location: "https://www.plantmeatree.net/login?iss=x" });
      headers.append("set-cookie", "auth0=session; Path=/; Secure; HttpOnly");
      headers.append("set-cookie", "__Host-poppy_join=; Max-Age=0; Path=/; Secure");
      return new Response("<p>redirecting</p>", { status: 303, headers });
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const join = () =>
    new Request("https://auth.plantmeatree.net/poppy/webclient/browser-session", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: "__Host-poppy_join=Jq7mW2", "cf-ray": "8f00-SYD", authorization: "Bearer at_123" },
      body: "code=bc_Vn3qT8",
    });

  it("logs nothing unless switched on, and nothing outside /poppy/*", async () => {
    await worker.fetch(join(), env, ctx);
    await worker.fetch(new Request("https://auth.plantmeatree.net/authorize?x=1"), { ...env, LOG_POPPY_REQUESTS: "true" }, ctx);
    await Promise.all(waits);
    expect(lines).toEqual([]);
  });

  it("logs the request as received and Auth0's response verbatim, under one id, and still forwards the body", async () => {
    const res = await worker.fetch(join(), { ...env, LOG_POPPY_REQUESTS: "true" }, ctx);
    await Promise.all(waits);
    expect(res.status).toBe(303);
    expect(await sent[0]!.text()).toBe("code=bc_Vn3qT8");

    const [req, out] = lines;
    expect(req).toMatchObject({ msg: "poppy-dump", id: "8f00-SYD", direction: "request", method: "POST", body: "code=bc_Vn3qT8" });
    expect(req!.headers).toEqual(expect.arrayContaining([["cookie", "__Host-poppy_join=Jq7mW2"], ["authorization", "Bearer at_123"]]));
    // the key the proxy adds for Auth0 is never logged
    expect(JSON.stringify(lines)).not.toContain("the-real-key");

    expect(out).toMatchObject({ msg: "poppy-dump", id: "8f00-SYD", direction: "response", status: 303, body: "<p>redirecting</p>" });
    expect(out!.headers).toEqual(
      expect.arrayContaining([
        ["location", "https://www.plantmeatree.net/login?iss=x"],
        ["set-cookie", "auth0=session; Path=/; Secure; HttpOnly"],
        ["set-cookie", "__Host-poppy_join=; Max-Age=0; Path=/; Secure"],
      ]),
    );
  });
});
