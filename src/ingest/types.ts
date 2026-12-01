// Value types shared by the ingest pipeline (functional-spec §1). No behaviour.

/** P-4 skip reasons for `.md` files. */
export type SkipReason = 'SKIP_EMPTY' | 'SKIP_BINARY' | 'SKIP_ENCODING' | 'SKIP_UNREADABLE';

/** P-2/P-3 reasons for entries that are not scanned at all. */
export type IgnoreReason = 'IGNORED_NOT_MD' | 'IGNORED_DIRECTORY';

/** One direct child of the ingest folder (hidden entries are never listed). */
export type FileCandidate =
  | { readonly status: 'ok'; readonly name: string; readonly path: string; readonly bytes: Uint8Array }
  | {
      readonly status: 'skipped';
      readonly name: string;
      readonly path: string;
      readonly reason: SkipReason;
      /** Only for SKIP_UNREADABLE: the I/O error code (e.g. `EACCES`). */
      readonly errorCode?: string;
    }
  | { readonly status: 'ignored'; readonly name: string; readonly path: string; readonly reason: IgnoreReason };

export interface ScanResult {
  /** Absolute path of the scanned folder. */
  readonly folder: string;
  /** Every non-hidden entry, sorted by name (code-point order). */
  readonly files: readonly FileCandidate[];
}

export type DateStatus = 'parsed' | 'missing' | 'unparseable';

/** Meeting metadata of one note (P-6 … P-11). */
export interface NoteMeta {
  readonly title: string;
  /** `YYYY-MM-DD` when `dateStatus = parsed`, otherwise null. */
  readonly meetingDate: string | null;
  /** The date value exactly as written (trimmed), or null when there is none. */
  readonly dateRaw: string | null;
  readonly dateStatus: DateStatus;
  /** `YYYY-MM-DD` prefix of the file name; ordering only (P-10). */
  readonly filenameDate: string | null;
  /** Attendee names as written, trimmed, empty entries dropped. */
  readonly attendees: readonly string[];
  /** False when the note has no attendee list at all (P-11). */
  readonly hasAttendeeList: boolean;
}

/** Meeting-level warnings (functional-spec §1.9), in the order they are raised. */
export type MeetingWarning =
  | { readonly code: 'W_FRONTMATTER' }
  | { readonly code: 'W_DATE_MISSING' }
  | { readonly code: 'W_DATE_UNPARSEABLE'; readonly raw: string }
  | { readonly code: 'W_DATE_WEEKDAY'; readonly raw: string; readonly date: string }
  | { readonly code: 'W_DATE_FILENAME_MISMATCH'; readonly date: string; readonly filenameDate: string }
  | { readonly code: 'W_ATTENDEES_MISSING' };

interface OccurrenceBase {
  /** 1-based line in the original file where the item, row or line starts (X-6). */
  readonly line: number;
  /** That source line verbatim, without its line terminator (X-6). */
  readonly rawText: string;
  /** nth occurrence with this exact rawText in the file (X-7). */
  readonly ordinal: number;
}

/** One action occurrence as found in a note, before owner/task/due parsing (X-1 … X-7). */
export type RawOccurrence =
  | (OccurrenceBase & { readonly kind: 'checkbox'; readonly checked: boolean; readonly text: string })
  | (OccurrenceBase & { readonly kind: 'action_line'; readonly checked: false; readonly text: string })
  | (OccurrenceBase & {
      readonly kind: 'table';
      readonly checked: false;
      readonly cells: { readonly owner: string; readonly action: string; readonly due: string | null };
    });

export interface ParsedNote {
  readonly meta: NoteMeta;
  readonly occurrences: readonly RawOccurrence[];
  readonly warnings: readonly MeetingWarning[];
}
