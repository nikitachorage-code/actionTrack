// SQLite store: schema v1 exactly as data-model §7, opened through node:sqlite.
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ExternalError } from '../errors.js';

export const SCHEMA_VERSION = '1';

const DDL = `
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE people (
  id             INTEGER PRIMARY KEY,
  full_name      TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(full_name)) > 0),
  first_name     TEXT NOT NULL COLLATE NOCASE,
  last_name      TEXT COLLATE NOCASE,
  from_attendees INTEGER NOT NULL DEFAULT 0 CHECK (from_attendees IN (0,1)),
  from_config    INTEGER NOT NULL DEFAULT 0 CHECK (from_config IN (0,1)),
  CHECK (from_attendees = 1 OR from_config = 1)
);

CREATE TABLE meetings (
  id                INTEGER PRIMARY KEY,
  file_name         TEXT NOT NULL UNIQUE,
  source_path       TEXT NOT NULL,
  title             TEXT NOT NULL,
  meeting_date      TEXT CHECK (meeting_date IS NULL OR meeting_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  date_raw          TEXT,
  date_status       TEXT NOT NULL CHECK (date_status IN ('parsed','missing','unparseable')),
  filename_date     TEXT,
  has_attendee_list INTEGER NOT NULL CHECK (has_attendee_list IN (0,1)),
  content_sha256    TEXT NOT NULL,
  first_ingested_at TEXT NOT NULL,
  last_ingested_at  TEXT NOT NULL,
  CHECK ((date_status = 'parsed') = (meeting_date IS NOT NULL)),
  CHECK (date_status <> 'unparseable' OR date_raw IS NOT NULL)
);

CREATE TABLE meeting_attendees (
  meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE RESTRICT,
  person_id  INTEGER NOT NULL REFERENCES people(id)   ON DELETE RESTRICT,
  PRIMARY KEY (meeting_id, person_id)
);

CREATE TABLE action_items (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  dedup_key        TEXT NOT NULL UNIQUE,
  task             TEXT NOT NULL CHECK (length(trim(task)) > 0),
  owner_status     TEXT NOT NULL CHECK (owner_status IN ('resolved','ambiguous','unknown','unassigned')),
  unassigned_label TEXT,
  status           TEXT NOT NULL CHECK (status IN ('open','done')),
  done_source      TEXT CHECK (done_source IN ('note','cli')),
  done_at          TEXT,
  due_date         TEXT,
  due_raw          TEXT,
  due_status       TEXT NOT NULL CHECK (due_status IN ('none','resolved','unknown')),
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  CHECK ((status = 'done') = (done_source IS NOT NULL AND done_at IS NOT NULL)),
  CHECK ((due_status = 'resolved') = (due_date IS NOT NULL)),
  CHECK ((due_status = 'none') = (due_raw IS NULL)),
  CHECK (unassigned_label IS NULL OR owner_status = 'unassigned')
);

CREATE TABLE item_owners (
  item_id    INTEGER NOT NULL REFERENCES action_items(id) ON DELETE RESTRICT,
  position   INTEGER NOT NULL CHECK (position >= 0),
  role       TEXT NOT NULL CHECK (role IN ('owner','collaborator')),
  raw_name   TEXT NOT NULL,
  person_id  INTEGER REFERENCES people(id) ON DELETE RESTRICT,
  resolution TEXT NOT NULL CHECK (resolution IN ('resolved','ambiguous','unknown')),
  candidates TEXT,
  PRIMARY KEY (item_id, position),
  CHECK ((resolution = 'resolved') = (person_id IS NOT NULL)),
  CHECK ((resolution = 'ambiguous') = (candidates IS NOT NULL))
);
CREATE INDEX item_owners_person ON item_owners(person_id);

CREATE TABLE occurrences (
  id            INTEGER PRIMARY KEY,
  item_id       INTEGER NOT NULL REFERENCES action_items(id) ON DELETE RESTRICT,
  meeting_id    INTEGER NOT NULL REFERENCES meetings(id)     ON DELETE RESTRICT,
  line          INTEGER NOT NULL CHECK (line >= 1),
  raw_text      TEXT NOT NULL,
  ordinal       INTEGER NOT NULL DEFAULT 1 CHECK (ordinal >= 1),
  kind          TEXT NOT NULL CHECK (kind IN ('checkbox','table','action_line')),
  checked       INTEGER NOT NULL CHECK (checked IN (0,1)),
  owner_expr    TEXT,
  task_text     TEXT NOT NULL,
  due_raw       TEXT,
  due_date      TEXT,
  due_status    TEXT NOT NULL CHECK (due_status IN ('none','resolved','unknown')),
  present       INTEGER NOT NULL DEFAULT 1 CHECK (present IN (0,1)),
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL,
  UNIQUE (meeting_id, raw_text, ordinal),
  CHECK (kind = 'checkbox' OR checked = 0),
  CHECK ((due_status = 'resolved') = (due_date IS NOT NULL))
);
CREATE INDEX occurrences_item ON occurrences(item_id);

CREATE TABLE followup_drafts (
  id             INTEGER PRIMARY KEY,
  person_id      INTEGER NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
  recipient      TEXT NOT NULL,
  subject        TEXT NOT NULL,
  snapshot_hash  TEXT NOT NULL,
  item_ids       TEXT NOT NULL,
  state          TEXT NOT NULL CHECK (state IN ('pending','created','superseded','abandoned')),
  gmail_draft_id TEXT,
  requested_at   TEXT NOT NULL,
  confirmed_at   TEXT,
  CHECK ((state IN ('created','superseded')) = (gmail_draft_id IS NOT NULL))
);
CREATE UNIQUE INDEX one_pending_draft_per_person ON followup_drafts(person_id) WHERE state = 'pending';
CREATE UNIQUE INDEX one_live_draft_per_person    ON followup_drafts(person_id) WHERE state = 'created';
`;

export function storePath(home: string): string {
  return join(home, 'actiontrack.db');
}

/** True when a store file exists in `home` (nothing is opened or created). */
export function storeExists(home: string): boolean {
  return existsSync(storePath(home));
}

function storeError(path: string, err: unknown): ExternalError {
  const detail = err instanceof Error ? err.message : String(err);
  return new ExternalError(
    'E_STORE',
    `cannot open the store ${path}: ${detail}`,
    'the file was not changed; move it aside or set ACTIONTRACK_HOME to another folder',
    err,
  );
}

function checkVersion(db: DatabaseSync, path: string): void {
  const hasMeta = db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
  const row = hasMeta ? (db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string } | undefined) : undefined;
  if (row?.value !== SCHEMA_VERSION) {
    throw storeError(path, new Error(row ? `unknown schema version "${row.value}"` : 'not an actiontrack store'));
  }
}

/**
 * Opens the store in `home`.
 * - `write`: creates the home folder (user-only permissions where supported)
 *   and an empty schema-v1 store if none exists.
 * - `read`: returns null when there is no store yet, and never creates files.
 * An unreadable, corrupt or foreign file is E_STORE and is never overwritten.
 */
export function openStore(home: string, mode: 'read' | 'write'): DatabaseSync | null {
  const path = storePath(home);
  if (mode === 'read' && !existsSync(path)) return null;
  let db: DatabaseSync | undefined;
  try {
    if (mode === 'write') mkdirSync(home, { recursive: true, mode: 0o700 });
    db = new DatabaseSync(path, { readOnly: mode === 'read' });
    db.exec('PRAGMA foreign_keys = ON');
    const tables = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number };
    if (tables.n === 0 && mode === 'write') {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec(DDL);
        db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(SCHEMA_VERSION);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    } else {
      checkVersion(db, path);
    }
    return db;
  } catch (err) {
    db?.close();
    throw err instanceof ExternalError ? err : storeError(path, err);
  }
}
