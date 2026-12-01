# actiontrack — Data Model

| | |
|---|---|
| Version | 1.0 (Phase 2, approved 2026-12-01) · schema version **1** |
| Engine | SQLite via Node's built-in `node:sqlite` (approved P2-2) |
| Location | `$ACTIONTRACK_HOME/actiontrack.db` (default `~/.actiontrack/actiontrack.db`) |
| Implements | BR-02, BR-03, BR-04, BR-05, BR-08, BR-10, BR-12, BR-15, NFR-03, NFR-05 |

---

## 1. Entities at a glance

```
            ┌──────────────┐  attends (M:N)  ┌──────────────┐
            │   Person     │◄───────────────►│   Meeting    │  (one per note file)
            │  (owner)     │ meeting_attendees│  (source)    │
            └──────┬───────┘                 └──────┬───────┘
     owns / helps  │ 1..*                           │ 1
       (item_owners)                                │
            ┌──────▼───────┐ 1          1..* ┌──────▼───────┐
            │ ActionItem   │◄────────────────│ Occurrence   │  (one per action line in a note)
            │ (deduplicated│                 │ (source ref) │
            └──────────────┘                 └──────────────┘
            ┌──────────────┐
            │FollowupDraft │ * ── 1 Person
            └──────────────┘
```

| Entity | Meaning | Identity |
|---|---|---|
| **Person** | Someone who can own action items (the *Owner* entity) | full name, case-insensitive |
| **Meeting** | One ingested note file: the source context of its occurrences | file name |
| **Occurrence** | One action line as written in one note: the **source reference** | (meeting, raw text, ordinal) |
| **ActionItem** | The de-duplicated action that occurrences point at | numeric ID; de-duplication key |
| **ItemOwner** | The link between an item and one owner/collaborator token, with how it was resolved | (item, position) |
| **FollowupDraft** | Ledger of Gmail drafts created (or attempted) for a person | numeric ID |

---

## 2. Person (Owner entity)

| Field | Type | Notes |
|---|---|---|
| `id` | integer PK | internal |
| `full_name` | text, unique (NOCASE) | `Priya Nair` |
| `first_name` | text (NOCASE) | `Priya` — used for first-name resolution |
| `last_name` | text, nullable | `Nair` — used for `First L.` |
| `from_attendees` | 0/1 | appeared in at least one attendee list |
| `from_config` | 0/1 | listed in `people.json` |

- People are created **only** from attendee lists and the people config (O-6). Names in action text never create a Person.
- **Email addresses are not stored in the database.** They are read from `people.json` when `followup` runs, so the config is the single source of truth (BR-13).
- Unassigned, ambiguous and unknown owners are **not** Person rows. They are represented on `ItemOwner` / `ActionItem` (§5).

### 2.1 People config — `$ACTIONTRACK_HOME/people.json`

```json
{
  "people": [
    { "name": "Priya Nair",  "email": "priya.nair@example.com",  "aliases": ["Priya N."] },
    { "name": "Priya Shah",  "email": "priya.shah@example.com",  "aliases": ["Priya S."] },
    { "name": "Sam Okafor",  "email": "sam.okafor@example.com" }
  ]
}
```

| Rule | |
|---|---|
| `name` | required, unique (case-insensitive), at least one character after trimming |
| `email` | required for `followup`, must be a syntactically valid address |
| `aliases` | optional, each unique across all names and aliases in the file |
| File missing | allowed for `ingest`/`list`/`done`; `followup` needs it (`E_EMAIL_MISSING`) |
| File invalid | `E_CONFIG`, exit 1, naming the offending entry |

---

## 3. Meeting (source entity)

| Field | Type | Notes |
|---|---|---|
| `id` | integer PK | |
| `file_name` | text, **unique** | `2026-09-01-quote-portal-kickoff.md` (identity, A-03) |
| `source_path` | text | absolute path at the last ingest (traceability) |
| `title` | text | from front matter / H1, else the file name without `.md` |
| `meeting_date` | text `YYYY-MM-DD`, nullable | null when missing or unparseable |
| `date_raw` | text, nullable | the value exactly as written (`sometime last week`) |
| `date_status` | `parsed` \| `missing` \| `unparseable` | |
| `filename_date` | text, nullable | used for ordering only (P-10) |
| `has_attendee_list` | 0/1 | distinguishes "no list" from "empty list" |
| `content_sha256` | text | detects new versions (P-12) |
| `first_ingested_at`, `last_ingested_at` | ISO timestamps | |

**Sort date** (used for ID order and "latest occurrence"): `meeting_date ?? filename_date`, with nulls last, then `file_name`.

Skipped files (empty/binary/encoding) are **not** stored. They are reported only (BR-06).

---

## 4. Occurrence (source reference)

| Field | Type | Notes |
|---|---|---|
| `id` | integer PK | |
| `item_id` | FK → action_items | the item it was merged into |
| `meeting_id` | FK → meetings | |
| `line` | integer ≥ 1 | 1-based line in the source file (updated on re-ingest) |
| `raw_text` | text | verbatim source line without its terminator |
| `ordinal` | integer ≥ 1 | nth identical `raw_text` in the same file |
| `kind` | `checkbox` \| `table` \| `action_line` | |
| `checked` | 0/1 | `[x]`/`[X]` = 1 |
| `owner_expr` | text, nullable | as parsed (`Priya N.`, `Anita & Rahul`) |
| `task_text` | text | as parsed for this occurrence |
| `due_raw` | text, nullable | `by Friday` |
| `due_date` | text `YYYY-MM-DD`, nullable | resolved against **this** meeting's date |
| `due_status` | `none` \| `resolved` \| `unknown` | |
| `present` | 0/1 | 0 once a newer version of the note no longer contains the line |
| `first_seen_at`, `last_seen_at` | ISO timestamps | |

Occurrences keep each meeting's own statement of the due date. This preserves the slippage history (E02), while the item shows only the latest (BR-15).

---

## 5. ActionItem

| Field | Type | Notes |
|---|---|---|
| `id` | integer PK **AUTOINCREMENT** | displayed ID; never reused or renumbered (BR-12) |
| `dedup_key` | text, **unique** | §6 |
| `task` | text | from the first occurrence |
| `owner_status` | `resolved` \| `ambiguous` \| `unknown` \| `unassigned` | aggregated per O-8 |
| `unassigned_label` | text, nullable | `Everyone`, `TBD`, … (only when unassigned) |
| `status` | `open` \| `done` | |
| `done_source` | `note` \| `cli`, nullable | |
| `done_at` | text, nullable | `YYYY-MM-DD` for `note`, ISO timestamp for `cli` |
| `due_date` | text `YYYY-MM-DD`, nullable | from the latest occurrence that states a due date (M-6) |
| `due_raw` | text, nullable | |
| `due_status` | `none` \| `resolved` \| `unknown` | |
| `created_at`, `updated_at` | ISO timestamps | |

### 5.1 ItemOwner

| Field | Type | Notes |
|---|---|---|
| `item_id` | FK → action_items | |
| `position` | integer | order as written |
| `role` | `owner` \| `collaborator` | `A (with B)` → B is a collaborator |
| `raw_name` | text | token as written (`Priya`, `@anita`, `Priya N.`) |
| `person_id` | FK → people, nullable | set only when `resolution = resolved` |
| `resolution` | `resolved` \| `ambiguous` \| `unknown` | |
| `candidates` | JSON text, nullable | full names, only when `ambiguous` |

**Unassigned** = an item with no `owner`-role rows and `owner_status = unassigned` (BR-03). **Ambiguous** = at least one owner row with `resolution = ambiguous`; `person_id` is NULL and the candidates are listed. It is never pointed at one candidate (BR-04).

### 5.2 Status & due representation

| Concept | Stored as | Derived |
|---|---|---|
| Open / done | `status`, `done_source`, `done_at` | — |
| Overdue | **not stored** | `status = 'open' AND due_status = 'resolved' AND due_date < :today` (BR-08) |
| No due date stated | `due_status = 'none'`, `due_date` NULL, `due_raw` NULL | — |
| Due stated but unresolvable | `due_status = 'unknown'`, `due_date` NULL, `due_raw` = text (BR-02) | — |
| Due resolved | `due_status = 'resolved'`, `due_date` set, `due_raw` = text | — |

Dates are stored as ISO strings, so lexical comparison equals chronological comparison.

---

## 6. Deduplication strategy

Two levels:

**Level 1 — the same line seen again (idempotency).** Occurrence identity = `(meeting.file_name, raw_text, ordinal)`, enforced by a UNIQUE index. Re-ingesting a file finds every line again and only refreshes `line`, `present` and `last_seen_at` (M-2).

**Level 2 — the same action across meetings.** `dedup_key = owner_part + "::" + task_part`:

| Part | Construction |
|---|---|
| `owner_part` | For each **owner** token (not collaborators): a resolved token gives `p:<full name lowercased>`, an ambiguous or unknown token gives `r:<raw name lowercased, '@' and '.' removed>`. Tokens are sorted and joined with `\|`. An unassigned item gives `u:<label lowercased or empty>`. |
| `task_part` | The task with the due phrase removed (T-6) → Unicode NFKC → lowercase → apostrophes deleted → every character outside `[a-z0-9%]` replaced by a space → tokens `a`, `an`, `the` removed → whitespace collapsed and trimmed. |

Examples:

| Occurrence | dedup_key |
|---|---|
| 09-01:9 `Priya to send the revised quote to Acme by Friday` | `p:priya nair::send revised quote to acme` |
| 09-08:9 `Priya N. to send revised quote to Acme — by Friday` | same → merged |
| 09-14:11 `Rahul to estimate the SSO work` / 09-24:12 `…estimate SSO work by Monday` | `p:rahul verma::estimate sso work` → merged |
| 09-01:11 `share first wireframes` vs 09-15:10 `share updated wireframes` | different keys → **not** merged |
| 09-17:9 `Priya to sign off the cutover checklist by Monday` (ambiguous) | `r:priya::sign off cutover checklist` |
| 09-18:12 `Anita & Rahul to agree on the component API` | `p:anita desai\|p:rahul mehta::agree on component api` |
| 09-10:12 `Someone to update the CRM notes` | `u:someone::update crm notes` |

Consequences (by design, decision Q8):
- Near-duplicates with different wording stay separate items; there is no fuzzy matching.
- The same task with an ambiguous owner in one note and a resolved owner in another produces two items.
- Changing the owner of a task produces a new item.

---

## 7. Database constraints

```sql
PRAGMA foreign_keys = ON;

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);                                    -- ('schema_version','1')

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
  item_ids       TEXT NOT NULL,                 -- JSON array of item IDs
  state          TEXT NOT NULL CHECK (state IN ('pending','created','superseded','abandoned')),
  gmail_draft_id TEXT,
  requested_at   TEXT NOT NULL,
  confirmed_at   TEXT,
  CHECK ((state IN ('created','superseded')) = (gmail_draft_id IS NOT NULL))
);
CREATE UNIQUE INDEX one_pending_draft_per_person ON followup_drafts(person_id) WHERE state = 'pending';
CREATE UNIQUE INDEX one_live_draft_per_person    ON followup_drafts(person_id) WHERE state = 'created';
```

**Invariants enforced in code** (SQL cannot express them; each is covered by a test):
- I-1 Every action item has ≥ 1 occurrence. The item and its first occurrence are inserted in the same transaction.
- I-2 `status = 'done'` if any occurrence has `checked = 1` (and it is never reverted; BR-10).
- I-3 The item's due fields equal those of its latest due-stating occurrence (M-6).
- I-4 `owner_status` agrees with its `item_owners` rows (O-8).
- I-5 No person, meeting, occurrence or action item is ever deleted; foreign keys are `RESTRICT`. The **only** `DELETE` in the codebase removes a `followup_drafts` row in state `pending` after a *definite* Gmail failure (the draft provably does not exist). Every other ledger row is kept and only changes state.

**Follow-up draft state machine:**

```
(none) ──request──► pending ──Gmail confirms──► created ──newer draft created──► superseded
                       │ definite failure → row deleted
                       └ --force while pending → abandoned
```

---

## 8. Example (after ingesting the fixture notes)

`action_items` #1:

| id | task | owner_status | status | done_source | done_at | due_date | due_raw | due_status |
|---|---|---|---|---|---|---|---|---|
| 1 | send the revised quote to Acme | resolved | done | note | 2026-09-15 | 2026-09-11 | by Friday | resolved |

Its `occurrences`:

| meeting.file_name | line | raw_text | checked | due_raw | due_date |
|---|---|---|---|---|---|
| 2026-09-01-quote-portal-kickoff.md | 9 | `- [ ] Priya to send the revised quote to Acme by Friday` | 0 | by Friday | 2026-09-04 |
| 2026-09-08-quote-portal-weekly.md | 9 | `- [ ] Priya N. to send revised quote to Acme — by Friday` | 0 | by Friday | 2026-09-11 |
| 2026-09-15-quote-portal-weekly.md | 9 | `- [x] Priya to send the revised quote to Acme` | 1 | — | — |

Item #27 (ambiguous): `owner_status = ambiguous`; item_owner `{raw_name: "Priya", resolution: ambiguous, candidates: ["Priya Nair","Priya Shah"]}`; due 2026-09-21.

Item #10 (unknown due): `task = "snapshot the production DB"`, `due_status = unknown`, `due_raw = "before cutover"`.

Item #32 (unassigned): `unassigned_label = "Everyone"`, `task = "review the prototype"`, `due_status = unknown`, `due_raw = "before the next review"`.
