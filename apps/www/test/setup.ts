import { applyD1Migrations, env } from "cloudflare:test";

type Migrations = Parameters<typeof applyD1Migrations>[1];
const bindings = env as unknown as { TEST_MIGRATIONS: Migrations; TEST_SEED: Migrations };

// Every test file starts from the real schema and the real seed catalogue (db/migrations, db/seed).
await applyD1Migrations(env.DB, bindings.TEST_MIGRATIONS);
await applyD1Migrations(env.DB, bindings.TEST_SEED);
