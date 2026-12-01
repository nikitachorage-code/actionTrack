// Derives tests/expected/items.json from the fixture notes with an in-memory
// model of the merge rules (functional-spec §1.8, M-1 … M-6). It deliberately
// does not use src/db or src/commands, so the store implementation is checked
// against an independent reading of the spec. The result is also checked
// against acceptance-criteria §2.1/§2.2 by tests/integration/ingest.test.ts.
//
// Usage (after `npm run build`):  node tests/tools/derive-golden-items.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dist = (p) => new URL(`file:///${join(root, 'dist', p).replaceAll('\\', '/')}`).href;
const { scanFolder } = await import(dist('ingest/scan.js'));
const { parseNote } = await import(dist('ingest/parseNote.js'));
const { parseOccurrence } = await import(dist('ingest/parseAction.js'));
const { buildRoster, resolveOwners } = await import(dist('ingest/owners.js'));
const { resolveDue } = await import(dist('ingest/dates.js'));
const { dedupKey } = await import(dist('ingest/dedupKey.js'));

const TODAY = '2026-12-01';
const ALIASES = [['Priya N.', 'Priya Nair'], ['Priya S.', 'Priya Shah']];

// P-5: sort date (meeting date ?? filename date), dateless last, then file name.
const notes = scanFolder(join(root, 'notes'))
  .files.filter((f) => f.status === 'ok')
  .map((f) => ({ name: f.name, ...parseNote(f.name, f.bytes) }))
  .map((n) => ({ ...n, sortDate: n.meta.meetingDate ?? n.meta.filenameDate }))
  .toSorted((a, b) =>
    a.sortDate === b.sortDate ? (a.name < b.name ? -1 : 1) : a.sortDate === null ? 1 : b.sortDate === null ? -1 : a.sortDate < b.sortDate ? -1 : 1,
  );

const roster = buildRoster(notes.flatMap((n) => n.meta.attendees), ALIASES);
const ctx = { aliases: new Set(roster.aliases.keys()) };
const show = (t) => (t.resolution === 'resolved' ? t.person.fullName : t.resolution === 'ambiguous' ? `${t.raw}? (${t.candidates.join('|')})` : `${t.raw}?`);

const byKey = new Map();
let nextId = 1;
let order = 0;
for (const note of notes) {
  for (const occ of note.occurrences) {
    const p = parseOccurrence(occ, ctx);
    if (!p.ok) continue;
    const o = resolveOwners(p.action, roster, note.meta.hasAttendeeList ? note.meta.attendees : null);
    const due = p.action.due === null ? null : resolveDue(p.action.due, note.meta.meetingDate);
    const key = dedupKey(o.owners, o.ownerStatus, o.unassignedLabel, p.action.task);
    let item = byKey.get(key);
    if (!item) {
      // M-3: task, owners and label from the first occurrence.
      item = {
        id: nextId++,
        owners: o.owners.map(show),
        collaborators: [],
        ownerStatus: o.ownerStatus,
        unassignedLabel: o.unassignedLabel,
        task: p.action.task,
        status: 'open',
        doneSource: null,
        doneAt: null,
        occurrences: [],
      };
      byKey.set(key, item);
    }
    for (const c of o.collaborators.map(show)) if (!item.collaborators.includes(c)) item.collaborators.push(c);
    // M-4: done from the first checked occurrence.
    if (occ.checked && item.status === 'open') {
      item.status = 'done';
      item.doneSource = 'note';
      item.doneAt = note.meta.meetingDate ?? TODAY;
    }
    item.occurrences.push({
      at: `${note.name}:${occ.line}`,
      order: order++,
      due: due === null ? null : { status: due.status, date: due.status === 'resolved' ? due.date : null, raw: p.action.due.raw },
    });
  }
}

// M-6: due from the latest (processing order) occurrence that states one.
const items = [...byKey.values()].map((item) => {
  const latest = item.occurrences.filter((x) => x.due !== null).at(-1)?.due ?? null;
  return {
    id: item.id,
    owners: item.owners,
    collaborators: item.collaborators,
    ownerStatus: item.ownerStatus,
    unassignedLabel: item.unassignedLabel,
    task: item.task,
    status: item.status,
    doneSource: item.doneSource,
    doneAt: item.doneAt,
    dueStatus: latest === null ? 'none' : latest.status,
    dueDate: latest?.date ?? null,
    dueRaw: latest?.raw ?? null,
    occurrences: item.occurrences.map((x) => x.at),
  };
});

const out = join(root, 'tests', 'expected', 'items.json');
writeFileSync(out, `${JSON.stringify(items, null, 2)}\n`);
console.log(`wrote ${items.length} items to ${out}`);
