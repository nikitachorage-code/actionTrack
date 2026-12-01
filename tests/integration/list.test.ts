// `actiontrack list` (functional-spec §2, cli-interface §3.2, AC-LST-01 … 12).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { NOTES_DIR } from '../helpers/fixtures.js';
import { specBlock } from '../helpers/spec.js';
import { dbPath, makeHome, runIn } from '../helpers/store.js';
import { listTree, makeTempDir } from '../helpers/tempDir.js';

/** IDs of the table rows, in order. */
const ids = (stdout: string) => stdout.split('\n').slice(1, -2).map((l) => Number(l.split(' ')[0]));
const rowOf = (stdout: string, id: number) => stdout.split('\n').find((l) => l.startsWith(`${id} `)) ?? '';
const cells = (row: string) => row.split(/ {2,}/);

let home: string;
beforeAll(async () => {
  home = makeHome();
  await runIn(home, ['ingest', NOTES_DIR]);
});

describe('list on the fixture store (today = 2026-12-01)', () => {
  it('AC-LST-01: 83 open rows in due order, unknown dues then no dues last; exit 0', async () => {
    const r = await runIn(home, ['list']);
    expect(r.code).toBe(0);
    expect(r.stderr).toBe('');
    const order = ids(r.stdout);
    expect(order).toHaveLength(83);
    expect(order.slice(0, 8)).toEqual([3, 5, 8, 11, 9, 13, 15, 16]);
    const unknownAt = order.indexOf(10);
    expect(order.slice(unknownAt, unknownAt + 5)).toEqual([10, 32, 67, 96, 6]);
    const noDue = order.slice(unknownAt + 4);
    expect(noDue).toEqual(noDue.toSorted((a, b) => a - b));
    expect(noDue).toHaveLength(20);
    for (const id of order) expect(['open', 'overdue']).toContain(cells(rowOf(r.stdout, id))[1]);
  });

  it('matches every row and the header of the cli-interface §3.2 excerpt exactly (widths over all rows)', async () => {
    const r = await runIn(home, ['list']);
    const excerpt = specBlock('cli-interface.md', '$ actiontrack list\nID').split('\n').slice(1);
    const lines = r.stdout.split('\n');
    for (const line of excerpt.filter((l) => /^(ID|\d+) /.test(l))) expect(lines).toContain(line);
    expect(lines[0]).toBe(excerpt[0]);
  });

  it('AC-LST-02: footer counts open, overdue and missing due dates (BR-08)', async () => {
    const r = await runIn(home, ['list']);
    expect(r.stdout.endsWith('\n83 open · 59 overdue · 24 without due date (20 not set, 4 unknown)\n')).toBe(true);
  });

  it('AC-LST-03: #8 shows the latest source and the earlier due date (BR-15)', async () => {
    const row = cells(rowOf((await runIn(home, ['list'])).stdout, 8));
    expect(row[2]).toBe('2026-09-07');
    expect(row[5]).toBe('2026-09-17-billing-migration-sync.md:12');
  });

  it('AC-LST-04: ambiguous, unassigned and unknown-due cells', async () => {
    const out = (await runIn(home, ['list'])).stdout;
    expect(cells(rowOf(out, 27))[3]).toBe('Priya? (Priya Nair|Priya Shah)');
    expect(cells(rowOf(out, 32))[3]).toBe('(unassigned: Everyone)');
    expect(cells(rowOf(out, 10))[2]).toBe('unknown ("before cutover")');
    expect(cells(rowOf(out, 30))[3]).toBe('Anita Desai, Rahul Mehta');
  });

  it('AC-LST-05: --all shows 96 rows; done items are "done", never overdue; footer adds the done count', async () => {
    const r = await runIn(home, ['list', '--all']);
    const order = ids(r.stdout);
    expect(order).toHaveLength(96);
    const done = [1, 2, 4, 7, 17, 19, 20, 38, 47, 59, 61, 82, 85];
    for (const id of done) expect(cells(rowOf(r.stdout, id))[1]).toBe('done');
    expect(r.stdout.endsWith('\n83 open · 59 overdue · 24 without due date (20 not set, 4 unknown) · 13 done\n')).toBe(true);
  });

  it('AC-LST-06: --owner "Priya Nair" prints exactly the cli-interface §3.2 example (no collaborator or ambiguous items)', async () => {
    const r = await runIn(home, ['list', '--owner', 'Priya Nair']);
    expect(r.stdout).toBe(specBlock('cli-interface.md', '$ actiontrack list --owner "Priya Nair"').split('\n').slice(1).join('\n'));
    expect(ids(r.stdout)).toEqual([45, 60, 74, 91]);
  });

  it('--owner accepts a configured alias, `First L.`, a unique first name and any case (F-1)', async () => {
    for (const name of ['Priya N.', 'priya nair', 'PRIYA N']) {
      expect(ids((await runIn(home, ['list', '--owner', name])).stdout), name).toEqual([45, 60, 74, 91]);
    }
    expect(ids((await runIn(home, ['list', '--owner', 'Meera'])).stdout)).toContain(67);
  });

  it('AC-LST-07: --owner "Rahul Mehta" includes the co-owned #30 (BR-14)', async () => {
    expect(ids((await runIn(home, ['list', '--owner', 'Rahul Mehta'])).stdout)).toContain(30);
  });

  it('AC-LST-08: an ambiguous --owner is E_OWNER_AMBIGUOUS, exit 1', async () => {
    expect(await runIn(home, ['list', '--owner', 'Priya'])).toEqual({
      code: 1,
      stdout: '',
      stderr: specBlock('cli-interface.md', '$ actiontrack list\nNo action items yet').split('\n').slice(4, 6).join('\n') + '\n',
    });
  });

  it('AC-LST-09: an unknown --owner is E_OWNER_UNKNOWN, exit 1', async () => {
    expect(await runIn(home, ['list', '--owner', 'Bob'])).toEqual({
      code: 1,
      stdout: '',
      stderr: 'actiontrack: no person named "Bob" (known people: run "actiontrack list")\n',
    });
  });

  it('AC-LST-10: with today = 2026-09-21, items due that day are open, earlier ones overdue', async () => {
    const out = (await runIn(home, ['list'], '2026-09-21')).stdout;
    expect(cells(rowOf(out, 27))[1]).toBe('open');
    expect(cells(rowOf(out, 29))[1]).toBe('open');
    expect(cells(rowOf(out, 8))[1]).toBe('overdue');
  });

  it('AC-LST-12: list never writes to the store (L-9)', async () => {
    const before = readFileSync(dbPath(home));
    await runIn(home, ['list', '--all']);
    await runIn(home, ['list', '--owner', 'Sam']);
    expect(readFileSync(dbPath(home)).equals(before)).toBe(true);
  });
});

describe('list edge cases', () => {
  it('AC-LST-11: no store yet → the ingest hint, exit 0, and no file is created', async () => {
    const empty = makeHome(false);
    expect(await runIn(empty, ['list'])).toEqual({ code: 0, stdout: 'No action items yet. Run: actiontrack ingest <folder>\n', stderr: '' });
    expect(existsSync(dbPath(empty))).toBe(false);
    expect(listTree(empty)).toEqual([]);
  });

  it('AC-LST-11: a store with no items → the same hint', async () => {
    const h = makeHome(false);
    await runIn(h, ['ingest', makeTempDir()]);
    expect((await runIn(h, ['list', '--all'])).stdout).toBe('No action items yet. Run: actiontrack ingest <folder>\n');
  });

  it('filters that match nothing → "No matching action items.", exit 0 (L-8)', async () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, '2026-01-10-x.md'), '# Meeting: X\nDate: 2026-01-10\nAttendees: Sam Okafor, Ana Lima\n\n- [x] Sam to file taxes\n');
    const h = makeHome(false);
    await runIn(h, ['ingest', dir]);
    expect(await runIn(h, ['list'])).toEqual({ code: 0, stdout: 'No matching action items.\n', stderr: '' });
    expect((await runIn(h, ['list', '--owner', 'Ana Lima'])).stdout).toBe('No matching action items.\n');
  });

  it('E50: an item co-owned with an ambiguous name is listed for the resolved co-owner only', async () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, '2026-01-10-x.md'),
      '# Meeting: X\nDate: 2026-01-10\nAttendees: Anita Desai, Priya Nair, Priya Shah\n\n- [ ] Anita & Priya to prepare the deck by 2026-01-20\n',
    );
    const h = makeHome(false);
    await runIn(h, ['ingest', dir]);
    const anita = await runIn(h, ['list', '--owner', 'Anita Desai']);
    expect(cells(rowOf(anita.stdout, 1))[3]).toBe('Anita Desai, Priya? (Priya Nair|Priya Shah)');
    expect((await runIn(h, ['list', '--owner', 'Priya Nair'])).stdout).toBe('No matching action items.\n');
  });

  it('an invalid people.json only matters when --owner needs it', async () => {
    const h = makeHome(false);
    await runIn(h, ['ingest', NOTES_DIR]);
    writeFileSync(join(h, 'people.json'), '{');
    expect((await runIn(h, ['list'])).code).toBe(0);
    expect((await runIn(h, ['list', '--owner', 'Sam'])).code).toBe(1);
  });
});
