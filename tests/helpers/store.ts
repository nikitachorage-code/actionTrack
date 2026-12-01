// Test-side access to a temporary actiontrack home and its SQLite store.
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DraftGatewayFactory } from '../../src/followup/gateway.js';
import { runCli, testDeps, type CliResult } from './cli.js';
import { REPO_ROOT } from './sourceTree.js';
import { makeTempDir } from './tempDir.js';

export const PEOPLE_FIXTURE = join(REPO_ROOT, 'tests', 'fixtures', 'people.fixture.json');

/** A fresh ACTIONTRACK_HOME, optionally with the fixture people.json (acceptance-criteria §1). */
export function makeHome(withPeople = true): string {
  const home = makeTempDir('actiontrack-home-');
  if (withPeople) copyFileSync(PEOPLE_FIXTURE, join(home, 'people.json'));
  return home;
}

export function runIn(
  home: string,
  args: readonly string[],
  today?: string,
  createDraftGateway?: DraftGatewayFactory,
): Promise<CliResult> {
  return runCli(
    args,
    testDeps({
      env: { ACTIONTRACK_HOME: home },
      ...(today === undefined ? {} : { today }),
      ...(createDraftGateway === undefined ? {} : { createDraftGateway }),
    }),
  );
}

export function dbPath(home: string): string {
  return join(home, 'actiontrack.db');
}

/** Opens the store read-only and closes it after `fn`. */
export function withDb<T>(home: string, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(dbPath(home), { readOnly: true });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

export const TABLES = ['people', 'meetings', 'meeting_attendees', 'action_items', 'item_owners', 'occurrences', 'followup_drafts'] as const;

export function rowCounts(home: string): Record<string, number> {
  return withDb(home, (db) =>
    Object.fromEntries(TABLES.map((t) => [t, (db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n])),
  );
}

export interface GoldenItem {
  id: number;
  owners: string[];
  collaborators: string[];
  ownerStatus: string;
  unassignedLabel: string | null;
  task: string;
  status: string;
  doneSource: string | null;
  doneAt: string | null;
  dueStatus: string;
  dueDate: string | null;
  dueRaw: string | null;
  occurrences: string[];
}

export function goldenItems(): GoldenItem[] {
  return JSON.parse(readFileSync(join(REPO_ROOT, 'tests', 'expected', 'items.json'), 'utf8')) as GoldenItem[];
}

/** An item_owners row as `Name`, `raw? (A|B)` (ambiguous) or `raw?` (unknown). */
function showOwner(r: Record<string, string | null>): string {
  if (r['resolution'] === 'resolved') return r['full_name'] ?? '';
  if (r['resolution'] === 'ambiguous') return `${r['raw_name']}? (${(JSON.parse(r['candidates'] ?? '[]') as string[]).join('|')})`;
  return `${r['raw_name']}?`;
}

/** Items in the store in the shape of tests/expected/items.json. */
export function storedItems(home: string): GoldenItem[] {
  return withDb(home, (db) => {
    const items = db.prepare('SELECT * FROM action_items ORDER BY id').all() as Record<string, unknown>[];
    const owners = db.prepare(`
      SELECT o.role, o.raw_name, o.resolution, o.candidates, p.full_name
      FROM item_owners o LEFT JOIN people p ON p.id = o.person_id WHERE o.item_id = ? ORDER BY o.position`);
    const occs = db.prepare(`
      SELECT m.file_name, o.line FROM occurrences o JOIN meetings m ON m.id = o.meeting_id
      WHERE o.item_id = ? ORDER BY o.id`);
    return items.map((i) => {
      const rows = owners.all(i['id'] as number) as Record<string, string | null>[];
      return {
        id: i['id'] as number,
        owners: rows.filter((r) => r['role'] === 'owner').map(showOwner),
        collaborators: rows.filter((r) => r['role'] === 'collaborator').map(showOwner),
        ownerStatus: i['owner_status'] as string,
        unassignedLabel: i['unassigned_label'] as string | null,
        task: i['task'] as string,
        status: i['status'] as string,
        doneSource: i['done_source'] as string | null,
        doneAt: i['done_at'] as string | null,
        dueStatus: i['due_status'] as string,
        dueDate: i['due_date'] as string | null,
        dueRaw: i['due_raw'] as string | null,
        occurrences: (occs.all(i['id'] as number) as { file_name: string; line: number }[]).map((o) => `${o.file_name}:${o.line}`),
      };
    });
  });
}

/** Data-model invariants I-1 … I-4 (I-5 is checked by comparing row counts across runs). */
export function invariantViolations(home: string): string[] {
  return withDb(home, (db) => {
    const v: string[] = [];
    const q = (sql: string) => db.prepare(sql).all() as { id: number }[];
    for (const r of q('SELECT id FROM action_items WHERE id NOT IN (SELECT item_id FROM occurrences)')) v.push(`I-1: #${r.id} has no occurrence`);
    for (const r of q(`SELECT id FROM action_items i WHERE status = 'open' AND EXISTS (SELECT 1 FROM occurrences o WHERE o.item_id = i.id AND o.checked = 1)`)) {
      v.push(`I-2: #${r.id} is open but has a checked occurrence`);
    }
    for (const r of q(`SELECT id FROM action_items WHERE status = 'done' AND done_source = 'note'
                       AND id NOT IN (SELECT item_id FROM occurrences WHERE checked = 1)`)) v.push(`I-2: #${r.id} done in a note without a checked occurrence`);
    for (const r of q(`
      SELECT i.id FROM action_items i WHERE
        (i.due_status, coalesce(i.due_date, ''), coalesce(i.due_raw, '')) IS NOT (
          SELECT coalesce((SELECT o.due_status FROM occurrences o JOIN meetings m ON m.id = o.meeting_id
                           WHERE o.item_id = i.id AND o.due_status <> 'none'
                           ORDER BY (coalesce(m.meeting_date, m.filename_date) IS NULL) DESC, coalesce(m.meeting_date, m.filename_date) DESC, m.file_name DESC, o.line DESC LIMIT 1), 'none'),
                 coalesce((SELECT coalesce(o.due_date, '') FROM occurrences o JOIN meetings m ON m.id = o.meeting_id
                           WHERE o.item_id = i.id AND o.due_status <> 'none'
                           ORDER BY (coalesce(m.meeting_date, m.filename_date) IS NULL) DESC, coalesce(m.meeting_date, m.filename_date) DESC, m.file_name DESC, o.line DESC LIMIT 1), ''),
                 coalesce((SELECT coalesce(o.due_raw, '') FROM occurrences o JOIN meetings m ON m.id = o.meeting_id
                           WHERE o.item_id = i.id AND o.due_status <> 'none'
                           ORDER BY (coalesce(m.meeting_date, m.filename_date) IS NULL) DESC, coalesce(m.meeting_date, m.filename_date) DESC, m.file_name DESC, o.line DESC LIMIT 1), ''))`)) {
      v.push(`I-3: #${r.id} due differs from its latest due-stating occurrence`);
    }
    for (const r of q(`
      SELECT id FROM action_items i WHERE owner_status <> CASE
        WHEN NOT EXISTS (SELECT 1 FROM item_owners o WHERE o.item_id = i.id AND o.role = 'owner') THEN 'unassigned'
        WHEN EXISTS (SELECT 1 FROM item_owners o WHERE o.item_id = i.id AND o.role = 'owner' AND o.resolution = 'ambiguous') THEN 'ambiguous'
        WHEN EXISTS (SELECT 1 FROM item_owners o WHERE o.item_id = i.id AND o.role = 'owner' AND o.resolution = 'unknown') THEN 'unknown'
        ELSE 'resolved' END`)) v.push(`I-4: #${r.id} owner_status disagrees with item_owners`);
    return v;
  });
}
