// Calendar-date helpers and meeting-date parsing (P-9, P-10). Pure: dates are
// `YYYY-MM-DD` strings handled as UTC calendar dates, so time zones cannot
// affect results, and the system clock is never read (NFR-01).
// The due-date grammar (D-1 … D-14) is added in milestone M3.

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
