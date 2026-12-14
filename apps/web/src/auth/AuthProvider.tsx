import { Auth0Provider, useAuth0 } from "@auth0/auth0-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { api, isApiError, onSessionEnded, setUserTokenProvider } from "../lib/api.js";
import { config, isConfigured, USER_SCOPE } from "../lib/config.js";
import { endGuestSession } from "../lib/guest.js";
import { safeReturnTo } from "../lib/safe-path.js";
import { type ActingAgent, agentFromClaims, isAnonymousClaims, type Session, SessionContext } from "./session.js";

/** Errors that mean "there is no usable sign-in here", as opposed to a real failure. */
const SIGNED_OUT_ERRORS = ["login_required", "consent_required", "missing_refresh_token", "invalid_grant"];

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  if (!isConfigured) return <NotConfigured />;
  return (
    <Auth0Provider
      domain={config.auth0Domain}
      clientId={config.clientId}
      authorizationParams={{ audience: config.audience, scope: USER_SCOPE, redirect_uri: `${window.location.origin}/auth/callback` }}
      useRefreshTokens
      useRefreshTokensFallback
      // one refresh token also fetches the My Account API's access token (see tf/auth0-clients.tf)
      useMrrt
      cacheLocation="localstorage"
      // MFA enrolment and removal in My Account open in a popup instead of navigating away
      interactiveErrorHandler="popup"
      onRedirectCallback={(appState) => navigate(safeReturnTo(appState?.returnTo as string | undefined), { replace: true })}
    >
      <Bridge>{children}</Bridge>
    </Auth0Provider>
  );
}

/** Turns Auth0's hook into the app's own Session, and gives the API client a way to get the account's token. */
function Bridge({ children }: { children: ReactNode }) {
  const auth = useAuth0();
  const [agent, setAgent] = useState<ActingAgent | null>(null);

  // The API client calls this on every request. Keep it pointing at the latest Auth0 state.
  const latest = useRef(auth);
  latest.current = auth;
  const signedIn = auth.isAuthenticated;

  useEffect(() => {
    if (auth.isLoading) return;
    setUserTokenProvider(async () => {
      if (!latest.current.isAuthenticated) return null;
      try {
        return (await latest.current.getAccessTokenSilently()) ?? null;
      } catch (e) {
        const code = (e as { error?: string }).error;
        if (code && SIGNED_OUT_ERRORS.includes(code)) return null;
        throw e;
      }
    });
  }, [auth.isLoading]);

  // Once signed in, the guest session (if there was one) has been handed to the account.
  useEffect(() => {
    if (signedIn) void endGuestSession();
  }, [signedIn]);

  // Who drives this browser. After a browser join Auth0 names the agent in the access token's `act`, so the API says.
  // Only an agent's guest join signs this website in anonymously: that login is a guest, never an account.
  const anonymous = isAnonymousClaims(auth.user as Record<string, unknown> | undefined);
  const anonymousNow = useRef(anonymous);
  anonymousNow.current = anonymous;
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    if (!signedIn) {
      setAgent(null);
      setChecked(false);
      return;
    }
    let live = true;
    void lookUpAgent(() => latest.current.getIdTokenClaims(), anonymousNow.current).then((found) => {
      if (!live) return;
      if (found !== "ended") setAgent(found);
      setChecked(true);
    });
    return () => {
      live = false;
    };
  }, [signedIn]);

  // The Company ended the agent's Session: this browser stops acting for it, and is treated as signed out.
  useEffect(
    () =>
      onSessionEnded(() =>
        setAgent((a) => ({ id: a?.id ?? "", name: a?.name ?? null, state: a?.state ?? (anonymousNow.current ? "guest" : "signed_in"), scopes: [], ended: true })),
      ),
    [],
  );

  const login = useCallback(
    (returnTo?: string) =>
      latest.current.loginWithRedirect({ appState: { returnTo: safeReturnTo(returnTo ?? window.location.pathname + window.location.search) } }),
    [],
  );
  const logout = useCallback(() => {
    void latest.current.logout({ logoutParams: { returnTo: window.location.origin } });
  }, []);

  const session = useMemo<Session>(() => {
    // an anonymous login waits for the lookup, so nothing treats it as a signed-out visitor and starts a sign-in meanwhile
    const pending = auth.isAuthenticated && anonymous && !checked;
    const account = auth.isAuthenticated && !anonymous && !agent?.ended;
    return {
      status: auth.isLoading || pending ? "loading" : account ? "user" : "guest",
      user:
        account && auth.user
          ? { sub: auth.user.sub ?? "", name: auth.user.name ?? null, email: auth.user.email ?? null, picture: auth.user.picture ?? null }
          : null,
      agent,
      login,
      logout,
    };
  }, [auth.isLoading, auth.isAuthenticated, auth.user, anonymous, checked, agent, login, logout]);

  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

interface SessionInfo {
  scopes: string[];
  agent: { id: string; name: string | null; state: "guest" | "signed_in" } | null;
}

/** The acting agent, if any; "ended" when its Session has ended (the `onSessionEnded` listener has already noted it). */
async function lookUpAgent(idClaims: () => Promise<unknown>, anonymous: boolean): Promise<ActingAgent | null | "ended"> {
  try {
    const info = await api<SessionInfo>("/api/session", { auth: "optional" });
    if (info.agent) return { ...info.agent, scopes: info.scopes, ended: false };
  } catch (e) {
    if (isApiError(e, "session_ended")) return "ended";
    const fromIdToken = agentFromClaims((await idClaims().catch(() => undefined)) as Record<string, unknown> | undefined);
    if (fromIdToken) return fromIdToken;
  }
  return anonymous ? { id: "", name: null, state: "guest", scopes: null, ended: false } : null;
}

function NotConfigured() {
  return (
    <main className="mx-auto max-w-xl p-8">
      <h1 className="font-serif text-2xl">Sign-in isn't set up</h1>
      <p className="mt-3">
        This build has no Auth0 settings. Run <code>make -C apps config</code> to write <code>apps/web/.env.local</code> from the
        Terraform outputs, then restart <code>make -C apps dev-web</code>.
      </p>
    </main>
  );
}
