const test = require('node:test');
const assert = require('node:assert/strict');
const linkAnonymous = require('./link-anonymous.js');
const adminGuard = require('./admin-guard.js');

test('link-anonymous sets the claim on both tokens', async () => {
  const claims = [];
  const api = {
    idToken: { setCustomClaim: (k, v) => claims.push(['id', k, v]) },
    accessToken: { setCustomClaim: (k, v) => claims.push(['access', k, v]) },
  };
  await linkAnonymous.onExecutePostLogin({ anonymous_session: { user_id: 'anon@1234' } }, api);
  assert.deepEqual(claims, [
    ['id', 'https://plantmeatree.net/anon_sub', 'anon@1234'],
    ['access', 'https://plantmeatree.net/anon_sub', 'anon@1234'],
  ]);
});

test('link-anonymous does nothing without an anonymous session', async () => {
  const api = {
    idToken: { setCustomClaim: () => assert.fail('no claim expected') },
    accessToken: { setCustomClaim: () => assert.fail('no claim expected') },
  };
  await linkAnonymous.onExecutePostLogin({}, api);
});

function guardCase(clientId, connection) {
  const denies = [];
  const api = { access: { deny: (code) => denies.push(code) } };
  const event = { client: { client_id: clientId }, connection: { name: connection }, secrets: { ADMIN_CLIENT_ID: 'admin-app' } };
  return adminGuard.onExecutePostLogin(event, api).then(() => denies);
}

test('admin-guard allows each client with its own population', async () => {
  assert.deepEqual(await guardCase('admin-app', 'admins'), []);
  assert.deepEqual(await guardCase('web-app', 'customers'), []);
  assert.deepEqual(await guardCase('web-app', 'google-oauth2'), []);
});

test('admin-guard lets a token exchange with no connection through, for a customer client', async () => {
  const denies = [];
  const api = { access: { deny: (code) => denies.push(code) } };
  await adminGuard.onExecutePostLogin({ client: { client_id: 'mcp-obo' }, secrets: { ADMIN_CLIENT_ID: 'admin-app' } }, api);
  assert.deepEqual(denies, []);
});

test('admin-guard denies crossing the populations', async () => {
  assert.deepEqual(await guardCase('admin-app', 'customers'), ['wrong_audience']);
  assert.deepEqual(await guardCase('web-app', 'admins'), ['wrong_audience']);
});

const profileClaims = require('./profile-claims.js');

test('profile-claims adds email, verification and name to the access token only', async () => {
  const claims = {};
  const api = { accessToken: { setCustomClaim: (k, v) => { claims[k] = v; } } };
  await profileClaims.onExecutePostLogin({ user: { email: 'a@b.co', email_verified: true, name: 'Ann' } }, api);
  assert.deepEqual(claims, {
    'https://plantmeatree.net/email': 'a@b.co',
    'https://plantmeatree.net/email_verified': true,
    'https://plantmeatree.net/name': 'Ann',
  });
});

test('profile-claims never marks an email verified unless Auth0 did', async () => {
  const claims = {};
  const api = { accessToken: { setCustomClaim: (k, v) => { claims[k] = v; } } };
  await profileClaims.onExecutePostLogin({ user: { email: 'a@b.co', email_verified: 'true' } }, api);
  assert.equal(claims['https://plantmeatree.net/email_verified'], false);
  assert.equal('https://plantmeatree.net/name' in claims, false);
});

test('profile-claims does nothing for a user without an email', async () => {
  const api = { accessToken: { setCustomClaim: () => assert.fail('no claim expected') } };
  await profileClaims.onExecutePostLogin({ user: {} }, api);
});

const poppyRefresh = require('./poppy-refresh-token.js');

function refreshCase({ agent, audience, scopes = ['openid'], apis = 'https://a.test,https://b.test/mcp', clientId = 'some-client', ucpClients = 'gemini-1', ucpApi = 'https://a.test' }) {
  const added = [];
  const api = { transaction: { addTargetScope: (s) => added.push(s) } };
  const event = {
    agent,
    client: { client_id: clientId },
    resource_server: audience ? { identifier: audience } : undefined,
    transaction: { target_scopes: scopes },
    secrets: { POPPY_APIS: apis, UCP_CLIENTS: ucpClients, UCP_API: ucpApi },
  };
  return poppyRefresh.onExecutePostLogin(event, api).then(() => added);
}

test('poppy-refresh-token adds offline_access when an agent signs in to a Poppy API', async () => {
  assert.deepEqual(await refreshCase({ agent: { agent_id: 'agt_1' }, audience: 'https://a.test' }), ['offline_access']);
  assert.deepEqual(await refreshCase({ agent: { agent_id: 'agt_1' }, audience: 'https://b.test/mcp' }), ['offline_access']);
});

test('poppy-refresh-token leaves people, other APIs and existing requests alone', async () => {
  assert.deepEqual(await refreshCase({ agent: undefined, audience: 'https://a.test' }), []);
  assert.deepEqual(await refreshCase({ agent: {}, audience: 'https://a.test' }), []);
  assert.deepEqual(await refreshCase({ agent: { agent_id: 'agt_1' }, audience: 'https://other.test' }), []);
  assert.deepEqual(await refreshCase({ agent: { agent_id: 'agt_1' }, audience: undefined }), []);
  assert.deepEqual(await refreshCase({ agent: { agent_id: 'agt_1' }, audience: 'https://a.test', scopes: ['openid', 'offline_access'] }), []);
});

test('poppy-refresh-token with no POPPY_APIS secret does nothing', async () => {
  assert.deepEqual(await refreshCase({ agent: { agent_id: 'agt_1' }, audience: 'https://a.test', apis: '' }), []);
});

test('poppy-refresh-token adds offline_access for a listed UCP platform signing in to the UCP API', async () => {
  assert.deepEqual(await refreshCase({ clientId: 'gemini-1', audience: 'https://a.test' }), ['offline_access']);
  assert.deepEqual(await refreshCase({ clientId: 'gemini-1', audience: 'https://a.test', ucpClients: 'other, gemini-1' }), ['offline_access']);
});

test('poppy-refresh-token leaves other clients, other APIs and an empty UCP list alone', async () => {
  assert.deepEqual(await refreshCase({ clientId: 'not-listed', audience: 'https://a.test' }), []);
  assert.deepEqual(await refreshCase({ clientId: 'gemini-1', audience: 'https://b.test/mcp' }), []);
  assert.deepEqual(await refreshCase({ clientId: 'gemini-1', audience: 'https://a.test', ucpClients: '' }), []);
  assert.deepEqual(await refreshCase({ clientId: 'gemini-1', audience: 'https://a.test', ucpApi: '' }), []);
  assert.deepEqual(await refreshCase({ clientId: 'gemini-1', audience: 'https://a.test', scopes: ['openid', 'offline_access'] }), []);
});
