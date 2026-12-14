import { describe, expect, it } from "vitest";
import { classify, isAnonymous, knownAgentName, type Facts } from "./index.js";

const user = { sub: "auth0|u1", client_id: "web-client" };
const anon = { sub: "anon@1234", sub_profile: "user urn:auth0:anonymous_user" };

describe("classify", () => {
  const cases: Array<[string, Facts, Record<string, unknown>]> = [
    [
      "a signed-in person",
      { path: "/api/cart", claims: user },
      { channel: "web", agent_id: null, verified: true, signed_in: true, subject: { type: "user", id: "auth0|u1" } },
    ],
    [
      "a guest with an anonymous session",
      { path: "/api/cart", claims: anon },
      { channel: "web", signed_in: false, subject: { type: "anon", id: "anon@1234" } },
    ],
    ["a first visit with no session", { path: "/api/products" }, { channel: "web", signed_in: false, subject: null }],
    [
      "a verified signed-out Poppy Session",
      { path: "/api/cart", poppy: { verified: true, clientId: "https://muse.example/agent.json", userId: "u9", agentName: "Muse" } },
      {
        channel: "poppy",
        agent_id: "https://muse.example/agent.json",
        agent_name: "Muse",
        verified: true,
        signed_in: false,
        subject: { type: "poppy_user", id: "https://muse.example/agent.json#u9" },
      },
    ],
    [
      "a verified signed-in Poppy Session",
      { path: "/api/orders", claims: user, poppy: { verified: true, clientId: "https://muse.example/agent.json", userId: "u9" } },
      { channel: "poppy", signed_in: true, subject: { type: "user", id: "auth0|u1" } },
    ],
    [
      "a Poppy header that failed verification is recorded but not trusted",
      { path: "/api/cart", poppy: { verified: false, clientId: "https://evil.example/a.json", userId: "x" } },
      { channel: "poppy", verified: false, subject: null },
    ],
    [
      "a signed UCP request from a guest",
      { path: "/ucp/checkout-sessions", ucp: { verified: true, profileUrl: "https://gemini.example/.well-known/ucp", guestId: "co_1" } },
      { channel: "ucp", verified: true, agent_name: "Gemini", subject: { type: "ucp_guest", id: "co_1" } },
    ],
    [
      "an unsigned UCP request",
      { path: "/ucp/checkout-sessions", ucp: { verified: false, profileUrl: "https://gemini.example/.well-known/ucp", guestId: "co_1" } },
      { channel: "ucp", verified: false, subject: null },
    ],
    [
      "ChatGPT calling MCP with a token",
      { path: "/mcp", claims: { ...user, client_id: "https://chatgpt.com/oauth/client.json" }, mcp: { clientName: "openai-mcp" } },
      { channel: "mcp", agent_name: "ChatGPT", verified: true, signed_in: true, subject: { type: "user", id: "auth0|u1" } },
    ],
    [
      "Claude calling MCP without a token",
      { path: "/mcp", mcp: { clientName: "claude-ai" } },
      { channel: "mcp", agent_name: "Claude", verified: false, signed_in: false, subject: null },
    ],
    [
      "a Store API request the MCP server made for ChatGPT, with the exchanged token naming ChatGPT",
      { path: "/api/cart", claims: { ...user, client_id: "https://chatgpt.com/oauth/client.json" }, mcp: { clientName: "openai-mcp" } },
      { channel: "mcp", agent_name: "ChatGPT", verified: true, signed_in: true, subject: { type: "user", id: "auth0|u1" } },
    ],
    [
      "a Store API request the MCP server made for a guest, known only by its User-Agent",
      { path: "/api/cart/items", claims: anon, mcp: { clientName: "Claude-User" } },
      { channel: "mcp", agent_id: null, agent_name: "Claude", verified: false, signed_in: false, subject: { type: "anon", id: "anon@1234" } },
    ],
    [
      "an agent's browser joined to a Poppy Session",
      { path: "/api/cart", claims: { ...user, act: { sub: "https://muse.example/agent.json", poppy_agent_id: "shopping" } } },
      { channel: "poppy_browser", agent_id: "https://muse.example/agent.json", agent_name: "Muse", verified: true, signed_in: true },
    ],
    [
      "an agent's browser acting as a guest",
      { path: "/api/cart", claims: { ...anon, act: { sub: "agt_123" } } },
      { channel: "poppy_browser", signed_in: false, subject: { type: "anon", id: "anon@1234" } },
    ],
    [
      "a Web Bot Auth browsing agent",
      { path: "/api/cart", webBotAuth: { verified: true, agent: "https://chatgpt.com/.well-known/http-message-signatures-directory" } },
      { channel: "web_agent", agent_name: "ChatGPT", verified: true },
    ],
    [
      "Poppy wins over a Web Bot Auth signature on the same request",
      {
        path: "/api/cart",
        poppy: { verified: true, clientId: "https://muse.example/agent.json", userId: "u9" },
        webBotAuth: { verified: true, agent: "https://muse.example/dir" },
      },
      { channel: "poppy" },
    ],
  ];

  for (const [name, facts, expected] of cases) {
    it(name, () => expect(classify(facts)).toMatchObject(expected));
  }
});

describe("helpers", () => {
  it("recognises anonymous subjects both ways", () => {
    expect(isAnonymous({ sub: "anon@1" })).toBe(true);
    expect(isAnonymous({ sub: "x", sub_profile: "user urn:auth0:anonymous_user" })).toBe(true);
    expect(isAnonymous({ sub: "auth0|1" })).toBe(false);
    expect(isAnonymous(undefined)).toBe(false);
  });
  it("names the platforms we expect", () => {
    expect(knownAgentName("openai-mcp")).toBe("ChatGPT");
    expect(knownAgentName("Claude Desktop")).toBe("Claude");
    expect(knownAgentName("https://gemini.google.com/x")).toBe("Gemini");
    expect(knownAgentName("random-bot")).toBeNull();
  });
});
