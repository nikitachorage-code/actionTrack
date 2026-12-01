// `actiontrack ingest` end to end through the CLI into a temporary store
// (acceptance-criteria §2.1–§2.3, AC-ING-01 … 26, AC-NFR-10).
import { cpSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { NOTES_DIR, hashNotes, sourceLines } from '../helpers/fixtures.js';
import { specBlock } from '../helpers/spec.js';
import {
  dbPath,
  goldenItems,
  invariantViolations,
  makeHome,
  rowCounts,
  runIn,
  storedItems,
  withDb,
  type GoldenItem,
} from '../helpers/store.js';
import { listTree, makeTempDir } from '../helpers/tempDir.js';

/** cli-interface §3.1 first-run stdout, with the folder line for this checkout. */
function expectedFirstStdout(folder = NOTES_DIR): string {
  const block = specBlock('cli-interface.md', '$ actiontrack ingest notes\nIngested');
  return block.replace(/^\$ actiontrack ingest notes\nIngested [^\n]*\n/, `Ingested ${resolve(folder)}\n`);
}

const EXPECTED_STDERR = specBlock('cli-interface.md', '2026-09-03-billing-migration-sync.md:12');

/** Every table's rows without `*_at` timestamps (done_at is data, so it stays). */
function dump(home: string): unknown {
  return withDb(home, (db) =>
    ['people', 'meetings', 'meeting_attendees', 'action_items', 'item_owners', 'occurrences'].map((t) =>
      (db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all() as Record<string, unknown>[]).map((row) =>
        Object.fromEntries(Object.entries(row).filter(([k]) => !k.endsWith('_at') || k === 'done_at')),
      ),
    ),
  );
}

/** `2026-09-01-quote-portal-kickoff.md:9` → `09-01-quote-portal-kickoff:9` (acceptance-criteria §2.2 notation). */
function short(at: string): string {
  return at.replace(/^2026-/, '').replace(/\.md:/, ':');
}

function copyNotes(name = 'notes (copy)'): string {
  const dir = join(makeTempDir(), name);
  cpSync(NOTES_DIR, dir, { recursive: true });
  return dir;
}

function writeNote(dir: string, name: string, text: string): void {
  writeFileSync(join(dir, name), text);
}

describe('first ingest of the fixture notes', () => {
  it('AC-ING-01 / AC-ING-03 / AC-NFR-10: exact summary on stdout, the 17 warnings on stderr, exit 0', async () => {
    const home = makeHome();
    const r = await runIn(home, ['ingest', NOTES_DIR]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(expectedFirstStdout());
    expect(r.stderr).toBe(EXPECTED_STDERR);
  });

  it('AC-ING-02: every item matches tests/expected/items.json on all columns', async () => {
    const home = makeHome();
    await runIn(home, ['ingest', NOTES_DIR]);
    expect(storedItems(home)).toEqual(goldenItems());
  });

  it('§2.1 store totals: 33 meetings (31 parsed, 1 unparseable, 1 missing), 9 people, 119 occurrences', async () => {
    const home = makeHome();
    await runIn(home, ['ingest', NOTES_DIR]);
    withDb(home, (db) => {
      const one = <T>(sql: string) => db.prepare(sql).get() as T;
      expect(one<{ n: number }>('SELECT count(*) AS n FROM meetings').n).toBe(33);
      expect(db.prepare('SELECT date_status, count(*) AS n FROM meetings GROUP BY date_status ORDER BY date_status').all()).toEqual([
        { date_status: 'missing', n: 1 },
        { date_status: 'parsed', n: 31 },
        { date_status: 'unparseable', n: 1 },
      ]);
      expect(one<{ n: number }>('SELECT count(*) AS n FROM people WHERE from_attendees = 1').n).toBe(9);
      expect(one<{ n: number }>('SELECT count(*) AS n FROM people').n).toBe(9);
      expect(db.prepare('SELECT kind, count(*) AS n FROM occurrences GROUP BY kind ORDER BY kind').all()).toEqual([
        { kind: 'action_line', n: 1 },
        { kind: 'checkbox', n: 117 },
        { kind: 'table', n: 1 },
      ]);
      expect(one<{ n: number }>('SELECT count(*) AS n FROM occurrences WHERE checked = 1').n).toBe(13);
      expect(one<{ n: number }>('SELECT count(*) AS n FROM followup_drafts').n).toBe(0);
    });
  });

  it('AC-ING-05: every item has an occurrence, and each occurrence quotes its source line verbatim', async () => {
    const home = makeHome();
    await runIn(home, ['ingest', NOTES_DIR]);
    const rows = withDb(home, (db) =>
      db.prepare('SELECT m.source_path, o.line, o.raw_text FROM occurrences o JOIN meetings m ON m.id = o.meeting_id').all(),
    ) as { source_path: string; line: number; raw_text: string }[];
    expect(rows).toHaveLength(119);
    for (const r of rows) expect(sourceLines(readFileSync(r.source_path))[r.line - 1]).toBe(r.raw_text);
    expect(invariantViolations(home)).toEqual([]);
  });

  it('AC-ING-06 / AC-NFR-09: notes stay byte-identical and nothing is written outside the home', async () => {
    const before = hashNotes();
    const home = makeHome();
    await runIn(home, ['ingest', NOTES_DIR]);
    expect(hashNotes()).toEqual(before);
    expect(listTree(home)).toEqual(['actiontrack.db', 'people.json']);
  });

  it('AC-ING-21: two fresh homes get identical contents apart from timestamps (NFR-01)', async () => {
    const a = makeHome();
    const b = makeHome();
    await runIn(a, ['ingest', NOTES_DIR]);
    await runIn(b, ['ingest', NOTES_DIR], '2027-06-30');
    expect(dump(a)).toEqual(dump(b));
  });

  it('AC-ING-24: data-model invariants I-1 … I-4 hold', async () => {
    const home = makeHome();
    await runIn(home, ['ingest', NOTES_DIR]);
    expect(invariantViolations(home)).toEqual([]);
  });

  it('works without a people.json (aliases fall back to `First L.`, O-4)', async () => {
    const home = makeHome(false);
    const r = await runIn(home, ['ingest', NOTES_DIR]);
    expect(r.stdout).toBe(expectedFirstStdout());
    expect(storedItems(home)).toEqual(goldenItems());
  });
});

describe('golden data agrees with acceptance-criteria §2.1/§2.2', () => {
  const items = goldenItems();
  const ids = (pred: (i: GoldenItem) => boolean) => items.filter(pred).map((i) => i.id);

  it('§2.1 totals and ID lists', () => {
    expect(items).toHaveLength(96);
    expect(items.map((i) => i.id)).toEqual(Array.from({ length: 96 }, (_, i) => i + 1));
    expect(items.flatMap((i) => i.occurrences)).toHaveLength(119);
    expect(ids((i) => i.status === 'done')).toEqual([1, 2, 4, 7, 17, 19, 20, 38, 47, 59, 61, 82, 85]);
    expect(ids((i) => i.ownerStatus === 'ambiguous')).toEqual([27, 39, 54, 55, 75, 77, 96]);
    expect(ids((i) => i.ownerStatus === 'unassigned')).toEqual([18, 32, 33, 56, 63]);
    expect(ids((i) => i.ownerStatus === 'unknown')).toEqual([]);
    expect(ids((i) => i.dueStatus === 'unknown')).toEqual([10, 32, 67, 96]);
    expect(ids((i) => i.dueStatus === 'resolved')).toHaveLength(70);
    expect(ids((i) => i.dueStatus === 'none')).toHaveLength(22);
    expect(ids((i) => i.status === 'open' && i.dueStatus === 'resolved' && (i.dueDate ?? '') < '2026-12-01')).toHaveLength(59);
  });

  // [id, owners, task, due (date or raw for unknown, '' for none), done (doneAt or ''), occurrences]
  it.each([
    [1, 'Priya Nair', 'send the revised quote to Acme', '2026-09-11', '2026-09-15', '09-01-quote-portal-kickoff:9 09-08-quote-portal-weekly:9 09-15-quote-portal-weekly:9'],
    [3, 'Anita Desai', 'share first wireframes', '2026-09-03', '', '09-01-quote-portal-kickoff:11'],
    [8, 'Rahul Verma', 'review the schema mapping doc', '2026-09-07', '', '09-03-billing-migration-sync:10 09-17-billing-migration-sync:12'],
    [10, 'Sam Okafor', 'snapshot the production DB', 'before cutover', '', '09-03-billing-migration-sync:12'],
    [17, 'Meera Iyer', "book the renewal call with Acme's CTO", '2026-09-30', '2026-10-14', '09-10-acme-renewal-prep:11 09-28-acme-renewal-checkin:9 10-14-acme-renewal-wrapup:11'],
    [21, 'Rahul Verma', 'estimate the SSO work', '2026-09-28', '', '09-14-onboarding-flow-design:11 09-24-onboarding-flow-design:12'],
    [22, 'Lena Fischer', 'collect 5 customer quotes for the landing page', '2026-10-02', '', '09-14-onboarding-flow-design:12 09-24-onboarding-flow-design:11'],
    [23, 'Anita Desai', 'share updated wireframes', '2026-09-24', '', '09-15-quote-portal-weekly:10 09-22-quote-portal-weekly:9'],
    [27, 'Priya? (Priya Nair|Priya Shah)', 'sign off the cutover checklist', '2026-09-21', '', '09-17-billing-migration-sync:9'],
    [29, 'Anita Desai', 'audit colour contrast on the dashboard', '2026-09-21', '', '09-18-design-review:11'],
    [30, 'Anita Desai, Rahul Mehta', 'agree on the component API', '2026-09-23', '', '09-18-design-review:12'],
    [31, 'Lena Fischer (with Priya Nair)', 'collect user feedback on the prototype', '2026-09-25', '', '09-18-design-review:13'],
    [32, '(unassigned: Everyone)', 'review the prototype', 'before the next review', '', '09-18-design-review:14'],
    [37, 'Karan Joshi', 'refund affected customers', '', '', '09-21-incident-review:17'],
    [40, 'Sam Okafor', 'rotate the staging credentials', '', '', '09-23-standup:9'],
    [48, 'Sam Okafor', 'schedule cutover for Saturday 10 Oct', '', '', '09-29-billing-cutover-planning:11'],
    [49, 'Karan Joshi', 'freeze invoice edits from 9 Oct', '', '', '09-29-billing-cutover-planning:12 10-08-billing-go-no-go:11'],
    [51, 'Karan Joshi', 'validate targets against the budget', '2026-10-05', '', '09-30-q4-offsite:10'],
    [52, 'Lena Fischer', 'run the customer survey, results', '2026-10-15', '', '09-30-q4-offsite:11'],
    [57, 'Anita Desai', 'Refresh the brand kit', '2026-10-09', '', '09-30-q4-offsite:22'],
    [58, 'Karan Joshi', 'circulate the offsite summary', '2026-10-01', '', '09-30-q4-offsite:24'],
    [59, 'Karan Joshi', 'approve the Q4 cloud spend', '2026-10-02', '2026-10-02', '09-30-standup:11 10-02-finance-sync:9'],
    [64, 'Sam Okafor', 'cut cloud costs by 10% — proposal', '2026-10-09', '', '10-02-finance-sync:10'],
    [67, 'Meera Iyer', 'chase Orbit Labs', 'by Friday', '', '10-03-sales-pipeline:6'],
    [69, 'Rahul Verma', 'start SSO spike', '2026-10-13', '', '10-05-onboarding-retro:9'],
    [72, 'Meera Iyer', 'demo the portal to Acme', '2026-10-14', '', '10-06-quote-portal-weekly:10'],
    [82, 'Karan Joshi', 'revoke access for the two ex-contractors', '', '2026-10-09', '10-09-security-review:21'],
    [92, 'Meera Iyer', 'follow up on the demo', '', '', '10-13-quote-portal-weekly:12'],
    [94, 'Lena Fischer', 'schedule the quarterly business review for November', '', '', '10-14-acme-renewal-wrapup:10'],
    [95, 'Sam Okafor', 'chase the vendor', '', '', 'untitled:1'],
    [96, 'Priya? (Priya Nair|Priya Shah)', 'send the slides', 'by Friday', '', 'untitled:2'],
  ])('§2.2 item #%i', (id, owners, task, due, doneAt, occurrences) => {
    const i = items[id - 1]!;
    const ownerText =
      i.ownerStatus === 'unassigned'
        ? `(unassigned: ${i.unassignedLabel ?? ''})`
        : i.owners.join(', ') + (i.collaborators.length ? ` (with ${i.collaborators.join(', ')})` : '');
    expect({
      owners: ownerText,
      task: i.task,
      due: i.dueStatus === 'resolved' ? i.dueDate : (i.dueRaw ?? ''),
      done: i.status === 'done' ? `${i.doneSource}:${i.doneAt}` : '',
      occurrences: i.occurrences.map(short).join(' '),
    }).toEqual({ owners, task, due, done: doneAt === '' ? '' : `note:${doneAt}`, occurrences });
  });
});

describe('re-ingest (NFR-02)', () => {
  it('AC-ING-04: second run changes nothing and prints "No changes."', async () => {
    const home = makeHome();
    const first = await runIn(home, ['ingest', NOTES_DIR]);
    const counts = rowCounts(home);
    const items = storedItems(home);
    const second = await runIn(home, ['ingest', NOTES_DIR]);
    expect(second.code).toBe(0);
    const expected = first.stdout
      .replace(/Actions .*\n.*\n/, 'Actions  119 found → 0 new items, 0 updated, 96 unchanged\nNo changes.\n');
    expect(second.stdout).toBe(expected);
    expect(second.stderr).toBe(EXPECTED_STDERR); // warnings describe the notes, so they repeat
    expect(rowCounts(home)).toEqual(counts);
    expect(storedItems(home)).toEqual(items);
  });

  it('AC-ING-16: an edited note adds new lines and marks removed ones absent; IDs never change', async () => {
    const dir = copyNotes();
    const home = makeHome();
    await runIn(home, ['ingest', dir]);
    const before = storedItems(home);
    const file = join(dir, '2026-09-02-standup.md');
    const lines = readFileSync(file, 'utf8').split('\n');
    expect(lines[9]).toBe('- [ ] Sam to share the VPN guide');
    lines.splice(9, 1);
    writeFileSync(file, `${lines.join('\n').replace(/\n*$/, '\n')}- [ ] Sam to order snacks by Friday\n`);

    const r = await runIn(home, ['ingest', dir]);
    expect(r.stdout).toContain('Actions  119 found → 1 new items, 0 updated, 95 unchanged');
    const after = storedItems(home);
    expect(after).toHaveLength(97);
    expect(after.slice(0, 96)).toEqual(before); // #6 still exists, nothing renumbered
    expect(after[96]).toMatchObject({ id: 97, owners: ['Sam Okafor'], task: 'order snacks', dueDate: '2026-09-04', status: 'open' });
    withDb(home, (db) => {
      expect(db.prepare('SELECT present FROM occurrences WHERE item_id = 6').all()).toEqual([{ present: 0 }]);
      expect(db.prepare("SELECT count(*) AS n FROM occurrences WHERE present = 0").get()).toEqual({ n: 1 });
    });
    expect(invariantViolations(home)).toEqual([]); // AC-ING-24 after AC-ING-16
  });

  it('AC-ING-17 / AC-ING-22 / AC-ING-26: the same notes from another folder (with spaces and parentheses) add nothing; paths are refreshed', async () => {
    const home = makeHome();
    await runIn(home, ['ingest', NOTES_DIR]);
    const counts = rowCounts(home);
    const copy = copyNotes('notes (copy)');
    const r = await runIn(home, ['ingest', copy]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`Ingested ${resolve(copy)}\n`);
    expect(r.stdout).toContain('0 new items, 0 updated, 96 unchanged');
    expect(rowCounts(home)).toEqual(counts);
    const paths = withDb(home, (db) => db.prepare('SELECT source_path FROM meetings').all() as { source_path: string }[]);
    expect(paths).toHaveLength(33);
    for (const p of paths) expect(p.source_path.startsWith(resolve(copy))).toBe(true);
  });

  it('a fresh ingest of a folder with spaces and parentheses works like the original (AC-ING-22)', async () => {
    const copy = copyNotes('notes (1)');
    const home = makeHome();
    const r = await runIn(home, ['ingest', copy]);
    expect(r.stdout).toBe(expectedFirstStdout(copy));
    expect(storedItems(home)).toEqual(goldenItems());
  });
});

describe('errors and edge cases', () => {
  it('AC-ING-10: a missing folder is E_FOLDER, exit 1, and no store is created', async () => {
    const home = makeHome();
    const r = await runIn(home, ['ingest', 'does-not-exist']);
    expect(r).toEqual({
      code: 1,
      stdout: '',
      stderr: 'actiontrack: folder not found: does-not-exist\n  hint: pass the path to a folder containing .md meeting notes\n',
    });
    expect(existsSync(dbPath(home))).toBe(false);
  });

  it('AC-ING-10: a missing folder leaves an existing store unchanged', async () => {
    const home = makeHome();
    await runIn(home, ['ingest', NOTES_DIR]);
    const bytes = readFileSync(dbPath(home));
    expect((await runIn(home, ['ingest', 'does-not-exist'])).code).toBe(1);
    expect(readFileSync(dbPath(home)).equals(bytes)).toBe(true);
  });

  it('AC-ING-11: a file instead of a folder is E_FOLDER "not a directory", exit 1', async () => {
    const file = join(NOTES_DIR, '2026-09-02-standup.md');
    const r = await runIn(makeHome(), ['ingest', file]);
    expect(r.code).toBe(1);
    expect(r.stderr).toBe(`actiontrack: not a directory: ${file}\n  hint: pass the path to a folder containing .md meeting notes\n`);
  });

  it('AC-ING-12: a folder without .md files ingests nothing, exit 0', async () => {
    const dir = makeTempDir();
    writeNote(dir, 'readme.txt', 'hello');
    const home = makeHome();
    const r = await runIn(home, ['ingest', dir]);
    expect(r).toEqual({
      code: 0,
      stdout: `Ingested ${resolve(dir)}\n\nFiles    1 found: 0 ingested, 0 skipped, 1 ignored\n  ignored  readme.txt   not a .md file\n\nActions  0 found → 0 new items, 0 updated, 0 unchanged\nNo changes.\n`,
      stderr: '',
    });
    expect(rowCounts(home)['action_items']).toBe(0);
  });

  it('AC-ING-13 / AC-ING-14: subfolders are ignored unread; invalid UTF-8 is skipped; the rest is ingested', async () => {
    const dir = makeTempDir();
    cpSync(join(NOTES_DIR, '2026-09-02-standup.md'), join(dir, '2026-09-02-standup.md'));
    cpSync(NOTES_DIR, join(dir, 'old'), { recursive: true });
    writeFileSync(join(dir, 'bad.md'), Buffer.from([0xc3, 0x28]));
    const home = makeHome();
    const r = await runIn(home, ['ingest', dir]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('Files    3 found: 1 ingested, 1 skipped, 1 ignored\n  skipped  bad.md   not valid UTF-8 text\n  ignored  old      directory (not scanned)\n');
    expect(r.stdout).toContain('Actions  2 found → 2 new items, 0 updated, 0 unchanged\n');
    expect(rowCounts(home)['meetings']).toBe(1);
  });

  it('AC-ING-15: invalid front matter warns, and the body is still ingested', async () => {
    const dir = makeTempDir();
    writeNote(dir, '2026-01-10-x.md', '---\ntitle: [unclosed\n---\n# Meeting: X\nDate: 2026-01-10\nAttendees: Ana Lima\n\n- [ ] Ana to fix it by Friday\n');
    const r = await runIn(makeHome(false), ['ingest', dir]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('1 new items');
    expect(r.stderr).toBe('2026-01-10-x.md  W_FRONTMATTER  front matter is not valid YAML; ignored\n');
  });

  it('AC-ING-18: an unchecked restatement after completion keeps the item done and warns (BR-10, M-5)', async () => {
    const dir = makeTempDir();
    writeNote(dir, '2026-01-10-a.md', '# Meeting: A\nDate: 2026-01-10\nAttendees: Sam Okafor\n\n- [x] Sam to file taxes\n');
    writeNote(dir, '2026-01-20-b.md', '# Meeting: B\nDate: 2026-01-20\nAttendees: Sam Okafor\n\n- [ ] Sam to file taxes\n');
    const home = makeHome(false);
    const r = await runIn(home, ['ingest', dir]);
    expect(r.stdout).toContain('2 found → 1 new items');
    expect(r.stdout).toContain('1 done in notes');
    expect(r.stderr).toBe('2026-01-20-b.md:5  W_REOPEN_IGNORED  item #1 is already done; this unchecked mention does not reopen it\n');
    expect(storedItems(home)).toMatchObject([{ id: 1, status: 'done', doneSource: 'note', doneAt: '2026-01-10' }]);
  });

  it('AC-ING-19: an unknown owner is stored as unknown and creates no person', async () => {
    const dir = makeTempDir();
    writeNote(dir, '2026-01-10-x.md', '# Meeting: X\nDate: 2026-01-10\nAttendees: Ana Lima\n\n- [ ] Bob to fix it\n');
    const home = makeHome(false);
    const r = await runIn(home, ['ingest', dir]);
    expect(r.stderr).toBe('2026-01-10-x.md:5  W_OWNER_UNKNOWN  "Bob" does not match any known person\n');
    expect(storedItems(home)).toMatchObject([{ owners: ['Bob?'], ownerStatus: 'unknown' }]);
    expect(withDb(home, (db) => db.prepare('SELECT full_name FROM people').all())).toEqual([{ full_name: 'Ana Lima' }]);
  });

  it('AC-ING-20: a failure during the merge rolls everything back, E_STORE, exit 2 (NFR-05, M-8)', async () => {
    const home = makeHome();
    await runIn(home, ['ingest', makeTempDir()]); // creates the empty store
    const db = new DatabaseSync(dbPath(home));
    db.exec(`CREATE TRIGGER fail_50th BEFORE INSERT ON occurrences
             WHEN (SELECT count(*) FROM occurrences) >= 49
             BEGIN SELECT RAISE(ABORT, 'injected failure'); END`);
    db.close();
    const before = rowCounts(home);
    const r = await runIn(home, ['ingest', NOTES_DIR]);
    expect(r.code).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toBe(
      'actiontrack: cannot update the store: injected failure\n  hint: nothing was changed; fix the cause and run the command again\n',
    );
    expect(rowCounts(home)).toEqual(before);
  });

  it('AC-ING-23: a corrupt store file is E_STORE, exit 2, and is not overwritten', async () => {
    const home = makeHome();
    const garbage = Buffer.from('this is not a SQLite database, just some text\n'.repeat(200));
    writeFileSync(dbPath(home), garbage);
    const r = await runIn(home, ['ingest', NOTES_DIR]);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/^actiontrack: cannot open the store .*actiontrack\.db: file is not a database\n  hint: the file was not changed/);
    expect(readFileSync(dbPath(home)).equals(garbage)).toBe(true);
  });

  it('a store with an unknown schema version is E_STORE', async () => {
    const home = makeHome();
    await runIn(home, ['ingest', makeTempDir()]);
    const db = new DatabaseSync(dbPath(home));
    db.exec("UPDATE meta SET value = '2' WHERE key = 'schema_version'");
    db.close();
    const r = await runIn(home, ['ingest', NOTES_DIR]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('unknown schema version "2"');
  });

  it('AC-ING-25: an empty task is skipped with a warning; the rest is ingested', async () => {
    const dir = makeTempDir();
    writeNote(dir, '2026-01-10-x.md', '# Meeting: X\nDate: 2026-01-10\nAttendees: Sam Okafor\n\n- [ ] Sam to by Friday\n- [ ] Sam to file taxes\n');
    const home = makeHome(false);
    const r = await runIn(home, ['ingest', dir]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('Actions  1 found → 1 new items');
    expect(r.stderr).toBe('2026-01-10-x.md:5  W_EMPTY_TASK  action has no task text after the owner and due date; skipped\n');
  });

  it('an invalid people.json is E_CONFIG, exit 1, and the store is not touched', async () => {
    const home = makeHome(false);
    writeFileSync(join(home, 'people.json'), JSON.stringify({ people: [{ name: 'Sam Okafor', email: 'not-an-email' }] }));
    const r = await runIn(home, ['ingest', NOTES_DIR]);
    expect(r.code).toBe(1);
    expect(r.stderr).toBe(
      `actiontrack: invalid people.json: entry 1 ("Sam Okafor"): email: email is not a valid address\n  hint: fix ${join(home, 'people.json')}\n`,
    );
    expect(existsSync(dbPath(home))).toBe(false);
  });

  it('people from people.json join the roster and the store (from_config)', async () => {
    const dir = makeTempDir();
    writeNote(dir, '2026-01-10-x.md', '# Meeting: X\nDate: 2026-01-10\nAttendees: Ana Lima\n\n- [ ] Zoe to review the budget\n- [ ] ZK to sign it\n');
    const home = makeHome(false);
    writeFileSync(join(home, 'people.json'), JSON.stringify({ people: [{ name: 'Zoe Kim', email: 'zoe@example.com', aliases: ['ZK'] }] }));
    const r = await runIn(home, ['ingest', dir]);
    expect(r.stderr).toBe('2026-01-10-x.md:5  W_OWNER_ROSTER  "Zoe" resolved to Zoe Kim (not in attendee list)\n');
    expect(storedItems(home).map((i) => i.owners)).toEqual([['Zoe Kim'], ['Zoe Kim']]);
    expect(withDb(home, (db) => db.prepare('SELECT full_name, from_attendees, from_config FROM people ORDER BY full_name').all())).toEqual([
      { full_name: 'Ana Lima', from_attendees: 1, from_config: 0 },
      { full_name: 'Zoe Kim', from_attendees: 0, from_config: 1 },
    ]);
  });

  it('creates the home folder on first write', async () => {
    const home = join(makeTempDir(), 'nested', 'home');
    const r = await runCli(home, NOTES_DIR);
    expect(r.code).toBe(0);
    expect(statSync(home).isDirectory()).toBe(true);
  });
});

function runCli(home: string, folder: string) {
  return runIn(home, ['ingest', folder]);
}
