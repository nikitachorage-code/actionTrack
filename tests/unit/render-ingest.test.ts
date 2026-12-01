// Ingest report and warning formatting (cli-interface §3.1, functional-spec §1.9).
import { describe, expect, it } from 'vitest';
import type { IngestReport, ReportWarning } from '../../src/ingest/types.js';
import { renderIngestReport, renderWarnings, warningMessage } from '../../src/render.js';

const base: IngestReport = {
  folder: '/notes',
  files: { found: 2, ingested: 2, skipped: [], ignored: [] },
  actions: { found: 3, newItems: 2, updated: 0, unchanged: 0, repeatsMerged: 1 },
  summary: { doneInNotes: 0, ambiguous: 0, unassigned: 1, unknownDue: 0 },
  warnings: [],
};

describe('warningMessage (functional-spec §1.9 templates)', () => {
  it.each<[ReportWarning, string]>([
    [{ code: 'W_OWNER_AMBIGUOUS', raw: 'Priya', candidates: ['Priya Nair', 'Priya Shah'] }, '"Priya" could be Priya Nair or Priya Shah; not assigned'],
    [{ code: 'W_OWNER_AMBIGUOUS', raw: 'Al', candidates: ['Al A', 'Al B', 'Al C'] }, '"Al" could be Al A, Al B or Al C; not assigned'],
    [{ code: 'W_OWNER_ROSTER', raw: 'Sam', fullName: 'Sam Okafor' }, '"Sam" resolved to Sam Okafor (not in attendee list)'],
    [{ code: 'W_OWNER_UNKNOWN', raw: 'Bob' }, '"Bob" does not match any known person'],
    [{ code: 'W_DUE_UNKNOWN', dueRaw: 'by Friday', reason: 'anchor' }, 'due "by Friday" needs a meeting date; left unknown'],
    [{ code: 'W_DUE_UNKNOWN', dueRaw: 'before cutover', reason: 'unresolvable' }, 'due "before cutover" cannot be resolved; left unknown'],
    [{ code: 'W_DUE_WEEKDAY', dueRaw: 'by Tue 16 Sep', date: '2026-09-16' }, 'due "by Tue 16 Sep" names the wrong weekday; using 2026-09-16'],
    [{ code: 'W_DUE_YEAR_ROLLED', dueRaw: 'by 5 Jan', date: '2027-01-05' }, 'due "by 5 Jan" is before the meeting; assumed 2027-01-05'],
    [{ code: 'W_DATE_MISSING' }, 'no meeting date; relative due dates left unknown'],
    [{ code: 'W_DATE_UNPARSEABLE', raw: 'sometime last week' }, 'meeting date "sometime last week" not understood; relative due dates left unknown'],
    [{ code: 'W_DATE_WEEKDAY', raw: 'Tuesday, 14 September 2026', date: '2026-09-14' }, 'meeting date "Tuesday, 14 September 2026" names the wrong weekday; using 2026-09-14'],
    [{ code: 'W_DATE_FILENAME_MISMATCH', date: '2026-09-14', filenameDate: '2026-09-15' }, 'meeting date 2026-09-14 differs from file name date 2026-09-15; using the meeting date'],
    [{ code: 'W_ATTENDEES_MISSING' }, 'no attendee list'],
    [{ code: 'W_FRONTMATTER' }, 'front matter is not valid YAML; ignored'],
    [{ code: 'W_EMPTY_TASK' }, 'action has no task text after the owner and due date; skipped'],
    [{ code: 'W_REOPEN_IGNORED', itemId: 7 }, 'item #7 is already done; this unchecked mention does not reopen it'],
  ])('%j', (warning, message) => {
    expect(warningMessage(warning)).toBe(message);
  });
});

describe('renderWarnings', () => {
  it('pads location and code columns to this run’s longest values, two spaces apart', () => {
    expect(
      renderWarnings([
        { file: 'a.md', line: null, warning: { code: 'W_ATTENDEES_MISSING' } },
        { file: 'a.md', line: 12, warning: { code: 'W_OWNER_UNKNOWN', raw: 'Bob' } },
      ]),
    ).toBe(
      'a.md     W_ATTENDEES_MISSING  no attendee list\n' + //
        'a.md:12  W_OWNER_UNKNOWN      "Bob" does not match any known person\n',
    );
  });

  it('renders nothing for no warnings', () => {
    expect(renderWarnings([])).toBe('');
  });
});

describe('renderIngestReport', () => {
  it('prints the summary block, omitting skip lines and warnings when there are none', () => {
    expect(renderIngestReport(base)).toEqual({
      stdout:
        'Ingested /notes\n\nFiles    2 found: 2 ingested, 0 skipped, 0 ignored\n\n' +
        'Actions  3 found → 2 new items, 0 updated, 0 unchanged (1 repeats merged)\n' +
        '         0 done in notes · 0 ambiguous owner · 1 unassigned · 0 unknown due date\n',
      stderr: '',
    });
  });

  it('lists skipped then ignored entries with their reasons, names padded to the longest', () => {
    const out = renderIngestReport({
      ...base,
      files: {
        found: 4,
        ingested: 1,
        skipped: [{ name: 'locked.md', reason: 'SKIP_UNREADABLE', errorCode: 'EACCES' }, { name: 'b.md', reason: 'SKIP_ENCODING' }],
        ignored: [{ name: 'archive', reason: 'IGNORED_DIRECTORY' }],
      },
    }).stdout;
    expect(out).toContain(
      'Files    4 found: 1 ingested, 2 skipped, 1 ignored\n' +
        '  skipped  locked.md   could not be read (EACCES)\n' +
        '  skipped  b.md        not valid UTF-8 text\n' +
        '  ignored  archive     directory (not scanned)\n',
    );
  });

  it('says "No changes." when nothing is new or updated, without the repeats note', () => {
    const out = renderIngestReport({ ...base, actions: { found: 3, newItems: 0, updated: 0, unchanged: 2, repeatsMerged: 0 }, summary: null }).stdout;
    expect(out).toContain('Actions  3 found → 0 new items, 0 updated, 2 unchanged\nNo changes.\n');
  });

  it('counts warnings with the right plural and sends them to stderr', () => {
    const one = renderIngestReport({ ...base, warnings: [{ file: 'a.md', line: 3, warning: { code: 'W_EMPTY_TASK' } }] });
    expect(one.stdout.endsWith('\n\n1 warning (see below)\n')).toBe(true);
    expect(one.stderr).toBe('a.md:3  W_EMPTY_TASK  action has no task text after the owner and due date; skipped\n');
  });
});
