/**
 * post-login: give agents a refresh token when they don't ask for one.
 *
 * Without a refresh token they would have to send the person back through sign-in whenever the access token expires.
 * Two kinds of agent qualify:
 *   - Personal agents (Poppy): any client linked to an agent record, signing in to one of our Poppy APIs.
 *   - UCP platforms (Google): Google's account linking never asks for offline_access. Only the clients listed, and
 *     only for the UCP API.
 *
 * Source: Auth0 docs, "Add the refresh token Action"; ucp-tenant-setup.md, section 5. It must be the LAST Action.
 * Secrets: POPPY_APIS = comma-separated API identifiers; UCP_CLIENTS = comma-separated client IDs; UCP_API = the
 * UCP API identifier.
 */
const list = (s) => (s || '').split(',').map((x) => x.trim()).filter(Boolean);

exports.onExecutePostLogin = async (event, api) => {
  const audience = event.resource_server && event.resource_server.identifier;
  if (!audience) return;

  const targetScopes = (event.transaction && event.transaction.target_scopes) || [];
  if (targetScopes.includes('offline_access')) return;

  const secrets = event.secrets || {};
  // An agent is acting when the client is linked to an agent record
  const poppyAgent = Boolean(event.agent && event.agent.agent_id) && list(secrets.POPPY_APIS).includes(audience);
  const ucpPlatform =
    Boolean(secrets.UCP_API) && audience === secrets.UCP_API &&
    list(secrets.UCP_CLIENTS).includes(event.client && event.client.client_id);
  if (!poppyAgent && !ucpPlatform) return;

  api.transaction.addTargetScope('offline_access');
};
