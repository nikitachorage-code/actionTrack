// Console formatting (cli-interface §3). Pure: values in, text out.
import type { IgnoreReason, IngestReport, LocatedWarning, ReportWarning, SkipReason } from './ingest/types.js';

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
