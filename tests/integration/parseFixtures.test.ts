// Parsing every fixture note (E18–E29, AC-ING-01 occurrence totals, AC-ING-05
// source part, AC-ING-06 … 09). Expected values were derived by hand from the
// notes and acceptance-criteria §2, not from the program's output.
import { describe, expect, it } from 'vitest';
import { parseNote } from '../../src/ingest/parseNote.js';
import { scanFolder } from '../../src/ingest/scan.js';
import type { ParsedNote } from '../../src/ingest/types.js';
import { NOTES_DIR, hashNotes, readNote, sourceLines } from '../helpers/fixtures.js';

/** [file, title, meeting date or status, attendee count (null = no list), occurrences "line[x][/kind]"] */
const EXPECTED: readonly [string, string, string, number | null, string][] = [
  ['2026-09-01-quote-portal-kickoff.md', 'Quote portal kickoff', '2026-09-01', 4, '9,10,11,12'],
  ['2026-09-02-standup.md', 'Team standup', '2026-09-02', 3, '9,10'],
  ['2026-09-03-billing-migration-sync.md', 'Billing migration sync', '2026-09-03', 4, '9,10,11,12'],
  ['2026-09-08-quote-portal-weekly.md', 'Quote portal weekly', '2026-09-08', 5, '9,10,11,12x'],
  ['2026-09-09-qa-standup.md', 'QA and billing standup', '2026-09-09', 3, '9,10'],
  ['2026-09-10-acme-renewal-prep.md', 'Acme renewal prep', '2026-09-10', 4, '9,10,11,12'],
  ['2026-09-14-onboarding-flow-design.md', 'Onboarding flow design', '2026-09-14', 4, '9,10,11,12'],
  ['2026-09-15-quote-portal-weekly.md', 'Quote portal weekly', '2026-09-15', 5, '9x,10,11,12'],
  ['2026-09-16-standup.md', 'Team standup', '2026-09-16', 3, '11,12'],
  ['2026-09-17-billing-migration-sync.md', 'Billing migration sync', '2026-09-17', 5, '9,10,11x,12'],
  ['2026-09-18-design-review.md', 'Design review (brain dump)', '2026-09-18', 4, '11,12,13,14,15'],
  ['2026-09-21-incident-review.md', 'Incident review: billing double-charge', '2026-09-21', 4, '14,15,16,17'],
  ['2026-09-22-quote-portal-weekly.md', 'Quote portal weekly', '2026-09-22', 5, '9,10x,11,12'],
  ['2026-09-23-standup.md', 'Team standup', '2026-09-23', null, '8,9'],
  ['2026-09-24-onboarding-flow-design.md', 'Onboarding flow design', '2026-09-24', 4, '9,10x,11,12'],
  ['2026-09-25-qa-sync.md', 'QA sync', '2026-09-25', 2, '9,10'],
  ['2026-09-28-acme-renewal-checkin.md', 'Acme renewal check-in', '2026-09-28', 4, '9,10,11,12'],
  ['2026-09-29-billing-cutover-planning.md', 'Billing migration cutover planning', '2026-09-29', 5, '9,10,11,12'],
  ['2026-09-30-q4-offsite.md', 'Q4 planning offsite', '2026-09-30', 9, '9,10,11,12,16,17,18,22/table,24/action_line'],
  ['2026-09-30-standup.md', 'Team standup', '2026-09-30', 3, '11,12'],
  ['2026-10-01-quote-portal-weekly.md', 'Quote portal weekly', '2026-10-01', 5, '9x,10,11,12'],
  ['2026-10-02-finance-sync.md', 'Finance sync', '2026-10-02', 3, '9x,10,11,12'],
  ['2026-10-03-sales-pipeline.md', 'Sales pipeline', 'unparseable', 2, '6,7'],
  ['2026-10-05-onboarding-retro.md', 'Onboarding flow checkpoint', '2026-10-05', 4, '9,10,11x,12'],
  ['2026-10-06-quote-portal-weekly.md', 'Quote portal weekly', '2026-10-06', 5, '9,10,11,12'],
  ['2026-10-07-standup.md', 'Team standup', '2026-10-07', 3, '9,10'],
  ['2026-10-08-billing-go-no-go.md', 'Billing migration go/no-go', '2026-10-08', 5, '9,10,11,12x'],
  ['2026-10-09-security-review.md', 'Security review', '2026-10-09', 4, '18,19,20,21x'],
  ['2026-10-10-sales-weekly.md', 'Sales weekly', '2026-10-10', 2, '9,10,11x'],
  ['2026-10-12-billing-post-cutover.md', 'Billing migration post-cutover', '2026-10-12', 4, '9,10,11,12'],
  ['2026-10-13-quote-portal-weekly.md', 'Quote portal weekly', '2026-10-13', 5, '9x,10,11,12'],
  ['2026-10-14-acme-renewal-wrapup.md', 'Acme renewal wrap-up', '2026-10-14', 4, '9,10,11x,12'],
  ['untitled.md', 'untitled', 'missing', null, '1,2'],
];

const ROSTER = [
  'Anita Desai', 'Karan Joshi', 'Lena Fischer', 'Meera Iyer', 'Priya Nair',
  'Priya Shah', 'Rahul Mehta', 'Rahul Verma', 'Sam Okafor',
];

function parseAll(): Map<string, ParsedNote> {
  const parsed = new Map<string, ParsedNote>();
  for (const f of scanFolder(NOTES_DIR).files) if (f.status === 'ok') parsed.set(f.name, parseNote(f.name, f.bytes));
  return parsed;
}

const parsed = parseAll();
const all = [...parsed.entries()].flatMap(([file, note]) => note.occurrences.map((o) => ({ file, ...o })));

describe('fixture notes', () => {
  it('parses exactly the 33 ingestable notes', () => {
    expect([...parsed.keys()]).toEqual(EXPECTED.map(([file]) => file));
  });

  it.each(EXPECTED)('%s', (file, title, date, attendeeCount, occurrences) => {
    const note = parsed.get(file);
    expect(note).toBeDefined();
    const { meta } = note!;
    expect(meta.title).toBe(title);
    if (/^\d/.test(date)) expect(meta).toMatchObject({ meetingDate: date, dateStatus: 'parsed' });
    else expect(meta).toMatchObject({ meetingDate: null, dateStatus: date });
    expect(meta.hasAttendeeList ? meta.attendees.length : null).toBe(attendeeCount);
    const got = note!.occurrences.map((o) => `${o.line}${o.checked ? 'x' : ''}${o.kind === 'checkbox' ? '' : `/${o.kind}`}`);
    expect(got.join(',')).toBe(occurrences);
  });

  it('totals: 119 occurrences (117 checkbox, 1 table, 1 action line), 13 checked (AC-ING-01)', () => {
    expect(all).toHaveLength(119);
    expect(all.filter((o) => o.kind === 'checkbox')).toHaveLength(117);
    expect(all.filter((o) => o.kind === 'table')).toHaveLength(1);
    expect(all.filter((o) => o.kind === 'action_line')).toHaveLength(1);
    expect(all.filter((o) => o.checked)).toHaveLength(13);
  });

  it('meeting dates: 31 parsed, 1 unparseable, 1 missing (acceptance-criteria §2.1)', () => {
    const statuses = [...parsed.values()].map((n) => n.meta.dateStatus);
    expect(statuses.filter((s) => s === 'parsed')).toHaveLength(31);
    expect(statuses.filter((s) => s === 'unparseable')).toHaveLength(1);
    expect(statuses.filter((s) => s === 'missing')).toHaveLength(1);
  });

  it('attendee lists name exactly the 9 people of the roster (A-02)', () => {
    const names = new Set([...parsed.values()].flatMap((n) => n.meta.attendees));
    expect([...names].toSorted()).toEqual(ROSTER);
  });

  it('meeting-level warnings are exactly the 4 golden ones (cli-interface §3.1)', () => {
    const warnings = [...parsed.entries()].flatMap(([file, n]) => n.warnings.map((w) => ({ file, ...w })));
    expect(warnings).toEqual([
      { file: '2026-09-23-standup.md', code: 'W_ATTENDEES_MISSING' },
      { file: '2026-10-03-sales-pipeline.md', code: 'W_DATE_UNPARSEABLE', raw: 'sometime last week' },
      { file: 'untitled.md', code: 'W_DATE_MISSING' },
      { file: 'untitled.md', code: 'W_ATTENDEES_MISSING' },
    ]);
  });

  it('every occurrence quotes its source line verbatim (AC-ING-05, X-6)', () => {
    for (const o of all) {
      expect(o.rawText, `${o.file}:${o.line}`).toBe(sourceLines(readNote(o.file))[o.line - 1]);
      expect(o.ordinal).toBe(1); // no repeated identical lines in the fixtures
    }
  });

  it('extracts nothing from quotes, code, HTML comments or other files (AC-ING-07, X-5)', () => {
    for (const o of all) {
      expect(o.rawText.startsWith('>'), o.rawText).toBe(false);
      for (const text of ['Owner to remediate', 'hardware tokens', 'Book the venue']) expect(o.rawText).not.toContain(text);
    }
    expect(all.filter((o) => o.file === '2026-09-21-incident-review.md' && o.rawText.includes('refund'))).toEqual([
      expect.objectContaining({ line: 17, rawText: '- [ ] Karan to refund affected customers' }),
    ]);
  });

  it('Q4 offsite: nested, * and + items, the table row and the ACTION: line (AC-ING-08, E28)', () => {
    const q4 = parsed.get('2026-09-30-q4-offsite.md')!.occurrences;
    expect(q4.map((o) => (o.kind === 'table' ? o.cells : o.text))).toEqual([
      'Meera to finalise the Q4 sales targets by Oct 3rd',
      'Karan to validate targets against the budget by Oct 5th',
      'Lena to run the customer survey, results due 15 October',
      'Sam to propose the on-call rotation by mid-October',
      'Priya to own the hiring plan for the two QA roles',
      'Rahul to prepare the architecture overview by Friday',
      'Everyone to submit their Q4 goals by 7 Oct',
      { owner: 'Anita', action: 'Refresh the brand kit', due: '2026-10-09' },
      'ACTION: Karan to circulate the offsite summary tomorrow',
    ]);
    expect(q4[1]?.rawText).toBe('  - [ ] Karan to validate targets against the budget by Oct 5th');
  });

  it('finance sync: CRLF, [X], * and + bullets and em dash parse like LF (AC-ING-09, E29)', () => {
    const fin = parsed.get('2026-10-02-finance-sync.md')!.occurrences;
    expect(fin.map((o) => [o.line, o.checked, o.kind === 'table' ? '' : o.text])).toEqual([
      [9, true, 'Karan to approve the Q4 cloud spend'],
      [10, false, 'Sam to cut cloud costs by 10% — proposal by 2026-10-09'],
      [11, false, 'Meera to share the Q4 pipeline forecast by Wednesday'],
      [12, false, 'Karan to prepare the board finance slide by 12 Oct'],
    ]);
    for (const o of fin) expect(o.rawText).not.toContain('\r');
  });

  it('YAML front matter supplies the metadata of the 09-16 and 09-30 standups (E24)', () => {
    expect(parsed.get('2026-09-16-standup.md')!.meta.attendees).toEqual(['Anita Desai', 'Lena Fischer', 'Meera Iyer']);
    expect(parsed.get('2026-09-30-standup.md')!.meta.attendees).toEqual(['Priya Nair', 'Sam Okafor', 'Karan Joshi']);
  });

  it('keeps the raw text of natural-language and unparseable dates (E22, E23)', () => {
    expect(parsed.get('2026-09-09-qa-standup.md')!.meta.dateRaw).toBe('9 September 2026');
    expect(parsed.get('2026-09-14-onboarding-flow-design.md')!.meta.dateRaw).toBe('Monday, 14 September 2026');
    expect(parsed.get('2026-10-03-sales-pipeline.md')!.meta).toMatchObject({
      dateRaw: 'sometime last week',
      filenameDate: '2026-10-03',
    });
  });

  it('reading and parsing the notes leaves them byte-identical (AC-ING-06)', () => {
    const before = hashNotes();
    parseAll();
    expect(hashNotes()).toEqual(before);
  });
});
