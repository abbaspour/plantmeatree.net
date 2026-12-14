-- plantmeatree D1 schema, v1.
-- Timestamps are ISO-8601 UTC text (sortable). Money is integer cents in AUD, GST-inclusive.
-- JSON columns are TEXT guarded by json_valid().

CREATE TABLE products (
  id                TEXT PRIMARY KEY,
  slug              TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  botanical_name    TEXT NOT NULL,
  short_description TEXT NOT NULL,
  description_md    TEXT NOT NULL,
  price_cents       INTEGER NOT NULL CHECK (price_cents > 0),
  currency          TEXT NOT NULL DEFAULT 'AUD' CHECK (currency = 'AUD'),
  image_key         TEXT,
  image_alt         TEXT,
  image_credit      TEXT,
  attributes        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attributes)),
  active            INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  sort              INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_products_active_sort ON products (active, sort);

-- Created just in time on the first authenticated request. `sub` is the Auth0 primary user id.
CREATE TABLE users (
  sub            TEXT PRIMARY KEY,
  email          TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  name           TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Aliases that resolve to a user: anonymous sessions, Poppy users, UCP/MCP guests, verified emails.
CREATE TABLE identities (
  alias_type TEXT NOT NULL CHECK (alias_type IN ('auth0_anon', 'poppy_user', 'ucp_guest', 'mcp_guest', 'email')),
  alias_id   TEXT NOT NULL,
  user_sub   TEXT NOT NULL REFERENCES users (sub),
  source     TEXT NOT NULL,
  linked_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (alias_type, alias_id)
);
CREATE INDEX idx_identities_user ON identities (user_sub);

-- A cart belongs to one owner. owner_type 'user' uses the Auth0 sub; the others use the alias id.
CREATE TABLE carts (
  id         TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('user', 'anon', 'poppy', 'agent')),
  owner_id   TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'checked_out', 'merged', 'abandoned')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
-- At most one open cart per owner.
CREATE UNIQUE INDEX idx_carts_open_owner ON carts (owner_type, owner_id) WHERE status = 'open';

CREATE TABLE cart_items (
  id             TEXT PRIMARY KEY,
  cart_id        TEXT NOT NULL REFERENCES carts (id) ON DELETE CASCADE,
  product_id     TEXT NOT NULL REFERENCES products (id),
  quantity       INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 100),
  gift_note      TEXT CHECK (gift_note IS NULL OR length(gift_note) <= 280),
  recipient_name TEXT CHECK (recipient_name IS NULL OR length(recipient_name) <= 80),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_cart_items_cart ON cart_items (cart_id);

-- Shared by every channel. Status follows UCP's checkout lifecycle.
CREATE TABLE checkouts (
  id                         TEXT PRIMARY KEY,
  cart_id                    TEXT NOT NULL REFERENCES carts (id),
  channel                    TEXT NOT NULL,
  agent_id                   TEXT,
  agent_name                 TEXT,
  agent_verified             INTEGER NOT NULL DEFAULT 0 CHECK (agent_verified IN (0, 1)),
  status                     TEXT NOT NULL DEFAULT 'incomplete'
                             CHECK (status IN ('incomplete', 'requires_escalation', 'ready_for_complete', 'completed', 'canceled')),
  buyer                      TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(buyer)),
  subtotal_cents             INTEGER NOT NULL,
  gst_cents                  INTEGER NOT NULL,
  total_cents                INTEGER NOT NULL,
  continue_url               TEXT,
  stripe_checkout_session_id TEXT UNIQUE,
  expires_at                 TEXT NOT NULL,
  created_at                 TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at                 TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_checkouts_cart ON checkouts (cart_id);

-- Human order ids ('PMT-2026-000123') are built from this counter so concurrent orders can't collide.
CREATE TABLE counters (
  name  TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

CREATE TABLE orders (
  id                       TEXT PRIMARY KEY,
  checkout_id              TEXT UNIQUE REFERENCES checkouts (id),
  user_sub                 TEXT REFERENCES users (sub),
  guest_email              TEXT,
  guest_name               TEXT,
  channel                  TEXT NOT NULL,
  agent_id                 TEXT,
  status                   TEXT NOT NULL DEFAULT 'pending_payment'
                           CHECK (status IN ('pending_payment', 'paid', 'scheduled', 'planted', 'cancelled', 'refunded')),
  subtotal_cents           INTEGER NOT NULL,
  gst_cents                INTEGER NOT NULL,
  total_cents              INTEGER NOT NULL,
  stripe_payment_intent_id TEXT UNIQUE,
  stripe_invoice_id        TEXT,
  invoice_pdf_url          TEXT,
  paid_at                  TEXT,
  created_at               TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at               TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_orders_user ON orders (user_sub, created_at DESC);
CREATE INDEX idx_orders_guest_email ON orders (guest_email);

-- Snapshot of what was bought: later price or name changes never alter a past order.
CREATE TABLE order_items (
  id                  TEXT PRIMARY KEY,
  order_id            TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  product_id          TEXT NOT NULL,
  product_name        TEXT NOT NULL,
  botanical_name      TEXT NOT NULL,
  unit_price_cents    INTEGER NOT NULL,
  quantity            INTEGER NOT NULL CHECK (quantity >= 1),
  gift_note           TEXT,
  recipient_name      TEXT
);
CREATE INDEX idx_order_items_order ON order_items (order_id);

-- History of what each user or agent did. subject_type/subject_id say who; channel/agent_id say how.
CREATE TABLE interactions (
  id            TEXT PRIMARY KEY,
  occurred_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  subject_type  TEXT NOT NULL CHECK (subject_type IN ('user', 'anon', 'poppy_user', 'ucp_guest', 'mcp_guest')),
  subject_id    TEXT NOT NULL,
  channel       TEXT NOT NULL CHECK (channel IN ('web', 'web_agent', 'mcp', 'ucp', 'poppy', 'poppy_browser')),
  agent_id      TEXT,
  agent_name    TEXT,
  verified      INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
  signed_in     INTEGER NOT NULL DEFAULT 0 CHECK (signed_in IN (0, 1)),
  action        TEXT NOT NULL,
  resource_type TEXT,
  resource_id   TEXT,
  summary       TEXT NOT NULL,
  request_id    TEXT,
  user_agent    TEXT,
  ip_hash       TEXT
);
CREATE INDEX idx_interactions_subject ON interactions (subject_type, subject_id, occurred_at DESC);
CREATE INDEX idx_interactions_time ON interactions (occurred_at);

-- Poppy Sessions, keyed the way the spec says: client_id + sid + User ID. D1 keeps updates atomic.
CREATE TABLE poppy_sessions (
  client_id    TEXT NOT NULL,
  sid          TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  agent_id     TEXT,
  account_sub  TEXT,
  ended        INTEGER NOT NULL DEFAULT 0 CHECK (ended IN (0, 1)),
  cart_id      TEXT REFERENCES carts (id),
  protocol_version TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  requests     INTEGER NOT NULL DEFAULT 0,
  -- A browser join that names the agent by its Auth0 agent ID (not its client metadata URL) is tied to the Session the first
  -- time, so another agent that learns the Session ID and User ID can't join it too.
  agent_ref    TEXT,
  -- When an agent's browser first acted in the Session, as a guest, and first as the signed-in person: each set once,
  -- atomically, so each `browser.joined` is recorded once however many requests the browser makes at the same time.
  browser_joined_at TEXT,
  browser_joined_signed_in_at TEXT,
  PRIMARY KEY (client_id, sid, user_id)
);
CREATE INDEX idx_poppy_sessions_seen ON poppy_sessions (last_seen_at);

-- UCP Idempotency-Key: a replay returns the stored response, a different body is a conflict. 48h TTL by cron.
CREATE TABLE idempotency (
  scope        TEXT NOT NULL,
  key          TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status       INTEGER NOT NULL,
  response     TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (scope, key)
);

CREATE TABLE stripe_events (
  id           TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  processed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Email delivery with retry by cron.
CREATE TABLE outbox (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL,
  to_email        TEXT NOT NULL,
  payload         TEXT NOT NULL CHECK (json_valid(payload)),
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_error      TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_outbox_due ON outbox (status, next_attempt_at);

-- Poppy section 9.3 reports. Text is data, never instructions. 90-day retention by cron. A report from a Session whose header
-- wasn't verified is kept, but not attributed to anyone: client_id, sid and user_id are then null.
CREATE TABLE feedback (
  id          TEXT PRIMARY KEY,
  client_id   TEXT,
  sid         TEXT,
  user_id     TEXT,
  task        TEXT NOT NULL CHECK (length(task) <= 200),
  description TEXT NOT NULL CHECK (length(description) <= 2000),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_feedback_created ON feedback (created_at);
