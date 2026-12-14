import { useEffect, useRef } from "react";
import { parseLoginInitiation } from "@plantmeatree/poppy/join";
import { Link, Navigate, useSearchParams } from "react-router";
import { useSession } from "../auth/session.js";
import { Loading } from "../components/ui.js";
import { config } from "../lib/config.js";
import { safeReturnTo } from "../lib/safe-path.js";

/**
 * The application login URI. Auth0 sends someone here to start a login: for example at the end of an agent's
 * browser join, with `target_link_uri` saying where they were headed. It starts the normal sign-in, then lands there.
 *
 * When Auth0 sent the browser (`iss` is present) the login always starts, even if this website already has one: a join
 * replaces the browser's login with the agent's (Poppy §6), and only a new login picks up its tokens. Otherwise a visitor who
 * is already signed in, or an agent's browser already joined as a guest, just goes on to where they were headed.
 */
export function LoginPage() {
  const session = useSession();
  const [params] = useSearchParams();
  const returnTo = returnPath(params.get("target_link_uri") ?? params.get("returnTo"));
  const foreign = foreignIssuer(params);
  const fromAuth0 = params.has("iss");
  const started = useRef(false);
  const settled = session.status === "user" || (session.status === "guest" && session.agent !== null);

  useEffect(() => {
    if (foreign || started.current || session.status === "loading") return;
    if (fromAuth0 || !settled) {
      started.current = true;
      void session.login(returnTo);
    }
  }, [session, returnTo, foreign, fromAuth0, settled]);

  if (foreign) {
    return (
      <div role="alert" className="page py-16">
        <h1 className="text-xl font-semibold">We didn&rsquo;t sign you in</h1>
        <p className="mt-2 text-sm">This sign-in link was made for another sign-in service, so it wasn&rsquo;t followed.</p>
        <Link className="mt-4 inline-block underline" to="/">Back to plantmeatree</Link>
      </div>
    );
  }
  if (settled && !fromAuth0) return <Navigate to={returnTo} replace />;
  return <Loading label="Taking you to sign in" />;
}

/**
 * Auth0 adds `iss` when it sends someone here (the end of an agent's browser join). One that isn't our issuer names another
 * authorization server, and a login we start must be with ours (Poppy §6), so it is refused. No `iss` is an ordinary login.
 */
function foreignIssuer(params: URLSearchParams): boolean {
  if (!params.has("iss")) return false;
  try {
    const url = new URL(`/login?${params.toString()}`, window.location.origin);
    parseLoginInitiation(url, { issuer: `https://${config.auth0Domain}/`, appOrigin: window.location.origin });
    return false;
  } catch {
    return true;
  }
}

/** `target_link_uri` is a full URL. Keep only its path, and only if it points at this site. */
function returnPath(raw: string | null): string {
  if (!raw) return "/";
  try {
    const u = new URL(raw, window.location.origin);
    return u.origin === window.location.origin ? safeReturnTo(u.pathname + u.search + u.hash) : "/";
  } catch {
    return safeReturnTo(raw);
  }
}
