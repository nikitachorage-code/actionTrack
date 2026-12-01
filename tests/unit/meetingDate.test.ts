// Calendar helpers, meeting-date parsing (P-9, AC-DATE-28) and filename dates (P-10).
import { describe, expect, it, vi } from 'vitest';
import {
  addDays,
  daysInMonth,
  filenameDate,
  isRealDate,
  monthNumber,
  parseIsoDate,
  parseMeetingDate,
  weekdayNumber,
  weekdayOf,
} from '../../src/ingest/dates.js';

describe('calendar helpers (UTC calendar dates)', () => {
  it('validates real dates', () => {
    expect(isRealDate(2026, 2, 28)).toBe(true);
    expect(isRealDate(2026, 2, 29)).toBe(false);
    expect(isRealDate(2028, 2, 29)).toBe(true);
    expect(isRealDate(2026, 4, 31)).toBe(false);
    expect(isRealDate(2026, 13, 1)).toBe(false);
    expect(isRealDate(2026, 0, 1)).toBe(false);
    expect(daysInMonth(2026, 9)).toBe(30);
    expect(daysInMonth(2026, 12)).toBe(31);
  });

  it('parses strict ISO dates only', () => {
    expect(parseIsoDate('2026-09-01')).toEqual({ year: 2026, month: 9, day: 1 });
    for (const bad of ['2026-9-1', '2026-02-30', '20260901', '2026-09-01T00:00', ' 2026-09-01']) {
      expect(parseIsoDate(bad), bad).toBeNull();
    }
  });

  it('computes weekdays and adds days across month and year ends', () => {
    expect(weekdayOf('2026-09-01')).toBe(2); // Tuesday
    expect(weekdayOf('2026-09-14')).toBe(1); // Monday
    expect(weekdayOf('2026-09-18')).toBe(5); // Friday
    expect(addDays('2026-09-30', 1)).toBe('2026-10-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('does not depend on the process time zone', () => {
    vi.stubEnv('TZ', 'Pacific/Kiritimati');
    expect(weekdayOf('2026-09-01')).toBe(2);
    expect(addDays('2026-09-01', 3)).toBe('2026-09-04');
    vi.unstubAllEnvs();
  });

  it('knows full and abbreviated month and weekday names (functional-spec §1.6)', () => {
    expect(monthNumber('Sept')).toBe(9);
    expect(monthNumber('SEP')).toBe(9);
    expect(monthNumber('may')).toBe(5);
    expect(monthNumber('Septembre')).toBeNull();
    expect(weekdayNumber('Thurs')).toBe(4);
    expect(weekdayNumber('tues')).toBe(2);
    expect(weekdayNumber('Mo')).toBeNull();
  });
});

describe('parseMeetingDate (P-9)', () => {
  it.each([
    ['2026-09-01', '2026-09-01'],
    ['9 September 2026', '2026-09-09'], // fixture 09-09 (AC-DATE-28)
    ['9 Sep 2026', '2026-09-09'],
    ['9 Sept 2026', '2026-09-09'],
    ['September 9, 2026', '2026-09-09'],
    ['Sep 9, 2026', '2026-09-09'],
    ['Monday, 14 September 2026', '2026-09-14'], // fixture 09-14 (AC-DATE-28)
    ['Mon 14 Sep 2026', '2026-09-14'],
    ['monday, september 14, 2026', '2026-09-14'],
    ['  2026-09-01  ', '2026-09-01'],
  ])('%j → %s', (raw, date) => {
    expect(parseMeetingDate(raw)).toEqual({ status: 'parsed', date, weekdayMismatch: false });
  });

  it('keeps the date when a leading weekday contradicts it (W_DATE_WEEKDAY)', () => {
    expect(parseMeetingDate('Tuesday, 14 September 2026')).toEqual({
      status: 'parsed',
      date: '2026-09-14',
      weekdayMismatch: true,
    });
  });

  it.each([null, '', '   '])('%j → missing', (raw) => {
    expect(parseMeetingDate(raw)).toEqual({ status: 'missing' });
  });

  it.each([
    'sometime last week', // fixture sales-pipeline (AC-DATE-28)
    '9 September', // no year
    'September 9',
    '14 Sep',
    '2026-02-30', // not a real date
    '31 April 2026',
    '09/01/2026',
    '14th September 2026',
    'next Monday',
    'Funday, 14 September 2026',
  ])('%j → unparseable', (raw) => {
    expect(parseMeetingDate(raw)).toEqual({ status: 'unparseable' });
  });

  it('never reads the clock (NFR-01)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
    const a = parseMeetingDate('9 September 2026');
    vi.setSystemTime(new Date('2001-06-15T12:00:00Z'));
    const b = parseMeetingDate('9 September 2026');
    vi.useRealTimers();
    expect(a).toEqual(b);
  });
});

describe('filenameDate (P-10)', () => {
  it.each([
    ['2026-09-01-quote-portal-kickoff.md', '2026-09-01'],
    ['2026-10-03-sales-pipeline.md', '2026-10-03'],
    ['2026-09-01.md', '2026-09-01'],
    ['untitled.md', null],
    ['scratch.md', null],
    ['2026-02-30-impossible.md', null],
    ['2026-09-011-notes.md', null],
    ['notes-2026-09-01.md', null],
  ])('%s → %s', (name, expected) => {
    expect(filenameDate(name)).toBe(expected);
  });
});
