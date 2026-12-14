import { agentName, displayName, useSession } from "../auth/session.js";

/** Shown when an AI agent is driving this browser (a Poppy browser join), so the person knows who is acting. */
export function AgentBanner() {
  const { agent, user } = useSession();
  if (!agent) return null;
  const name = agentName(agent);
  if (agent.ended) {
    return (
      <div role="alert" className="border-b border-red-300 bg-red-100 text-red-950">
        <p className="page py-2 text-sm font-medium">
          {name}&rsquo;s Session has ended, so this browser has stopped acting for it. {name} can start a new Session and join again.
        </p>
      </div>
    );
  }
  const person = displayName(user);
  return (
    <div role="status" className="border-b border-amber-300 bg-amber-100 text-amber-950">
      <p className="page flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm font-medium">
        <span className="rounded bg-amber-300 px-2 py-0.5 text-xs font-bold uppercase tracking-wide">Agentic mode</span>
        <span>
          {agent.state === "guest"
            ? `${name} is browsing this site as a guest, signed out.`
            : `${name} is acting on your behalf${person ? `, ${person}` : ""}.`}{" "}
          What it does here shows up in your history.
        </span>
      </p>
    </div>
  );
}

/** What the page offers in place of something the acting agent may not do. */
export function NotForAgent({ what }: { what: string }) {
  const { agent } = useSession();
  if (!agent) return null;
  const name = agentName(agent);
  return (
    <p role="note" className="card p-5 text-sm">
      {agent.ended ? `This browser has stopped acting for ${name}, so it can't ${what} here.` : `${name} wasn't given permission to ${what} here.`}
    </p>
  );
}
