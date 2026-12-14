import { type ReactNode, useEffect } from "react";
import { useLocation } from "react-router";
import { Loading } from "../components/ui.js";
import { agentName, useSession } from "./session.js";

/**
 * Sends a signed-out visitor to sign in, and brings them back to the page they asked for. An agent's browser that joined as a
 * guest (or whose Session ended) is never sent to sign in: its login is the agent's, done through the agent (Poppy §6), and a
 * sign-in started here would come straight back as the same guest.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const session = useSession();
  const location = useLocation();
  const returnTo = location.pathname + location.search;
  const agentGuest = session.status === "guest" && session.agent !== null;

  useEffect(() => {
    if (session.status === "guest" && !agentGuest) void session.login(returnTo);
  }, [session, returnTo, agentGuest]);

  if (agentGuest) {
    const name = agentName(session.agent!);
    return (
      <div role="note" className="page py-16">
        <h1 className="text-xl font-semibold">No account here</h1>
        <p className="mt-2 text-sm">
          {session.agent!.ended
            ? `This browser has stopped acting for ${name}.`
            : `${name} is browsing as a guest, so there's no account to show. To use one, ${name} signs in and joins this browser again.`}
        </p>
      </div>
    );
  }
  if (session.status !== "user") return <Loading label={session.status === "guest" ? "Taking you to sign in" : "Loading"} />;
  return <>{children}</>;
}
