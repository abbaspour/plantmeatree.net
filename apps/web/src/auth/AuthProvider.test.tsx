import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../lib/api.js";
import { apiError, mockApi } from "../testing/render.js";
import { AuthProvider } from "./AuthProvider.js";
import { useSession } from "./session.js";

// Auth0's SDK, as each test sets it up: no tenant, no redirects
const auth0 = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("@auth0/auth0-react", () => ({
  Auth0Provider: ({ children }: { children: unknown }) => children,
  useAuth0: () => auth0.state,
}));

function signIn(user: Record<string, unknown>, idClaims: Record<string, unknown> = user) {
  auth0.state = {
    isLoading: false,
    isAuthenticated: true,
    user,
    getAccessTokenSilently: vi.fn(async () => "access-token"),
    getIdTokenClaims: vi.fn(async () => idClaims),
    loginWithRedirect: vi.fn(async () => {}),
    logout: vi.fn(),
  };
}

function Probe() {
  const s = useSession();
  return <pre data-testid="session">{JSON.stringify({ status: s.status, user: s.user?.sub ?? null, agent: s.agent })}</pre>;
}

const show = () =>
  render(
    <MemoryRouter>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </MemoryRouter>,
  );
const read = () => JSON.parse(screen.getByTestId("session").textContent ?? "{}") as { status: string; user: string | null; agent: Record<string, unknown> | null };

const guestUser = { sub: "anon@abc", sub_profile: "urn:auth0:anonymous_user" };
const museAsGuest = { signed_in: false, scopes: ["cart:write"], agent: { id: "https://muse.example/cimd.json", name: "Muse", state: "guest" } };

beforeEach(() => {
  auth0.state = {};
});

describe("who the website is acting for", () => {
  it("asks the API about the access token, and treats an agent's guest join as a guest, never an account", async () => {
    const { calls } = mockApi({ "GET /api/session": () => museAsGuest });
    signIn(guestUser);
    show();
    // until the API answers, the anonymous login is neither a guest nor an account, so nothing starts a sign-in
    expect(read().status).toBe("loading");
    await waitFor(() => expect(read().status).toBe("guest"));
    expect(read()).toEqual({ status: "guest", user: null, agent: { id: "https://muse.example/cimd.json", name: "Muse", state: "guest", scopes: ["cart:write"], ended: false } });
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer access-token");
    expect(auth0.state.loginWithRedirect).not.toHaveBeenCalled();
  });

  it("is a person, signed in, when the token names no agent", async () => {
    mockApi({ "GET /api/session": () => ({ signed_in: true, scopes: ["cart:write", "orders:read"], agent: null }) });
    signIn({ sub: "auth0|alice", name: "Alice" });
    show();
    await waitFor(() => expect(read().user).toBe("auth0|alice"));
    expect(read()).toMatchObject({ status: "user", agent: null });
  });

  it("is an agent acting for the person, with the scopes its token carries", async () => {
    mockApi({ "GET /api/session": () => ({ signed_in: true, scopes: ["cart:write"], agent: { id: "agt_1", name: null, state: "signed_in" } }) });
    signIn({ sub: "auth0|alice" });
    show();
    await waitFor(() => expect(read().agent).not.toBeNull());
    expect(read()).toMatchObject({ status: "user", agent: { id: "agt_1", state: "signed_in", scopes: ["cart:write"], ended: false } });
  });

  it("falls back to the ID token's `act` if the API can't be asked", async () => {
    mockApi({ "GET /api/session": () => apiError(503, "unavailable") });
    signIn({ sub: "auth0|alice" }, { sub: "auth0|alice", act: { sub: "https://muse.example/cimd.json" } });
    show();
    await waitFor(() => expect(read().agent).not.toBeNull());
    expect(read().agent).toMatchObject({ id: "https://muse.example/cimd.json", state: "signed_in", scopes: null });
  });

  it("still knows an anonymous login is an agent's guest when nothing names the agent", async () => {
    mockApi({ "GET /api/session": () => ({ signed_in: false, scopes: ["cart:write"], agent: null }) });
    signIn(guestUser);
    show();
    await waitFor(() => expect(read().status).toBe("guest"));
    expect(read().agent).toMatchObject({ id: "", state: "guest" });
  });
});

describe("when the Company ends the agent's Session", () => {
  it("stops acting for the agent and treats the visitor as signed out, if the lookup is refused", async () => {
    mockApi({ "GET /api/session": () => apiError(400, "session_ended") });
    signIn({ sub: "auth0|alice" });
    show();
    await waitFor(() => expect(read().agent).not.toBeNull());
    expect(read()).toMatchObject({ status: "guest", user: null, agent: { state: "signed_in", scopes: [], ended: true } });
  });

  it("stops acting for it when any later call says so", async () => {
    mockApi({ "GET /api/session": () => museAsGuest, "GET /api/cart": () => apiError(400, "session_ended") });
    signIn(guestUser);
    show();
    await waitFor(() => expect(read().agent).not.toBeNull());
    await act(async () => {
      await api("/api/cart").catch(() => {});
    });
    expect(read().agent).toMatchObject({ name: "Muse", ended: true, scopes: [] });
  });
});
