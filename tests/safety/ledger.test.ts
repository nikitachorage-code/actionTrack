// Data-model I-5 and the draft ledger's database guarantees (data-model §7).
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { NOTES_DIR } from '../helpers/fixtures.js';
import { readSourceTree } from '../helpers/sourceTree.js';
import { dbPath, makeHome, runIn } from '../helpers/store.js';

describe('I-5: nothing is ever deleted except a pending draft after a definite failure', () => {
  it('src/ contains exactly one DELETE, on pending followup_drafts rows, in db/repo.ts', () => {
    const deletes = readSourceTree().flatMap((f) => [...f.text.matchAll(/\bDELETE\s+FROM\s+(\w+)[^"'`]*/gi)].map((m) => ({ file: f.rel, sql: m[0] })));
    expect(deletes).toEqual([{ file: 'db/repo.ts', sql: "DELETE FROM followup_drafts WHERE id = ? AND state = " }]);
  });
});

describe('ledger constraints are enforced by the store', () => {
  it('at most one pending and one created draft per person; created rows need a Gmail draft ID', async () => {
    const home = makeHome();
    await runIn(home, ['ingest', NOTES_DIR]);
    const db = new DatabaseSync(dbPath(home));
    try {
      const insert = db.prepare(
        "INSERT INTO followup_drafts (person_id, recipient, subject, snapshot_hash, item_ids, state, gmail_draft_id, requested_at) VALUES (1, 'a@example.com', 's', 'h', '[]', ?, ?, 'now')",
      );
      insert.run('pending', null);
      expect(() => insert.run('pending', null)).toThrow(/UNIQUE/);
      insert.run('created', 'r-1');
      expect(() => insert.run('created', 'r-2')).toThrow(/UNIQUE/);
      expect(() => insert.run('superseded', null)).toThrow(/CHECK/);
      insert.run('superseded', 'r-0');
      insert.run('abandoned', null);
    } finally {
      db.close();
    }
  });
});
