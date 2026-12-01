// `actiontrack done <id>` (functional-spec §3, cli-interface §3.3, AC-DON-01 … 09).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_NOW } from '../helpers/cli.js';
import { NOTES_DIR, hashNotes } from '../helpers/fixtures.js';
import { specBlock } from '../helpers/spec.js';
import { dbPath, makeHome, runIn, storedItems, withDb } from '../helpers/store.js';
import { listTree, makeTempDir } from '../helpers/tempDir.js';

async function ingestedHome(): Promise<string> {
  const home = makeHome();
  await runIn(home, ['ingest', NOTES_DIR]);
  return home;
}

const itemRow = (home: string, id: number) => withDb(home, (db) => db.prepare('SELECT * FROM action_items WHERE id = ?').get(id));

describe('done', () => {
  it('AC-DON-01: marks an open item done via the CLI with a timestamp; list shows 82 rows', async () => {
    const home = await ingestedHome();
    expect(await runIn(home, ['done', '3'])).toEqual({ code: 0, stdout: 'Marked #3 done: share first wireframes (Anita Desai)\n', stderr: '' });
    expect(itemRow(home, 3)).toMatchObject({ status: 'done', done_source: 'cli', done_at: DEFAULT_NOW, updated_at: DEFAULT_NOW });
    expect((await runIn(home, ['list'])).stdout).toMatch(/\n82 open · 58 overdue · /);
  });

  it('AC-DON-02: accepts #3', async () => {
    const home = await ingestedHome();
    expect((await runIn(home, ['done', '#3'])).stdout).toBe('Marked #3 done: share first wireframes (Anita Desai)\n');
  });

  it('AC-DON-03: a second done is a no-op that reports the CLI completion; the row is unchanged', async () => {
    const home = await ingestedHome();
    await runIn(home, ['done', '3']);
    const before = itemRow(home, 3);
    expect(await runIn(home, ['done', '3'])).toEqual({ code: 0, stdout: '#3 is already done (via CLI on 2026-12-01)\n', stderr: '' });
    expect(itemRow(home, 3)).toEqual(before);
  });

  it('AC-DON-04: an item done in a note reports where it was checked', async () => {
    const home = await ingestedHome();
    expect(await runIn(home, ['done', '1'])).toEqual({
      code: 0,
      stdout: '#1 is already done (checked in 2026-09-15-quote-portal-weekly.md, meeting of 2026-09-15)\n',
      stderr: '',
    });
  });

  it('cli-interface §3.3 examples, in order', async () => {
    const home = await ingestedHome();
    const block = specBlock('cli-interface.md', '$ actiontrack done 3\n');
    const transcript: string[] = [];
    for (const args of [['done', '3'], ['done', '3'], ['done', '1'], ['done', '999'], ['done', 'abc']]) {
      const r = await runIn(home, args);
      transcript.push(`$ actiontrack ${args.join(' ')}`, ...`${r.stdout}${r.stderr}`.split('\n').slice(0, -1));
      if (r.code !== 0) transcript.push(`(exit ${r.code})`);
      transcript.push('');
    }
    expect(transcript.join('\n').trimEnd()).toBe(block.trimEnd());
  });

  it('AC-DON-05: an unknown ID is E_ID_NOT_FOUND, exit 1, and the store is unchanged', async () => {
    const home = await ingestedHome();
    const before = readFileSync(dbPath(home));
    expect(await runIn(home, ['done', '999'])).toEqual({
      code: 1,
      stdout: '',
      stderr: 'actiontrack: no action item #999\n  hint: run "actiontrack list --all" to see IDs\n',
    });
    expect(readFileSync(dbPath(home)).equals(before)).toBe(true);
  });

  it.each(['abc', '0', '-1', '1.5', '#0'])('AC-DON-06: done %s is rejected with exit 1 and the store unchanged', async (raw) => {
    const home = await ingestedHome();
    const before = readFileSync(dbPath(home));
    const r = await runIn(home, ['done', raw]);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/^actiontrack: invalid id /);
    expect(readFileSync(dbPath(home)).equals(before)).toBe(true);
  });

  it('AC-DON-07: completion survives a re-ingest, with no reopen warning (BR-10)', async () => {
    const home = await ingestedHome();
    await runIn(home, ['done', '3']);
    const r = await runIn(home, ['ingest', NOTES_DIR]);
    expect(r.stdout).toContain('0 new items, 0 updated, 96 unchanged');
    expect(r.stderr).not.toContain('W_REOPEN_IGNORED');
    expect(itemRow(home, 3)).toMatchObject({ status: 'done', done_source: 'cli' });
  });

  it('AC-DON-08: ambiguous and unassigned items can be marked done (N-6)', async () => {
    const home = await ingestedHome();
    expect((await runIn(home, ['done', '27'])).stdout).toBe('Marked #27 done: sign off the cutover checklist (Priya? (Priya Nair|Priya Shah))\n');
    expect((await runIn(home, ['done', '32'])).stdout).toBe('Marked #32 done: review the prototype ((unassigned: Everyone))\n');
  });

  it('AC-DON-09: notes are never touched (BR-11, N-5)', async () => {
    const home = await ingestedHome();
    const before = hashNotes();
    await runIn(home, ['done', '3']);
    await runIn(home, ['done', '1']);
    expect(hashNotes()).toEqual(before);
  });

  it('with no store yet: E_ID_NOT_FOUND and nothing is created', async () => {
    const home = makeHome(false);
    expect((await runIn(home, ['done', '1'])).code).toBe(1);
    expect(existsSync(dbPath(home))).toBe(false);
    expect(listTree(home)).toEqual([]);
  });

  it('an item checked in a note without a date says so', async () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, 'undated.md'), '- [x] Sam to file taxes\n');
    const home = makeHome();
    await runIn(home, ['ingest', dir]);
    expect(storedItems(home)).toMatchObject([{ id: 1, status: 'done', doneAt: '2026-12-01' }]);
    expect((await runIn(home, ['done', '1'])).stdout).toBe('#1 is already done (checked in undated.md, meeting date unknown)\n');
  });
});
