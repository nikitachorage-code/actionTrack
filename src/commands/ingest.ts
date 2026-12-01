// `ingest <folder>` (functional-spec §1): scan → parse every note → resolve
// owners and due dates → one store transaction → report. Parsing happens for
// all files before anything is written (§1.1).
import { createHash } from 'node:crypto';
import { loadPeople, resolveHome } from '../config.js';
import { applyIngest, personNames, type IngestPlan, type MeetingInput, type OccurrenceInput, type PersonUpsert } from '../db/repo.js';
import { openStore } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { resolveDue } from '../ingest/dates.js';
import { dedupKey } from '../ingest/dedupKey.js';
import { buildRoster, personFromName, resolveOwners, type Roster } from '../ingest/owners.js';
import { parseOccurrence } from '../ingest/parseAction.js';
import { parseNote } from '../ingest/parseNote.js';
import { scanFolder } from '../ingest/scan.js';
import type { IngestReport, LocatedWarning, ParsedNote, ReportWarning, ResolvedToken } from '../ingest/types.js';

export interface IngestInput {
  readonly folder: string;
}

interface Note {
  readonly name: string;
  readonly path: string;
  readonly parsed: ParsedNote;
  readonly sha256: string;
  readonly sortDate: string | null;
}

/** P-5: sort date (meeting date ?? filename date), files with neither last, then file name. */
function byProcessingOrder(a: Note, b: Note): number {
  if (a.sortDate !== b.sortDate) {
    if (a.sortDate === null) return 1;
    if (b.sortDate === null) return -1;
    return a.sortDate < b.sortDate ? -1 : 1;
  }
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

function ownerRow(role: 'owner' | 'collaborator', t: ResolvedToken): OccurrenceInput['ownerRows'][number] {
  return {
    role,
    rawName: t.raw,
    personFullName: t.resolution === 'resolved' ? t.person.fullName : null,
    resolution: t.resolution,
    candidates: t.resolution === 'ambiguous' ? t.candidates : null,
  };
}

function ownerRows(owners: readonly ResolvedToken[], collaborators: readonly ResolvedToken[]): OccurrenceInput['ownerRows'] {
  return [...owners.map((t) => ownerRow('owner', t)), ...collaborators.map((t) => ownerRow('collaborator', t))];
}

/** T-, O-, D- rules and the dedup key for every occurrence of one note. */
function planMeeting(note: Note, roster: Roster, warnings: LocatedWarning[]): MeetingInput {
  const { meta } = note.parsed;
  const ctx = { aliases: new Set(roster.aliases.keys()) };
  const canonical = (name: string) => roster.people.find((p) => p.fullName.toLowerCase() === personFromName(name).fullName.toLowerCase())?.fullName ?? name;
  for (const w of note.parsed.warnings) warnings.push({ file: note.name, line: null, warning: w });

  const occurrences: OccurrenceInput[] = [];
  for (const occ of note.parsed.occurrences) {
    const at = (warning: ReportWarning) => warnings.push({ file: note.name, line: occ.line, warning });
    const parsed = parseOccurrence(occ, ctx);
    if (!parsed.ok) {
      at(parsed.warning); // T-7
      continue;
    }
    const { action } = parsed;
    const owners = resolveOwners(action, roster, meta.hasAttendeeList ? meta.attendees : null);
    const due = action.due === null ? null : resolveDue(action.due, meta.meetingDate);
    for (const w of owners.warnings) at(w);
    for (const w of due?.warnings ?? []) at(w);
    occurrences.push({
      line: occ.line,
      rawText: occ.rawText,
      ordinal: occ.ordinal,
      kind: occ.kind,
      checked: occ.checked,
      ownerExpr: action.ownerExpr,
      taskText: action.task,
      dueRaw: action.due?.raw ?? null,
      dueDate: due?.status === 'resolved' ? due.date : null,
      dueStatus: due === null ? 'none' : due.status,
      dedupKey: dedupKey(owners.owners, owners.ownerStatus, owners.unassignedLabel, action.task),
      ownerStatus: owners.ownerStatus,
      unassignedLabel: owners.unassignedLabel,
      ownerRows: ownerRows(owners.owners, owners.collaborators),
    });
  }
  return {
    fileName: note.name,
    sourcePath: note.path,
    title: meta.title,
    meetingDate: meta.meetingDate,
    dateRaw: meta.dateRaw,
    dateStatus: meta.dateStatus,
    filenameDate: meta.filenameDate,
    hasAttendeeList: meta.hasAttendeeList,
    attendees: [...new Set(meta.attendees.map(canonical))],
    contentSha256: note.sha256,
    occurrences,
  };
}

export async function ingestCommand(input: IngestInput, deps: Deps): Promise<IngestReport> {
  const home = resolveHome(deps.env);
  const config = loadPeople(home); // E_CONFIG before anything is read or written
  const scan = scanFolder(input.folder); // E_FOLDER before the store is touched (P-1)

  const notes: Note[] = scan.files
    .flatMap((f) => (f.status === 'ok' ? [f] : []))
    .map((f) => {
      const parsed = parseNote(f.name, f.bytes);
      return {
        name: f.name,
        path: f.path,
        parsed,
        sha256: createHash('sha256').update(f.bytes).digest('hex'),
        sortDate: parsed.meta.meetingDate ?? parsed.meta.filenameDate,
      };
    })
    .toSorted(byProcessingOrder);

  const db = openStore(home, 'write');
  if (db === null) throw new Error('store not opened for writing');
  try {
    // Roster = store ∪ this run's attendees ∪ people config (functional-spec §1.7).
    const attendeeNames = notes.flatMap((n) => n.parsed.meta.attendees);
    const configPeople = config?.people ?? [];
    const roster = buildRoster(
      [...personNames(db), ...attendeeNames, ...configPeople.map((p) => p.name)],
      configPeople.flatMap((p) => p.aliases.map((a) => [a, p.name] as const)),
    );

    const fromAttendees = new Set(attendeeNames.map((n) => personFromName(n).fullName.toLowerCase()));
    const fromConfig = new Set(configPeople.map((p) => personFromName(p.name).fullName.toLowerCase()));
    const people: PersonUpsert[] = roster.people
      .filter((p) => fromAttendees.has(p.fullName.toLowerCase()) || fromConfig.has(p.fullName.toLowerCase()))
      .map((p) => ({
        ...p,
        fromAttendees: fromAttendees.has(p.fullName.toLowerCase()),
        fromConfig: fromConfig.has(p.fullName.toLowerCase()),
      }));

    const warnings: LocatedWarning[] = [];
    const plan: IngestPlan = { people, meetings: notes.map((n) => planMeeting(n, roster, warnings)), today: deps.today() };
    const result = applyIngest(db, plan, deps.now());

    // §1.9 order: files in processing order, meeting-level first, then by line; a stable
    // sort keeps owner-before-due order and puts M-5 warnings after the line's others.
    for (const r of result.reopenIgnored) {
      warnings.push({ file: r.fileName, line: r.line, warning: { code: 'W_REOPEN_IGNORED', itemId: r.itemId } });
    }
    const fileIndex = new Map(notes.map((n, i) => [n.name, i]));
    const sorted = warnings.toSorted(
      (a, b) => (fileIndex.get(a.file) ?? 0) - (fileIndex.get(b.file) ?? 0) || (a.line ?? 0) - (b.line ?? 0),
    );

    return {
      folder: scan.folder,
      files: {
        found: scan.files.length,
        ingested: notes.length,
        skipped: scan.files.flatMap((f) =>
          f.status === 'skipped' ? [f.errorCode === undefined ? { name: f.name, reason: f.reason } : { name: f.name, reason: f.reason, errorCode: f.errorCode }] : [],
        ),
        ignored: scan.files.flatMap((f) => (f.status === 'ignored' ? [{ name: f.name, reason: f.reason }] : [])),
      },
      actions: {
        found: result.occurrencesFound,
        newItems: result.newItems,
        updated: result.updatedItems,
        unchanged: result.unchangedItems,
        repeatsMerged: result.repeatsMerged,
      },
      summary: result.summary,
      warnings: sorted,
    };
  } finally {
    db.close();
  }
}
