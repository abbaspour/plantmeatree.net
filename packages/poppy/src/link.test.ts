import { describe, expect, it } from "vitest";
import { linkPoppySession } from "./link.js";
import { MemorySessionStore, type SessionRecord } from "./store.js";

const CLIENT = "https://muse.example/cimd.json";
const agent = { id: CLIENT, sessionId: "sess1", userId: "user1" };
const record = (over: Partial<SessionRecord> = {}): SessionRecord => ({
  client_id: CLIENT, sid: "sess1", user_id: "user1", agent_id: null, protocol_version: "1.0", created_at: "", last_seen_at: "", requests: 1, ended: false, account: null, agent_ref: null, ...over,
});

describe("linkPoppySession (§6: one Session, whether the agent uses the API or its browser)", () => {
  it("finds the Session the agent's browser belongs to", async () => {
    const store = new MemorySessionStore();
    await store.touch(record());
    expect((await linkPoppySession(store, agent, null)).status).toBe("active");
    expect((await linkPoppySession(new MemorySessionStore(), agent, null)).status).toBe("no_record");
  });

  it("can't find it when the token doesn't name the agent's client metadata URL, or its User ID", async () => {
    const store = new MemorySessionStore();
    expect((await linkPoppySession(store, { ...agent, id: "agt_gZameUasxQq5wLiFTW7rxF" }, null)).status).toBe("unlinked");
    expect((await linkPoppySession(store, { ...agent, userId: undefined }, null)).status).toBe("unlinked");
    expect((await linkPoppySession(store, { ...agent, id: "http://muse.example/cimd.json" }, null)).status).toBe("unlinked");
  });

  it("stops for an ended Session, and for a login to another account than the Session's", async () => {
    const store = new MemorySessionStore();
    await store.touch(record({ sid: "ended" }));
    await store.end({ clientId: CLIENT, sid: "ended", userId: "user1" });
    expect((await linkPoppySession(store, { ...agent, sessionId: "ended" }, null)).status).toBe("ended");

    await store.touch(record());
    await store.bind({ clientId: CLIENT, sid: "sess1", userId: "user1" }, "auth0|a");
    expect((await linkPoppySession(store, agent, "auth0|b")).status).toBe("account_mismatch");
    expect((await linkPoppySession(store, agent, "auth0|a")).status).toBe("active");
    // a guest browser carries no account, so there is nothing to mismatch
    expect((await linkPoppySession(store, agent, null)).status).toBe("active");
  });

  it("is keyed by agent, Session and User together", async () => {
    const store = new MemorySessionStore();
    await store.touch(record());
    expect((await linkPoppySession(store, { ...agent, sessionId: "other" }, null)).status).toBe("no_record");
    expect((await linkPoppySession(store, { ...agent, userId: "user2" }, null)).status).toBe("no_record");
  });
});

describe("linkPoppySession when the token names the agent by its Auth0 agent ID", () => {
  const linked = { id: "agt_gZameUasxQq5wLiFTW7rxF", sessionId: "sess1", userId: "user1" };

  it("finds the one Session with that Session ID and User ID, and ties it to the agent ID", async () => {
    const store = new MemorySessionStore();
    await store.touch(record());
    const link = await linkPoppySession(store, linked, null);
    expect(link).toMatchObject({ status: "active", key: { clientId: CLIENT, sid: "sess1", userId: "user1" } });
    expect((await store.get({ clientId: CLIENT, sid: "sess1", userId: "user1" }))?.agent_ref).toBe(linked.id);
    // the same agent again is still let in
    expect((await linkPoppySession(store, linked, null)).status).toBe("active");
  });

  it("won't link a different agent ID to a Session another one has joined", async () => {
    const store = new MemorySessionStore();
    await store.touch(record());
    await linkPoppySession(store, linked, null);
    expect((await linkPoppySession(store, { ...linked, id: "agt_someoneElse" }, null)).status).toBe("unlinked");
  });

  it("won't guess between two Sessions that share a Session ID and User ID", async () => {
    const store = new MemorySessionStore();
    await store.touch(record());
    await store.touch(record({ client_id: "https://other.example/cimd.json" }));
    expect((await linkPoppySession(store, linked, null)).status).toBe("unlinked");
  });

  it("ignores a Session that another agent ID has joined when choosing between two", async () => {
    const store = new MemorySessionStore();
    await store.touch(record());
    await store.touch(record({ client_id: "https://other.example/cimd.json" }));
    await store.bindAgent({ clientId: "https://other.example/cimd.json", sid: "sess1", userId: "user1" }, "agt_theirs");
    expect(await linkPoppySession(store, linked, null)).toMatchObject({ status: "active", key: { clientId: CLIENT } });
  });

  it("has nothing to link when no Session matches, and still stops for an ended Session or another account", async () => {
    const store = new MemorySessionStore();
    expect((await linkPoppySession(store, linked, null)).status).toBe("unlinked");
    await store.touch(record());
    await store.bind({ clientId: CLIENT, sid: "sess1", userId: "user1" }, "auth0|a");
    expect((await linkPoppySession(store, linked, "auth0|b")).status).toBe("account_mismatch");
    await store.end({ clientId: CLIENT, sid: "sess1", userId: "user1" });
    expect((await linkPoppySession(store, linked, null)).status).toBe("ended");
  });

  it("needs the User ID the agent gave", async () => {
    const store = new MemorySessionStore();
    await store.touch(record());
    expect((await linkPoppySession(store, { ...linked, userId: undefined }, null)).status).toBe("unlinked");
  });
});
