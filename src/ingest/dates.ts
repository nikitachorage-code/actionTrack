// Calendar-date helpers, meeting-date parsing (P-9, P-10) and the due-date
// grammar and resolver (D-1 … D-14). Pure: dates are `YYYY-MM-DD` strings
// handled as UTC calendar dates, so time zones cannot affect results. Due dates
// resolve against the meeting date only; the system clock is never read
// (BR-01, NFR-01).
import type { DueExpr, DuePhrase, DueResolution, OccurrenceWarning } from './types.js';

export interface YMD {
  readonly year: number;
  readonly month: number; // 1-12
  readonly day: number; // 1-31
}

/** Weekdays numbered as Date#getUTCDay: 0 = Sunday … 6 = Saturday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

const MONTHS: Readonly<Record<string, number>> = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};

const WEEKDAYS: Readonly<Record<string, Weekday>> = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
};

/** Month number for a full or abbreviated month name (case-insensitive), else null. */
export function monthNumber(name: string): number | null {
  return MONTHS[name.toLowerCase()] ?? null;
}

/** Weekday for a full or abbreviated weekday name (case-insensitive), else null. */
export function weekdayNumber(name: string): Weekday | null {
  return WEEKDAYS[name.toLowerCase()] ?? null;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isRealDate(year: number, month: number, day: number): boolean {
  return (
    Number.isInteger(year) && year >= 1 && year <= 9999 &&
    Number.isInteger(month) && month >= 1 && month <= 12 &&
    Number.isInteger(day) && day >= 1 && day <= daysInMonth(year, month)
  );
}

export function formatYmd({ year, month, day }: YMD): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Parses a strict `YYYY-MM-DD` real calendar date, else null. */
export function parseIsoDate(text: string): YMD | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return null;
  const ymd = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  return isRealDate(ymd.year, ymd.month, ymd.day) ? ymd : null;
}

function toUtcMs(iso: string): number {
  const ymd = parseIsoDate(iso);
  if (!ymd) throw new RangeError(`not a calendar date: ${iso}`);
  return Date.UTC(ymd.year, ymd.month - 1, ymd.day);
}

function fromUtcMs(ms: number): string {
  const d = new Date(ms);
  return formatYmd({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() });
}

export function weekdayOf(iso: string): Weekday {
  return new Date(toUtcMs(iso)).getUTCDay() as Weekday;
}

export function addDays(iso: string, days: number): string {
  return fromUtcMs(toUtcMs(iso) + days * 86_400_000);
}

const WEEKDAY_ALT = Object.keys(WEEKDAYS).join('|');
const MONTH_ALT = Object.keys(MONTHS).join('|');
const LEADING_WEEKDAY = new RegExp(`^(${WEEKDAY_ALT}),?\\s+(.+)$`, 'i');
const DAY_MONTH_YEAR = new RegExp(`^(\\d{1,2})\\s+(${MONTH_ALT})\\s+(\\d{4})$`, 'i');
const MONTH_DAY_YEAR = new RegExp(`^(${MONTH_ALT})\\s+(\\d{1,2}),\\s*(\\d{4})$`, 'i');

function dateParts(text: string): { day: string; month: string; year: string } | null {
  const dmy = DAY_MONTH_YEAR.exec(text);
  if (dmy) return { day: dmy[1] ?? '', month: dmy[2] ?? '', year: dmy[3] ?? '' };
  const mdy = MONTH_DAY_YEAR.exec(text);
  if (mdy) return { month: mdy[1] ?? '', day: mdy[2] ?? '', year: mdy[3] ?? '' };
  return null;
}

function parseDateBody(text: string): YMD | null {
  const iso = parseIsoDate(text);
  if (iso) return iso;
  const parts = dateParts(text);
  if (!parts) return null;
  const ymd = { year: Number(parts.year), month: monthNumber(parts.month) ?? 0, day: Number(parts.day) };
  return isRealDate(ymd.year, ymd.month, ymd.day) ? ymd : null;
}

export type MeetingDateResult =
  | { readonly status: 'parsed'; readonly date: string; readonly weekdayMismatch: boolean }
  | { readonly status: 'missing' }
  | { readonly status: 'unparseable' };

/**
 * P-9: a complete date including a year, as `2026-09-01`, `9 September 2026`,
 * `9 Sep 2026`, `September 9, 2026`, optionally preceded by a weekday
 * (`Monday, 14 September 2026`). A contradicting weekday keeps the date and is
 * reported as `weekdayMismatch`. There is no fallback to any other date (P2-4).
 */
export function parseMeetingDate(raw: string | null): MeetingDateResult {
  const text = (raw ?? '').trim().replace(/\s+/g, ' ');
  if (text === '') return { status: 'missing' };

  const withWeekday = LEADING_WEEKDAY.exec(text);
  const stated = withWeekday ? weekdayNumber(withWeekday[1] ?? '') : null;
  const ymd = parseDateBody(withWeekday ? (withWeekday[2] ?? '') : text);
  if (!ymd) return { status: 'unparseable' };

  const date = formatYmd(ymd);
  return { status: 'parsed', date, weekdayMismatch: stated !== null && stated !== weekdayOf(date) };
}

/** P-10: the `YYYY-MM-DD` prefix of a file name, if it is a real date. */
export function filenameDate(fileName: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})(?!\d)/.exec(fileName);
  return m && parseIsoDate(m[1] ?? '') ? (m[1] ?? null) : null;
}

// ---------------------------------------------------------------------------
// Due-date grammar (D-1 … D-13). Matching is case-insensitive; whitespace runs
// count as one space. Calendar weeks run Monday–Sunday.

const WD = `(${WEEKDAY_ALT})`;
const MON = `(${MONTH_ALT})`;
const OPT_WD = `(?:${WD},?\\s+)?`;

const DUE_ISO = new RegExp(`^${OPT_WD}(\\d{4})-(\\d{2})-(\\d{2})$`, 'i');
const DUE_DAY_MONTH = new RegExp(`^${OPT_WD}(\\d{1,2})\\s+${MON}(?:\\s+(\\d{4}))?$`, 'i');
const DUE_MONTH_DAY = new RegExp(`^${OPT_WD}${MON}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,\\s*(\\d{4}))?$`, 'i');
const DUE_WEEKDAY = new RegExp(`^(?:this\\s+)?${WD}$`, 'i');
const DUE_NEXT_WEEKDAY = new RegExp(`^next\\s+${WD}$`, 'i');
const DUE_END_OF_NAMED_MONTH = new RegExp(`^end\\s+of\\s+${MON}(?:\\s+(\\d{4}))?$`, 'i');
const DUE_MID_MONTH = new RegExp(`^mid(?:-|\\s+)${MON}(?:\\s+(\\d{4}))?$`, 'i');

type RelativeWhich = Extract<DueExpr, { kind: 'relative' }>['which'];

const RELATIVE: Readonly<Record<string, RelativeWhich>> = {
  'today': 'today', // D-6
  'eod': 'today',
  'eod today': 'today',
  'end of day': 'today',
  'tomorrow': 'tomorrow', // D-7
  'eod tomorrow': 'tomorrow',
  'end of week': 'endOfWeek', // D-8
  'end of this week': 'endOfWeek',
  'eow': 'endOfWeek',
  'next week': 'nextWeek', // D-9
  'end of next week': 'endOfNextWeek', // D-10
  'end of month': 'endOfMonth', // D-11
  'end of the month': 'endOfMonth',
  'eom': 'endOfMonth',
};

function optYear(s: string | undefined): number | null {
  return s === undefined ? null : Number(s);
}

function optWeekday(s: string | undefined): number | null {
  return s === undefined ? null : weekdayNumber(s);
}

function dateExpr(year: number | null, month: string | undefined, day: string | undefined, weekday: string | undefined): DueExpr {
  return { kind: 'date', year, month: monthNumber(month ?? '') ?? 0, day: Number(day), weekday: optWeekday(weekday) };
}

/** Parses a complete due expression in grammar D, or returns null. */
export function parseDueExpr(text: string): DueExpr | null {
  const t = text.trim().replace(/\s+/g, ' ');

  const iso = DUE_ISO.exec(t);
  if (iso) {
    return { kind: 'date', year: Number(iso[2]), month: Number(iso[3]), day: Number(iso[4]), weekday: optWeekday(iso[1]) };
  }
  const dm = DUE_DAY_MONTH.exec(t);
  if (dm) return dateExpr(optYear(dm[4]), dm[3], dm[2], dm[1]);
  const md = DUE_MONTH_DAY.exec(t);
  if (md) return dateExpr(optYear(md[4]), md[2], md[3], md[1]);

  const wd = DUE_WEEKDAY.exec(t);
  if (wd) return { kind: 'weekday', weekday: weekdayNumber(wd[1] ?? '') ?? 0, next: false };
  const next = DUE_NEXT_WEEKDAY.exec(t);
  if (next) return { kind: 'weekday', weekday: weekdayNumber(next[1] ?? '') ?? 0, next: true };

  const relative = RELATIVE[t.toLowerCase()];
  if (relative !== undefined) return { kind: 'relative', which: relative };

  const end = DUE_END_OF_NAMED_MONTH.exec(t);
  if (end) return { kind: 'monthPoint', point: 'end', month: monthNumber(end[1] ?? '') ?? 0, year: optYear(end[2]) };
  const mid = DUE_MID_MONTH.exec(t);
  if (mid) return { kind: 'monthPoint', point: 'mid', month: monthNumber(mid[1] ?? '') ?? 0, year: optYear(mid[2]) };

  return null;
}

/** D-1 … D-3: an explicit calendar date (T-6b accepts only these after `on`). */
export function isExplicitDate(expr: DueExpr | null): boolean {
  return expr?.kind === 'date';
}

/** Monday of the calendar week containing `iso`. */
function mondayOf(iso: string): string {
  return addDays(iso, -((weekdayOf(iso) + 6) % 7));
}

function unknownDue(raw: string, reason: 'anchor' | 'unresolvable'): DueResolution {
  return { status: 'unknown', warnings: [{ code: 'W_DUE_UNKNOWN', dueRaw: raw, reason }] };
}

function resolvedDue(date: string, warnings: readonly OccurrenceWarning[] = []): DueResolution {
  return { status: 'resolved', date, warnings };
}

/**
 * D-2 year rule (also used by D-12/D-13): the stated year; otherwise the
 * meeting's year, rolled to the next year with W_DUE_YEAR_ROLLED when the
 * date would fall before the meeting. Impossible dates are unknown.
 */
function inYear(
  raw: string,
  month: number,
  dayIn: (year: number) => number,
  year: number | null,
  meeting: string | null,
): DueResolution {
  const build = (y: number): string | null => {
    const d = dayIn(y);
    return isRealDate(y, month, d) ? formatYmd({ year: y, month, day: d }) : null;
  };
  if (year !== null) {
    const date = build(year);
    return date === null ? unknownDue(raw, 'unresolvable') : resolvedDue(date);
  }
  if (meeting === null) return unknownDue(raw, 'anchor');
  const meetingYear = Number(meeting.slice(0, 4));
  const date = build(meetingYear);
  if (date === null) return unknownDue(raw, 'unresolvable');
  if (date >= meeting) return resolvedDue(date);
  const rolled = build(meetingYear + 1);
  return rolled === null
    ? unknownDue(raw, 'unresolvable')
    : resolvedDue(rolled, [{ code: 'W_DUE_YEAR_ROLLED', dueRaw: raw, date: rolled }]);
}

function resolveRelative(which: RelativeWhich, meeting: string): string {
  const wd = weekdayOf(meeting);
  switch (which) {
    case 'today':
      return meeting; // D-6
    case 'tomorrow':
      return addDays(meeting, 1); // D-7
    case 'endOfWeek':
      return addDays(meeting, (5 - wd + 7) % 7); // D-8: first Friday on or after M
    case 'nextWeek':
      return addDays(mondayOf(meeting), 7); // D-9: Monday of the next week
    case 'endOfNextWeek':
      return addDays(mondayOf(meeting), 11); // D-10: Friday of the next week
    case 'endOfMonth': {
      const year = Number(meeting.slice(0, 4));
      const month = Number(meeting.slice(5, 7));
      return formatYmd({ year, month, day: daysInMonth(year, month) }); // D-11
    }
  }
}

/**
 * D-1 … D-14: resolves a due phrase against the meeting date `meeting`
 * (`YYYY-MM-DD`, or null when the note's date is missing or unparseable).
 * A phrase outside the grammar or an impossible date is unknown; without a
 * meeting date only explicit dates with a year resolve (BR-02, D-14).
 */
export function resolveDue(phrase: DuePhrase, meeting: string | null): DueResolution {
  const { raw, expr } = phrase;
  if (expr === null) return unknownDue(raw, 'unresolvable');

  if (expr.kind === 'date') {
    const r = inYear(raw, expr.month, () => expr.day, expr.year, meeting); // D-1, D-2
    if (r.status === 'unknown' || expr.weekday === null || expr.weekday === weekdayOf(r.date)) return r;
    return resolvedDue(r.date, [{ code: 'W_DUE_WEEKDAY', dueRaw: raw, date: r.date }, ...r.warnings]); // D-3
  }

  if (meeting === null) return unknownDue(raw, 'anchor'); // D-14

  switch (expr.kind) {
    case 'weekday': {
      if (expr.next) return resolvedDue(addDays(mondayOf(meeting), 7 + ((expr.weekday + 6) % 7))); // D-5
      return resolvedDue(addDays(meeting, (expr.weekday - weekdayOf(meeting) + 7) % 7 || 7)); // D-4: strictly after M
    }
    case 'relative':
      return resolvedDue(resolveRelative(expr.which, meeting));
    case 'monthPoint': {
      const dayIn = (year: number) => (expr.point === 'mid' ? 15 : daysInMonth(year, expr.month));
      return inYear(raw, expr.month, dayIn, expr.year, meeting); // D-12, D-13
    }
  }
}

/**
 * BR-08: overdue is derived, never stored: open, with a resolved due date
 * strictly before `today`. Due today is not overdue.
 */
export function isOverdue(item: { readonly status: string; readonly dueStatus: string; readonly dueDate: string | null }, today: string): boolean {
  return item.status === 'open' && item.dueStatus === 'resolved' && item.dueDate !== null && item.dueDate < today;
}

function dueRank(dueStatus: string): number {
  return dueStatus === 'resolved' ? 0 : dueStatus === 'unknown' ? 1 : 2;
}

/** L-3 order, shared by `list` and follow-up emails: resolved dues ascending, then unknown, then none; ties by ID. */
export function compareByDue(
  a: { readonly id: number; readonly dueStatus: string; readonly dueDate: string | null },
  b: { readonly id: number; readonly dueStatus: string; readonly dueDate: string | null },
): number {
  const ra = dueRank(a.dueStatus);
  const rb = dueRank(b.dueStatus);
  if (ra !== rb) return ra - rb;
  if (ra === 0 && a.dueDate !== b.dueDate) return (a.dueDate ?? '') < (b.dueDate ?? '') ? -1 : 1;
  return a.id - b.id;
}
