/**
 * post-login: one customer, one `sub`.
 *
 * - A login without a verified email is denied.
 * - If another customer user has the same verified email, the two are linked silently. The OLDEST user stays
 *   primary, and `setPrimaryUser` makes this same login return the older user's `sub`.
 * - Only customer connections take part. The `admins` connection is never linked.
 * - Only candidates whose own email is verified are linked, so nobody can take over an account by
 *   registering its address on a provider that doesn't verify emails.
 * - If linking fails, the login is denied. A second `sub` is worse than a failed login.
 *
 * Secrets: LINKER_DOMAIN (canonical tenant domain, not the custom domain), LINKER_CLIENT_ID,
 * LINKER_CLIENT_SECRET (the machine-to-machine client with read:users and update:users).
 */

const CUSTOMER_CONNECTIONS = new Set(['customers', 'google-oauth2', 'facebook']);
const CHECKED_FLAG = 'email_link_checked';
const TOKEN_CACHE_KEY = 'linker-mgmt-token';

async function mgmtToken(event, api) {
  const cached = api.cache.get(TOKEN_CACHE_KEY);
  if (cached && cached.value) return cached.value;

  const domain = event.secrets.LINKER_DOMAIN;
  const res = await fetch(`https://${domain}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credentials',
      client_id: event.secrets.LINKER_CLIENT_ID,
      client_secret: event.secrets.LINKER_CLIENT_SECRET,
      audience: `https://${domain}/api/v2/`,
    }),
  });
  if (!res.ok) throw new Error(`management token failed: ${res.status}`);
  const body = await res.json();
  // Keep the token for a little less than its lifetime.
  const ttl = Math.max(((body.expires_in || 300) - 60) * 1000, 30000);
  api.cache.set(TOKEN_CACHE_KEY, body.access_token, { ttl });
  return body.access_token;
}

async function mgmt(event, token, method, path, body) {
  const res = await fetch(`https://${event.secrets.LINKER_DOMAIN}/api/v2${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}

function isCustomer(user) {
  const first = user.identities && user.identities[0];
  return Boolean(first) && CUSTOMER_CONNECTIONS.has(first.connection);
}

exports.onExecutePostLogin = async (event, api) => {
  // Admins, and anything that is not a customer connection, are out of scope.
  // A token exchange (the MCP server acting for a customer) may carry no connection: the login that made its token was checked
  if (!event.connection || !CUSTOMER_CONNECTIONS.has(event.connection.name)) return;

  const me = event.user;
  if (!me.email || me.email_verified !== true) {
    api.access.deny('email_not_verified', 'Your email address must be verified to sign in.');
    return;
  }

  // Already checked on an earlier login, or already merged: nothing to do.
  if (me.app_metadata && me.app_metadata[CHECKED_FLAG] === true) return;
  if (Array.isArray(me.identities) && me.identities.length > 1) return;

  try {
    const token = await mgmtToken(event, api);
    const email = encodeURIComponent(me.email.toLowerCase());
    const res = await mgmt(event, token, 'GET', `/users-by-email?email=${email}`);
    if (!res.ok) throw new Error(`users-by-email failed: ${res.status}`);
    const found = await res.json();

    const others = found.filter(
      (u) => u.user_id !== me.user_id && u.email_verified === true && isCustomer(u),
    );

    if (others.length === 0) {
      api.user.setAppMetadata(CHECKED_FLAG, true);
      return;
    }

    // Oldest first. The oldest of everyone involved becomes the primary.
    const everyone = [
      ...others,
      { user_id: me.user_id, created_at: me.created_at, identities: me.identities, self: true },
    ].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    const primary = everyone[0];
    const secondaries = everyone.slice(1);

    if (others.length > 1) {
      console.warn(`more than one existing user has this email; linking all into ${primary.user_id}`);
    }

    for (const s of secondaries) {
      const identity = s.identities[0];
      const link = await mgmt(event, token, 'POST', `/users/${encodeURIComponent(primary.user_id)}/identities`, {
        provider: identity.provider,
        user_id: identity.user_id,
      });
      // 409 means a concurrent first login already linked it.
      if (!link.ok && link.status !== 409) throw new Error(`link failed: ${link.status}`);
    }

    if (!primary.self) api.authentication.setPrimaryUser(primary.user_id);
  } catch (err) {
    console.error(`account linking failed: ${err.message}`);
    api.access.deny('link_failed', 'We could not finish signing you in. Please try again.');
  }
};

exports.CUSTOMER_CONNECTIONS = CUSTOMER_CONNECTIONS;
