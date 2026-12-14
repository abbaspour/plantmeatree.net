import { type DelegatedKey, type TestAgent, createTestAgent, delegate, sessionHeaders } from "@abbaspour/poppy-rs/testing";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/index.js";
import { resetAgents } from "../src/poppy/agents.js";
import { ISSUER, clientToken, env, harness, makeToken, userToken } from "./helpers.js";

const ORIGIN = "https://www.plantmeatree.test";
const h = harness();
let muse: TestAgent;
let key: DelegatedKey;

beforeAll(async () => {
  muse = await createTestAgent({ clientId: "https://muse.example/cimd.json", name: "Muse" });
  h.deps.fetch = ((input: RequestInfo | URL) => muse.fetch(String(input instanceof Request ? input.url : input), {} as never)) as typeof fetch;
});
beforeEach(async () => {
  resetAgents();
  key = await delegate(muse);
});

type Echo = Record<string, any>;
const echo = async (init: Parameters<typeof h.call>[1] = {}, query = "") => {
  const res = await h.call(`/api/echo${query}`, init);
  return { res, text: await res.clone().text(), body: (await res.json()) as Echo };
};

describe("/api/echo", () => {
  it("answers a bare request with JSON that is never cached, and says it's plain web", async () => {
    const { res, body } = await echo({ headers: { "user-agent": "curl/8.7.1" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body.user_agent.value).toBe("curl/8.7.1");
    expect(body).toMatchObject({ access_token: null, poppy_session: null, mcp: null, ucp: null });
    expect(body.classification).toMatchObject({ channel: "web", signed_in: false });
    expect(typeof body.time.epoch).toBe("number");
  });

  it("decodes and verifies an access token, but never echoes the token itself", async () => {
    const token = await userToken("auth0|echo-me");
    const { text, body } = await echo({ token });
    expect(text).not.toContain(token);
    expect(text).not.toContain(token.split(".")[2]!);
    expect(body.access_token.payload).toMatchObject({ sub: "auth0|echo-me", iss: ISSUER });
    expect(body.access_token.header).toMatchObject({ alg: "RS256", kid: "test-key" });
    expect(body.access_token.verification).toMatchObject({ valid: true, api: "store", kind: "user" });
    expect(body.access_token.timing.expires_in_seconds).toBeGreaterThan(3000);
    expect(body.classification).toMatchObject({ signed_in: true });
  });

  it("says why a token is refused: expired, or for another API", async () => {
    const expired = await echo({ token: await makeToken({ sub: "auth0|late", expiresIn: "-1h" }) });
    expect(expired.body.access_token.verification).toMatchObject({ valid: false, error: "the access token has expired" });
    expect(expired.body.access_token.timing.expires_in_seconds).toBeLessThan(0);

    const mcp = await echo({ token: await makeToken({ sub: "auth0|m", audience: `${ORIGIN}/mcp` }) });
    expect(mcp.body.access_token.verification).toMatchObject({ valid: true, api: "mcp" });

    const opaque = await echo({ headers: { authorization: "Bearer not-a-jwt" } });
    expect(opaque.body.access_token).toMatchObject({ error: "not a JWT (opaque, or malformed)" });
  });

  it("recognises a platform's client-credentials token (UCP guest checkout)", async () => {
    const { body } = await echo({ token: await clientToken("gemini-client") });
    expect(body.access_token.verification).toMatchObject({ valid: true, kind: "client_credentials" });
    expect(body.classification.signed_in).toBe(false);
  });

  it("summarises an MCP request: headers and the JSON-RPC envelope, not its arguments", async () => {
    const { body } = await echo(
      {
        method: "POST",
        headers: { "mcp-protocol-version": "2025-11-25", "mcp-session-id": "s-1", accept: "application/json, text/event-stream" },
        json: { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", clientInfo: { name: "claude-ai", version: "1.0" }, secret: "x" } },
      },
      "?path=/mcp",
    );
    expect(body.mcp).toMatchObject({ "mcp-protocol-version": "2025-11-25", "mcp-session-id": "s-1" });
    expect(body.mcp.jsonrpc).toMatchObject({ method: "initialize", id: 1, client_name: "claude-ai", protocol_version: "2025-11-25" });
    expect(JSON.stringify(body)).not.toContain('"secret"');
    expect(body.classification).toMatchObject({ as_path: "/mcp", channel: "mcp" });
  });

  it("parses UCP-Agent and lists the signature headers without echoing the signature", async () => {
    const { text, body } = await echo(
      {
        headers: {
          "ucp-agent": 'profile="https://gemini.test/.well-known/ucp"',
          "signature-input": 'sig1=("@method");keyid="k1"',
          signature: "sig1=:c2VjcmV0LXNpZ25hdHVyZQ==:",
          "idempotency-key": "idem-1",
        },
      },
      "?path=/ucp/checkout-sessions",
    );
    expect(body.ucp).toMatchObject({ profile_url: "https://gemini.test/.well-known/ucp", signature_present: true, idempotency_key: "idem-1", signature_input: 'sig1=("@method");keyid="k1"' });
    expect(text).not.toContain("c2VjcmV0LXNpZ25hdHVyZQ");
    expect(body.classification.channel).toBe("ucp");
  });

  it("says what network the address is in", async () => {
    const google = await echo({ headers: { "cf-connecting-ip": "136.122.1.2" } });
    expect(google.body.network).toMatchObject({ ip: "136.122.1.2", ip_version: 4, network: "136.122.1.0/24" });

    const v6 = await echo({ headers: { "cf-connecting-ip": "2001:4860:c:0::1" } });
    expect(v6.body.network).toMatchObject({ ip_version: 6, network: "2001:4860:c::/64" });
  });

  it("decodes and verifies a Poppy Session without counting it or using up the Session JWT", async () => {
    const who = { sid: `sid_${crypto.randomUUID().replace(/-/g, "")}`, sub: `usr_${crypto.randomUUID().slice(0, 8)}` };
    const headers = await sessionHeaders(key, { method: "GET", url: `${ORIGIN}/api/echo`, aud: ISSUER, ...who });
    const { text, body } = await echo({ headers });
    expect(text).not.toContain(headers["poppy-session"]!);
    expect(body.poppy_session.header).toMatchObject({ typ: "poppy-session+jwt", alg: "ES256" });
    expect(body.poppy_session.header.poppy_dlg.payload).toBeTruthy();
    expect(body.poppy_session.payload).toMatchObject({ sid: who.sid, sub: who.sub });
    expect(body.poppy_session.verification).toMatchObject({ valid: true, client_id: muse.clientId, sid: who.sid, agent_name: "Muse" });
    expect(body.poppy_session.session).toMatchObject({ exists: false });
    expect(body.classification).toMatchObject({ channel: "poppy", verified: true });

    // nothing was written: no Session record, and the same JWT is still accepted once
    const n = await env.DB.prepare(`SELECT count(*) AS n FROM poppy_sessions WHERE sid = ?1`).bind(who.sid).first<{ n: number }>();
    expect(n!.n).toBe(0);
    const again = await echo({ headers });
    expect(again.body.poppy_session.verification.valid).toBe(true);
  });

  it("explains a Poppy Session it refuses", async () => {
    const who = { sid: `sid_${crypto.randomUUID().replace(/-/g, "")}`, sub: "usr_bad" };
    const headers = await sessionHeaders(key, { method: "GET", url: `${ORIGIN}/somewhere-else`, aud: ISSUER, ...who });
    const { body } = await echo({ headers });
    expect(body.poppy_session.verification.valid).toBe(false);
    expect(JSON.stringify(body.poppy_session.verification.error)).toContain("htu");
  });

  it("writes the same document to the Worker's log, pretty-printed, and without the raw token", async () => {
    const token = await userToken("auth0|logged");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const { text } = await echo({ token });
      const logged = log.mock.calls.map((c) => c[0]).filter((m): m is string => typeof m === "string" && m.includes('"access_token"'));
      expect(logged).toEqual([text]);
      expect(logged[0]).toContain('\n  "request": {');
      expect(logged[0]).not.toContain(token);
    } finally {
      log.mockRestore();
    }
  });

  it("is a listed operation in /openapi.json, so a Personal Agent sends its Session to it, and needs no scope", async () => {
    const spec = (await (await h.call("/openapi.json")).json()) as { paths: Record<string, Record<string, { operationId: string; security: unknown[]; parameters: Array<{ name: string; required: boolean }> }>> };
    const ops = spec.paths["/echo"]!;
    expect(Object.keys(ops).sort()).toEqual(["get", "post"]);
    expect(ops.get!.operationId).toBe("echoRequest");
    expect(ops.get!.security).toEqual([{}, { oauth2: [] }]);
    expect(ops.get!.parameters.find((p) => p.name === "Poppy-Session")).toMatchObject({ required: false });
  });

  it("is a 404 when ECHO_ENABLED isn't \"true\"", async () => {
    const app = createApp(h.deps);
    const ctx = createExecutionContext();
    const off = { ...env, ECHO_ENABLED: "false" };
    const res = await app.fetch(new Request(`${ORIGIN}/api/echo`), off, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(404);

    // and nothing offers it: not the OpenAPI document, not the UCP profile, not the MCP tool list
    const get = async (path: string, init?: RequestInit) => {
      const c = createExecutionContext();
      const r = await app.fetch(new Request(`${ORIGIN}${path}`, init), off, c);
      await waitOnExecutionContext(c);
      return r;
    };
    const spec = (await (await get("/openapi.json")).json()) as { paths: Record<string, unknown> };
    expect(spec.paths["/echo"]).toBeUndefined();
    const profile = (await (await get("/.well-known/ucp")).json()) as { ucp: { capabilities: Record<string, unknown> } };
    expect(profile.ucp.capabilities["net.plantmeatree.www.diagnostics.echo"]).toBeUndefined();
    expect((await get("/ucp/capabilities/echo")).status).toBe(404);
    const list = await get("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const text = await list.text();
    expect(text).toContain("search_trees");
    expect(text).not.toContain('"echo"');
  });
});
