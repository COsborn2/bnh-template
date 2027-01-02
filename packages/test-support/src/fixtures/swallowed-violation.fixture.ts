// Run by network-guard.test.ts in a child `bun test` (not matched by the
// normal test glob). Each test makes an outside call and swallows the error,
// the way a fail-open check would; the guard must still fail all three.
import { test } from "bun:test";
import { resolveMx } from "node:dns/promises";

test("swallowed fetch", async () => {
  await fetch("https://api.example.test/thing").catch(() => {});
});

test("swallowed dns", async () => {
  await resolveMx("example.test").catch(() => {});
});

test("clean", () => {});
