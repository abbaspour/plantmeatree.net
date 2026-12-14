import { Link } from "react-router";
import { useSession } from "../../auth/session.js";
import { ErrorNote, Loading } from "../../components/ui.js";
import { formatDate } from "../../lib/format.js";
import { useMe } from "../../lib/queries.js";

export function ProfileTab() {
  const session = useSession();
  const { data: me, error, isLoading, refetch } = useMe();

  if (isLoading) return <Loading label="Loading your profile" />;
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />;

  const name = me?.name ?? session.user?.name ?? null;
  const email = me?.email ?? session.user?.email ?? null;

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <section className="card p-6 lg:col-span-2" aria-labelledby="profile-title">
        <h2 id="profile-title" className="mb-4 text-xl font-semibold">Your details</h2>
        <dl className="divide-y divide-line">
          <div className="grid grid-cols-3 gap-3 py-3"><dt className="font-semibold">Name</dt><dd className="col-span-2">{name ?? <span className="text-muted">Not set</span>}</dd></div>
          <div className="grid grid-cols-3 gap-3 py-3">
            <dt className="font-semibold">Email</dt>
            <dd className="col-span-2">
              {email ?? <span className="text-muted">Not set</span>}
              {me?.email_verified && <span className="badge ml-2 bg-leaf-100 text-leaf-800">Verified</span>}
            </dd>
          </div>
          {me?.created_at && <div className="grid grid-cols-3 gap-3 py-3"><dt className="font-semibold">Member since</dt><dd className="col-span-2">{formatDate(me.created_at)}</dd></div>}
        </dl>
        <button type="button" className="btn-secondary mt-4" onClick={session.logout}>Sign out</button>
      </section>

      <aside className="card h-fit space-y-3 bg-leaf-50 p-6" aria-label="About your account">
        <h2 className="text-lg font-semibold">One account, everywhere</h2>
        <p className="text-sm text-muted">
          Orders and activity from your assistants, or from before you signed in, appear here too. See exactly who did what under{" "}
          <Link to="/account/history" className="link">History</Link>.
        </p>
      </aside>
    </div>
  );
}
