# actiontrack — Requirements

| | |
|---|---|
| Version | 1.0 (Phase 2, approved 2026-12-01) |
| Status | **Approved 2026-12-01**. All decisions in §7 are approved |
| Baseline | Phase 1 discovery (`Downloads\notes (1)\docs\actiontrack-discovery.md`, approved 2026-12-01) |
| Related specs | [functional-spec](functional-spec.md) · [data-model](data-model.md) · [architecture](architecture.md) · [cli-interface](cli-interface.md) · [gmail-integration](gmail-integration.md) · [acceptance-criteria](acceptance-criteria.md) |

Requirement IDs defined here (FR-*, NFR-*, BR-*, C-*, A-*) are referenced by every other spec. [acceptance-criteria.md §9](acceptance-criteria.md#9-traceability-matrix) maps every FR, BR, NFR and C to at least one test. Assumptions (A-*) are either tested or explicitly marked as untested premises.

---

## 1. Purpose

`actiontrack` is a local command-line tool. It reads a folder of Markdown meeting notes, extracts the action items, keeps them in one de-duplicated list that can be traced back to the notes, lets the user mark items done, and prepares **Gmail draft** follow-up emails to the owners of open items.

## 2. Scope

### 2.1 In scope
| Command | Purpose |
|---|---|
| `actiontrack ingest <folder>` | Parse the notes in a folder and add or merge their action items into the local store |
| `actiontrack list` | Show action items (open by default) |
| `actiontrack done <id>` | Mark an action item complete |
| `actiontrack followup <owner>` | Create one Gmail **draft** to an owner listing their open items |

### 2.2 Out of scope
- Sending, scheduling, forwarding or replying to email (**prohibited**, see BR-09).
- Deleting or editing Gmail drafts, and reading mailboxes beyond what is needed to create a draft.
- Editing or writing back to the source Markdown notes.
- Extracting commitments from free prose (e.g. *"Sam will rotate the staging credentials"*).
- Commands beyond the four above (no `undo`, `assign`, `edit`, `delete`, `reopen`).
- Recursive folder scanning, non-Markdown formats (`.txt`, `.docx`, …), attachments.
- Multi-user use, servers, GUIs, concurrent invocations against the same store.
- Calendar integration, reminders, scheduled runs.
- Fuzzy or semantic matching of near-duplicate tasks.

---

## 3. Functional requirements

### 3.1 Ingest
| ID | Requirement |
|---|---|
| FR-ING-01 | Accept one folder path, which may contain spaces or parentheses. Scan only its top-level `*.md` files (case-insensitive extension). Other files and subdirectories are reported as *ignored*; hidden entries (leading `.`) are skipped silently. |
| FR-ING-02 | Classify each `.md` file as ingestable, or skipped with a reason: empty, binary (contains NUL bytes), not valid UTF-8, or unreadable. Skipping a file never stops the run (BR-06). |
| FR-ING-03 | Extract meeting metadata (title, meeting date, attendees) from YAML front matter, or from the `#` heading (`# Meeting: <title>`) and `Date:`/`Attendees:` lines. Each field may be missing. |
| FR-ING-04 | Extract action occurrences from task-list items (bullets `-` `*` `+`, any depth, `[ ]` `[x]` `[X]`) anywhere in the note, from `ACTION:` lines, and from tables with *Owner* and *Action* columns. |
| FR-ING-05 | Ignore checkbox-like text inside blockquotes, code blocks and HTML comments, and do not extract tasks from prose. |
| FR-ING-06 | Split each occurrence into owner expression, task text and due expression. Resolve the owner (BR-03, BR-04) and the due date (BR-01, BR-02). |
| FR-ING-07 | Merge each occurrence into an existing action item when it matches the de-duplication key, or create a new item (BR-05). |
| FR-ING-08 | Record for each occurrence: source file, line number, raw text, meeting, checkbox state and the due expression as stated (BR-05, NFR-03). |
| FR-ING-09 | Re-ingesting files already ingested creates no new items or occurrences (NFR-02). |
| FR-ING-10 | Print a summary: files found, ingested, skipped and ignored (with reasons); occurrences found; items new, updated and unchanged; and every warning with `file:line`. |
| FR-ING-11 | A missing or unreadable folder, or one that is not a directory, is an error (exit 1) and leaves the store unchanged. |
| FR-ING-12 | Never modify, move or delete source files (BR-11). |

### 3.2 List
| ID | Requirement |
|---|---|
| FR-LST-01 | Show open items by default, sorted by due date ascending. Items with no due date or an unknown due date come last; ties break on ID ascending. |
| FR-LST-02 | Each row shows ID, owner(s), due date, overdue marker, task and the latest source as `file:line`. |
| FR-LST-03 | Show ambiguous owners with their candidates and missing owners as unassigned (BR-03, BR-04). |
| FR-LST-04 | `--all` includes done items. `--owner <name>` restricts the list to items owned by one resolved person. |
| FR-LST-05 | Show a footer with counts: open, overdue, and without a due date. |
| FR-LST-06 | If the store is empty, print a hint to run `ingest` and exit 0. |

### 3.3 Done
| ID | Requirement |
|---|---|
| FR-DON-01 | `done <id>` marks an open item done and records that it was done via the CLI, with a timestamp. |
| FR-DON-02 | On an item that is already done, `done` is a no-op that reports the item's existing done state; exit 0. |
| FR-DON-03 | An unknown or malformed ID is an error (exit 1) and changes nothing. |
| FR-DON-04 | Completion is sticky: no later ingest reopens the item (BR-10). |

### 3.4 Follow-up
| ID | Requirement |
|---|---|
| FR-FUP-01 | Resolve `<owner>` to exactly one person: full name, configured alias, `First L.`, or a first name that is unique. Ambiguous or unknown names are errors (exit 1) that list the candidates. |
| FR-FUP-02 | Select the person's **open** items where they are a resolved owner, including co-owned items. Exclude done items, items where they appear only as an ambiguous candidate, unassigned items and collaborator-only items (BR-07, BR-14). |
| FR-FUP-03 | If there are no open items, print a message, create no draft and exit 0. |
| FR-FUP-04 | Take the recipient address only from the people config (BR-13). A missing address is an error (exit 1). |
| FR-FUP-05 | Compose one plain-text email listing each item's ID, task, due date (or *not set* / *unknown*), overdue marker and source meetings. It contains no discussion text from the notes. |
| FR-FUP-06 | Create the email as a **Gmail draft** through the Gmail MCP integration. Never send (BR-09). |
| FR-FUP-07 | Do not create a duplicate draft when the owner's open-item snapshot has not changed since the last draft. If a previous attempt has an unknown outcome, do not create a new draft unless the user passes `--force`. |
| FR-FUP-08 | `--dry-run` prints the draft that would be created without contacting Gmail and without changing the store. |
| FR-FUP-09 | On a Gmail/MCP failure, report a clear error (exit 2), record no "created" draft, and leave the store in a state where a re-run is safe. |

---

## 4. Business rules

These rules are normative. [functional-spec.md](functional-spec.md) gives the exact algorithms.

| ID | Rule |
|---|---|
| **BR-01** | Relative due dates (`tomorrow`, `Friday`, `next Tuesday`, `end of next week`, …) are resolved against the **meeting date**, never the current date or the ingest date. |
| **BR-02** | A due expression that cannot be resolved stays **unknown**: `dueDate = null`, `dueStatus = unknown`, and the original text is kept in `dueRaw`. No date is guessed. This includes relative expressions in notes whose meeting date is missing or unparseable, event-relative phrases (`before cutover`) and placeholders. |
| **BR-03** | An action with no owner, or with a group/placeholder owner (`Everyone`, `Team`, `Someone`, `TBD`, …), is **unassigned**. The group label is kept for display. |
| **BR-04** | An owner name that matches more than one person is **ambiguous**. It is stored with its candidate list and is **never** assigned to one of them automatically. A name matching no known person is **unknown**. |
| **BR-05** | Occurrences of the same action across meetings are stored as **one** action item, matched by the de-duplication key in [data-model.md §6](data-model.md#6-deduplication-strategy). **Every** occurrence is kept as a source reference (file, line, raw text, meeting). |
| **BR-06** | Malformed notes (empty, binary, invalid UTF-8, unreadable) are **reported and skipped**. Missing metadata (title, date, attendees) produces warnings, and the note's actions are still ingested. One bad file never aborts ingestion. |
| **BR-07** | Completed items never appear in follow-up emails. |
| **BR-08** | **Overdue** is derived and never stored: an item is overdue when `status = open` **and** `dueStatus = resolved` **and** `dueDate < today` (the local calendar date when the command runs). An item due today is not overdue. Done items, and items with no due date or an unknown one, are never overdue. |
| **BR-09** | Gmail integration creates **drafts only**. No code path may send, schedule, forward or reply to email, or call any MCP tool other than the configured, validated draft-creation tool. See [gmail-integration.md §2](gmail-integration.md#2-prohibition-on-sending-email). |
| **BR-10** | Completion is sticky. An item becomes done when any occurrence is checked (`[x]`/`[X]`) or the user runs `done`. Ingestion never sets an item back to open. An unchecked occurrence dated after the completion produces a warning. |
| **BR-11** | Source notes are read-only inputs. |
| **BR-12** | Item IDs are positive integers. They are assigned once, in source order, and are never renumbered or reused. |
| **BR-13** | Email addresses come only from the people config file. They are never inferred from names or taken from note contents. |
| **BR-14** | Follow-ups include only items where the person is a **resolved owner**. Collaborators (`A (with B)`), ambiguous candidates and unassigned items are excluded. A co-owned item appears in every resolved co-owner's follow-up. |
| **BR-15** | An item's displayed due date is the one stated in its **most recent** occurrence that states a due date. Earlier stated due dates remain in the occurrence history. |

---

## 5. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-01 Determinism | Given the same notes, store and "today", output is identical. Date resolution never reads the system clock. "Today" is used only for overdue display and is injectable in tests. |
| NFR-02 Idempotency | Re-ingesting unchanged files changes no items, occurrences or IDs. Running `done` and `followup` again on an unchanged state is safe and creates no duplicates. |
| NFR-03 Traceability | Every action item has ≥ 1 occurrence pointing at a real source file + line + verbatim raw text. No item exists without a source. |
| NFR-04 Robustness | Malformed input never crashes the tool. Unexpected internal errors print one line plus a hint, exit 2, and never leave a half-written store. |
| NFR-05 Data integrity | Each ingest is one database transaction. Constraints (unique de-duplication key, foreign keys, CHECKs) are enforced by the store engine ([data-model.md §7](data-model.md#7-database-constraints)). |
| NFR-06 Offline | `ingest`, `list`, `done` and `followup --dry-run` make no network calls. |
| NFR-07 Email safety | BR-09 is enforced by design (no send capability is exposed), by config validation, and by automated tests. |
| NFR-08 Privacy | Emails contain only the recipient's own task lines and source references. Discussion text (which may be confidential, e.g. pen-test findings) is never included. Nothing is sent anywhere except the draft request to the user's own Gmail. |
| NFR-09 Secrets | Gmail credentials live in the MCP server's own configuration or the user config dir, never in the repo or the store. They are never printed or logged. |
| NFR-10 Portability | Windows, macOS and Linux. Node.js ≥ 24. UTF-8 output. Accepts LF/CRLF input and paths with spaces. |
| NFR-11 Performance | Ingesting 500 notes takes < 2 s on a typical laptop (excluding MCP startup). `list` and `done` take < 300 ms. |
| NFR-12 Usability | Every command has `--help`. Error messages say what happened and what to do next. Results go to stdout; warnings and errors go to stderr. Exit codes follow [cli-interface.md §6](cli-interface.md#6-exit-codes). |
| NFR-13 Testability | The 36 supplied notes in `notes/` are the golden fixture set. Gmail access sits behind one interface with a fake implementation for tests. |
| NFR-14 Simplicity | No layers or abstractions beyond those listed in [architecture.md](architecture.md). The only interface is the draft gateway, which exists so it can be faked in tests. |

---

## 6. Constraints & assumptions

### 6.1 Constraints
| ID | Constraint |
|---|---|
| C-01 | Node.js 24 + TypeScript (strict, ESM). No application code is written before these specs are approved. |
| C-02 | Gmail access goes through a **Gmail MCP server** acting for the user's own account. A claude.ai connector cannot be called by a standalone CLI, so the CLI acts as its own MCP client. |
| C-03 | Drafts only (BR-09). Gmail offers no draft-only permission, so the guarantee comes from our code. |
| C-04 | Source notes are read-only (BR-11). |
| C-05 | The store and config live in the user's actiontrack home directory, never in the repo. |

### 6.2 Assumptions
| ID | Assumption |
|---|---|
| A-01 | Single user, single process. Concurrent invocations against one store are unsupported (documented, not locked). |
| A-02 | Attendee lists contain full names (`First Last`). The person roster is the union of all ingested attendee lists and the people config. |
| A-03 | A note's identity is its **file name**. Re-ingesting a file with the same name (from any folder) is treated as a new version of the same meeting. |
| A-04 | Ingestion is additive. Lines removed from a note are marked *no longer present*, never deleted. |
| A-05 | The meeting date is the date the decisions were made, so it is the right anchor for relative due dates (BR-01). |
| A-06 | "Today" is the local system date. |
| A-07 | The configured Gmail MCP server is trusted to create a draft (not send) when its draft tool is called. Choosing a vetted server is the user's responsibility; see [gmail-integration.md §3](gmail-integration.md#3-gmail-mcp-server-requirements). |

---

## 7. Decision log

### 7.1 Approved (Phase 1, 2026-12-01)
| # | Decision |
|---|---|
| Q1 | No separate scenario document exists. The discovery document is the baseline. |
| Q2 | Project lives in `C:\workspace\New folder\actiontrack`. |
| Q3 | Gmail via REST API with code restricted to drafts. **Superseded by the Phase 2 brief, which asks for Gmail MCP** (see P2-1). |
| Q4 | Recipient emails come from a people config file. |
| Q5 | Relative dates are anchored on the meeting date (BR-01). |
| Q6 | A bare weekday means the first such day strictly after the meeting. `next <weekday>` means that weekday in the following calendar week. |
| Q7 | Due keywords are `by`, `due`, `on <explicit date>` and a trailing `today`/`tomorrow`/`EOD`. `from …` and `for …` are not deadlines. |
| Q8 | Duplicates are matched exactly on normalised owner + task; no fuzzy matching. |
| Q9 | Done is sticky (BR-10). |
| Q10 | Ambiguous owners are flagged and excluded from follow-ups (BR-04, BR-14). |

### 7.2 Approved in Phase 2 (2026-12-01)
| # | Decision | Approved resolution |
|---|---|---|
| P2-1 | Gmail transport: MCP (Phase 2 brief) replaces the REST API (Q3). Which MCP server? | CLI acts as an MCP **client** over stdio to a locally configured Gmail MCP server, calling only its draft-creation tool. Server choice and tool mapping are set in `gmail-mcp.json`. |
| P2-2 | Store engine | **SQLite via Node's built-in `node:sqlite`** (no native build; the engine enforces UNIQUE/FK/CHECK). Its "experimental" warning is suppressed in the CLI entry point only. Alternative: a JSON file with the constraints enforced in code. |
| P2-3 | Follow-up when the owner's items **changed** since the last draft | Create a new draft and mark the previous one *superseded* in the store, and tell the user the old draft can be deleted in Gmail (the integration cannot update or delete drafts). |
| P2-4 | Notes whose date is missing or unparseable (`untitled.md`, `sales-pipeline` "sometime last week") | Meeting date is **unknown**, so relative dues in that note are **unknown** (BR-02). The filename date is used only for ordering, never for date resolution. *(This revises discovery Q13, which inferred the date from the filename.)* |
| P2-5 | Remaining discovery defaults (Q11–Q18) | Group owners are unassigned. Co-owners each get the item. `list --all/--owner`. Store in `~/.actiontrack` (`ACTIONTRACK_HOME` overrides). Extract items from any section. Non-recursive scan. If an owner's first name matches no attendee of that meeting (or the note has no attendee list), a first name that is unique in the whole roster resolves, with a warning (O-5). |
| P2-6 | Two `followup` flags | `--dry-run` (preview without Gmail) and `--force` (create a draft despite an unchanged snapshot or an unconfirmed earlier attempt). |
