import { CHANNELS, INTERACTION_ACTIONS } from "@plantmeatree/shared";
import { useState } from "react";
import { ErrorNote, Loading } from "../../components/ui.js";
import { channelLabel, channelTone, channelWho } from "../../lib/channels.js";
import { formatDateTime, sentence } from "../../lib/format.js";
import { useHistory } from "../../lib/queries.js";
import type { InteractionRow } from "../../lib/types.js";

/** Who did it: the agent's name if there is one ("Claude"), else how it reached us ("Website"). */
export function WhoCell({ row }: { row: InteractionRow }) {
  return (
    <div>
      <span className={`badge ${channelTone(row.channel)}`}>{channelWho(row.channel, row.agent_name)}</span>
      <p className="mt-1 text-xs text-muted">
        {row.agent_name ? `${channelLabel(row.channel)} · ` : ""}
        {row.signed_in ? "Signed in" : "As a guest"}
        {row.verified && row.agent_name && (
          <span title="This agent proved who it is" className="ml-1 font-semibold text-leaf-700">
            <span aria-hidden>✓ </span>verified
          </span>
        )}
      </p>
    </div>
  );
}

export function HistoryTab() {
  const [channel, setChannel] = useState("");
  const [action, setAction] = useState("");
  const history = useHistory({ channel: channel || undefined, action: action || undefined });
  const rows = history.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <section aria-labelledby="history-title">
      <h2 id="history-title" className="text-xl font-semibold">Everything done on your account</h2>
      <p className="mt-2 max-w-2xl text-muted">
        Whether you did it on this website or an assistant did it for you, and including what you did as a guest before signing in.
      </p>

      <form className="my-6 grid gap-4 sm:grid-cols-2 lg:max-w-xl" onSubmit={(e) => e.preventDefault()} aria-label="Filter history">
        <div>
          <label htmlFor="h-channel" className="label">Done through</label>
          <select id="h-channel" className="field" value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="">Anything</option>
            {CHANNELS.map((c) => <option key={c} value={c}>{channelLabel(c)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="h-action" className="label">What happened</label>
          <select id="h-action" className="field" value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">Anything</option>
            {INTERACTION_ACTIONS.map((a) => <option key={a} value={a}>{sentence(a)}</option>)}
          </select>
        </div>
      </form>

      {history.isLoading && <Loading label="Loading your history" />}
      {history.error && <ErrorNote error={history.error} onRetry={() => void history.refetch()} />}

      {history.data && rows.length === 0 && (
        <div className="card p-8 text-center text-muted">
          {channel || action ? "Nothing matches those filters." : "Nothing yet. Add a tree to your cart and it will show up here."}
        </div>
      )}

      {rows.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <caption className="sr-only">Your activity, newest first</caption>
            <thead className="border-b border-line bg-leaf-50 text-xs uppercase tracking-wide text-muted">
              <tr>
                <th scope="col" className="px-4 py-3">When</th>
                <th scope="col" className="px-4 py-3">Who</th>
                <th scope="col" className="px-4 py-3">What</th>
                <th scope="col" className="px-4 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="whitespace-nowrap px-4 py-3">{formatDateTime(r.occurred_at)}</td>
                  <td className="px-4 py-3"><WhoCell row={r} /></td>
                  <td className="px-4 py-3 font-medium">{sentence(r.action)}</td>
                  <td className="px-4 py-3 text-muted">{r.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {history.hasNextPage && (
        <div className="mt-6 text-center">
          <button type="button" className="btn-secondary" onClick={() => void history.fetchNextPage()} disabled={history.isFetchingNextPage}>
            {history.isFetchingNextPage ? "Loading…" : "Show older activity"}
          </button>
        </div>
      )}
    </section>
  );
}
