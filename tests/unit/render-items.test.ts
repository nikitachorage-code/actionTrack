// Item cells, list table and done messages (L-4 … L-8, N-3, N-4), and BR-08.
import { describe, expect, it } from 'vitest';
import { isOverdue } from '../../src/ingest/dates.js';
import type { StoredItem } from '../../src/ingest/types.js';
import { dueCell, ownerCell, renderDone, renderList } from '../../src/render.js';

const item = (over: Partial<StoredItem> = {}): StoredItem => ({
  id: 1,
  task: 'fix it',
  status: 'open',
  doneSource: null,
  doneAt: null,
  ownerStatus: 'resolved',
  unassignedLabel: null,
  dueStatus: 'none',
  dueDate: null,
  dueRaw: null,
  owners: [{ rawName: 'Sam', fullName: 'Sam Okafor', resolution: 'resolved', candidates: null }],
  source: 'a.md:3',
  ...over,
});

describe('isOverdue (BR-08)', () => {
  it.each([
    ['open, due yesterday', item({ dueStatus: 'resolved', dueDate: '2026-11-30' }), true],
    ['open, due today', item({ dueStatus: 'resolved', dueDate: '2026-12-01' }), false],
    ['open, due tomorrow', item({ dueStatus: 'resolved', dueDate: '2026-12-02' }), false],
    ['done, due yesterday', item({ status: 'done', dueStatus: 'resolved', dueDate: '2026-11-30' }), false],
    ['open, unknown due', item({ dueStatus: 'unknown', dueRaw: 'before cutover' }), false],
    ['open, no due', item(), false],
  ])('%s → %s', (_label, i, expected) => {
    expect(isOverdue(i, '2026-12-01')).toBe(expected);
  });
});

describe('cells (L-4, L-5)', () => {
  it('owner cell for every owner status', () => {
    expect(ownerCell(item())).toBe('Sam Okafor');
    expect(ownerCell(item({ ownerStatus: 'unassigned', owners: [] }))).toBe('(unassigned)');
    expect(ownerCell(item({ ownerStatus: 'unassigned', unassignedLabel: 'Everyone', owners: [] }))).toBe('(unassigned: Everyone)');
    expect(ownerCell(item({ ownerStatus: 'unknown', owners: [{ rawName: 'Bob', fullName: null, resolution: 'unknown', candidates: null }] }))).toBe('Bob?');
    expect(
      ownerCell(
        item({
          ownerStatus: 'ambiguous',
          owners: [
            { rawName: 'Anita', fullName: 'Anita Desai', resolution: 'resolved', candidates: null },
            { rawName: 'Priya', fullName: null, resolution: 'ambiguous', candidates: ['Priya Nair', 'Priya Shah'] },
          ],
        }),
      ),
    ).toBe('Anita Desai, Priya? (Priya Nair|Priya Shah)');
  });

  it('due cell for every due status', () => {
    expect(dueCell(item({ dueStatus: 'resolved', dueDate: '2026-09-04', dueRaw: 'by Friday' }))).toBe('2026-09-04');
    expect(dueCell(item({ dueStatus: 'unknown', dueRaw: 'before cutover' }))).toBe('unknown ("before cutover")');
    expect(dueCell(item())).toBe('—');
  });
});

describe('renderList', () => {
  it('fits columns to the longest value, two spaces apart, no trailing spaces, then the footer', () => {
    const out = renderList({
      kind: 'rows',
      rows: [
        { ...item({ id: 7, dueStatus: 'resolved', dueDate: '2026-09-04', dueRaw: 'by Friday' }), overdue: true },
        { ...item({ id: 12, task: 'a much longer task', status: 'done', doneSource: 'cli', doneAt: 'x' }), overdue: false },
      ],
      footer: { open: 1, overdue: 1, notSet: 0, unknown: 0, done: 1 },
    });
    expect(out).toBe(
      [
        'ID  Status   Due         Owner       Task                Source',
        '7   overdue  2026-09-04  Sam Okafor  fix it              a.md:3',
        '12  done     —           Sam Okafor  a much longer task  a.md:3',
        '1 open · 1 overdue · 0 without due date (0 not set, 0 unknown) · 1 done',
        '',
      ].join('\n'),
    );
  });

  it('empty store and no-match messages (L-8)', () => {
    expect(renderList({ kind: 'empty' })).toBe('No action items yet. Run: actiontrack ingest <folder>\n');
    expect(renderList({ kind: 'no-match' })).toBe('No matching action items.\n');
  });
});

describe('renderDone (N-3, N-4)', () => {
  it('all three messages', () => {
    expect(renderDone({ kind: 'marked', item: item({ id: 3, task: 'share first wireframes' }) })).toBe('Marked #3 done: share first wireframes (Sam Okafor)\n');
    expect(renderDone({ kind: 'already-cli', id: 3, doneAt: '2026-12-01T09:00:00.000Z' })).toBe('#3 is already done (via CLI on 2026-12-01)\n');
    expect(renderDone({ kind: 'already-note', id: 1, fileName: 'a.md', meetingDate: '2026-09-15' })).toBe('#1 is already done (checked in a.md, meeting of 2026-09-15)\n');
    expect(renderDone({ kind: 'already-note', id: 1, fileName: 'a.md', meetingDate: null })).toBe('#1 is already done (checked in a.md, meeting date unknown)\n');
  });
});
