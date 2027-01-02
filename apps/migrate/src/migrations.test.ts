// Test suite for the migrate app so `turbo test` covers every workspace.
// It sanity-checks that the Drizzle journal and the migration SQL files on
// disk agree (catching half-committed migration folders), and that already
// published migrations are never rewritten in place.

import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const migrationsDir = join(import.meta.dir, "migrations");

interface JournalEntry {
  idx: number;
  tag: string;
  when: number;
}

interface Journal {
  entries: JournalEntry[];
}

async function readJournal(): Promise<Journal> {
  return (await Bun.file(
    join(migrationsDir, "meta", "_journal.json"),
  ).json()) as Journal;
}

describe("migrations folder", () => {
  test("every journal entry has a matching SQL file", async () => {
    const journal = await readJournal();

    expect(journal.entries.length).toBeGreaterThan(0);

    const files = await readdir(migrationsDir);
    for (const entry of journal.entries) {
      expect(files).toContain(`${entry.tag}.sql`);
    }
  });

  test("every SQL file is recorded in the journal", async () => {
    const journal = await readJournal();

    const tags = new Set(journal.entries.map((entry) => entry.tag));
    const files = await readdir(migrationsDir);
    for (const file of files) {
      if (!file.endsWith(".sql")) continue;
      expect(tags).toContain(file.replace(/\.sql$/, ""));
    }
  });

  test("journal entries are sequential with increasing timestamps", async () => {
    const journal = await readJournal();

    journal.entries.forEach((entry, index) => {
      expect(entry.idx).toBe(index);
      if (index > 0) {
        // drizzle's migrator replays every entry whose `when` exceeds the
        // last applied migration's created_at, so timestamps must be
        // strictly increasing for new migrations to apply in order.
        expect(entry.when).toBeGreaterThan(journal.entries[index - 1]!.when);
      }
    });
  });

  test("published migrations are never rewritten in place", async () => {
    // A migration is pinned here when it's merged, since it then ships:
    // deployed databases record its `when` in drizzle.__drizzle_migrations,
    // and drizzle runs only entries newer than the last one applied, never
    // re-checking the files it ran. So an edit that keeps `when` never
    // reaches them while fresh databases run it (the file's SHA-256, the
    // hash drizzle records, catches that), and one that bumps `when` re-runs
    // the file against them, failing on its first duplicate DDL statement.
    // Schema changes must land as NEW migrations appended to the journal.
    const published: Array<[number, string, number, string]> = [
      [0, "0000_cultured_callisto", 1785128510905, "282765c8985e69ee3cb01281864c9fc198a8baf6082f86efc9b84f60b529916f"],
      [1, "0001_perfect_zzzax", 1788808412885, "370e05ca9b7a4c63af00770a5c2f685084972efb6fc2805065f21efa97392417"],
      [2, "0002_true_mad_thinker", 1793520981751, "072a4e9c2eb041525e28651f93fa98a5889279203f40e6896b74d8e652e31471"],
      [3, "0003_dark_masked_marvel", 1794129307898, "6500282ef642f4a0892a25e588b78ea0b33fdf1d0d7af9312b91b6e86cd982d6"],
      [4, "0004_dizzy_skin", 1798870413082, "704e2330f92e49ed80393003a5cefac9a4ecfa9838149fbd80fe83c13cfe838c"],
    ];

    const journal = await readJournal();
    for (const [idx, tag, when, sha256] of published) {
      const entry = journal.entries[idx];
      expect(entry).toBeDefined();
      expect(entry!.tag).toBe(tag);
      expect(entry!.when).toBe(when);
      const file = await readFile(join(migrationsDir, `${tag}.sql`));
      // With the tag, a mismatch names the edited file.
      expect({ tag, sha256: createHash("sha256").update(file).digest("hex") }).toEqual({ tag, sha256 });
    }
  });
});
