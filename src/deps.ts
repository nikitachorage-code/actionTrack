// Everything a command needs from the outside world, injected so tests can
// replace it (NFR-01, NFR-13). This is the only module that reads the clock or
// the process environment; bin.ts passes realDeps() to run().

export interface TextSink {
  write(text: string): void;
}

export interface Deps {
  /** Environment variables (ACTIONTRACK_HOME, ACTIONTRACK_DEBUG). */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Local calendar date when the command runs, `YYYY-MM-DD` (A-06). Used only for overdue status (BR-08). */
  today(): string;
  /** Current instant as an ISO 8601 timestamp, for `*_at` columns. */
  now(): string;
  readonly stdout: TextSink;
  readonly stderr: TextSink;
}

/** Formats a Date as its local calendar date, `YYYY-MM-DD`. */
export function localCalendarDate(date: Date): string {
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function realDeps(): Deps {
  return {
    env: process.env,
    today: () => localCalendarDate(new Date()),
    now: () => new Date().toISOString(),
    stdout: { write: (text) => void process.stdout.write(text) },
    stderr: { write: (text) => void process.stderr.write(text) },
  };
}
