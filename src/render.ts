// Console formatting (cli-interface §3). Pure: values in, text out.
import type { IgnoreReason, IngestReport, LocatedWarning, ReportWarning, SkipReason, StoredItem, StoredOwner } from './ingest/types.js';

// ---------------------------------------------------------------------------
// Items (list, done)

/** One owner token: `Name`, `raw? (A|B)` (ambiguous) or `raw?` (unknown). */
export function ownerToken(o: StoredOwner): string {
  if (o.resolution === 'resolved') return o.fullName ?? o.rawName;
  if (o.resolution === 'ambiguous') return `${o.rawName}? (${(o.candidates ?? []).join('|')})`;
  return `${o.rawName}?`;
}

/** L-5 owner cell: `Anita Desai, Rahul Mehta` · `Priya? (Priya Nair|Priya Shah)` · `Bob?` · `(unassigned: Everyone)`. */
export function ownerCell(item: Pick<StoredItem, 'ownerStatus' | 'unassignedLabel' | 'owners'>): string {
  if (item.ownerStatus === 'unassigned') return item.unassignedLabel === null ? '(unassigned)' : `(unassigned: ${item.unassignedLabel})`;
  return item.owners.map(ownerToken).join(', ');
}

/** L-4 due cell: `YYYY-MM-DD` · `unknown ("<due_raw>")` · `—`. */
export function dueCell(item: Pick<StoredItem, 'dueStatus' | 'dueDate' | 'dueRaw'>): string {
  if (item.dueStatus === 'resolved') return item.dueDate ?? '';
  if (item.dueStatus === 'unknown') return `unknown ("${item.dueRaw ?? ''}")`;
  return '—';
}

export interface ListFooter {
  readonly open: number;
  readonly overdue: number;
  readonly notSet: number;
  readonly unknown: number;
  /** Only with --all. */
  readonly done: number | null;
}

export type ListView =
  | { readonly kind: 'empty' }
  | { readonly kind: 'no-match' }
  | { readonly kind: 'rows'; readonly rows: readonly (StoredItem & { readonly overdue: boolean })[]; readonly footer: ListFooter };

/** `list` output (L-4 … L-8): a table with widths fitted to all rows, never truncated, then the footer. */
export function renderList(view: ListView): string {
  if (view.kind === 'empty') return 'No action items yet. Run: actiontrack ingest <folder>\n';
  if (view.kind === 'no-match') return 'No matching action items.\n';
  const table = [
    ['ID', 'Status', 'Due', 'Owner', 'Task', 'Source'],
    ...view.rows.map((r) => [String(r.id), r.status === 'done' ? 'done' : r.overdue ? 'overdue' : 'open', dueCell(r), ownerCell(r), r.task, r.source]),
  ];
  const widths = table[0]!.map((_, c) => Math.max(...table.map((row) => (row[c] ?? '').length)));
  const lines = table.map((row) => row.map((cell, c) => (c === row.length - 1 ? cell : cell.padEnd(widths[c] ?? 0))).join('  '));
  const f = view.footer;
  const footer = `${f.open} open · ${f.overdue} overdue · ${f.notSet + f.unknown} without due date (${f.notSet} not set, ${f.unknown} unknown)${f.done === null ? '' : ` · ${f.done} done`}`;
  return `${[...lines, footer].join('\n')}\n`;
}

export type FollowupView =
  | { readonly kind: 'nothing'; readonly name: string }
  | { readonly kind: 'dry-run'; readonly to: string; readonly subject: string; readonly body: string }
  | { readonly kind: 'unchanged'; readonly name: string; readonly count: number; readonly draftId: string; readonly createdAt: string }
  | {
      readonly kind: 'created';
      readonly name: string;
      readonly to: string;
      readonly count: number;
      readonly draftId: string;
      readonly superseded: { readonly draftId: string; readonly createdAt: string } | null;
    };

const items = (n: number) => `${n} open item${n === 1 ? '' : 's'}`;

/** `followup` output (cli-interface §3.4). Every success after creating a draft says it was NOT sent (S-8). */
export function renderFollowup(view: FollowupView): string {
  switch (view.kind) {
    case 'nothing':
      return `Nothing to follow up: ${view.name} has no open action items.\n`;
    case 'dry-run':
      return `To:      ${view.to}\nSubject: ${view.subject}\n\n${view.body}\n(dry run — no draft created)\n`;
    case 'unchanged':
      return (
        `A draft with the same ${view.count} items already exists for ${view.name} (draft ${view.draftId}, created ${view.createdAt.slice(0, 10)}).\n` +
        'Nothing to do. Use --force to create another.\n'
      );
    case 'created': {
      const out = [
        `Draft created in Gmail for ${view.name} <${view.to}>: ${items(view.count)}`,
        `Draft ID: ${view.draftId}   It has NOT been sent; review and send it from Gmail Drafts.`,
      ];
      if (view.superseded !== null) {
        out.push(
          `Previous draft ${view.superseded.draftId} (${view.superseded.createdAt.slice(0, 10)}) is now out of date; delete it from Gmail Drafts if not needed.`,
        );
      }
      return `${out.join('\n')}\n`;
    }
  }
}

export type DoneView =
  | { readonly kind: 'marked'; readonly item: StoredItem }
  | { readonly kind: 'already-cli'; readonly id: number; readonly doneAt: string }
  | { readonly kind: 'already-note'; readonly id: number; readonly fileName: string; readonly meetingDate: string | null };

/** `done` messages (N-3, N-4). */
export function renderDone(view: DoneView): string {
  switch (view.kind) {
    case 'marked':
      return `Marked #${view.item.id} done: ${view.item.task} (${ownerCell(view.item)})\n`;
    case 'already-cli':
      return `#${view.id} is already done (via CLI on ${view.doneAt.slice(0, 10)})\n`;
    case 'already-note':
      return `#${view.id} is already done (checked in ${view.fileName}, ${view.meetingDate === null ? 'meeting date unknown' : `meeting of ${view.meetingDate}`})\n`;
  }
}

/** Report reasons for skipped and ignored entries (functional-spec §1.9). */
const REASON_TEXT: Readonly<Record<SkipReason | IgnoreReason, string>> = {
  SKIP_EMPTY: 'empty file',
  SKIP_BINARY: 'binary content (not a text file)',
  SKIP_ENCODING: 'not valid UTF-8 text',
  SKIP_UNREADABLE: 'could not be read',
  IGNORED_NOT_MD: 'not a .md file',
  IGNORED_DIRECTORY: 'directory (not scanned)',
};

/** `A or B`, `A, B or C`. */
function orList(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} or ${names.at(-1) ?? ''}`;
}

/** Warning message templates (functional-spec §1.9). */
export function warningMessage(w: ReportWarning): string {
  switch (w.code) {
    case 'W_OWNER_AMBIGUOUS':
      return `"${w.raw}" could be ${orList(w.candidates)}; not assigned`;
    case 'W_OWNER_ROSTER':
      return `"${w.raw}" resolved to ${w.fullName} (not in attendee list)`;
    case 'W_OWNER_UNKNOWN':
      return `"${w.raw}" does not match any known person`;
    case 'W_DUE_UNKNOWN':
      return w.reason === 'anchor'
        ? `due "${w.dueRaw}" needs a meeting date; left unknown`
        : `due "${w.dueRaw}" cannot be resolved; left unknown`;
    case 'W_DUE_WEEKDAY':
      return `due "${w.dueRaw}" names the wrong weekday; using ${w.date}`;
    case 'W_DUE_YEAR_ROLLED':
      return `due "${w.dueRaw}" is before the meeting; assumed ${w.date}`;
    case 'W_DATE_MISSING':
      return 'no meeting date; relative due dates left unknown';
    case 'W_DATE_UNPARSEABLE':
      return `meeting date "${w.raw}" not understood; relative due dates left unknown`;
    case 'W_DATE_WEEKDAY':
      return `meeting date "${w.raw}" names the wrong weekday; using ${w.date}`;
    case 'W_DATE_FILENAME_MISMATCH':
      return `meeting date ${w.date} differs from file name date ${w.filenameDate}; using the meeting date`;
    case 'W_ATTENDEES_MISSING':
      return 'no attendee list';
    case 'W_FRONTMATTER':
      return 'front matter is not valid YAML; ignored';
    case 'W_EMPTY_TASK':
      return 'action has no task text after the owner and due date; skipped';
    case 'W_REOPEN_IGNORED':
      return `item #${w.itemId} is already done; this unchecked mention does not reopen it`;
  }
}

/** Warning lines: location, code, message; columns padded, separated by two spaces (§1.9). */
export function renderWarnings(warnings: readonly LocatedWarning[]): string {
  const rows = warnings.map((w) => [w.line === null ? w.file : `${w.file}:${w.line}`, w.warning.code, warningMessage(w.warning)] as const);
  const locWidth = Math.max(0, ...rows.map((r) => r[0].length));
  const codeWidth = Math.max(0, ...rows.map((r) => r[1].length));
  return rows.map(([loc, code, msg]) => `${loc.padEnd(locWidth)}  ${code.padEnd(codeWidth)}  ${msg}\n`).join('');
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The ingest summary (stdout) and its warnings (stderr), cli-interface §3.1. */
export function renderIngestReport(r: IngestReport): { stdout: string; stderr: string } {
  const lines: string[] = [`Ingested ${r.folder}`, ''];
  const { files, actions } = r;
  lines.push(`Files    ${files.found} found: ${files.ingested} ingested, ${files.skipped.length} skipped, ${files.ignored.length} ignored`);
  const entries = [
    ...files.skipped.map((f) => ['skipped', f.name, REASON_TEXT[f.reason] + (f.errorCode === undefined ? '' : ` (${f.errorCode})`)] as const),
    ...files.ignored.map((f) => ['ignored', f.name, REASON_TEXT[f.reason]] as const),
  ];
  const nameWidth = Math.max(0, ...entries.map((e) => e[1].length));
  for (const [kind, name, reason] of entries) lines.push(`  ${kind}  ${name.padEnd(nameWidth)}   ${reason}`);

  lines.push('');
  const repeats = actions.repeatsMerged > 0 ? ` (${actions.repeatsMerged} repeats merged)` : '';
  lines.push(`Actions  ${actions.found} found → ${actions.newItems} new items, ${actions.updated} updated, ${actions.unchanged} unchanged${repeats}`);
  if (actions.newItems === 0 && actions.updated === 0) {
    lines.push('No changes.');
  } else if (r.summary !== null) {
    const s = r.summary;
    lines.push(`         ${s.doneInNotes} done in notes · ${s.ambiguous} ambiguous owner · ${s.unassigned} unassigned · ${s.unknownDue} unknown due date`);
  }
  if (r.warnings.length > 0) lines.push('', `${plural(r.warnings.length, 'warning')} (see below)`);

  return { stdout: `${lines.join('\n')}\n`, stderr: renderWarnings(r.warnings) };
}
