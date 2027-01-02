import { afterEach, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { refuseExampleSecrets } from "../example-secrets";

const nodeEnv = process.env.NODE_ENV;
afterEach(() => {
  process.env.NODE_ENV = nodeEnv;
});

// Read from the files themselves, so a renamed example can't slip through.
async function published(file: string, pattern: RegExp) {
  const text = await readFile(resolve(import.meta.dir, "../../../..", file), "utf8");
  return [...text.matchAll(pattern)].map((match) => [match[1]!, match[2]!] as const);
}

test("refuses every published secret in production, and only there", async () => {
  const secrets = [
    ...await published(".env.example", /^(BETTER_AUTH_SECRET|WS_API_SECRET)=(.+)$/gm),
    ...await published("DEPLOYMENT.md", /^\| `(BETTER_AUTH_SECRET|WS_API_SECRET)` \| `([^`$]+)` \|/gm),
  ];
  expect(secrets).toHaveLength(4);
  for (const [name, value] of secrets) {
    process.env.NODE_ENV = "development";
    expect(() => refuseExampleSecrets({ [name]: value })).not.toThrow();
    process.env.NODE_ENV = "production";
    expect(() => refuseExampleSecrets({ [name]: value })).toThrow(name);
  }
});

test("accepts a real or a missing secret in production", () => {
  process.env.NODE_ENV = "production";
  expect(() => refuseExampleSecrets({ BETTER_AUTH_SECRET: "b0b1c2", WS_API_SECRET: undefined })).not.toThrow();
});
