# actiontrack — Functional Specification

| | |
|---|---|
| Version | 1.0 (Phase 2, approved 2026-12-01) |
| Implements | [requirements.md](requirements.md) FR-*, BR-* |
| Data structures | [data-model.md](data-model.md) |
| Console formats | [cli-interface.md](cli-interface.md) |

**Conventions.** All dates are calendar dates in ISO format (`YYYY-MM-DD`) with no time zone. *M* = the meeting date of the note an occurrence comes from. *Today* = the local calendar date when the command runs (only `list` and `followup` use it, and only for overdue status — BR-08). Rule IDs below (P-, X-, T-, D-, O-, M-) are referenced by tests.

---

## 1. `ingest <folder>`

### 1.1 Pipeline

```
scan folder ─► classify files ─► parse each note (metadata + raw occurrences)
   ─► build roster (store ∪ this run's attendees ∪ people config)
   ─► parse action text (owner / task / due) ─► resolve owner ─► resolve due
   ─► sort occurrences ─► merge into store (one transaction) ─► print report
```

Parsing is pure and happens for **all** files before anything is written. All writes happen in **one transaction**: either the whole ingest is committed or nothing is (NFR-05).

### 1.2 Scanning & classification (P-1 … P-5)

| Rule | Behaviour |
|---|---|
| P-1 | The argument must be an existing, readable directory. Otherwise: error `E_FOLDER`, exit 1, store untouched. |
| P-2 | Only direct children are considered (non-recursive). Subdirectories are reported as *ignored — directory (not scanned)*. Hidden files (leading `.`) are skipped silently. |
| P-3 | A file whose extension is not `.md` (case-insensitive) is *ignored — not a .md file*. |
| P-4 | Each `.md` file is read as bytes and classified in this order: **empty** (0 bytes or whitespace only) → **binary** (contains a NUL byte) → **encoding** (not valid UTF-8, using a strict decoder) → **unreadable** (I/O error). The first match skips the file with that reason. A leading UTF-8 BOM is removed. CRLF and CR are normalised to LF for parsing; line numbers are unaffected. |
| P-5 | Files are processed in order of sort date, then file name, where sort date = meeting date ?? filename date, and files with neither come last. This order fixes ID assignment (BR-12). |

### 1.3 Meeting metadata (P-6 … P-12)

| Rule | Behaviour |
|---|---|
| P-6 **Front matter** | If the file starts with a `---` line, everything up to the next `---` line is parsed as YAML (YAML 1.2 core schema, so `2026-09-16` stays a string). Keys are matched case-insensitively: `title`, `date`, `attendees`. If the YAML is invalid, warning `W_FRONTMATTER` is raised and the block is ignored. |
| P-7 **Body header** | Before the first `##` heading: `# Meeting: <title>` → title. Any other first `#` heading → title. `Date: <value>` and `Attendees: <value>` lines (case-insensitive key) give the date and attendees. Front matter takes precedence over body lines. |
| P-8 **Title** | From P-6/P-7; otherwise the file name without extension. No warning is raised. |
| P-9 **Meeting date** | The value must be a complete date that includes a year, in one of these forms: `2026-09-01` · `9 September 2026` · `9 Sep 2026` · `Monday, 14 September 2026` · `September 9, 2026`. A leading weekday that contradicts the date → keep the date and raise `W_DATE_WEEKDAY`. A missing value → `date_status = missing`, `W_DATE_MISSING`. A value that does not parse (e.g. `sometime last week`) → `date_status = unparseable`, `W_DATE_UNPARSEABLE`. **No fallback to the filename date** (BR-02, decision P2-4). |
| P-10 **Filename date** | A `YYYY-MM-DD` prefix of the file name is stored as `filename_date`. It is used **only** for ordering (P-5). If it differs from a parsed meeting date → `W_DATE_FILENAME_MISMATCH` (the meeting date wins). |
| P-11 **Attendees** | Front-matter list, or the `Attendees:` value split on `,` or `;`, then trimmed, with empty entries dropped. Each attendee becomes (or matches) a Person by full name, case-insensitively. A missing attendee list → `W_ATTENDEES_MISSING`. |
| P-12 **Re-ingest** | `source_path` and `last_ingested_at` are refreshed on **every** ingest of the file. If the meeting's file name already exists in the store with the same content hash → nothing else changes. With a different hash → title, date, attendees, path and hash are updated, and existing occurrences of that meeting that are no longer found are marked `present = 0` (A-04). The owner and due resolution of existing occurrences is not recalculated. |

### 1.4 Action extraction (X-1 … X-7)

The body is parsed into a Markdown AST (CommonMark + GFM: task lists, tables, front matter).

| Rule | Behaviour |
|---|---|
| X-1 **Checkbox items** | Every GFM task-list item (`checked` is true or false) gives one occurrence of `kind = checkbox`, with `checked = true` for `[x]` and `[X]`. Bullets `-`, `*` and `+`, at any nesting depth and in any section. A nested item is an independent occurrence; its parent's text is not included. |
| X-2 **Item text** | The plain text of the item's first paragraph: inline formatting is stripped, links become their text, code spans become their content, and whitespace is collapsed. |
| X-3 **`ACTION:` lines** | Every line of a paragraph that starts with `ACTION:` (case-insensitive) gives one occurrence of `kind = action_line`, `checked = false`. The paragraph may be inside a plain (non-task) list item, so `- ACTION: Karan to send X` is an occurrence; the first paragraph of a task item is the item itself (X-1) and is not also an `ACTION:` line. |
| X-4 **Tables** | A GFM table whose header has an owner column (`Owner`, `Who`, `Assignee`) **and** an action column (`Action`, `Task`, `Item`), plus an optional due column (`Due`, `Due date`, `Deadline`, `When`), gives one occurrence per body row: `kind = table`, `checked = false`. The owner comes from the owner cell, the task from the action cell, and the due expression is the due cell parsed with grammar D (no keyword needed). Other tables are ignored. |
| X-5 **Exclusions** | Nothing inside a blockquote, a fenced or indented code block, or an HTML node/comment is ever an occurrence. Plain bullets without a checkbox and prose sentences are not occurrences (out of scope). |
| X-6 **Source reference** | `line` = the 1-based line where the item/row/line starts in the original file. `raw_text` = that source line verbatim, without its line terminator. |
| X-7 **Occurrence identity** | (meeting file name, `raw_text`, `ordinal`), where `ordinal` counts identical `raw_text` lines within the same file (1, 2, …). Line numbers can shift between versions; identity does not depend on them. |

### 1.5 Action-text parsing (T-1 … T-6)

Input: the item text (X-2), the `ACTION:` line text, or the table cells.

| Rule | Behaviour |
|---|---|
| T-1 | Remove a leading `ACTION:` prefix. |
| T-2 **Handle owner** | `@handle` optionally followed by `:` at the start → the owner expression is `handle`; the remainder is the task text. |
| T-3 **"to" owner** | Otherwise, the text before the first ` to ` is the owner expression **if** it matches the owner grammar: one or more *name tokens* joined by `&`, `and`, `,` or `/`, optionally followed by `(with <name tokens>)`. A name token is one of: a group word (T-4); a configured alias (exact, any case, e.g. `PN`); or a *name-shaped* token, meaning a capitalised word optionally followed by a capitalised surname and/or an initial (`Priya`, `Priya N.`, `Priya Nair`). The text after ` to ` is the task text. A name-shaped token that matches nobody becomes an **unknown** owner with a warning (O-5/O-6). It is never silently dropped, so a line like `Need to fix X` surfaces as unknown owner "Need" rather than being misread. |
| T-4 **Group words** | Case-insensitive: `everyone`, `everybody`, `all`, `team`, `the team`, `someone`, `somebody`, `anyone`, `tbd`, `tba`, `n/a`, `unassigned`, `?`. These make the item unassigned (O-1). |
| T-5 **No owner** | If neither T-2 nor T-3 matches, there is no owner expression; the item is unassigned with `unassigned_label = null` and the whole text is the task. |
| T-6 **Due extraction** | Applied to the task text. Keywords are whole words (preceded by start-of-text or whitespace, followed by whitespace, case-insensitive), and every due phrase must run to the **end** of the text (trailing `.` `;` ignored). Steps are tried in order and the first match wins: **(a)** `by X` / `due X`: try candidates right-to-left and pick the rightmost X that parses fully with grammar D. **(b)** `on X`, where X is an *explicit* date (D-1 … D-3). **(c)** a trailing bare `today`, `tomorrow`, `EOD`, `EOD today`, `EOD tomorrow` or `end of day`. **(d)** a trailing `before <anything>` → due unknown + `W_DUE_UNKNOWN`. **(e)** a trailing `by X` / `due X` where X does **not** parse → due unknown + `W_DUE_UNKNOWN`. **(f)** otherwise, no due. The due phrase is removed from the task text, and trailing separators (`—` `–` `-` `,` `:` `;`) and whitespace are trimmed. `from …` and `for …` are never due phrases (decision Q7); they stay in the task text. A phrase in (a)–(c) that parses but cannot be resolved (D-14) is due unknown + `W_DUE_UNKNOWN`. |
| T-7 **Empty task** | If the task text is empty after removing the owner and due phrase (e.g. `Sam to by Friday`), the occurrence is **not** extracted and `W_EMPTY_TASK` is raised. Malformed lines are dropped at parse time, so they can never cause a store constraint violation that would roll back the whole ingest (BR-06). |

Worked examples (from the fixture notes):

| Raw item text | Owner expr | Task | `dueRaw` → result (M) |
|---|---|---|---|
| `Priya N. to send revised quote to Acme — by Friday` | `Priya N.` | send revised quote to Acme | `by Friday` → 2026-09-11 (M 2026-09-08 Tue) |
| `Sam to cut cloud costs by 10% — proposal by 2026-10-09` | `Sam` | cut cloud costs by 10% — proposal | `by 2026-10-09` → 2026-10-09 |
| `Lena to run the customer survey, results due 15 October` | `Lena` | run the customer survey, results | `due 15 October` → 2026-10-15 |
| `Meera to demo the portal to Acme on 2026-10-14` | `Meera` | demo the portal to Acme | `on 2026-10-14` → 2026-10-14 |
| `Meera to follow up on the demo` | `Meera` | follow up on the demo | none (`on the demo` is not an explicit date) |
| `Karan to freeze invoice edits from 9 Oct` | `Karan` | freeze invoice edits from 9 Oct | none |
| `Sam to snapshot the production DB before cutover` | `Sam` | snapshot the production DB | `before cutover` → **unknown** |
| `ACTION: Karan to circulate the offsite summary tomorrow` | `Karan` | circulate the offsite summary | `tomorrow` → 2026-10-01 (M 2026-09-30) |
| `@anita: audit colour contrast on the dashboard by Mon` | `anita` | audit colour contrast on the dashboard | `by Mon` → 2026-09-21 (M 2026-09-18 Fri) |
| `Anita & Rahul to agree on the component API by Wednesday` | `Anita`, `Rahul` | agree on the component API | `by Wednesday` → 2026-09-23 |
| `Lena (with Priya) to collect user feedback on the prototype by 2026-09-25` | `Lena`; collaborator `Priya` | collect user feedback on the prototype | 2026-09-25 |
| `TBD to write the design-system changelog` | group `TBD` | write the design-system changelog | none |
| table row `Anita \| Refresh the brand kit \| 2026-10-09` | `Anita` | Refresh the brand kit | `2026-10-09` → 2026-10-09 |

### 1.6 Due-date grammar & resolution (D-1 … D-14)

Matching is case-insensitive. Month names may be full or 3-letter (`Sep`/`Sept`); weekdays may be full or abbreviated (`Mon`, `Tue`/`Tues`, `Wed`, `Thu`/`Thur`/`Thurs`, `Fri`, `Sat`, `Sun`). Calendar weeks run Monday–Sunday.

| Rule | Expression | Resolution | Example from the notes (M → result) |
|---|---|---|---|
| D-1 | ISO `YYYY-MM-DD` | as written (must be a real date, or it is unknown) | `by 2026-09-08` → 2026-09-08 |
| D-2 | `D Mon[th] [YYYY]`, `Mon[th] D[st\|nd\|rd\|th][, YYYY]` | the given year, or the year of M. If the result is before M and no year was given → next year + `W_DUE_YEAR_ROLLED` | `by 10 Sep` (09-03) → 2026-09-10; `by Oct 3rd` → 2026-10-03 |
| D-3 | Weekday + explicit date | the date. A contradicting weekday → keep the date + `W_DUE_WEEKDAY` | `by Wed 16 Sep` → 2026-09-16 ✓ |
| D-4 | Bare weekday or `this <weekday>` | the first such weekday **strictly after** M | `by Friday` (09-01 Tue) → 2026-09-04 |
| D-5 | `next <weekday>` | that weekday in the calendar week **after** M's week | `by next Tuesday` (10-05 Mon) → 2026-10-13 |
| D-6 | `today`, `EOD`, `EOD today`, `end of day` | M | `by EOD` (10-08) → 2026-10-08 |
| D-7 | `tomorrow`, `EOD tomorrow` | M + 1 day | `by EOD tomorrow` (09-21) → 2026-09-22 |
| D-8 | `end of week`, `end of this week`, `EOW` | the first Friday on or after M | — |
| D-9 | `next week` | Monday of the week after M's week | — |
| D-10 | `end of next week` | Friday of the week after M's week | (09-03 Thu) → 2026-09-11 |
| D-11 | `end of month`, `end of the month`, `EOM` | last day of M's month | (09-14) → 2026-09-30 |
| D-12 | `end of <Month>` | last day of that month (year as in D-2) | — |
| D-13 | `mid-<Month>`, `mid <Month>` | the 15th of that month (year as in D-2) | `by mid-October` (09-30) → 2026-10-15 |
| D-14 | **Anchor missing** | If M is unknown (`date_status` ≠ `parsed`), only D-1 and D-2/D-3 **with an explicit year** resolve. Every other form → **unknown** + `W_DUE_UNKNOWN` (BR-02) | `untitled.md` `by Friday` → unknown; `sales-pipeline` `by Friday` → unknown |

Anything that is not in the grammar (`by next sprint`, `by Q4`, `by <date>`) and is introduced by `by`/`due` → unknown (T-6e). The resolver never reads the system clock (NFR-01).

### 1.7 Owner resolution (O-1 … O-8)

**Roster** = every Person in the store, plus this run's attendees, plus people from the people config, together with each config entry's aliases.

| Rule | Behaviour |
|---|---|
| O-1 | No owner expression, or a group word → item `owner_status = unassigned`, `unassigned_label` = the group word as written (or null). |
| O-2 | Each name token (owner or collaborator) is resolved on its own: |
| O-3 | Exact full name or configured alias (case-insensitive) → **resolved**. |
| O-4 | `First L.` → candidates = roster people with that first name and a surname starting with L. Prefer this meeting's attendees: exactly 1 attendee candidate → resolved. Otherwise exactly 1 roster candidate → resolved + `W_OWNER_ROSTER`. 0 → **unknown** + `W_OWNER_UNKNOWN`. More than 1 → **ambiguous**. |
| O-5 | First name or `@handle` → A = this meeting's attendees with that first name. \|A\| = 1 → **resolved**. \|A\| ≥ 2 → **ambiguous** (candidates = A). \|A\| = 0 (whether the note has no attendee list, or the person is simply not on it) → R = roster people with that first name: \|R\| = 1 → **resolved** + `W_OWNER_ROSTER`; \|R\| ≥ 2 → **ambiguous** (candidates = R); \|R\| = 0 → **unknown** + `W_OWNER_UNKNOWN`. |
| O-6 | Any other multi-word name not in the roster → **unknown** + `W_OWNER_UNKNOWN`. Owner names in action text never create Person records; only attendee lists and the people config do. |
| O-7 | An ambiguous token raises `W_OWNER_AMBIGUOUS`, listing the candidates. It is **never** auto-assigned (BR-04). Candidates are always ordered **alphabetically by full name**: in the `candidates` column, warnings, the `list` owner cell and error messages. |
| O-8 | Item `owner_status`: `unassigned` if there are no owner tokens; otherwise `ambiguous` if any owner token is ambiguous; otherwise `unknown` if any is unknown; otherwise `resolved`. Collaborators do not affect `owner_status`. |

Fixture outcomes: `Priya` at 09-01 → Priya Nair (sole Priya attending). `Priya` at 09-17 → **ambiguous** {Priya Nair, Priya Shah}. `Priya S.` at 09-29 → Priya Shah. `Rahul` at 09-23 (no attendees) → **ambiguous** {Rahul Mehta, Rahul Verma}. `Sam` at 09-23 → Sam Okafor + `W_OWNER_ROSTER`. `@anita` → Anita Desai.

### 1.8 Merge, status and due (M-1 … M-8)

| Rule | Behaviour |
|---|---|
| M-1 | Occurrences are merged in file order (P-5), then line order. |
| M-2 | An occurrence whose identity (X-7) already exists → set `present = 1`, update `line`, change nothing else (counts toward *unchanged*). |
| M-3 | A new occurrence → compute its de-duplication key ([data-model.md §6](data-model.md#6-deduplication-strategy)). If an item with that key exists (created in an earlier run or earlier in this run) → attach the occurrence to it. Otherwise → create the item with the next ID (BR-12). How these are counted is defined in M-7. The item's `task`, owners and `unassigned_label` come from its **first** occurrence. Collaborators are the union across occurrences. |
| M-4 **Status** | `done` if any attached occurrence is checked, or if `done` was run. Once done, always done (BR-10). `done_source = note` and `done_at` = M of the first checked occurrence (or the ingest date if M is unknown). With `done_source = cli`, the CLI timestamp is kept. |
| M-5 **Reopen guard** | Attaching an **unchecked** occurrence whose meeting sort date is later than the **date part** of the item's `done_at` → `W_REOPEN_IGNORED` and the status stays done. |
| M-6 **Due** | Recalculated after each attachment: the item takes `due_date`, `due_raw` and `due_status` from the occurrence with the latest sort date (ties → later file name, then later line) whose `due_status ≠ none`. If no occurrence states a due date → `due_status = none` (BR-15). |
| M-7 **Counts** | *new* = items created in this run. *updated* = items that existed **before this run** and received ≥ 1 new occurrence. *unchanged* = items that existed before this run and were seen in this run with no new occurrence. *repeats merged* = new occurrences that attached to an existing item instead of creating one (= occurrences found − new items − occurrences already known). The summary line `N done in notes · N ambiguous owner · N unassigned · N unknown due date` counts among the new + updated items, and is omitted when that set is empty. |
| M-8 **Atomicity** | Merge failure (e.g. a constraint violation) → roll back, exit 2, store unchanged. |

### 1.9 Warnings & skip reasons

Warnings go to stderr after the summary. They never change the exit code.

- **Format.** Three columns: location (`file` or `file:line`), code, message. The location column is padded to the longest location in this run's warning list, and the code column to the longest code in it. Columns are separated by exactly two spaces.
- **Order.** Files in processing order (P-5). Within a file: meeting-level warnings first (`W_FRONTMATTER`, then date warnings, then `W_ATTENDEES_MISSING`), then occurrence warnings by line. Within a line: owner warnings before due warnings.
- **Message templates** (`<…>` filled in):
  - `W_OWNER_AMBIGUOUS`: `"<raw>" could be <A> or <B>; not assigned`. With 3+ candidates: `<A>, <B> or <C>`.
  - `W_OWNER_ROSTER`: `"<raw>" resolved to <full name> (not in attendee list)`.
  - `W_OWNER_UNKNOWN`: `"<raw>" does not match any known person`.
  - `W_DUE_UNKNOWN`: `due "<due_raw>" needs a meeting date; left unknown` when caused by D-14, otherwise `due "<due_raw>" cannot be resolved; left unknown`.
  - `W_DATE_MISSING`: `no meeting date; relative due dates left unknown`.
  - `W_DATE_UNPARSEABLE`: `meeting date "<raw>" not understood; relative due dates left unknown`.
  - `W_ATTENDEES_MISSING`: `no attendee list`.
  - `W_EMPTY_TASK`: `action has no task text after the owner and due date; skipped`.
  - `W_REOPEN_IGNORED`: `item #<id> is already done; this unchecked mention does not reopen it`.
  - `W_FRONTMATTER`: `front matter is not valid YAML; ignored`.
  - `W_DATE_WEEKDAY`: `meeting date "<raw>" names the wrong weekday; using <date>`.
  - `W_DATE_FILENAME_MISMATCH`: `meeting date <date> differs from file name date <filename date>; using the meeting date`.
  - `W_DUE_WEEKDAY`: `due "<due_raw>" names the wrong weekday; using <date>`.
  - `W_DUE_YEAR_ROLLED`: `due "<due_raw>" is before the meeting; assumed <date>`.
- **Skip and ignore reasons** (report lines, cli-interface §3.1): `SKIP_EMPTY` `empty file` · `SKIP_BINARY` `binary content (not a text file)` · `SKIP_ENCODING` `not valid UTF-8 text` · `SKIP_UNREADABLE` `could not be read (<error code>)` · `IGNORED_NOT_MD` `not a .md file` · `IGNORED_DIRECTORY` `directory (not scanned)`.

| Code | Level | Raised by |
|---|---|---|
| `SKIP_EMPTY`, `SKIP_BINARY`, `SKIP_ENCODING`, `SKIP_UNREADABLE` | skip | P-4 |
| `IGNORED_NOT_MD`, `IGNORED_DIRECTORY` | ignore | P-2, P-3 |
| `W_FRONTMATTER` | meeting | P-6 |
| `W_DATE_MISSING`, `W_DATE_UNPARSEABLE`, `W_DATE_WEEKDAY`, `W_DATE_FILENAME_MISMATCH` | meeting | P-9, P-10 |
| `W_ATTENDEES_MISSING` | meeting | P-11 |
| `W_OWNER_AMBIGUOUS`, `W_OWNER_UNKNOWN`, `W_OWNER_ROSTER` | occurrence | O-4 … O-7 |
| `W_DUE_UNKNOWN`, `W_DUE_WEEKDAY`, `W_DUE_YEAR_ROLLED` | occurrence | T-6, D-2, D-3, D-14 |
| `W_REOPEN_IGNORED` | occurrence | M-5 |
| `W_EMPTY_TASK` | occurrence | T-7 |

### 1.10 Report

Printed to stdout in the format given in [cli-interface.md §3.1](cli-interface.md#31-ingest). Expected totals for the supplied `notes/` folder are fixed in [acceptance-criteria.md](acceptance-criteria.md#21-golden-totals).

### 1.11 Errors

| Situation | Code | Exit | Store |
|---|---|---|---|
| Folder missing, not a directory, or unreadable | `E_FOLDER` | 1 | unchanged |
| Folder contains no `.md` files | — (summary shows 0 ingested) | 0 | unchanged |
| Store cannot be opened, or has an unknown schema version | `E_STORE` | 2 | unchanged |
| Constraint violation or I/O error during merge | `E_STORE` | 2 | rolled back |
| Invalid people config (when present) | `E_CONFIG` | 1 | unchanged |

---

## 2. `list`

| Rule | Behaviour |
|---|---|
| L-1 | Without options: items with `status = open`. `--all`: every item. |
| L-2 | `--owner <name>`: resolve the name exactly as in F-1. Shows items where that person is a resolved owner (BR-14). An ambiguous or unknown name → error, exit 1. |
| L-3 | Sort order: `due_date` ascending (resolved dues first), then due `unknown`, then due `none`; ties broken by ID ascending. |
| L-4 | Columns: `ID`, `Status` (`open` · `overdue` · `done`), `Due` (`YYYY-MM-DD` · `unknown ("<due_raw>")` · `—`), `Owner`, `Task`, `Source` (`file:line` of the occurrence with the latest sort date). Column widths fit the longest value; nothing is truncated. |
| L-5 | Owner cell: resolved names joined with `, `. Ambiguous: `Priya? (Priya Nair\|Priya Shah)`. Unknown: `Bob?`. Unassigned: `(unassigned)` or `(unassigned: Everyone)`. |
| L-6 | `Status = overdue` exactly when BR-08 holds; it is calculated at display time and never stored. |
| L-7 | Footer: `N open · N overdue · N without due date (N not set, N unknown)`. With `--all`, it adds `· N done`. |
| L-8 | Empty store → `No action items yet. Run: actiontrack ingest <folder>`, exit 0. Filters that match nothing → `No matching action items.`, exit 0. |
| L-9 | Read-only: `list` never writes to the store. |

## 3. `done <id>`

| Rule | Behaviour |
|---|---|
| N-1 | `<id>` must match `^#?[1-9][0-9]*$`. Otherwise `E_ID_INVALID`, exit 1. |
| N-2 | ID not in the store → `E_ID_NOT_FOUND`, exit 1, store unchanged. |
| N-3 | Open item → `status = done`, `done_source = cli`, `done_at` = current timestamp (ISO 8601). Prints `Marked #<id> done: <task> (<owner cell>)`, exit 0. |
| N-4 | Item already done → prints `#<id> is already done (via CLI on <date>)` or `#<id> is already done (checked in <file>, meeting of <date>)`, store unchanged, exit 0. |
| N-5 | Source files are never touched (BR-11). |
| N-6 | Ambiguous and unassigned items can be marked done like any other. |

## 4. `followup <owner>`

Full behaviour, including the safety rules, is in [gmail-integration.md](gmail-integration.md). Summary:

| Rule | Behaviour |
|---|---|
| F-1 **Owner resolution** | Same as O-3 … O-5, with no meeting context: exact full name or alias → `First L.` → a first name unique in the roster. 2+ matches → `E_OWNER_AMBIGUOUS` listing the full names, exit 1. 0 matches → `E_OWNER_UNKNOWN`, exit 1. |
| F-2 **Item selection** | Items with `status = open` where the person is a **resolved owner**, even if another co-owner token on the same item is ambiguous or unknown. Excluded: done items, items where the person appears only as an ambiguous candidate, unassigned items, and items where they are only a collaborator (BR-07, BR-14). |
| F-3 **Nothing to send** | 0 items → `Nothing to follow up: <name> has no open action items.`, exit 0, no Gmail contact. |
| F-4 **Recipient** | The email address of the person in the people config (BR-13). Missing → `E_EMAIL_MISSING`, exit 1. |
| F-5 **Compose** | Subject and body as in [gmail-integration.md §6](gmail-integration.md#6-draft-content). |
| F-6 **Dry run** | `--dry-run` prints recipient, subject and body. No Gmail contact, no store change, exit 0. |
| F-7 **Duplicate guard** | Checked in this order: **(1)** a *pending* (unconfirmed) record exists for this person → without `--force`: `E_DRAFT_UNCONFIRMED`, exit 1; with `--force`: mark it abandoned and continue. **(2)** The snapshot hash equals that of the person's *created* draft → without `--force`: `A draft with the same N items already exists …`, exit 0, no Gmail contact. |
| F-8 **Create** | Write a pending record → call the draft tool → on success, mark the record created with the Gmail draft ID (and mark the previous record superseded) → print the draft ID, exit 0. |
| F-9 **Failure** | Classified as in [gmail-integration.md §8](gmail-integration.md#8-failure-handling); exit 1 for config errors, exit 2 for runtime/external errors. Never leaves a *created* record without a confirmed draft. |

---

## 5. Edge-case behaviour (complete)

Each row is covered by a test in [acceptance-criteria.md](acceptance-criteria.md).

| # | Edge case | Fixture | Behaviour | Rules |
|---|---|---|---|---|
| E01 | Item restated across meetings | revised quote: 09-01:9, 09-08:9, 09-15:9 | One item (#1) with 3 occurrences; done via 09-15; due 2026-09-11 (from 09-08) | M-3, M-4, M-6 |
| E02 | Due date slips | customer quotes 09-14:12 → 09-24:11 | Item due 2026-10-02; the 2026-09-30 due remains in occurrence history | M-6 |
| E03 | First sighting already done | `[x] Karan to revoke access…` 10-09:21 | Created as done (`done_source = note`) | M-4 |
| E04 | Re-ingest same folder | all | 0 new, 0 updated, 96 unchanged; IDs identical | M-2, NFR-02 |
| E05 | Note edited and re-ingested | — | New lines → new occurrences; removed lines → `present = 0`; items are never deleted | P-12, A-04 |
| E06 | Group or placeholder owner | `Someone` 09-10:12, `Everyone` 09-18:14 & 09-30:18, `TBD` 09-18:15, `Team` 10-01:12 | Unassigned with label; excluded from follow-ups | O-1, BR-03 |
| E07 | No owner at all | — (not in fixtures) | Unassigned, `label = null` | T-5 |
| E08 | Missing due date | `Sam to share the VPN guide` | `due_status = none`; listed last | T-6f |
| E09 | Event-relative due date | `before cutover`, `before the next review` | `due_status = unknown`; raw text kept; warning | T-6d, BR-02 |
| E10 | Same first name, resolvable | `Priya` at 09-01; `Rahul` at 09-03 | Priya Nair; Rahul Verma | O-5 |
| E11 | Same first name, both present | 09-17:9, 09-30:16, 09-30:17, 10-07:9, 10-08:9 | Ambiguous with 2 candidates; warning; never in follow-ups | O-5, O-7 |
| E12 | Same first name, no attendee list | 09-23:8 `Rahul`; untitled:2 `Priya` | Ambiguous (roster has 2) | O-5 |
| E13 | Unique first name, no attendee list | 09-23:9 `Sam`; untitled:1 `Sam` | Sam Okafor + `W_OWNER_ROSTER` | O-5 |
| E14 | Initial disambiguation | `Priya N.` 09-08:9; `Priya S.` 09-29:9 | Priya Nair; Priya Shah | O-4 |
| E15 | Handle | `@anita:` 09-18:11 | Anita Desai | T-2, O-5 |
| E16 | Co-owners | `Anita & Rahul` 09-18:12 | Owners Anita Desai + Rahul Mehta; appears in both follow-ups | O-2, BR-14 |
| E17 | Collaborator | `Lena (with Priya)` 09-18:13 | Owner Lena Fischer; collaborator Priya Nair; not in Priya's follow-up | T-3, BR-14 |
| E18 | Empty file | `2026-09-09-notes-final-v2.md` | Skipped `SKIP_EMPTY` | P-4 |
| E19 | Binary `.md` | `scratch.md` | Skipped `SKIP_BINARY`; its fake `# Meeting` bytes are never parsed | P-4 |
| E20 | Non-Markdown file | `2026-09-19-offsite-draft.txt` | Ignored `IGNORED_NOT_MD` | P-3 |
| E21 | No header at all | `untitled.md` | Ingested: title `untitled`, date missing, attendees missing (2 warnings); 2 items; `by Friday` unknown | P-8, P-9, D-14 |
| E22 | Unparseable meeting date | `sales-pipeline` `sometime last week` | Date unknown; `by Friday` → unknown; ordered by filename date 2026-10-03 | P-9, P-10, D-14 |
| E23 | Natural-language meeting date | 09-09 `9 September 2026`; 09-14 `Monday, 14 September 2026` | Parsed; weekday consistent | P-9 |
| E24 | YAML front matter | 09-16, 09-30 standups | Title, date and attendees from YAML | P-6 |
| E25 | Missing attendees only | 09-23 standup | `W_ATTENDEES_MISSING`; owners via roster (E12/E13) | P-11 |
| E26 | Checkbox in blockquote | incident review 09-21:9 | Not extracted; only 09-21:17 (refund, no due) exists | X-5 |
| E27 | Checkbox in code fence / HTML comment | security review 10-09:10 and the comment | Not extracted | X-5 |
| E28 | Items outside the action section, nested, `*`/`+`, table, `ACTION:` | Q4 offsite | 9 items | X-1, X-3, X-4 |
| E29 | CRLF, `[X]`, em dash | finance sync | Parsed like LF / `[x]`; `[X]` closes item #59 | P-4, X-1 |
| E30 | `by` that is not a date | `cut cloud costs by 10% — proposal by 2026-10-09` | Due 2026-10-09; "by 10%" stays in task | T-6a |
| E31 | Date that is not a deadline | `from 9 Oct`, `for Saturday 10 Oct`, `for November` | No due date; text stays in the task | T-6, Q7 |
| E32 | `on` + non-date | `follow up on the demo` | No due date | T-6b |
| E33 | `next <weekday>` | 10-05 `by next Tuesday` | 2026-10-13 | D-5 |
| E34 | Relative due in a note without a date | untitled `by Friday` | Unknown, not guessed | D-14 |
| E35 | Unchecked restatement after completion | — (synthetic test) | Stays done; `W_REOPEN_IGNORED` | M-5 |
| E36 | `done` on done / unknown / malformed ID | — | No-op exit 0 / exit 1 / exit 1 | N-2 … N-4 |
| E37 | `followup` with ambiguous / unknown owner | `followup Priya`, `followup Bob` | Error listing candidates / unknown; exit 1; no Gmail contact | F-1 |
| E38 | `followup` with no open items | owner whose items are all done | Message; exit 0; no draft | F-3 |
| E39 | `followup` re-run with no changes | — | No second draft; reports the existing draft | F-7 |
| E40 | `followup` after items changed | — | New draft; previous record superseded; user told the old draft can be deleted | F-8, P2-3 |
| E41 | Gmail/MCP failure | — | Exit 2; no *created* record; safe to retry | F-9 |
| E42 | Crash/timeout after the draft request was sent | — | Pending record kept → next run needs `--force` | F-7 |
| E43 | Missing email for owner | — | `E_EMAIL_MISSING`, exit 1 | F-4 |
| E44 | Completed items in follow-up | Priya Nair's #1, #47 (done) | Excluded | F-2, BR-07 |
| E45 | Path with spaces / parentheses | `notes (1)` | Works | P-1 |
| E46 | Two notes on the same date | 09-30 pair (`q4-offsite` before `standup`); in the 09-09 pair one file is skipped as empty | Ordered by file name | P-5 |
| E49 | Empty task after parsing | — (synthetic `Sam to by Friday`) | Occurrence skipped with `W_EMPTY_TASK`; the rest of the ingest continues | T-7, BR-06 |
| E50 | Co-owned item with an ambiguous co-owner | — (synthetic `Anita & Priya to …` with both Priyas present) | Item `owner_status = ambiguous`; listed; included in Anita's follow-up and `--owner "Anita Desai"`; in neither Priya's | O-8, F-2, BR-14 |
| E47 | Same file name ingested from another folder | — | Treated as a new version of that meeting (P-12) | A-03 |
| E48 | Confidential discussion text | security review | Never copied into an email | NFR-08 |
