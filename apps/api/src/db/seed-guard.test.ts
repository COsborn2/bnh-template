import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { decideSeed, type SeedEnv } from "./seed-guard.js";

const DEFAULT = "default-seed-password";
const LOCAL = "postgresql://postgres:postgres@localhost:5433/app";
const REMOTE = "postgresql://u@db.example.com:5432/app";

/**
 * The environment keys decideSeed reads, recorded through a proxy while it
 * decides one environment for each of its answers, so a key that only one
 * branch reads is still seen.
 */
function keysDecideSeedReads(): string[] {
  const envs: SeedEnv[] = [
    {},
    { DATABASE_URL: LOCAL },
    { DATABASE_URL: LOCAL, SEED_USER_PASSWORD: "mine" },
    { DATABASE_URL: LOCAL, NODE_ENV: "production" },
    { DATABASE_URL: LOCAL, RAILWAY_ENVIRONMENT_NAME: "production" },
    { DATABASE_URL: REMOTE },
    { DATABASE_URL: REMOTE, ALLOW_SEED: "true" },
    { DATABASE_URL: REMOTE, ALLOW_SEED: "true", SEED_USER_PASSWORD: "long-unique" },
  ];
  const read = new Set<string>();
  const recording: ProxyHandler<SeedEnv> = {
    get(target, key, receiver) {
      if (typeof key === "string") read.add(key);
      return Reflect.get(target, key, receiver);
    },
    has(target, key) {
      if (typeof key === "string") read.add(key);
      return Reflect.has(target, key);
    },
  };
  for (const env of envs) decideSeed(new Proxy(env, recording), DEFAULT);
  return [...read].sort();
}

interface TurboTask {
  env?: string[];
  passThroughEnv?: string[];
}

interface TurboConfig {
  globalEnv?: string[];
  globalPassThroughEnv?: string[];
  tasks: Record<string, TurboTask | undefined>;
}

describe("decideSeed", () => {
  test("a local database seeds with the default password, or SEED_USER_PASSWORD", () => {
    for (const url of [
      LOCAL,
      "postgresql://u@127.0.0.1:5432/app",
      "postgresql://u@[::1]:5432/app",
    ]) {
      expect(decideSeed({ DATABASE_URL: url }, DEFAULT)).toEqual({
        ok: true,
        password: DEFAULT,
        customPassword: false,
      });
    }
    expect(
      decideSeed({ DATABASE_URL: LOCAL, SEED_USER_PASSWORD: "mine" }, DEFAULT),
    ).toEqual({ ok: true, password: "mine", customPassword: true });
  });

  test("refuses a remote database, production, or Railway unless opted in", () => {
    const cases = [
      { DATABASE_URL: "postgresql://u@postgres.railway.internal:5432/railway" },
      { DATABASE_URL: "postgresql://u@roundhouse.proxy.rlwy.net:41234/railway" },
      { DATABASE_URL: LOCAL, NODE_ENV: "production" },
      { DATABASE_URL: LOCAL, RAILWAY_ENVIRONMENT_NAME: "production" },
      { DATABASE_URL: "not a url" },
    ];
    for (const env of cases) {
      const decision = decideSeed(env, DEFAULT);
      expect(decision.ok).toBe(false);
      if (!decision.ok) expect(decision.reason).toContain("ALLOW_SEED=true");
    }
  });

  test("opting in still requires a password of its own", () => {
    const remote = {
      DATABASE_URL: "postgresql://u@db.example.com:5432/app",
      ALLOW_SEED: "true",
    };
    const refused = decideSeed(remote, DEFAULT);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toContain("SEED_USER_PASSWORD");

    expect(
      decideSeed({ ...remote, SEED_USER_PASSWORD: "long-unique" }, DEFAULT),
    ).toEqual({ ok: true, password: "long-unique", customPassword: true });
  });

  test("ALLOW_SEED must be exactly true", () => {
    const decision = decideSeed(
      {
        DATABASE_URL: "postgresql://u@db.example.com/app",
        ALLOW_SEED: "1",
        SEED_USER_PASSWORD: "x",
      },
      DEFAULT,
    );
    expect(decision.ok).toBe(false);
  });
});

describe("the seed task in turbo.json", () => {
  test("passes through every key decideSeed reads", async () => {
    // Turbo's default strict env mode hides any variable a task doesn't list,
    // so one set in the shell or by the platform (not .env) would read as
    // unset: NODE_ENV=production or ALLOW_SEED=true would go unseen.
    const turbo = (await Bun.file(join(import.meta.dir, "../../../../turbo.json")).json()) as TurboConfig;
    const keys = keysDecideSeedReads();
    expect(keys).toContain("DATABASE_URL");
    const config = turbo.tasks["db:seed"];
    expect(config).toBeDefined();
    const visible = new Set([
      ...(turbo.globalEnv ?? []),
      ...(turbo.globalPassThroughEnv ?? []),
      ...(config?.env ?? []),
      ...(config?.passThroughEnv ?? []),
    ]);
    expect(keys.filter((key) => !visible.has(key))).toEqual([]);
  });
});
