// Run with: node --test tf/actions/
const test = require('node:test');
const assert = require('node:assert/strict');
const { onExecutePostLogin } = require('./link-by-verified-email.js');

function makeApi() {
  const calls = { deny: [], primary: [], appMeta: [] };
  const store = new Map();
  return {
    calls,
    access: { deny: (code, reason) => calls.deny.push({ code, reason }) },
    authentication: { setPrimaryUser: (id) => calls.primary.push(id) },
    user: { setAppMetadata: (k, v) => calls.appMeta.push([k, v]) },
    cache: {
      get: (k) => (store.has(k) ? { value: store.get(k) } : undefined),
      set: (k, v) => store.set(k, v),
    },
  };
}

function makeEvent(overrides = {}) {
  return {
    connection: { name: 'google-oauth2' },
    user: {
      user_id: 'google-oauth2|new',
      email: 'Sam@Example.com',
      email_verified: true,
      created_at: '2026-12-02T00:00:00.000Z',
      identities: [{ connection: 'google-oauth2', provider: 'google-oauth2', user_id: 'new' }],
      app_metadata: {},
    },
    secrets: { LINKER_DOMAIN: 'plantmeatree.au.auth0.com', LINKER_CLIENT_ID: 'id', LINKER_CLIENT_SECRET: 's' },
    ...overrides,
  };
}

const older = {
  user_id: 'auth0|old',
  email: 'sam@example.com',
  email_verified: true,
  created_at: '2026-01-01T00:00:00.000Z',
  identities: [{ connection: 'customers', provider: 'auth0', user_id: 'old' }],
};

/** Replaces global fetch; records every request and answers from `routes`. */
function mockFetch(routes) {
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    const key = `${init.method || 'GET'} ${u.pathname}`;
    requests.push({ key, search: u.search, body: init.body ? JSON.parse(init.body) : undefined });
    const handler = routes[key];
    if (!handler) throw new Error(`unexpected request ${key}`);
    const { status = 200, json = {} } = handler(init);
    return { ok: status >= 200 && status < 300, status, json: async () => json };
  };
  return requests;
}

const tokenRoute = { 'POST /oauth/token': () => ({ json: { access_token: 'tok', expires_in: 600 } }) };

test('denies a login whose email is not verified', async () => {
  const api = makeApi();
  const event = makeEvent();
  event.user.email_verified = false;
  const requests = mockFetch({});
  await onExecutePostLogin(event, api);
  assert.equal(api.calls.deny[0].code, 'email_not_verified');
  assert.equal(requests.length, 0);
});

test('denies a login with no email at all', async () => {
  const api = makeApi();
  const event = makeEvent();
  delete event.user.email;
  mockFetch({});
  await onExecutePostLogin(event, api);
  assert.equal(api.calls.deny[0].code, 'email_not_verified');
});

test('ignores the admins connection, verified or not', async () => {
  const api = makeApi();
  const event = makeEvent({ connection: { name: 'admins' } });
  event.user.email_verified = false;
  const requests = mockFetch({});
  await onExecutePostLogin(event, api);
  assert.equal(api.calls.deny.length, 0);
  assert.equal(requests.length, 0);
});

test('leaves a token exchange with no connection alone (the MCP server acting for a customer)', async () => {
  const api = makeApi();
  const event = makeEvent({ connection: undefined });
  const requests = mockFetch({});
  await onExecutePostLogin(event, api);
  assert.equal(api.calls.deny.length, 0);
  assert.equal(requests.length, 0);
});

test('links into the older user and makes it primary', async () => {
  const api = makeApi();
  const requests = mockFetch({
    ...tokenRoute,
    'GET /api/v2/users-by-email': () => ({ json: [older, { ...older, user_id: 'google-oauth2|new', created_at: '2026-12-02T00:00:00.000Z' }] }),
    'POST /api/v2/users/auth0%7Cold/identities': () => ({ status: 201, json: [] }),
  });
  await onExecutePostLogin(makeEvent(), api);
  assert.deepEqual(api.calls.primary, ['auth0|old']);
  assert.equal(api.calls.deny.length, 0);
  const link = requests.find((r) => r.key.startsWith('POST /api/v2/users/'));
  assert.deepEqual(link.body, { provider: 'google-oauth2', user_id: 'new' });
  assert.match(requests.find((r) => r.key.startsWith('GET')).search, /email=sam%40example\.com/);
});

test('never links to an existing user whose email is unverified', async () => {
  const api = makeApi();
  const requests = mockFetch({
    ...tokenRoute,
    'GET /api/v2/users-by-email': () => ({ json: [{ ...older, email_verified: false }] }),
  });
  await onExecutePostLogin(makeEvent(), api);
  assert.equal(requests.some((r) => r.key.startsWith('POST /api/v2/users/')), false);
  assert.deepEqual(api.calls.appMeta, [['email_link_checked', true]]);
  assert.equal(api.calls.primary.length, 0);
});

test('never links to an admin user', async () => {
  const api = makeApi();
  const admin = { ...older, user_id: 'auth0|admin', identities: [{ connection: 'admins', provider: 'auth0', user_id: 'admin' }] };
  const requests = mockFetch({ ...tokenRoute, 'GET /api/v2/users-by-email': () => ({ json: [admin] }) });
  await onExecutePostLogin(makeEvent(), api);
  assert.equal(requests.some((r) => r.key.startsWith('POST /api/v2/users/')), false);
  assert.equal(api.calls.primary.length, 0);
});

test('no match: marks the user as checked and does nothing else', async () => {
  const api = makeApi();
  mockFetch({ ...tokenRoute, 'GET /api/v2/users-by-email': () => ({ json: [] }) });
  await onExecutePostLogin(makeEvent(), api);
  assert.deepEqual(api.calls.appMeta, [['email_link_checked', true]]);
  assert.equal(api.calls.deny.length, 0);
});

test('skips the search when already checked or already merged', async () => {
  const api = makeApi();
  const requests = mockFetch({});
  const checked = makeEvent();
  checked.user.app_metadata = { email_link_checked: true };
  await onExecutePostLogin(checked, api);
  const merged = makeEvent();
  merged.user.identities.push({ connection: 'customers', provider: 'auth0', user_id: 'x' });
  await onExecutePostLogin(merged, api);
  assert.equal(requests.length, 0);
});

test('several older users: links every one into the oldest', async () => {
  const api = makeApi();
  const oldest = { ...older, user_id: 'auth0|oldest', created_at: '2025-01-01T00:00:00.000Z' };
  const requests = mockFetch({
    ...tokenRoute,
    'GET /api/v2/users-by-email': () => ({ json: [older, oldest] }),
    'POST /api/v2/users/auth0%7Coldest/identities': () => ({ status: 201, json: [] }),
  });
  await onExecutePostLogin(makeEvent(), api);
  assert.equal(requests.filter((r) => r.key.startsWith('POST /api/v2/users/')).length, 2);
  assert.deepEqual(api.calls.primary, ['auth0|oldest']);
});

test('a 409 from a concurrent first login counts as success', async () => {
  const api = makeApi();
  mockFetch({
    ...tokenRoute,
    'GET /api/v2/users-by-email': () => ({ json: [older] }),
    'POST /api/v2/users/auth0%7Cold/identities': () => ({ status: 409 }),
  });
  await onExecutePostLogin(makeEvent(), api);
  assert.equal(api.calls.deny.length, 0);
  assert.deepEqual(api.calls.primary, ['auth0|old']);
});

test('denies the login when the management API fails', async () => {
  const api = makeApi();
  mockFetch({ ...tokenRoute, 'GET /api/v2/users-by-email': () => ({ status: 500 }) });
  await onExecutePostLogin(makeEvent(), api);
  assert.equal(api.calls.deny[0].code, 'link_failed');
  assert.equal(api.calls.primary.length, 0);
});
