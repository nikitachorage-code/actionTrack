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

// ---------------------------------------------------------------------------
// Action text, due dates and owners (milestone M3)

/** A due expression in grammar D (functional-spec §1.6), before resolution. */
export type DueExpr =
  /** D-1 (ISO, year always given), D-2, D-3 (optional leading weekday). */
  | {
      readonly kind: 'date';
      readonly year: number | null;
      readonly month: number;
      readonly day: number;
      readonly weekday: number | null;
    }
  /** D-4 (`Friday`, `this Friday`) and D-5 (`next Friday`). */
  | { readonly kind: 'weekday'; readonly weekday: number; readonly next: boolean }
  /** D-6 … D-11. */
  | {
      readonly kind: 'relative';
      readonly which: 'today' | 'tomorrow' | 'endOfWeek' | 'nextWeek' | 'endOfNextWeek' | 'endOfMonth';
    }
  /** D-12 `end of <Month>` and D-13 `mid-<Month>`. */
  | { readonly kind: 'monthPoint'; readonly point: 'end' | 'mid'; readonly month: number; readonly year: number | null };

/** The due phrase found in an action (T-6). `expr` is null when the phrase is not in grammar D. */
export interface DuePhrase {
  /** The phrase as written, e.g. `by Friday`, `before cutover`, `2026-10-09` (table cell). */
  readonly raw: string;
  readonly expr: DueExpr | null;
}

/** One owner or collaborator token as written (T-2, T-3). */
export interface OwnerToken {
  /** As written: `Priya`, `Priya N.`, `@anita`, `PN`. */
  readonly raw: string;
  /** The name to look up: `raw` without a leading `@`. */
  readonly name: string;
}

/** An action split into owner, task and due phrase (T-1 … T-6). */
export interface ParsedAction {
  /** The owner expression as written (T-2/T-3), or null (T-5). */
  readonly ownerExpr: string | null;
  /** Person-like owner tokens, in written order (group words excluded). */
  readonly owners: readonly OwnerToken[];
  readonly collaborators: readonly OwnerToken[];
  /** The group word as written when the owner expression is only group words (T-4, O-1). */
  readonly groupLabel: string | null;
  readonly task: string;
  /** Null when no due phrase was stated (T-6f). */
  readonly due: DuePhrase | null;
}

export type DueResolution =
  | { readonly status: 'resolved'; readonly date: string; readonly warnings: readonly OccurrenceWarning[] }
  | { readonly status: 'unknown'; readonly warnings: readonly OccurrenceWarning[] };

/** A person in the roster (data-model §2). */
export interface RosterPerson {
  readonly fullName: string;
  readonly firstName: string;
  readonly lastName: string | null;
}

export type TokenResolution =
  | { readonly resolution: 'resolved'; readonly person: RosterPerson }
  | { readonly resolution: 'ambiguous'; readonly candidates: readonly string[] }
  | { readonly resolution: 'unknown' };

export type ResolvedToken = OwnerToken & TokenResolution;

export type OwnerStatus = 'resolved' | 'ambiguous' | 'unknown' | 'unassigned';

export interface OwnerResolution {
  readonly ownerStatus: OwnerStatus;
  readonly unassignedLabel: string | null;
  readonly owners: readonly ResolvedToken[];
  readonly collaborators: readonly ResolvedToken[];
  readonly warnings: readonly OccurrenceWarning[];
}

/** Occurrence-level warnings (functional-spec §1.9); the line is attached by the caller. */
export type OccurrenceWarning =
  | { readonly code: 'W_OWNER_AMBIGUOUS'; readonly raw: string; readonly candidates: readonly string[] }
  | { readonly code: 'W_OWNER_ROSTER'; readonly raw: string; readonly fullName: string }
  | { readonly code: 'W_OWNER_UNKNOWN'; readonly raw: string }
  | { readonly code: 'W_DUE_UNKNOWN'; readonly dueRaw: string; readonly reason: 'anchor' | 'unresolvable' }
  | { readonly code: 'W_DUE_WEEKDAY'; readonly dueRaw: string; readonly date: string }
  | { readonly code: 'W_DUE_YEAR_ROLLED'; readonly dueRaw: string; readonly date: string }
  | { readonly code: 'W_EMPTY_TASK' };

// ---------------------------------------------------------------------------
// Stored items as read back for list / done / followup (milestones M5–M7)

export interface StoredOwner {
  readonly rawName: string;
  /** Set when resolved. */
  readonly fullName: string | null;
  readonly resolution: 'resolved' | 'ambiguous' | 'unknown';
  readonly candidates: readonly string[] | null;
}

export interface StoredItem {
  readonly id: number;
  readonly task: string;
  readonly status: 'open' | 'done';
  readonly doneSource: 'note' | 'cli' | null;
  readonly doneAt: string | null;
  readonly ownerStatus: OwnerStatus;
  readonly unassignedLabel: string | null;
  readonly dueStatus: 'none' | 'resolved' | 'unknown';
  readonly dueDate: string | null;
  readonly dueRaw: string | null;
  /** Owner-role tokens in written order (collaborators are not listed). */
  readonly owners: readonly StoredOwner[];
  /** The occurrence with the latest sort date (present ones preferred), as `file:line`. */
  readonly source: string;
}

// ---------------------------------------------------------------------------
// Ingest report (milestone M4, functional-spec §1.10)

export type ReportWarning =
  | MeetingWarning
  | OccurrenceWarning
  | { readonly code: 'W_REOPEN_IGNORED'; readonly itemId: number };

export interface LocatedWarning {
  readonly file: string;
  /** Null for meeting-level warnings. */
  readonly line: number | null;
  readonly warning: ReportWarning;
}

export interface IngestSummary {
  readonly doneInNotes: number;
  readonly ambiguous: number;
  readonly unassigned: number;
  readonly unknownDue: number;
}

export interface IngestReport {
  /** Absolute path of the folder. */
  readonly folder: string;
  readonly files: {
    readonly found: number;
    readonly ingested: number;
    readonly skipped: readonly { readonly name: string; readonly reason: SkipReason; readonly errorCode?: string }[];
    readonly ignored: readonly { readonly name: string; readonly reason: IgnoreReason }[];
  };
  readonly actions: {
    readonly found: number;
    readonly newItems: number;
    readonly updated: number;
    readonly unchanged: number;
    readonly repeatsMerged: number;
  };
  /** Over the new and updated items (M-7); null when there are none. */
  readonly summary: IngestSummary | null;
  /** In the order of functional-spec §1.9. */
  readonly warnings: readonly LocatedWarning[];
}
