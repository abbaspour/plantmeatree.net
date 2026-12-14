import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { AgentBanner } from "../components/AgentBanner.js";
import { Header } from "../components/Header.js";
import { LoginPage } from "../pages/LoginPage.js";
import { actingAgent, guestSession, mockApi, renderPage, userSession } from "../testing/render.js";
import { RequireAuth } from "./RequireAuth.js";
import { agentFromClaims, agentName, can, displayName } from "./session.js";

describe("RequireAuth", () => {
  const guarded = (
    <RequireAuth>
      <p>secret orders</p>
    </RequireAuth>
  );

  it("sends a signed-out visitor to sign in, and brings them back to the page they asked for", () => {
    mockApi({});
    const { session } = renderPage(guarded, { route: "/account/history?channel=mcp" });
    expect(session.login).toHaveBeenCalledWith("/account/history?channel=mcp");
    expect(screen.queryByText("secret orders")).not.toBeInTheDocument();
  });

  it("shows the page to someone signed in, without starting a sign-in", () => {
    const { session } = renderPage(guarded, { session: userSession() });
    expect(screen.getByText("secret orders")).toBeInTheDocument();
    expect(session.login).not.toHaveBeenCalled();
  });

  it("never sends an agent's guest browser to sign in: its login is the agent's, and would come back as the same guest", () => {
    const { session } = renderPage(guarded, { session: guestSession({ agent: actingAgent() }) });
    expect(session.login).not.toHaveBeenCalled();
    expect(screen.getByRole("note")).toHaveTextContent("Muse is browsing as a guest, so there's no account to show.");
    expect(screen.queryByText("secret orders")).not.toBeInTheDocument();
  });

  it("says the browser has stopped once the agent's Session has ended", () => {
    const { session } = renderPage(guarded, { session: guestSession({ agent: actingAgent({ state: "signed_in", scopes: [], ended: true }) }) });
    expect(session.login).not.toHaveBeenCalled();
    expect(screen.getByRole("note")).toHaveTextContent("This browser has stopped acting for Muse.");
  });

  it("waits while Auth0 is still working out who this is, rather than sending them to sign in again", () => {
    const { session } = renderPage(guarded, { session: guestSession({ status: "loading" }) });
    expect(session.login).not.toHaveBeenCalled();
    expect(screen.queryByText("secret orders")).not.toBeInTheDocument();
  });
});

describe("login page (the application login URI)", () => {
  const page = () => (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="*" element={<p>landed</p>} />
    </Routes>
  );

  it("starts sign-in and lands where the person was headed", () => {
    const { session } = renderPage(page(), { route: `/login?target_link_uri=${encodeURIComponent(`${window.location.origin}/account/orders`)}` });
    expect(session.login).toHaveBeenCalledWith("/account/orders");
  });

  it("will not send anyone to another site, whatever the link says", () => {
    const { session } = renderPage(page(), { route: `/login?target_link_uri=${encodeURIComponent("https://evil.example/steal")}` });
    expect(session.login).toHaveBeenCalledWith("/");
    const { session: s2 } = renderPage(page(), { route: "/login?returnTo=%2F%2Fevil.example" });
    expect(s2.login).toHaveBeenCalledWith("/");
  });

  it("follows a login that Auth0 started for our issuer, and refuses one for another issuer (Poppy §6)", () => {
    const { session } = renderPage(page(), { route: `/login?iss=${encodeURIComponent("https://auth.example.test/")}&target_link_uri=${encodeURIComponent(`${window.location.origin}/cart`)}` });
    expect(session.login).toHaveBeenCalledWith("/cart");

    const { session: other } = renderPage(page(), { route: `/login?iss=${encodeURIComponent("https://evil.example/")}` });
    expect(other.login).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/another sign-in service/);
    const { session: repeated } = renderPage(page(), { route: `/login?iss=${encodeURIComponent("https://auth.example.test/")}&iss=${encodeURIComponent("https://evil.example/")}` });
    expect(repeated.login).not.toHaveBeenCalled();
  });

  it("goes straight on when already signed in, or already joined as an agent's guest", () => {
    renderPage(page(), { route: "/login?returnTo=%2Fcart", session: userSession() });
    expect(screen.getByText("landed")).toBeInTheDocument();
    const { session } = renderPage(page(), { route: "/login?returnTo=%2Fcart", session: guestSession({ agent: actingAgent() }) });
    expect(session.login).not.toHaveBeenCalled();
  });

  it("starts a new login when Auth0 sent the browser, even if it is signed in: a join replaces the browser's login (§6)", () => {
    const route = `/login?iss=${encodeURIComponent("https://auth.example.test/")}&target_link_uri=${encodeURIComponent(`${window.location.origin}/trees`)}`;
    const { session } = renderPage(page(), { route, session: userSession() });
    expect(session.login).toHaveBeenCalledTimes(1);
    expect(session.login).toHaveBeenCalledWith("/trees");
    const { session: joined } = renderPage(page(), { route, session: guestSession({ agent: actingAgent() }) });
    expect(joined.login).toHaveBeenCalledWith("/trees");
  });
});

describe("agent banner", () => {
  it("says it is agentic mode, and that the agent acts on the signed-in person's behalf, by name", () => {
    renderPage(<AgentBanner />, { session: userSession({ agent: actingAgent({ state: "signed_in" }) }) });
    const banner = screen.getByRole("status");
    expect(banner).toHaveTextContent("Agentic mode");
    expect(banner).toHaveTextContent("Muse is acting on your behalf, Alice Example.");
  });

  it("falls back to the email, then to no name, for the person it acts for", () => {
    const user = { sub: "auth0|a", name: null, email: "a@example.com", picture: null };
    renderPage(<AgentBanner />, { session: userSession({ user, agent: actingAgent({ state: "signed_in" }) }) });
    expect(screen.getByRole("status")).toHaveTextContent("Muse is acting on your behalf, a@example.com.");
  });

  it("says it is agentic mode when the agent is browsing signed out, naming the agent if known", () => {
    renderPage(<AgentBanner />, { session: guestSession({ agent: actingAgent() }) });
    expect(screen.getByRole("status")).toHaveTextContent("Agentic modeMuse is browsing this site as a guest, signed out.");
  });

  it("still says so when the agent's name isn't known", () => {
    renderPage(<AgentBanner />, { session: guestSession({ agent: actingAgent({ name: null, id: "" }) }) });
    expect(screen.getByRole("status")).toHaveTextContent("Agentic modeAn AI agent is browsing this site as a guest, signed out.");
  });

  it("shows nothing for a person", () => {
    renderPage(<AgentBanner />, { session: userSession() });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("agentFromClaims (the ID token fallback)", () => {
  it("reads the agent from `act`, and a guest from an anonymous subject", () => {
    expect(agentFromClaims({ sub: "auth0|alice", act: { sub: "agt_1" } })).toEqual({ id: "agt_1", name: null, state: "signed_in", scopes: null, ended: false });
    expect(agentFromClaims({ sub: "anon@123", act: { sub: "agt_1" } })).toMatchObject({ state: "guest" });
    expect(agentFromClaims({ sub: "auth0|x", sub_profile: "urn:auth0:anonymous_user", act: { sub: "agt_1" } })).toMatchObject({ state: "guest" });
  });

  it("ignores a login with no actor, or a malformed one", () => {
    expect(agentFromClaims({ sub: "auth0|alice" })).toBeNull();
    expect(agentFromClaims({ sub: "auth0|alice", act: "yes" })).toBeNull();
    expect(agentFromClaims({ sub: "auth0|alice", act: { sub: 5 } })).toBeNull();
    expect(agentFromClaims(undefined)).toBeNull();
  });

  it("uses the agent's own name, else one it knows, else the host of its metadata URL", () => {
    expect(agentName(actingAgent({ name: "Muse Shopper", id: "https://claude.ai/c.json" }))).toBe("Muse Shopper");
    expect(agentName(actingAgent({ name: null, id: "https://claude.ai/oauth/client.json" }))).toBe("Claude");
    expect(agentName(actingAgent({ name: null, id: "https://agents.example.org/me.json" }))).toBe("agents.example.org");
    expect(agentName(actingAgent({ name: null, id: "agt_123" }))).toBe("An AI agent");
  });
});

describe("can", () => {
  it("lets a person do everything, an agent what its scopes allow, and an ended Session nothing", () => {
    expect(can(userSession(), "history:read")).toBe(true);
    expect(can(userSession({ agent: actingAgent({ state: "signed_in", scopes: ["cart:write"] }) }), "history:read")).toBe(false);
    expect(can(userSession({ agent: actingAgent({ state: "signed_in", scopes: ["cart:write"] }) }), "cart:write")).toBe(true);
    expect(can(userSession({ agent: actingAgent({ scopes: null }) }), "history:read")).toBe(true);
    expect(can(guestSession({ agent: actingAgent({ ended: true }) }), "cart:write")).toBe(false);
  });
});

describe("when the Company ends the agent's Session", () => {
  it("says the browser has stopped acting for it", () => {
    renderPage(<AgentBanner />, { session: guestSession({ agent: actingAgent({ scopes: [], ended: true }) }) });
    expect(screen.getByRole("alert")).toHaveTextContent(/Muse.s Session has ended/);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("the account link in the header", () => {
  it("shows the person's name, and still goes to the account page", () => {
    renderPage(<Header />, { session: userSession() });
    const link = screen.getByRole("link", { name: "My account (Alice Example)" });
    expect(link).toHaveTextContent("Alice Example");
    expect(link).toHaveAttribute("href", "/account");
  });

  it("shows the email when the profile has no name, and 'My account' when it has neither", () => {
    const base = { sub: "auth0|a", picture: null };
    renderPage(<Header />, { session: userSession({ user: { ...base, name: " ", email: "a@example.com" } }) });
    expect(screen.getByRole("link", { name: "My account (a@example.com)" })).toHaveTextContent("a@example.com");
    renderPage(<Header />, { session: userSession({ user: { ...base, name: null, email: null } }) });
    expect(screen.getByRole("link", { name: "My account" })).toHaveTextContent("My account");
  });

  it("displayName prefers the name, then the email", () => {
    expect(displayName({ sub: "x", name: "Lee", email: "l@example.com", picture: null })).toBe("Lee");
    expect(displayName({ sub: "x", name: "", email: "l@example.com", picture: null })).toBe("l@example.com");
    expect(displayName(null)).toBeNull();
  });
});
