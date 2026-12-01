// All SQL lives here (architecture §2). Ingest writes happen in one transaction
// (NFR-05, M-8); nothing is ever deleted (I-5).
import type { DatabaseSync } from 'node:sqlite';
import { AppError, ExternalError } from '../errors.js';
import type { StoredItem, StoredOwner } from '../ingest/types.js';

type Row = Record<string, unknown>;

/** Runs `fn` inside BEGIN IMMEDIATE … COMMIT; any failure rolls back and becomes E_STORE. */
export function inTransaction<T>(db: DatabaseSync, fn: () => T): T {
  try {
    db.exec('BEGIN IMMEDIATE');
  } catch (err) {
    throw new ExternalError('E_STORE', `cannot update the store: ${(err as Error).message}`, undefined, err);
  }
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    if (err instanceof AppError) throw err;
    throw new ExternalError(
      'E_STORE',
      `cannot update the store: ${err instanceof Error ? err.message : String(err)}`,
      'nothing was changed; fix the cause and run the command again',
      err,
    );
  }
}

/** Full names of every person in the store, in insertion order. */
export function personNames(db: DatabaseSync): string[] {
  return (db.prepare('SELECT full_name FROM people ORDER BY id').all() as { full_name: string }[]).map((r) => r.full_name);
}

// ---------------------------------------------------------------------------
// Reading items (list, done, followup)

/** Sort-date order used throughout (P-5, M-6): dateless meetings count as latest. */
const LATEST_FIRST = `(COALESCE(m.meeting_date, m.filename_date) IS NULL) DESC,
  COALESCE(m.meeting_date, m.filename_date) DESC, m.file_name DESC, o.line DESC`;

/**
 * Reads the selected items with their owners and latest source. Owners and
 * sources are fetched for all selected items at once (two queries in total,
 * not two per item), which keeps `list` fast on large stores (NFR-11).
 */
function readItems(db: DatabaseSync, where: string, params: (string | number | null)[]): StoredItem[] {
  const items = db.prepare(`SELECT * FROM action_items i WHERE ${where} ORDER BY id`).all(...params) as Row[];
  if (items.length === 0) return [];
  const selected = `(SELECT i.id FROM action_items i WHERE ${where})`;

  const ownersByItem = new Map<number, StoredOwner[]>();
  const ownerRows = db
    .prepare(`
      SELECT o.item_id, o.raw_name, o.resolution, o.candidates, p.full_name
      FROM item_owners o LEFT JOIN people p ON p.id = o.person_id
      WHERE o.role = 'owner' AND o.item_id IN ${selected}
      ORDER BY o.item_id, o.position`)
    .all(...params) as Row[];
  for (const o of ownerRows) {
    const id = o['item_id'] as number;
    const list = ownersByItem.get(id) ?? [];
    list.push({
      rawName: o['raw_name'] as string,
      fullName: o['full_name'] as string | null,
      resolution: o['resolution'] as StoredOwner['resolution'],
      candidates: o['candidates'] === null ? null : (JSON.parse(o['candidates'] as string) as string[]),
    });
    ownersByItem.set(id, list);
  }

  // The occurrence with the latest sort date per item, present ones preferred.
  const sourceByItem = new Map<number, string>();
  const sourceRows = db
    .prepare(`
      SELECT item_id, file_name, line FROM (
        SELECT o.item_id, m.file_name, o.line,
               ROW_NUMBER() OVER (PARTITION BY o.item_id ORDER BY o.present DESC, ${LATEST_FIRST}) AS rank
        FROM occurrences o JOIN meetings m ON m.id = o.meeting_id
        WHERE o.item_id IN ${selected})
      WHERE rank = 1`)
    .all(...params) as { item_id: number; file_name: string; line: number }[];
  for (const s of sourceRows) sourceByItem.set(s.item_id, `${s.file_name}:${s.line}`);

  return items.map((i) => {
    const id = i['id'] as number;
    return {
      id,
      task: i['task'] as string,
      status: i['status'] as StoredItem['status'],
      doneSource: i['done_source'] as StoredItem['doneSource'],
      doneAt: i['done_at'] as string | null,
      ownerStatus: i['owner_status'] as StoredItem['ownerStatus'],
      unassignedLabel: i['unassigned_label'] as string | null,
      dueStatus: i['due_status'] as StoredItem['dueStatus'],
      dueDate: i['due_date'] as string | null,
      dueRaw: i['due_raw'] as string | null,
      owners: ownersByItem.get(id) ?? [],
      source: sourceByItem.get(id) ?? '',
    };
  });
}

export function countItems(db: DatabaseSync): number {
  return (db.prepare('SELECT count(*) AS n FROM action_items').get() as { n: number }).n;
}

/**
 * Items for `list` (L-1, L-2): open only unless `includeDone`; with `ownerFullName`,
 * only items where that person is a resolved owner (BR-14). Ordered by ID.
 */
export function queryItems(db: DatabaseSync, filter: { includeDone: boolean; ownerFullName: string | null }): StoredItem[] {
  return readItems(
    db,
    `(? = 1 OR status = 'open') AND (? IS NULL OR EXISTS (
       SELECT 1 FROM item_owners o JOIN people p ON p.id = o.person_id
       WHERE o.item_id = i.id AND o.role = 'owner' AND o.resolution = 'resolved' AND p.full_name = ?))`,
    [filter.includeDone ? 1 : 0, filter.ownerFullName, filter.ownerFullName],
  );
}

export function getItem(db: DatabaseSync, id: number): StoredItem | null {
  return readItems(db, 'id = ?', [id])[0] ?? null;
}

/** The first checked occurrence of an item in processing order, for N-4's message. */
export function firstCheckedOccurrence(db: DatabaseSync, itemId: number): { fileName: string; meetingDate: string | null } | null {
  const row = db
    .prepare(`
      SELECT m.file_name, m.meeting_date FROM occurrences o JOIN meetings m ON m.id = o.meeting_id
      WHERE o.item_id = ? AND o.checked = 1
      ORDER BY (COALESCE(m.meeting_date, m.filename_date) IS NULL), COALESCE(m.meeting_date, m.filename_date), m.file_name, o.line
      LIMIT 1`)
    .get(itemId) as { file_name: string; meeting_date: string | null } | undefined;
  return row ? { fileName: row.file_name, meetingDate: row.meeting_date } : null;
}

/** N-3: marks an open item done via the CLI. Returns false if it was not open. */
export function markDoneByCli(db: DatabaseSync, id: number, now: string): boolean {
  return inTransaction(db, () => {
    const r = db
      .prepare("UPDATE action_items SET status = 'done', done_source = 'cli', done_at = ?, updated_at = ? WHERE id = ? AND status = 'open'")
      .run(now, now, id);
    return Number(r.changes) === 1;
  });
}

// ---------------------------------------------------------------------------
// Follow-up drafts (gmail-integration §7, data-model §7 draft state machine)

/** Present occurrences of an item, oldest first, with their meeting (gmail-integration §6 `From:` lines). */
export function itemSources(
  db: DatabaseSync,
  itemId: number,
): { title: string; meetingDate: string | null; fileName: string; line: number }[] {
  const rows = db
    .prepare(`
      SELECT m.title, m.meeting_date, m.file_name, o.line FROM occurrences o JOIN meetings m ON m.id = o.meeting_id
      WHERE o.item_id = ? AND o.present = 1
      ORDER BY (COALESCE(m.meeting_date, m.filename_date) IS NULL), COALESCE(m.meeting_date, m.filename_date), m.file_name, o.line`)
    .all(itemId) as { title: string; meeting_date: string | null; file_name: string; line: number }[];
  return rows.map((r) => ({ title: r.title, meetingDate: r.meeting_date, fileName: r.file_name, line: r.line }));
}

export function personIdByName(db: DatabaseSync, fullName: string): number | null {
  return (db.prepare('SELECT id FROM people WHERE full_name = ?').get(fullName) as { id: number } | undefined)?.id ?? null;
}

export interface DraftRecord {
  readonly id: number;
  readonly snapshotHash: string;
  readonly gmailDraftId: string | null;
  readonly itemCount: number;
  readonly requestedAt: string;
  readonly confirmedAt: string | null;
}

function draftIn(db: DatabaseSync, personId: number, state: 'pending' | 'created'): DraftRecord | null {
  const row = db.prepare('SELECT * FROM followup_drafts WHERE person_id = ? AND state = ?').get(personId, state) as Row | undefined;
  if (!row) return null;
  return {
    id: row['id'] as number,
    snapshotHash: row['snapshot_hash'] as string,
    gmailDraftId: row['gmail_draft_id'] as string | null,
    itemCount: (JSON.parse(row['item_ids'] as string) as unknown[]).length,
    requestedAt: row['requested_at'] as string,
    confirmedAt: row['confirmed_at'] as string | null,
  };
}

/** The person's unconfirmed draft request, if any (at most one: unique index). */
export function pendingDraft(db: DatabaseSync, personId: number): DraftRecord | null {
  return draftIn(db, personId, 'pending');
}

/** The person's live (created, not superseded) draft, if any (at most one: unique index). */
export function liveDraft(db: DatabaseSync, personId: number): DraftRecord | null {
  return draftIn(db, personId, 'created');
}

/**
 * F-8 step 1: records the request as `pending` and commits it before Gmail is
 * contacted. With `abandonPendingId` (--force), that earlier pending row
 * becomes `abandoned` in the same transaction.
 */
export function recordDraftRequest(
  db: DatabaseSync,
  draft: {
    personId: number;
    recipient: string;
    subject: string;
    snapshotHash: string;
    itemIds: readonly number[];
    abandonPendingId: number | null;
  },
  now: string,
): number {
  return inTransaction(db, () => {
    if (draft.abandonPendingId !== null) {
      db.prepare("UPDATE followup_drafts SET state = 'abandoned' WHERE id = ? AND state = 'pending'").run(draft.abandonPendingId);
    }
    const r = db
      .prepare(`
        INSERT INTO followup_drafts (person_id, recipient, subject, snapshot_hash, item_ids, state, requested_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?)`)
      .run(draft.personId, draft.recipient, draft.subject, draft.snapshotHash, JSON.stringify(draft.itemIds), now);
    return Number(r.lastInsertRowid);
  });
}

/**
 * After a *definite* Gmail failure the draft provably does not exist, so its
 * pending row is removed. This is the only DELETE in the codebase (I-5).
 */
export function deletePendingDraft(db: DatabaseSync, id: number): void {
  inTransaction(db, () => {
    db.prepare("DELETE FROM followup_drafts WHERE id = ? AND state = 'pending'").run(id);
  });
}

/**
 * F-8 step 3: in one transaction the person's previous live draft becomes
 * `superseded` and the pending row becomes `created` with Gmail's draft ID.
 * Returns the superseded draft, if there was one.
 */
export function confirmDraft(db: DatabaseSync, id: number, personId: number, gmailDraftId: string, now: string): DraftRecord | null {
  return inTransaction(db, () => {
    const previous = liveDraft(db, personId);
    if (previous) db.prepare("UPDATE followup_drafts SET state = 'superseded' WHERE id = ?").run(previous.id);
    const r = db
      .prepare("UPDATE followup_drafts SET state = 'created', gmail_draft_id = ?, confirmed_at = ? WHERE id = ? AND state = 'pending'")
      .run(gmailDraftId, now, id);
    if (Number(r.changes) !== 1) throw new Error(`draft request ${id} is no longer pending`);
    return previous;
  });
}

// ---------------------------------------------------------------------------
// Ingest

export interface PersonUpsert {
  readonly fullName: string;
  readonly firstName: string;
  readonly lastName: string | null;
  readonly fromAttendees: boolean;
  readonly fromConfig: boolean;
}

export interface OwnerRowInput {
  readonly role: 'owner' | 'collaborator';
  readonly rawName: string;
  /** Set only when `resolution = resolved`; must name a person in the plan or the store. */
  readonly personFullName: string | null;
  readonly resolution: 'resolved' | 'ambiguous' | 'unknown';
  readonly candidates: readonly string[] | null;
}

export interface OccurrenceInput {
  readonly line: number;
  readonly rawText: string;
  readonly ordinal: number;
  readonly kind: 'checkbox' | 'table' | 'action_line';
  readonly checked: boolean;
  readonly ownerExpr: string | null;
  readonly taskText: string;
  readonly dueRaw: string | null;
  readonly dueDate: string | null;
  readonly dueStatus: 'none' | 'resolved' | 'unknown';
  readonly dedupKey: string;
  readonly ownerStatus: 'resolved' | 'ambiguous' | 'unknown' | 'unassigned';
  readonly unassignedLabel: string | null;
  /** Owner rows first, then collaborators, in written order. */
  readonly ownerRows: readonly OwnerRowInput[];
}

export interface MeetingInput {
  readonly fileName: string;
  readonly sourcePath: string;
  readonly title: string;
  readonly meetingDate: string | null;
  readonly dateRaw: string | null;
  readonly dateStatus: 'parsed' | 'missing' | 'unparseable';
  readonly filenameDate: string | null;
  readonly hasAttendeeList: boolean;
  /** Full names as stored in `people`. */
  readonly attendees: readonly string[];
  readonly contentSha256: string;
  /** In line order. */
  readonly occurrences: readonly OccurrenceInput[];
}

export interface IngestPlan {
  readonly people: readonly PersonUpsert[];
  /** In processing order (P-5). */
  readonly meetings: readonly MeetingInput[];
  /** Local date of the run, for `done_at` when a meeting has no date (M-4). */
  readonly today: string;
}

export interface MergeResult {
  readonly occurrencesFound: number;
  readonly newItems: number;
  readonly updatedItems: number;
  readonly unchangedItems: number;
  readonly repeatsMerged: number;
  /** Over the new and updated items (M-7); null when there are none. */
  readonly summary: { readonly doneInNotes: number; readonly ambiguous: number; readonly unassigned: number; readonly unknownDue: number } | null;
  /** M-5 events, in processing order. */
  readonly reopenIgnored: readonly { readonly fileName: string; readonly line: number; readonly itemId: number }[];
}

interface ItemState {
  id: number;
  status: 'open' | 'done';
  done_at: string | null;
}

/**
 * Applies one ingest (functional-spec §1.8, P-12) in a single transaction:
 * people, meetings and attendee links are upserted; known occurrences are
 * refreshed (M-2); new occurrences attach to the item with the same
 * de-duplication key or create it (M-3); status (M-4, M-5) and due (M-6)
 * follow. Counts follow M-7.
 */
export function applyIngest(db: DatabaseSync, plan: IngestPlan, now: string): MergeResult {
  return inTransaction(db, () => {
    const q = {
      upsertPerson: db.prepare(`
        INSERT INTO people (full_name, first_name, last_name, from_attendees, from_config) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (full_name) DO UPDATE SET
          from_attendees = max(from_attendees, excluded.from_attendees),
          from_config    = max(from_config, excluded.from_config)`),
      personId: db.prepare('SELECT id FROM people WHERE full_name = ?'),
      meeting: db.prepare('SELECT id, content_sha256 FROM meetings WHERE file_name = ?'),
      insertMeeting: db.prepare(`
        INSERT INTO meetings (file_name, source_path, title, meeting_date, date_raw, date_status, filename_date,
                              has_attendee_list, content_sha256, first_ingested_at, last_ingested_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
      touchMeeting: db.prepare('UPDATE meetings SET source_path = ?, last_ingested_at = ? WHERE id = ?'),
      updateMeeting: db.prepare(`
        UPDATE meetings SET title = ?, meeting_date = ?, date_raw = ?, date_status = ?, filename_date = ?,
                            has_attendee_list = ?, content_sha256 = ? WHERE id = ?`),
      linkAttendee: db.prepare('INSERT OR IGNORE INTO meeting_attendees (meeting_id, person_id) VALUES (?, ?)'),
      markAbsent: db.prepare('UPDATE occurrences SET present = 0 WHERE meeting_id = ?'),
      occurrence: db.prepare('SELECT id, item_id FROM occurrences WHERE meeting_id = ? AND raw_text = ? AND ordinal = ?'),
      seeOccurrence: db.prepare('UPDATE occurrences SET line = ?, present = 1, last_seen_at = ? WHERE id = ?'),
      insertOccurrence: db.prepare(`
        INSERT INTO occurrences (item_id, meeting_id, line, raw_text, ordinal, kind, checked, owner_expr, task_text,
                                 due_raw, due_date, due_status, present, first_seen_at, last_seen_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`),
      itemByKey: db.prepare('SELECT id, status, done_at FROM action_items WHERE dedup_key = ?'),
      insertItem: db.prepare(`
        INSERT INTO action_items (dedup_key, task, owner_status, unassigned_label, status, due_status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'open', 'none', ?, ?)`),
      insertOwner: db.prepare(`
        INSERT INTO item_owners (item_id, position, role, raw_name, person_id, resolution, candidates)
        VALUES (?, ?, ?, ?, ?, ?, ?)`),
      ownerRows: db.prepare('SELECT position, raw_name, person_id FROM item_owners WHERE item_id = ?'),
      markDone: db.prepare("UPDATE action_items SET status = 'done', done_source = 'note', done_at = ? WHERE id = ?"),
      latestDue: db.prepare(`
        SELECT o.due_raw, o.due_date, o.due_status
        FROM occurrences o JOIN meetings m ON m.id = o.meeting_id
        WHERE o.item_id = ? AND o.due_status <> 'none'
        ORDER BY (COALESCE(m.meeting_date, m.filename_date) IS NULL) DESC,
                 COALESCE(m.meeting_date, m.filename_date) DESC, m.file_name DESC, o.line DESC
        LIMIT 1`),
      setDue: db.prepare('UPDATE action_items SET due_date = ?, due_raw = ?, due_status = ?, updated_at = ? WHERE id = ?'),
      maxItemId: db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM action_items'),
      summary: db.prepare(`
        SELECT status, done_source, owner_status, due_status FROM action_items WHERE id IN (SELECT value FROM json_each(?))`),
    };

    // People first, so owners and attendees can point at them.
    for (const p of plan.people) {
      q.upsertPerson.run(p.fullName, p.firstName, p.lastName, p.fromAttendees ? 1 : 0, p.fromConfig ? 1 : 0);
    }
    const personIdCache = new Map<string, number>();
    const personId = (fullName: string): number => {
      const key = fullName.toLowerCase();
      let id = personIdCache.get(key);
      if (id === undefined) {
        const row = q.personId.get(fullName) as { id: number } | undefined;
        if (!row) throw new Error(`person "${fullName}" is not in the store`);
        id = row.id;
        personIdCache.set(key, id);
      }
      return id;
    };

    const maxBefore = (q.maxItemId.get() as { id: number }).id;
    const created = new Set<number>();
    const updated = new Set<number>();
    const seen = new Set<number>();
    const reopenIgnored: { fileName: string; line: number; itemId: number }[] = [];
    let found = 0;
    let known = 0;

    const recalcDue = (itemId: number) => {
      const due = q.latestDue.get(itemId) as Row | undefined; // M-6
      q.setDue.run(
        (due?.['due_date'] as string | null | undefined) ?? null,
        (due?.['due_raw'] as string | null | undefined) ?? null,
        (due?.['due_status'] as string | undefined) ?? 'none',
        now,
        itemId,
      );
    };

    const addOwners = (itemId: number, rows: readonly OwnerRowInput[], onlyCollaborators: boolean) => {
      const existing = q.ownerRows.all(itemId) as { position: number; raw_name: string; person_id: number | null }[];
      let next = existing.reduce((max, r) => Math.max(max, r.position + 1), 0);
      for (const r of rows) {
        if (onlyCollaborators && r.role !== 'collaborator') continue;
        const pid = r.personFullName === null ? null : personId(r.personFullName);
        if (onlyCollaborators) {
          // M-3: collaborators are the union across occurrences.
          const dup = existing.some((e) => (pid !== null ? e.person_id === pid : e.person_id === null && e.raw_name.toLowerCase() === r.rawName.toLowerCase()));
          if (dup) continue;
        }
        q.insertOwner.run(itemId, next, r.role, r.rawName, pid, r.resolution, r.candidates === null ? null : JSON.stringify(r.candidates));
        existing.push({ position: next, raw_name: r.rawName, person_id: pid });
        next++;
      }
    };

    for (const m of plan.meetings) {
      const sortDate = m.meetingDate ?? m.filenameDate;
      const existingMeeting = q.meeting.get(m.fileName) as { id: number; content_sha256: string } | undefined;
      let meetingId: number;
      let unchangedContent = false;
      if (!existingMeeting) {
        meetingId = Number(
          q.insertMeeting.run(m.fileName, m.sourcePath, m.title, m.meetingDate, m.dateRaw, m.dateStatus, m.filenameDate,
            m.hasAttendeeList ? 1 : 0, m.contentSha256, now, now).lastInsertRowid,
        );
      } else {
        meetingId = existingMeeting.id;
        q.touchMeeting.run(m.sourcePath, now, meetingId); // P-12: refreshed on every ingest
        unchangedContent = existingMeeting.content_sha256 === m.contentSha256;
        if (!unchangedContent) {
          q.updateMeeting.run(m.title, m.meetingDate, m.dateRaw, m.dateStatus, m.filenameDate, m.hasAttendeeList ? 1 : 0, m.contentSha256, meetingId);
          q.markAbsent.run(meetingId); // lines found again are marked present below (A-04)
        }
      }
      if (!unchangedContent) for (const a of m.attendees) q.linkAttendee.run(meetingId, personId(a));

      for (const o of m.occurrences) {
        found++;
        const existingOccurrence = q.occurrence.get(meetingId, o.rawText, o.ordinal) as { id: number; item_id: number } | undefined;
        if (existingOccurrence) {
          // M-2: same line seen again. Same content → nothing else changes (P-12).
          if (!unchangedContent) q.seeOccurrence.run(o.line, now, existingOccurrence.id);
          seen.add(existingOccurrence.item_id);
          known++;
          continue;
        }

        // M-3: attach to the item with the same key, or create it.
        let item = q.itemByKey.get(o.dedupKey) as ItemState | undefined;
        if (!item) {
          const id = Number(q.insertItem.run(o.dedupKey, o.taskText, o.ownerStatus, o.unassignedLabel, now, now).lastInsertRowid);
          addOwners(id, o.ownerRows, false);
          created.add(id);
          item = { id, status: 'open', done_at: null };
        } else {
          addOwners(item.id, o.ownerRows, true);
          if (item.id <= maxBefore) updated.add(item.id);
        }
        seen.add(item.id);
        q.insertOccurrence.run(item.id, meetingId, o.line, o.rawText, o.ordinal, o.kind, o.checked ? 1 : 0, o.ownerExpr,
          o.taskText, o.dueRaw, o.dueDate, o.dueStatus, now, now);

        if (o.checked && item.status === 'open') {
          // M-4: done from the first checked occurrence; the meeting date, or today if unknown.
          q.markDone.run(m.meetingDate ?? plan.today, item.id);
        } else if (!o.checked && item.status === 'done' && item.done_at !== null && sortDate !== null && sortDate > item.done_at.slice(0, 10)) {
          reopenIgnored.push({ fileName: m.fileName, line: o.line, itemId: item.id }); // M-5
        }
        recalcDue(item.id);
      }
    }

    const touched = [...created, ...updated];
    let summary: MergeResult['summary'] = null;
    if (touched.length > 0) {
      const rows = q.summary.all(JSON.stringify(touched)) as Row[];
      summary = {
        doneInNotes: rows.filter((r) => r['status'] === 'done' && r['done_source'] === 'note').length,
        ambiguous: rows.filter((r) => r['owner_status'] === 'ambiguous').length,
        unassigned: rows.filter((r) => r['owner_status'] === 'unassigned').length,
        unknownDue: rows.filter((r) => r['due_status'] === 'unknown').length,
      };
    }
    return {
      occurrencesFound: found,
      newItems: created.size,
      updatedItems: updated.size,
      unchangedItems: [...seen].filter((id) => id <= maxBefore && !updated.has(id)).length,
      repeatsMerged: found - created.size - known,
      summary,
      reopenIgnored,
    };
  });
}
