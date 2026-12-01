// Every fixture occurrence through T-, D-, O- rules and the de-duplication key,
// as the ingest command will compose them in M4. Expected values come from
// acceptance-criteria §2.1/§2.2 and cli-interface §3.1, not from program output.
import { describe, expect, it } from 'vitest';
import { resolveDue } from '../../src/ingest/dates.js';
import { dedupKey } from '../../src/ingest/dedupKey.js';
import { buildRoster, resolveOwners } from '../../src/ingest/owners.js';
import { parseOccurrence } from '../../src/ingest/parseAction.js';
import { parseNote } from '../../src/ingest/parseNote.js';
import { scanFolder } from '../../src/ingest/scan.js';
import type { OccurrenceWarning } from '../../src/ingest/types.js';
import { NOTES_DIR } from '../helpers/fixtures.js';

const notes = scanFolder(NOTES_DIR).files.flatMap((f) => (f.status === 'ok' ? [parseNote(f.name, f.bytes)].map((n) => ({ file: f.name, ...n })) : []));
// Roster = attendees of this run ∪ the fixture people.json (acceptance-criteria §1).
const roster = buildRoster(
  notes.flatMap((n) => n.meta.attendees),
  [['Priya N.', 'Priya Nair'], ['Priya S.', 'Priya Shah']],
);
const ctx = { aliases: new Set(roster.aliases.keys()) };

interface Row {
  file: string;
  line: number;
  checked: boolean;
  owners: string;
  task: string;
  due: string;
  key: string;
  warnings: OccurrenceWarning[];
}

const rows: Row[] = [];
let emptyTasks = 0;
for (const note of notes) {
  for (const occ of note.occurrences) {
    const p = parseOccurrence(occ, ctx);
    if (!p.ok) {
      emptyTasks++;
      continue;
    }
    const o = resolveOwners(p.action, roster, note.meta.hasAttendeeList ? note.meta.attendees : null);
    const d = p.action.due === null ? null : resolveDue(p.action.due, note.meta.meetingDate);
    const owners =
      o.ownerStatus === 'unassigned'
        ? `unassigned:${o.unassignedLabel ?? ''}`
        : o.owners.map((t) => (t.resolution === 'resolved' ? t.person.fullName : t.resolution === 'ambiguous' ? `?${t.candidates.join('|')}` : `${t.raw}?`)).join(', ') +
          (o.collaborators.length ? ` (with ${o.collaborators.map((t) => (t.resolution === 'resolved' ? t.person.fullName : t.raw)).join(', ')})` : '');
    rows.push({
      file: note.file,
      line: occ.line,
      checked: occ.checked,
      owners,
      task: p.action.task,
      due: d === null ? 'none' : d.status === 'resolved' ? d.date : `unknown ${p.action.due?.raw ?? ''}`,
      key: dedupKey(o.owners, o.ownerStatus, o.unassignedLabel, p.action.task),
      warnings: [...o.warnings, ...(d?.warnings ?? [])],
    });
  }
}

const at = (file: string, line: number) => {
  const row = rows.find((r) => r.file.startsWith(file) && r.line === line);
  if (!row) throw new Error(`no occurrence at ${file}:${line}`);
  return row;
};

describe('fixture occurrences interpreted (acceptance-criteria §2)', () => {
  it('all 119 occurrences yield an action (no empty tasks)', () => {
    expect(rows).toHaveLength(119);
    expect(emptyTasks).toBe(0);
  });

  it('they de-duplicate into exactly 96 items (23 repeats merged)', () => {
    expect(new Set(rows.map((r) => r.key)).size).toBe(96);
  });

  it('occurrence-level warnings are exactly the 13 golden lines, in file and line order (AC-ING-03)', () => {
    const got = rows.flatMap((r) => r.warnings.map((w) => ({ at: `${r.file}:${r.line}`, ...w })));
    expect(got).toEqual([
      { at: '2026-09-03-billing-migration-sync.md:12', code: 'W_DUE_UNKNOWN', dueRaw: 'before cutover', reason: 'unresolvable' },
      { at: '2026-09-17-billing-migration-sync.md:9', code: 'W_OWNER_AMBIGUOUS', raw: 'Priya', candidates: ['Priya Nair', 'Priya Shah'] },
      { at: '2026-09-18-design-review.md:14', code: 'W_DUE_UNKNOWN', dueRaw: 'before the next review', reason: 'unresolvable' },
      { at: '2026-09-23-standup.md:8', code: 'W_OWNER_AMBIGUOUS', raw: 'Rahul', candidates: ['Rahul Mehta', 'Rahul Verma'] },
      { at: '2026-09-23-standup.md:9', code: 'W_OWNER_ROSTER', raw: 'Sam', fullName: 'Sam Okafor' },
      { at: '2026-09-30-q4-offsite.md:16', code: 'W_OWNER_AMBIGUOUS', raw: 'Priya', candidates: ['Priya Nair', 'Priya Shah'] },
      { at: '2026-09-30-q4-offsite.md:17', code: 'W_OWNER_AMBIGUOUS', raw: 'Rahul', candidates: ['Rahul Mehta', 'Rahul Verma'] },
      { at: '2026-10-03-sales-pipeline.md:6', code: 'W_DUE_UNKNOWN', dueRaw: 'by Friday', reason: 'anchor' },
      { at: '2026-10-07-standup.md:9', code: 'W_OWNER_AMBIGUOUS', raw: 'Rahul', candidates: ['Rahul Mehta', 'Rahul Verma'] },
      { at: '2026-10-08-billing-go-no-go.md:9', code: 'W_OWNER_AMBIGUOUS', raw: 'Priya', candidates: ['Priya Nair', 'Priya Shah'] },
      { at: 'untitled.md:1', code: 'W_OWNER_ROSTER', raw: 'Sam', fullName: 'Sam Okafor' },
      { at: 'untitled.md:2', code: 'W_OWNER_AMBIGUOUS', raw: 'Priya', candidates: ['Priya Nair', 'Priya Shah'] },
      { at: 'untitled.md:2', code: 'W_DUE_UNKNOWN', dueRaw: 'by Friday', reason: 'anchor' },
    ]);
  });

  // [file prefix, line, owners, task, due as stated in that occurrence]
  it.each([
    // #1 (E01): three occurrences, one item; each keeps its own due statement
    ['2026-09-01', 9, 'Priya Nair', 'send the revised quote to Acme', '2026-09-04'],
    ['2026-09-08', 9, 'Priya Nair', 'send revised quote to Acme', '2026-09-11'],
    ['2026-09-15', 9, 'Priya Nair', 'send the revised quote to Acme', 'none'],
    ['2026-09-01', 11, 'Anita Desai', 'share first wireframes', '2026-09-03'], // #3
    ['2026-09-03-billing', 10, 'Rahul Verma', 'review the schema mapping doc', '2026-09-07'], // #8
    ['2026-09-17-billing', 12, 'Rahul Verma', 'review the schema mapping doc', 'none'],
    ['2026-09-03-billing', 12, 'Sam Okafor', 'snapshot the production DB', 'unknown before cutover'], // #10
    ['2026-09-10', 11, 'Meera Iyer', "book the renewal call with Acme's CTO", 'none'], // #17
    ['2026-09-28', 9, 'Meera Iyer', "book the renewal call with Acme's CTO", '2026-09-30'],
    ['2026-09-14', 11, 'Rahul Verma', 'estimate the SSO work', 'none'], // #21
    ['2026-09-24', 12, 'Rahul Verma', 'estimate SSO work', '2026-09-28'],
    ['2026-09-14', 12, 'Lena Fischer', 'collect 5 customer quotes for the landing page', '2026-09-30'], // #22 (E02)
    ['2026-09-24', 11, 'Lena Fischer', 'collect 5 customer quotes for the landing page', '2026-10-02'],
    ['2026-09-22', 9, 'Anita Desai', 'share updated wireframes', '2026-09-24'], // #23
    ['2026-09-17-billing', 9, '?Priya Nair|Priya Shah', 'sign off the cutover checklist', '2026-09-21'], // #27
    ['2026-09-18', 11, 'Anita Desai', 'audit colour contrast on the dashboard', '2026-09-21'], // #29
    ['2026-09-18', 12, 'Anita Desai, Rahul Mehta', 'agree on the component API', '2026-09-23'], // #30
    ['2026-09-18', 13, 'Lena Fischer (with Priya Nair)', 'collect user feedback on the prototype', '2026-09-25'], // #31
    ['2026-09-18', 14, 'unassigned:Everyone', 'review the prototype', 'unknown before the next review'], // #32
    ['2026-09-18', 15, 'unassigned:TBD', 'write the design-system changelog', 'none'],
    ['2026-09-10', 12, 'unassigned:Someone', 'update the CRM notes', 'none'],
    ['2026-09-21', 17, 'Karan Joshi', 'refund affected customers', 'none'], // #37
    ['2026-09-23', 9, 'Sam Okafor', 'rotate the staging credentials', 'none'], // #40
    ['2026-09-29', 11, 'Sam Okafor', 'schedule cutover for Saturday 10 Oct', 'none'], // #48
    ['2026-09-29', 12, 'Karan Joshi', 'freeze invoice edits from 9 Oct', 'none'], // #49
    ['2026-09-30-q4', 10, 'Karan Joshi', 'validate targets against the budget', '2026-10-05'], // #51
    ['2026-09-30-q4', 11, 'Lena Fischer', 'run the customer survey, results', '2026-10-15'], // #52
    ['2026-09-30-q4', 18, 'unassigned:Everyone', 'submit their Q4 goals', '2026-10-07'],
    ['2026-09-30-q4', 22, 'Anita Desai', 'Refresh the brand kit', '2026-10-09'], // #57
    ['2026-09-30-q4', 24, 'Karan Joshi', 'circulate the offsite summary', '2026-10-01'], // #58
    ['2026-10-01', 12, 'unassigned:Team', 'decide on the launch date', 'none'],
    ['2026-10-02', 10, 'Sam Okafor', 'cut cloud costs by 10% — proposal', '2026-10-09'], // #64
    ['2026-10-03', 6, 'Meera Iyer', 'chase Orbit Labs', 'unknown by Friday'], // #67
    ['2026-10-05', 9, 'Rahul Verma', 'start SSO spike', '2026-10-13'], // #69
    ['2026-10-06', 10, 'Meera Iyer', 'demo the portal to Acme', '2026-10-14'], // #72
    ['2026-10-09', 21, 'Karan Joshi', 'revoke access for the two ex-contractors', 'none'], // #82
    ['2026-10-13', 12, 'Meera Iyer', 'follow up on the demo', 'none'], // #92
    ['2026-10-14', 10, 'Lena Fischer', 'schedule the quarterly business review for November', 'none'], // #94
    ['untitled', 1, 'Sam Okafor', 'chase the vendor', 'none'], // #95
    ['untitled', 2, '?Priya Nair|Priya Shah', 'send the slides', 'unknown by Friday'], // #96
  ])('%s:%i → %s · %j · %s', (file, line, owners, task, due) => {
    expect(at(file, line)).toMatchObject({ owners, task, due });
  });

  it.each([
    ['#1', ['2026-09-01', 9], ['2026-09-08', 9], ['2026-09-15', 9]],
    ['#8', ['2026-09-03-billing', 10], ['2026-09-17-billing', 12]],
    ['#17', ['2026-09-10', 11], ['2026-09-28', 9], ['2026-10-14', 11]],
    ['#21', ['2026-09-14', 11], ['2026-09-24', 12]],
    ['#22', ['2026-09-14', 12], ['2026-09-24', 11]],
    ['#23', ['2026-09-15', 10], ['2026-09-22', 9]],
    ['#49', ['2026-09-29', 12], ['2026-10-08', 11]],
    ['#59', ['2026-09-30-standup', 11], ['2026-10-02', 9]],
  ] as [string, ...[string, number][]][])('%s: its occurrences share one key', (_id, ...occurrences) => {
    const keys = new Set(occurrences.map(([file, line]) => at(file, line).key));
    expect(keys.size).toBe(1);
  });

  it('"share first" and "share updated" wireframes stay separate items (#3, #23)', () => {
    expect(at('2026-09-01', 11).key).not.toBe(at('2026-09-15', 10).key);
  });
});
