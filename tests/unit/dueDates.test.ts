// Due-date extraction and resolution: T-6 + D-1 … D-14 (acceptance-criteria §2.4).
import { describe, expect, it, vi } from 'vitest';
import { parseDueExpr, resolveDue } from '../../src/ingest/dates.js';
import { splitDue } from '../../src/ingest/parseAction.js';
import type { DueResolution } from '../../src/ingest/types.js';

/** Splits the due phrase off `text` and resolves it against meeting date `m`. */
function due(text: string, m: string | null) {
  const split = splitDue(text);
  const resolution: DueResolution | null = split.due === null ? null : resolveDue(split.due, m);
  return { task: split.task, raw: split.due?.raw ?? null, resolution };
}

const resolved = (date: string, warnings: unknown[] = []) => ({ status: 'resolved', date, warnings });
const unknownDue = (dueRaw: string, reason: 'anchor' | 'unresolvable') => ({
  status: 'unknown',
  warnings: [{ code: 'W_DUE_UNKNOWN', dueRaw, reason }],
});

describe('acceptance-criteria §2.4', () => {
  it.each([
    ['AC-DATE-01', '2026-09-01', 'send the quote by Friday', '2026-09-04'],
    ['AC-DATE-02', '2026-09-01', 'share wireframes by Thursday', '2026-09-03'],
    ['AC-DATE-03', '2026-09-18', 'audit contrast by Mon', '2026-09-21'],
    ['AC-DATE-04', '2026-09-04', 'do it by Friday', '2026-09-11'],
    ['AC-DATE-05', '2026-10-05', 'start SSO spike by next Tuesday', '2026-10-13'],
    ['AC-DATE-06', '2026-09-02', 'open the request by tomorrow', '2026-09-03'],
    ['AC-DATE-07', '2026-09-21', 'write the postmortem by EOD tomorrow', '2026-09-22'],
    ['AC-DATE-08', '2026-10-08', 'circulate the summary by EOD', '2026-10-08'],
    ['AC-DATE-09', '2026-09-30', 'circulate the offsite summary tomorrow', '2026-10-01'],
    ['AC-DATE-10', '2026-09-03', 'draft the test plan by end of next week', '2026-09-11'],
    ['AC-DATE-11', '2026-09-14', 'collect quotes by end of month', '2026-09-30'],
    ['AC-DATE-12', '2026-09-30', 'propose the rotation by mid-October', '2026-10-15'],
    ['AC-DATE-13a', '2026-09-30', 'finalise targets by Oct 3rd', '2026-10-03'],
    ['AC-DATE-13b', '2026-09-30', 'validate targets by Oct 5th', '2026-10-05'],
    ['AC-DATE-14', '2026-09-30', 'run the customer survey, results due 15 October', '2026-10-15'],
    ['AC-DATE-15', '2026-09-14', 'finalise the copy by Wed 16 Sep', '2026-09-16'],
    ['AC-DATE-19', '2026-10-06', 'demo the portal to Acme on 2026-10-14', '2026-10-14'],
    ['AC-DATE-24', null, 'do it by 2026-10-09', '2026-10-09'],
  ])('%s: M=%s %j → %s', (_id, m, text, date) => {
    expect(due(text, m).resolution).toEqual(resolved(date));
  });

  it('AC-DATE-16: contradicting weekday keeps the date + W_DUE_WEEKDAY', () => {
    expect(due('finalise the copy by Tue 16 Sep', '2026-09-14').resolution).toEqual(
      resolved('2026-09-16', [{ code: 'W_DUE_WEEKDAY', dueRaw: 'by Tue 16 Sep', date: '2026-09-16' }]),
    );
  });

  it('AC-DATE-17: a date before the meeting without a year rolls to next year + W_DUE_YEAR_ROLLED', () => {
    expect(due('file it by 5 Jan', '2026-12-20').resolution).toEqual(
      resolved('2027-01-05', [{ code: 'W_DUE_YEAR_ROLLED', dueRaw: 'by 5 Jan', date: '2027-01-05' }]),
    );
  });

  it('AC-DATE-18: the rightmost parseable `by` wins; `by 10%` stays in the task', () => {
    expect(due('cut cloud costs by 10% — proposal by 2026-10-09', '2026-10-02')).toEqual({
      task: 'cut cloud costs by 10% — proposal',
      raw: 'by 2026-10-09',
      resolution: resolved('2026-10-09'),
    });
  });

  it('AC-DATE-20: `on` + a non-date is not a due date', () => {
    expect(due('follow up on the demo', '2026-10-13')).toEqual({ task: 'follow up on the demo', raw: null, resolution: null });
  });

  it.each(['freeze invoice edits from 9 Oct', 'schedule cutover for Saturday 10 Oct', 'schedule the review for November'])(
    'AC-DATE-21: %j has no due date (from/for are not deadlines, Q7)',
    (text) => {
      expect(due(text, '2026-09-29')).toEqual({ task: text, raw: null, resolution: null });
    },
  );

  it('AC-DATE-22: `before cutover` is unknown, the raw text is kept, with a warning', () => {
    expect(due('snapshot the production DB before cutover', '2026-09-03')).toEqual({
      task: 'snapshot the production DB',
      raw: 'before cutover',
      resolution: unknownDue('before cutover', 'unresolvable'),
    });
  });

  it('AC-DATE-23: a relative due in a note without a date is unknown ("needs a meeting date")', () => {
    expect(due('send the slides by Friday', null).resolution).toEqual(unknownDue('by Friday', 'anchor'));
  });

  it('AC-DATE-25: a date without a year needs the meeting date', () => {
    expect(due('export invoices by 10 Sep', null).resolution).toEqual(unknownDue('by 10 Sep', 'anchor'));
  });

  it('AC-DATE-26: `by next sprint` is unknown + W_DUE_UNKNOWN', () => {
    expect(due('ship it by next sprint', '2026-09-08')).toEqual({
      task: 'ship it',
      raw: 'by next sprint',
      resolution: unknownDue('by next sprint', 'unresolvable'),
    });
  });

  it('AC-DATE-27: results never depend on the system clock', () => {
    const cases = [['by Friday', '2026-09-01'], ['by end of month', '2026-09-14'], ['tomorrow', '2026-09-30'], ['by Friday', null]] as const;
    const run = () => cases.map(([t, m]) => due(`do it ${t}`, m));
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2031-03-15T23:59:00Z'));
    const a = run();
    vi.setSystemTime(new Date('1999-12-31T00:00:00Z'));
    const b = run();
    vi.useRealTimers();
    expect(a).toEqual(b);
  });
});

describe('grammar D (functional-spec §1.6)', () => {
  it.each([
    ['2026-09-08', { kind: 'date', year: 2026, month: 9, day: 8, weekday: null }],
    ['10 Sep', { kind: 'date', year: null, month: 9, day: 10, weekday: null }],
    ['15 October 2026', { kind: 'date', year: 2026, month: 10, day: 15, weekday: null }],
    ['Oct 3rd', { kind: 'date', year: null, month: 10, day: 3, weekday: null }],
    ['Sept 21, 2026', { kind: 'date', year: 2026, month: 9, day: 21, weekday: null }],
    ['Wed 16 Sep', { kind: 'date', year: null, month: 9, day: 16, weekday: 3 }],
    ['Friday', { kind: 'weekday', weekday: 5, next: false }],
    ['this Thurs', { kind: 'weekday', weekday: 4, next: false }],
    ['next Tuesday', { kind: 'weekday', weekday: 2, next: true }],
    ['EOD today', { kind: 'relative', which: 'today' }],
    ['end of day', { kind: 'relative', which: 'today' }],
    ['EOW', { kind: 'relative', which: 'endOfWeek' }],
    ['end of this week', { kind: 'relative', which: 'endOfWeek' }],
    ['next week', { kind: 'relative', which: 'nextWeek' }],
    ['end of the month', { kind: 'relative', which: 'endOfMonth' }],
    ['EOM', { kind: 'relative', which: 'endOfMonth' }],
    ['end of November', { kind: 'monthPoint', point: 'end', month: 11, year: null }],
    ['mid October', { kind: 'monthPoint', point: 'mid', month: 10, year: null }],
  ])('%j', (text, expr) => {
    expect(parseDueExpr(text)).toEqual(expr);
  });

  it.each(['next sprint', 'Q4', '<date>', '10%', 'the demo', 'cutover', '3rd Oct', 'Friday afternoon', 'next month'])(
    '%j is not in the grammar',
    (text) => {
      expect(parseDueExpr(text)).toBeNull();
    },
  );
});

/** Resolves a bare due expression (no keyword) against meeting date `m`. */
function r(raw: string, m: string | null) {
  return resolveDue({ raw, expr: parseDueExpr(raw) }, m);
}

describe('resolution rules D-4 … D-14', () => {
  it('D-4: a bare weekday is the first one strictly after M; `this` is the same', () => {
    expect(r('Tuesday', '2026-09-01')).toEqual(resolved('2026-09-08')); // M is a Tuesday
    expect(r('this Wednesday', '2026-09-01')).toEqual(resolved('2026-09-02'));
    expect(r('Sunday', '2026-09-05')).toEqual(resolved('2026-09-06'));
  });

  it('D-5: next <weekday> is that weekday in the week after M (weeks run Monday–Sunday)', () => {
    expect(r('next Monday', '2026-09-06')).toEqual(resolved('2026-09-07')); // M is a Sunday
    expect(r('next Sunday', '2026-09-07')).toEqual(resolved('2026-09-20'));
    expect(r('next Friday', '2026-12-30')).toEqual(resolved('2027-01-08'));
  });

  it('D-8 … D-11: end of week, next week, end of next week, end of month', () => {
    expect(r('end of week', '2026-09-04')).toEqual(resolved('2026-09-04')); // Friday itself
    expect(r('EOW', '2026-09-05')).toEqual(resolved('2026-09-11'));
    expect(r('next week', '2026-09-03')).toEqual(resolved('2026-09-07'));
    expect(r('end of next week', '2026-09-06')).toEqual(resolved('2026-09-11')); // Sunday: next week starts tomorrow
    expect(r('end of month', '2028-02-10')).toEqual(resolved('2028-02-29'));
  });

  it('D-12 / D-13: end of <Month> and mid-<Month>, rolling to next year when before M', () => {
    expect(r('end of February', '2026-09-30')).toEqual(
      resolved('2027-02-28', [{ code: 'W_DUE_YEAR_ROLLED', dueRaw: 'end of February', date: '2027-02-28' }]),
    );
    expect(r('mid-September', '2026-09-14')).toEqual(resolved('2026-09-15'));
    expect(r('end of October 2027', '2026-09-30')).toEqual(resolved('2027-10-31'));
  });

  it('D-1 / D-2: impossible dates are unknown, never guessed', () => {
    expect(r('2026-02-30', '2026-01-01')).toEqual(unknownDue('2026-02-30', 'unresolvable'));
    expect(r('31 Sep', '2026-09-01')).toEqual(unknownDue('31 Sep', 'unresolvable'));
  });

  it('D-2: a date equal to M does not roll', () => {
    expect(r('10 Sep', '2026-09-10')).toEqual(resolved('2026-09-10'));
  });

  it('D-14: without M only explicit dates with a year resolve', () => {
    expect(r('2026-10-09', null)).toEqual(resolved('2026-10-09'));
    expect(r('9 Oct 2026', null)).toEqual(resolved('2026-10-09'));
    expect(r('Fri 9 Oct 2026', null)).toEqual(resolved('2026-10-09'));
    for (const raw of ['Friday', 'next Tuesday', 'tomorrow', 'EOD', 'end of month', 'mid-October', 'end of October 2026', '9 Oct']) {
      expect(r(raw, null), raw).toEqual(unknownDue(raw, 'anchor'));
    }
  });

  it('a phrase outside the grammar is unknown even without M ("cannot be resolved")', () => {
    expect(resolveDue({ raw: 'before cutover', expr: null }, null)).toEqual(unknownDue('before cutover', 'unresolvable'));
  });
});

describe('T-6 extraction details', () => {
  it.each([
    ['send revised quote to Acme — by Friday', 'send revised quote to Acme', 'by Friday'],
    ['fix it by Friday.', 'fix it', 'by Friday'],
    ['fix it, due tomorrow;', 'fix it', 'due tomorrow'],
    ['fix it – by Friday', 'fix it', 'by Friday'],
    ['fix it: by Friday', 'fix it', 'by Friday'],
    ['update the deck EOD tomorrow', 'update the deck', 'EOD tomorrow'],
    ['update the deck end of day', 'update the deck', 'end of day'],
    ['update the deck today', 'update the deck', 'today'],
    ['book the room on Wed 16 Sep', 'book the room', 'on Wed 16 Sep'],
    ['review it before the release before Friday', 'review it before the release', 'before Friday'],
    ['written by Sam', 'written', 'by Sam'],
  ])('%j → task %j, due %j', (text, task, raw) => {
    const split = splitDue(text);
    expect(split.task).toBe(task);
    expect(split.due?.raw).toBe(raw);
  });

  it.each(['standby mode', 'pay overdue invoices', 'go to the event today-ish', 'finish the doc by', 'show the abyss'])(
    '%j has no due phrase (keywords are whole words followed by whitespace)',
    (text) => {
      expect(splitDue(text)).toEqual({ task: text, due: null });
    },
  );

  it('keywords are case-insensitive and the phrase keeps its spelling', () => {
    expect(splitDue('fix it BY Friday').due).toEqual({ raw: 'BY Friday', expr: { kind: 'weekday', weekday: 5, next: false } });
  });
});
