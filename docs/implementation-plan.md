# actiontrack — Implementation Plan

| | |
|---|---|
| Phase | 5: implementation planning |
| Status | **Approved 2026-12-01**, with the recommended answers to Q1–Q4 (§3). Implementation starts with M1 on your go-ahead |
| Inputs | `specs/` (approved 2026-12-01), `CLAUDE.md`, project skills `spec-review`, `meeting-note-parser`, `test-coverage-review` |
| Environment checked | Node v24.14.1, npm 11.11.0 (meets Node ≥ 24) |

This plan adds no behaviour, flag, dependency or module beyond the specs. Rule and test IDs (FR-, BR-, NFR-, P-, X-, T-, D-, O-, M-, L-, N-, F-, S-, R-, I-, AC-, E) refer to `specs/`.

---

## 0. How every milestone is run

1. **Read the specs** named in the milestone before writing anything.
2. **Tests first.** Write the milestone's unit and integration tests from the acceptance criteria. Expected values come from the specs, never from the program's own output. Where a value has to be worked out (a fixture note, a synthetic note), derive it with the `meeting-note-parser` skill.
3. **Implement** the smallest code that makes those tests pass, inside the module boundaries of architecture §2.
4. **Verify:** `npm run build`, `npm run lint`, `npm test`. All green, and no earlier test skipped or edited to make it pass.
5. **Review:** run `spec-review` on the milestone's files and `test-coverage-review` on its area. Fix findings, or raise them with you if they point at the spec.
6. **Report** files changed, tests run (with results) and any spec conflict found, then wait for your go-ahead before the next milestone.

Cross-cutting rules for every milestone (these carry out the "additional requirements" in the brief):

| Requirement | How the plan enforces it |
|---|---|
| Business logic independent of the CLI | All rules live in pure modules (`ingest/*`, `followup/compose`, `render`) or in `commands/*`. `cli.ts` only parses arguments, calls one command function and maps errors to exit codes. Each command is tested by calling the command function directly, without commander. |
| Gmail behind a dedicated interface | `DraftGateway` (one method, `createDraft`) is the only interface. `commands/followup` receives a gateway factory through `deps`. Every test uses `FakeDraftGateway` or the in-repo stub MCP server. |
| Deterministic, testable date resolution | `dates.ts` is pure: it takes the meeting date as an argument and never reads the clock. "Today" and "now" reach the code only through `deps.today()` / `deps.now()`. An import-boundary test fails if a pure module calls `Date.now()` or `new Date()` with no arguments. |
| Source-file traceability | Every occurrence stores file, line, verbatim `raw_text`, meeting and checkbox state. AC-ING-05 re-reads each source line and compares it byte for byte. |
| Ingest safe to run many times | One transaction per ingest; occurrence identity (X-7) and `dedup_key` are UNIQUE in the database; re-ingest tests (AC-ING-04/16/17/26) and invariant checks (AC-ING-24). |
| Never send emails | The static no-send scan and the import-boundary test are written in M1, so they guard the code from the first commit. Send-like tools are rejected by config and schema validation (M8). |
| Tests before or with code | Step 2 above. Each milestone lists its tests explicitly. |

Shared test conventions (acceptance-criteria §1): a fresh temporary `ACTIONTRACK_HOME` per test, injected today = 2026-12-01, the people config fixture, fixtures read from `notes/` (never written to).

---

## 1. Milestone overview and dependencies

```
M1 Project & CLI skeleton
 └─► M2 Note scanning & parsing ──► M3 Action parsing, dates, owners, dedup key
                                       └─► M4 Store, merge & ingest command  (golden totals)
                                              ├─► M5 list ─┐
                                              └─► M6 done ─┴─► M7 followup (compose, ledger, fake gateway)
                                                                  └─► M8 Gmail MCP gateway
                                                                        └─► M9 End-to-end tests & docs
```

| Milestone | Hard dependencies | Why |
|---|---|---|
| M1 | — | Toolchain, error classes, `deps`, CLI surface and safety guards used by everything else |
| M2 | M1 | Uses the test helpers, `errors.ts` and calendar helpers set up in M1/M2 |
| M3 | M2 | Consumes `NoteMeta` / `RawOccurrence` and the calendar helpers |
| M4 | M2, M3 | The ingest command needs every parsing step plus the store |
| M5 | M4 | Needs stored items; introduces the no-meeting owner lookup (F-1) reused by M7 |
| M6 | M4 | Needs stored items. Independent of M5 (AC-DON-01's "`list` shows 82 rows" check is added once M5 exists) |
| M7 | M4, M5, M6 | Reuses F-1 and the `list` sort order; AC-FUP-06/11 use `done` |
| M8 | M7 | Implements the `DraftGateway` interface and the factory defined in M7 |
| M9 | M1–M8 | Spawns the built CLI for every command |

M5 and M6 could be built in either order (or in parallel); M8's stub MCP server could be started in parallel with M7 once the `DraftGateway` type is fixed. The plan keeps the sequence you gave.

---

## M1 — Project initialisation and CLI setup

**Objective.** A buildable, lintable, testable TypeScript project whose CLI exposes the full command surface (arguments, options, help, usage errors, exit codes), with commands that are not built yet failing cleanly. Safety and architecture guards are in place from the start.

**Requirements covered.** C-01, NFR-12 (help, streams, exit codes), NFR-04 (error handling shape), NFR-14 / architecture §2 (boundaries), cli-interface §1, §2, §5, §6; groundwork for BR-09 / S-5 / S-6 (static scan), AC-NFR-05, AC-NFR-07, AC-NFR-08, AC-SAFE-01, AC-SAFE-09, AC-DON-06 (id format), AC-LST-13.

**Files / modules.**
| Create / modify | Content |
|---|---|
| `package.json` (modify) | dependencies and dev dependencies from architecture §3 at pinned exact versions; `files`, `bin`, `engines` unchanged |
| `tsconfig.json` | `strict`, `module`/`moduleResolution: NodeNext`, `target: ES2023`, `outDir: dist`, `rootDir: src` |
| `vitest.config.ts`, `.oxlintrc.json` | test roots `tests/**`; lint config |
| `src/bin.ts` | shebang; `process.on('warning')` filter that drops only the SQLite `ExperimentalWarning`; `process.exitCode = await run(process.argv, realDeps())` |
| `src/cli.ts` | `run(argv, deps)`: commander program with exact help text (cli-interface §3, §4), `exitOverride` so usage errors become `E_USAGE` (exit 1) instead of `process.exit`; output written via `deps.stdout` / `deps.stderr`; error → exit mapping; stack only when `ACTIONTRACK_DEBUG=1`; `done <id>` format check (N-1, `E_ID_INVALID`) |
| `src/errors.ts` | `AppError {code, exit, message, hint}`, `UserError` (1), `ExternalError` (2); codes from cli-interface §5 |
| `src/deps.ts` | the `Deps` type: `home`, `today()`, `now()`, `stdout`, `stderr`, `createDraftGateway` factory; `realDeps()` (today = local calendar date, A-06) |
| `src/commands/{ingest,list,done,followup}.ts` | placeholders that throw `E_INTERNAL` ("not implemented yet"), replaced in M4–M7 |
| `tests/helpers/` | `tempHome()`, fixed clock, `runCli(argv, overrides)` capturing stdout/stderr/exit code |
| `tests/safety/static-scan.test.ts` | AC-SAFE-01, AC-SAFE-09 |
| `tests/safety/boundaries.test.ts` | AC-NFR-07 (import rules from architecture §2; no SQL outside `db/`; no clock reads in pure modules) |

**Dependencies.** None. Needs `npm install` (network access to the npm registry).

**Implementation steps.**
1. Install and pin dependencies; add `tsconfig`, Vitest and oxlint config.
2. Smoke test that `node:sqlite` loads under Vitest and under the built `dist/bin.js` (see risk R-3).
3. Write `errors.ts`, `deps.ts`, test helpers.
4. Write `cli.ts` with every command, argument and option, help text copied from cli-interface §3/§4, and the error→exit mapping.
5. Write `bin.ts` with the warning filter.
6. Add the static no-send scan and import-boundary tests.

**Unit tests.** Error mapping: `UserError` → exit 1 with `actiontrack: <message>` + `  hint: …`; `ExternalError` → 2; unknown exception → `E_INTERNAL` one line without stack (AC-NFR-05), with stack only under `ACTIONTRACK_DEBUG=1`. `done` id validation: `3`, `#3` accepted; `abc`, `0`, `-1`, `1.5`, missing → exit 1 (AC-DON-06, store untouched because none is opened).

**Integration tests.** `runCli(['--help'])` and each `<command> --help` exit 0 with the spec text (AC-NFR-02, see open question Q1); `list --bogus` → usage error, exit 1 (AC-LST-13); unknown command → exit 1. Static scan (AC-SAFE-01) and dependency check (AC-SAFE-09) pass. Boundary test passes on the skeleton.

**Acceptance criteria.** `npm run build`, `npm run lint`, `npm test` all pass. `node dist/bin.js --help` prints the top-level help. No runtime dependency outside architecture §3.

**Potential risks.** R-3 (`node:sqlite` under Vitest), R-9 (commander help formatting vs the spec example), R-11 (commander calling `process.exit`).

---

## M2 — Meeting-note parsing and validation

**Objective.** Turn a folder into classified file candidates and turn each readable note into meeting metadata plus raw action occurrences, with warnings, using pure code wherever possible.

**Requirements covered.** FR-ING-01, -02, -03, -04, -05, -11, -12; BR-06, BR-11; P-1 … P-11 (P-12 is in M4); X-1 … X-7; E18–E21, E23, E24, E26–E29, E45; AC-ING-07, -08, -09 (occurrence part), -10, -11, -12, -13, -14, -15, AC-DATE-28.

**Files / modules.**
| Create | Content |
|---|---|
| `src/ingest/scan.ts` | P-1 … P-4: folder checks (`E_FOLDER`), top-level only, hidden skipped, `IGNORED_*`, byte classification in spec order (empty → binary → strict UTF-8 → unreadable). The only `fs` code in ingest |
| `src/ingest/dates.ts` (part 1) | UTC calendar helpers (`parseIso`, `isRealDate`, `addDays`, `weekday`, `endOfMonth`); meeting-date parser P-9 (five formats, weekday check `W_DATE_WEEKDAY`); filename date P-10 |
| `src/ingest/parseNote.ts` | BOM removal; CR/CRLF → LF; front matter (YAML 1.2 core, case-insensitive keys, `W_FRONTMATTER`); body header lines (P-7); title fallback (P-8); attendees (P-11); remark AST walk producing `RawOccurrence {line, rawText, ordinal, kind, checked, text | cells}`; X-5 exclusions; X-6 line and verbatim raw text; X-7 ordinal |
| `src/ingest/types.ts` | `FileCandidate`, `NoteMeta`, `RawOccurrence`, `Warning` value types |
| `tests/unit/parseNote.test.ts`, `tests/unit/meetingDate.test.ts`, `tests/integration/scan.test.ts` | |

**Dependencies.** M1.

**Implementation steps.**
1. For each fixture note named in the tests, derive expected metadata and occurrences with `meeting-note-parser` and record them as test data.
2. `scan.ts` with classification; synthetic bad files created in a temp folder (never in `notes/`).
3. Calendar helpers and the P-9 parser.
4. Front matter and header extraction.
5. AST walk: task-list items (any bullet, any depth, nested items independent), `ACTION:` lines inside paragraphs (line = paragraph start + offset), qualifying tables (one occurrence per body row), exclusions.

**Unit tests.** Meeting-date formats and failures (AC-DATE-28, plus weekday contradiction and impossible dates). Front matter: valid, case-insensitive keys, dates kept as strings, invalid YAML → `W_FRONTMATTER` and body still parsed (AC-ING-15). Attendee splitting on `,` and `;`. X-1 (`-` `*` `+`, `[x]`/`[X]`, nesting), X-2 (inline formatting stripped), X-3, X-4 (header synonyms, non-qualifying tables ignored), X-5 (blockquote, fenced and indented code, HTML comment), X-6 (line numbers after BOM and CRLF), X-7 (identical lines get ordinals 1, 2).

**Integration tests.** Scan of `notes/`: 36 found, 33 ingestable, 2 skipped with the right reasons, 1 ignored (from AC-ING-01). Parse of every fixture: Q4 offsite gives 9 occurrences at lines 9, 10, 11, 12, 16, 17, 18, 22, 24 (AC-ING-08); finance sync gives 4, line 9 checked (AC-ING-09); nothing from the incident-review blockquote or the security-review fence/comment (AC-ING-07); untitled.md has missing date and attendees (E21). Temp folders: missing folder / a file instead of a folder → `E_FOLDER` (AC-ING-10/11); no `.md` files (AC-ING-12); subdirectory ignored, not read (AC-ING-13); `C3 28` bytes → `SKIP_ENCODING` (AC-ING-14); path with spaces and parentheses. SHA-256 of all 36 fixtures unchanged after scanning (AC-ING-06, first half).

**Acceptance criteria.** All 33 ingestable fixtures parse without throwing; the occurrence count across them is 119 (117 checkbox, 1 table, 1 action line; 13 checked). Pure modules pass the boundary test.

**Potential risks.** R-4 (remark positions for `ACTION:` lines and table rows), R-5 (CR-only line endings and line numbering), R-12 (strict UTF-8 detection).

---

## M3 — Action-item extraction and normalisation

**Objective.** Split each raw occurrence into owner expression, task and due phrase; resolve the due date against the meeting date and the owner against the roster; compute the de-duplication key. All pure.

**Requirements covered.** FR-ING-06; BR-01, BR-02, BR-03, BR-04, BR-05 (key part); NFR-01; T-1 … T-7; D-1 … D-14; O-1 … O-8; data-model §6; E06–E17, E30–E34, E49; AC-DATE-01 … 27, AC-OWN-01 … 14.

**Files / modules.**
| Create / extend | Content |
|---|---|
| `src/ingest/parseAction.ts` | T-1 … T-7 (handle owner, "to" owner grammar incl. `&`/`and`/`,`/`/` and `(with …)`, group words, no owner, due-phrase extraction steps (a)–(f), separator trimming, empty task → `W_EMPTY_TASK`) |
| `src/ingest/dates.ts` (part 2) | Due grammar D-1 … D-13, anchor rule D-14, `W_DUE_UNKNOWN` (two message variants), `W_DUE_WEEKDAY`, `W_DUE_YEAR_ROLLED`. Signature `resolveDue(phrase, meetingDate | null)`; no clock |
| `src/ingest/owners.ts` | `Roster` value type (people + aliases + per-meeting attendees); O-1 … O-8 with candidates sorted alphabetically; warnings `W_OWNER_*` |
| `src/ingest/dedupKey.ts` | `normalizeTask` (NFKC, lowercase, apostrophes, `[a-z0-9%]`, articles) and `dedupKey` (owner part sorted, `p:` / `r:` / `u:`) |
| `tests/unit/{parseAction,dates,owners,dedupKey}.test.ts` | |

**Dependencies.** M2 (types, calendar helpers).

**Implementation steps.**
1. Encode every worked example in functional-spec §1.5, every AC-DATE and AC-OWN row and every dedup example in data-model §6 as table-driven tests.
2. Implement `parseAction`, then the due resolver, then owner resolution, then the key.
3. Run `meeting-note-parser` on a sample of fixture lines (E01, E02, E11–E17, E30–E32) and compare with the unit results.

**Unit tests.** AC-DATE-01 … 26 (each with meeting date and expected result and warning); AC-DATE-27: the resolver is called with the system clock faked to two different dates (Vitest fake timers) and returns identical results. T-6 ordering cases: rightmost parseable `by` (AC-DATE-18), `on` + non-date (AC-DATE-20), `from` / `for` never due (AC-DATE-21), `before …` (AC-DATE-22), unparseable `by next sprint` (AC-DATE-26). T-7 `Sam to by Friday`. AC-OWN-01 … 14 including alias `PN`, `Need to fix the build` → unknown owner "Need", candidate ordering. Dedup examples from data-model §6, including "share first" vs "share updated" wireframes staying separate and ambiguous `r:priya` keys.

**Integration tests.** None needed at this layer (pure); fixture-level checks happen in M4.

**Acceptance criteria.** Every AC-DATE and AC-OWN row passes; every dedup example produces the documented key; no module in M3 imports `fs`, `node:sqlite` or the MCP SDK or reads the clock.

**Potential risks.** R-6 (owner grammar vs prose such as `Need to …`), R-7 (week arithmetic around month/year boundaries; mitigated by UTC-only helpers and synthetic boundary tests).

---

## M4 — Database persistence and de-duplication (ingest command)

**Objective.** Create the SQLite store (schema v1), merge occurrences into de-duplicated items in one transaction, and ship the full `ingest` command with its report. This is where the golden totals must match.

**Requirements covered.** FR-ING-07 … -10 (and end-to-end FR-ING-01 … -12); BR-05, BR-06, BR-10, BR-12, BR-15; NFR-01 … NFR-05, NFR-10; P-5, P-12; M-1 … M-8; data-model §2–§7 and invariants I-1 … I-5; config `people.json` (data-model §2.1); E01–E05, E22, E25, E35, E46, E47; AC-ING-01 … 06, 16 … 26.

**Files / modules.**
| Create / replace | Content |
|---|---|
| `src/db/schema.ts` | DDL v1 exactly as data-model §7 (all tables, including `followup_drafts`), `meta.schema_version = 1`, `open(home)`: creates home with user-only permissions, `PRAGMA foreign_keys = ON`, rejects unknown schema versions and non-SQLite files (`E_STORE`, file never overwritten) |
| `src/db/repo.ts` | all SQL: `roster()`, `applyIngest(plan, now)` inside `BEGIN IMMEDIATE … COMMIT/ROLLBACK`, meeting upsert (P-12), people upsert (`from_attendees` / `from_config`), occurrence identity lookup (M-2), item create / attach (M-3), status and reopen guard (M-4, M-5), due recalculation (M-6) |
| `src/config.ts` | home resolution (`ACTIONTRACK_HOME` ?? `~/.actiontrack`); `loadPeople()` with zod (unique names and aliases, valid email; missing file allowed; invalid → `E_CONFIG` naming the entry) |
| `src/commands/ingest.ts` | scan → parse all → sort (P-5) → roster → resolve → `repo.applyIngest` → `IngestReport` with counts per M-7 |
| `src/render.ts` (ingest part) | report (cli-interface §3.1), warning table formatting and ordering (functional-spec §1.9) |
| `tests/expected/items.json` | all 96 golden items (id, owners, task, due fields, status, done source/date, occurrences `file:line`) |
| `tests/expected/ingest-first.{stdout,stderr}.txt`, `ingest-second.stdout.txt` | verbatim from cli-interface §3.1 (folder path line templated) |
| `tests/fixtures/people.fixture.json` | 9 attendees with `<first>.<last>@example.com`, aliases `Priya N.` / `Priya S.` (named to avoid the repo's `people.json` ignore rule) |
| `tests/integration/ingest.test.ts`, `tests/integration/invariants.ts`, `tests/unit/render-ingest.test.ts`, `tests/unit/config-people.test.ts` | |

**Dependencies.** M2, M3. `tests/expected/items.json` must be complete before `repo.ts` is written.

**Implementation steps.**
1. Build `tests/expected/items.json` independently of the code: derive all 96 items with `meeting-note-parser`, check them against acceptance-criteria §2.2 and the §2.1 totals, and show you any place where the derivation and the spec disagree before going further (risk R-1).
2. Schema and `open()`, with tests for a fresh home, an existing v1 store, an unknown version and a corrupt file.
3. `config.ts` people loader.
4. `repo.applyIngest`, then `commands/ingest.ts`, then the report renderer.
5. Invariant checker helper (I-1 … I-5) used by several tests.

**Unit tests.** Report and warning rendering from fixed `IngestReport` values (column padding, ordering, "No changes.", omitted summary line). People config validation: duplicate name, alias clashing with a name, bad email, missing file allowed. M-7 counting on small synthetic plans.

**Integration tests.**
- AC-ING-01 totals; AC-ING-02 every item equals `items.json`; AC-ING-03 the 17 stderr lines in order; AC-NFR-10 stdout/stderr split.
- AC-ING-04 second run: `0 new, 0 updated, 96 unchanged`, "No changes.", every table's row count unchanged, IDs identical.
- AC-ING-05 traceability: for every occurrence, line `line` of `source_path` (CR removed) equals `raw_text`.
- AC-ING-06 fixture hashes unchanged after ingest.
- AC-ING-16 edit a copy and re-ingest (#97, `present = 0` on #6's occurrence, no ID changes).
- AC-ING-17 / -26 / -22 ingest `notes/`, then a byte-identical copy in a temp folder named `notes (copy)`: 0 new items, every `source_path` points at the copy (see risk R-10 about the Downloads path in the spec).
- AC-ING-18 reopen guard, AC-ING-19 unknown owner creates no Person, AC-ING-25 empty task.
- AC-ING-20 failure injection: create the schema with an empty ingest, add a test-only SQLite trigger to the temporary database that raises on the 50th occurrence insert, ingest `notes/` → `E_STORE`, exit 2, every row count unchanged. No test hook in production code.
- AC-ING-21 two fresh homes give identical table contents apart from timestamps.
- AC-ING-23 corrupt `actiontrack.db` → `E_STORE`, exit 2, file bytes unchanged.
- AC-ING-24 invariants after AC-ING-01 and after AC-ING-16.
- Invalid `people.json` → `E_CONFIG`, exit 1, store unchanged.

**Acceptance criteria.** All AC-ING scenarios pass; stdout and stderr match cli-interface §3.1 exactly; the store lives only in the temp home.

**Potential risks.** R-1 (golden totals and IDs), R-2 (`node:sqlite` transaction API), R-8 (performance of per-occurrence SQL; prepared statements reused).

---

## M5 — List command and filtering

**Objective.** Show stored items with derived overdue status, owner cells, sorting, filters and footer, without writing to the store.

**Requirements covered.** FR-LST-01 … -06; BR-03, BR-04, BR-08, BR-14, BR-15; L-1 … L-9; F-1 (shared owner lookup); AC-LST-01 … 12.

**Files / modules.**
| Create / extend | Content |
|---|---|
| `src/ingest/owners.ts` (extend) | `resolvePersonByName(name, roster)`: F-1 without meeting context (full name / alias → `First L.` → unique first name), returning one person, ambiguous candidates or unknown |
| `src/db/repo.ts` (extend) | `queryItems({includeDone, ownerPersonId})` with owners and the latest source occurrence; read-only connection or no writes |
| `src/commands/list.ts` | owner lookup (`E_OWNER_AMBIGUOUS` / `E_OWNER_UNKNOWN`), overdue derivation `isOverdue(item, today)` (BR-08), sort L-3, footer counts L-7, empty store vs no match (L-8) |
| `src/render.ts` (list part) | table with widths over all rows, two-space separators, no truncation; owner cell formats L-5; due cell formats L-4 |
| `tests/unit/render-list.test.ts`, `tests/unit/overdue.test.ts`, `tests/integration/list.test.ts` | |

**Dependencies.** M4.

**Implementation steps.** Overdue helper and its tests; F-1 lookup and tests; repo query; command; renderer.

**Unit tests.** BR-08 truth table (open/done × none/unknown/resolved × before/equal/after today). Owner cells for resolved, co-owned, ambiguous, unknown, unassigned with and without label. Due cells. F-1: full name, alias, `First L.`, unique first name, ambiguous, unknown.

**Integration tests.** AC-LST-01 (83 rows, order starts `3, 5, 8, 11, 9, 13, 15, 16…`, unknown block `10, 32, 67, 96`, then no-due items from `6`), AC-LST-02 footer, AC-LST-03 latest source, AC-LST-04 owner and due cells, AC-LST-05 `--all` (96 rows, `· 13 done`), AC-LST-06 / -07 `--owner`, AC-LST-08 / -09 errors, AC-LST-10 today = 2026-09-21, AC-LST-11 empty store, AC-LST-12 database file hash unchanged after `list`. Also the two excerpts in cli-interface §3.2 (rows shown) match.

**Acceptance criteria.** All AC-LST pass; `list` performs no write (L-9).

**Potential risks.** R-13 (opening the store from `list` must not create an empty database on a fresh home; `list` on a missing store prints the empty-store hint).

---

## M6 — Done command

**Objective.** Mark an item done from the CLI, stickily, with clear no-op and error messages.

**Requirements covered.** FR-DON-01 … -04; BR-10, BR-11; N-1 … N-6; E36; AC-DON-01 … 09.

**Files / modules.** `src/db/repo.ts` (extend: `getItem`, `markDone(id, now)` in one transaction, plus the checked occurrence and its meeting for the N-4 message); `src/commands/done.ts`; `src/render.ts` (done messages); `tests/integration/done.test.ts`.

**Dependencies.** M4 (M5 only for the "`list` shows 82 rows" assertion in AC-DON-01).

**Implementation steps.** Repo functions; command (`E_ID_NOT_FOUND`, already-done branches for `cli` and `note`); messages.

**Unit tests.** Message rendering for N-3 and both N-4 variants.

**Integration tests.** AC-DON-01 / -02 (`3` and `#3`), AC-DON-03 (twice), AC-DON-04 (done in a note), AC-DON-05 (`999`, DB unchanged), AC-DON-06 (already covered in M1; repeated end to end), AC-DON-07 (`done 3`, re-ingest: still done, `0 new`, no `W_REOPEN_IGNORED`), AC-DON-08 (ambiguous item), AC-DON-09 (fixture hashes unchanged).

**Acceptance criteria.** All AC-DON pass; `done_at` comes from `deps.now()`.

**Potential risks.** Low. The `done_at` format differs by source (date for `note`, ISO timestamp for `cli`); the N-4 message must take the date part.

---

## M7 — Follow-up email generation

**Objective.** Complete `followup` except the real Gmail transport: owner resolution, item selection, recipient lookup, plain-text composition, snapshot hash, dry run, the draft ledger state machine and all user messages, driven by `FakeDraftGateway`.

**Requirements covered.** FR-FUP-01 … -09 (with the fake); BR-07, BR-08, BR-13, BR-14; NFR-02, NFR-06, NFR-08; F-1 … F-9; gmail-integration §5, §6, §7, §8 (ledger columns); data-model §7 draft state machine and I-5; P2-3, P2-6; E37–E44, E50; AC-FUP-01 … 18, 20 … 22; AC-SAFE-08; AC-NFR-01.

**Files / modules.**
| Create / extend | Content |
|---|---|
| `src/followup/gateway.ts` | `DraftGateway` interface `createDraft({to, subject, body}) → {draftId}` and the failure contract: errors carry `E_GMAIL_*` codes and `outcome: 'definite' | 'indeterminate'`. No runtime export yet (M8 adds `McpDraftGateway`) |
| `src/followup/compose.ts` | pure: item selection rules applied to query results, sorting as `list`, subject, body (greeting, due line variants incl. `(overdue)` / `(due today)`, `From:` lines from present occurrences oldest first, `Shared with:`), snapshot hash (canonical JSON, date-independent) |
| `src/config.ts` (extend) | `emailFor(person)` from `people.json` (R-3, R-4); `E_EMAIL_MISSING` naming the file path |
| `src/db/repo.ts` (extend) | `openItemsOwnedBy(personId)`, ledger: `findPending`, `findCreated`, `insertPending` (committed before the call), `confirmDraft` (one tx: previous created → superseded, pending → created), `deletePending` (the only DELETE), `abandonPending` |
| `src/commands/followup.ts` | flow of gmail-integration §7: resolve → select → none? → email → compose → dry run? → pending check → identical-snapshot check → gateway factory (config errors before any ledger write) → insert pending → `createDraft` → confirm, or delete/keep pending by outcome |
| `src/render.ts` (followup part) | dry-run preview, success message (always "NOT been sent"), superseded notice, identical-draft notice, nothing-to-follow-up |
| `tests/helpers/fakeDraftGateway.ts` | modes `ok`, `definite-error`, `timeout`; records calls |
| `tests/unit/compose.test.ts`, `tests/integration/followup.test.ts`, `tests/safety/ledger.test.ts`, `tests/integration/offline.test.ts` | |

**Dependencies.** M4, M5 (F-1, sort), M6 (`done` in AC-FUP-06 / -11).

**Implementation steps.** Compose with snapshot tests from the Priya Nair example; email lookup; ledger repo functions; command; messages.

**Unit tests.** Compose output equals gmail-integration §6 exactly for Priya Nair on 2026-12-01; due-line variants; "date unknown" meetings in `From:` lines; co-owned `Shared with:` (including an ambiguous co-owner); snapshot hash identical across two "today" values and different when a source, co-owner or due changes. No discussion text in any composed body.

**Integration tests.** AC-FUP-01 … 18 and 20 … 22 with the fake gateway: call counts, recipients, item order (AC-FUP-03 Sam's 13 items), ledger rows and states after each step, exit codes, messages. AC-SAFE-08 every success output contains `NOT been sent`. AC-FUP-08 / AC-NFR-01: `ingest`, `list`, `done` and `followup --dry-run` succeed with a gateway factory that throws if called, and without `gmail-mcp.json`. Ledger state-machine tests: no `created` row without a confirmed ID; at most one pending and one created row per person (database indexes).

**Acceptance criteria.** All listed AC-FUP pass with the fake; the gateway is reached only through the injected factory; `followup` without `--dry-run` from the real CLI fails cleanly with `E_GMAIL_CONFIG` until M8 wires the real gateway.

**Potential risks.** R-14 (exact body text and blank lines; snapshot-tested), R-15 (hash canonicalisation stability: sorted keys, sorted IDs).

---

## M8 — Gmail MCP integration

**Objective.** Implement `McpDraftGateway`: start the configured Gmail MCP server over stdio, list tools, validate the draft tool, make exactly one `tools/call`, extract the draft ID, classify failures, and always shut the server down. Validate `gmail-mcp.json`. Prove the draft-only guarantees against an in-repo stub server.

**Requirements covered.** FR-FUP-06, -09; BR-09; C-02, C-03; NFR-07, NFR-09; S-1 … S-9; G-1 … G-6 (as checks we can make); gmail-integration §4, §7, §8; AC-SAFE-02 … 07, AC-FUP-19, AC-NFR-06.

**Files / modules.**
| Create / extend | Content |
|---|---|
| `src/config.ts` (extend) | `loadGmailConfig()` with zod: required fields, `argumentMap` complete, S-2 tool name rule, S-4 static-argument rule, default timeouts 15 s / 30 s; missing or invalid → `E_GMAIL_CONFIG` with a pointer to the setup notes; `env` values never included in messages |
| `src/followup/gateway.ts` (extend) | `McpDraftGateway` (only runtime export, only public method `createDraft`): SDK `Client` with **no** capabilities, `StdioClientTransport` with stderr piped and kept for debug only, connect + `tools/list` under `connectMs`, S-3 schema check, argument building (array-typed `to` → one-element array, static arguments), call under `callMs`, draft ID from `structuredPath` or `textPattern` or `(not reported)`, failure classification per §8 (start/connect/list failures and `isError` / JSON-RPC errors → definite; timeout or transport closed after the call was sent → indeterminate), secret redaction, `finally` close + kill |
| `src/deps.ts` (modify) | `realDeps().createDraftGateway` = load Gmail config → `new McpDraftGateway(config)` |
| `tests/helpers/stub-mcp-server.mjs` | plain-JS stdio MCP server built on the SDK's server API. Variants by environment variable: `draft_email` ok; tool named `send_email`; schema with `send: boolean`; `isError` result; never responds; crash after receiving the call. Writes every received request and notification to a log file |
| `tests/integration/gateway.test.ts`, `tests/safety/gmail-config.test.ts`, `tests/safety/mcp-protocol.test.ts` | |

**Dependencies.** M7. The real Gmail MCP server is **not** needed (and never used) for automated tests.

**Implementation steps.** Config validation and tests; stub server; gateway connect/list/validate; call and ID extraction; failure classification; secrets and stderr handling; wire `realDeps`.

**Unit tests.** Config: missing file, invalid JSON, missing `argumentMap` keys, S-2 names (`send_email`, `draft_and_send`, `forward_draft`, a name without `draft`), S-4 static arguments, defaults applied. Draft-ID extraction: structured path, text pattern, neither.

**Integration tests (stub server).** AC-SAFE-02 / -03: rejected before launch, stub log empty, exit 1. AC-SAFE-04: schema with `send` → `E_GMAIL_CONFIG` after `tools/list`, no `tools/call`, pending row deleted. AC-SAFE-05: static `send: true` rejected. AC-SAFE-06: requests exactly `initialize`, `tools/list`, one `tools/call(draft_email)`; only notification `notifications/initialized`; no client capabilities declared. AC-SAFE-07: runtime exports of `gateway.ts` are only `McpDraftGateway`, whose prototype has only `createDraft` as a public method. AC-FUP-19: bad `command` → `E_GMAIL_UNAVAILABLE`, exit 2, no ledger row. `isError` → `E_GMAIL_TOOL`, pending deleted. Never-responding stub with a short `callMs` → `E_GMAIL_TIMEOUT`, pending kept. AC-NFR-06: a secret in `env` never appears in stdout/stderr on any error path; server stderr appears only with `ACTIONTRACK_DEBUG=1`. The stub process is gone after every test (no leaked child processes).

**Acceptance criteria.** All AC-SAFE pass; the full `followup` flow from M7 passes again with `McpDraftGateway` + stub in place of the fake for the ok, definite and indeterminate paths.

**Potential risks.** R-16 (SDK error types for timeout vs transport close), R-17 (spawning `npx` on Windows), R-18 (residual risk of a server that sends when asked to draft; documented, A-07).

---

## M9 — End-to-end testing and documentation

**Objective.** Prove the built CLI works as a whole on the fixture set, close every remaining acceptance criterion, check traceability, and document installation, configuration and the Gmail safety model.

**Requirements covered.** NFR-10, NFR-11, NFR-12, NFR-13, C-04, C-05; AC-NFR-02, -03, -04, -08, -09, -10; any AC still open after M1–M8 (checked with `test-coverage-review all`).

**Files / modules.**
| Create / modify | Content |
|---|---|
| `tests/e2e/cli.test.ts` | spawns `node dist/bin.js` (after `npm run build`) with a temp `ACTIONTRACK_HOME`: ingest twice, list, `list --all`, `list --owner`, done, exit codes 0/1/2, `followup --dry-run`, `followup` against the stub server configured in `gmail-mcp.json` |
| `tests/e2e/perf.test.ts` | AC-NFR-03: 500 synthetic notes generated in a temp folder; thresholds reported as warnings, not failures |
| `tests/e2e/repo-clean.test.ts` | AC-NFR-09: nothing created or changed inside the repo or `notes/` |
| `README.md` | install (`npm install`, `npm run build`, `npm link`), commands, `ACTIONTRACK_HOME`, `people.json` format, Gmail MCP setup notes (server requirements G-1 … G-6, `gmail-mcp.json`, the residual risk, the manual smoke test from gmail-integration §9), troubleshooting by error code |
| `CLAUDE.md` (modify) | status line only (implementation complete); command table unchanged |
| CI workflow | only if you approve open question Q2 |

**Dependencies.** M1–M8.

**Implementation steps.** Build; e2e tests; perf and repo-cleanliness tests; run `test-coverage-review all` and `spec-review` over the whole tree and close gaps; write the README; run the manual Gmail smoke test with you (optional, needs your chosen server; see Q3).

**Unit tests.** None new.

**Integration / e2e tests.** As listed above, plus: no `ExperimentalWarning` text on stderr of any spawned command, while other warnings still pass through; top-level and per-command `--help` (AC-NFR-02).

**Acceptance criteria.** Every AC-* in acceptance-criteria §2–§7 has at least one passing test whose assertions would fail if the behaviour broke (the §9 matrix is fully covered; A-01, A-05, A-07 stay documented premises). `build`, `lint`, `test` clean. README reviewed by you.

**Potential risks.** R-9 (help text), R-17 (Windows spawning), R-19 (cross-platform coverage without CI).

---

## 2. Risks

| ID | Risk | Impact | Mitigation |
|---|---|---|---|
| R-1 | The golden totals and item IDs in the specs (96 items, 119 occurrences, 17 warnings, IDs such as #59, #96) were derived by hand. A small error in a spec table or in the code makes many tests fail at once, and IDs shift for every later item. | High: blocks M4 and all later milestones | Build `items.json` independently before coding M4; compare derivation and spec; any spec disagreement is raised with you, never "fixed" in tests or code silently. |
| R-2 | `node:sqlite` is newer and its API differs from better-sqlite3 (no `transaction()` helper; manual `BEGIN`/`COMMIT`; experimental-status warning). | Medium | Small transaction wrapper in `repo.ts`; AC-ING-20 failure-injection test; warning filter tested in M9. |
| R-3 | Vitest/Vite may fail to resolve `node:sqlite` (it exists only with the `node:` prefix). | Medium: tests for M4+ could not run | Smoke test in M1; if it fails, mark it external in the Vitest config (no new dependency). |
| R-4 | remark positions for `ACTION:` lines inside a multi-line paragraph and for table rows need care; X-6 requires the exact source line. | Medium | AC-ING-05 compares every occurrence with the source line; unit tests on line offsets. |
| R-5 | The CRLF fixture and possible lone CR line endings could shift line numbers. | Low | Normalise CRLF and CR to LF before parsing (one line per terminator); AC-ING-09. |
| R-6 | The T-3 owner grammar will treat some sentence-start words as unknown owners (`Need to …`). This is intended (AC-OWN-13) but could surprise on new notes. | Low | Behaviour is specified; surfaced as `W_OWNER_UNKNOWN`. |
| R-7 | Week and month arithmetic at boundaries (year roll, `next <weekday>` on Sunday, end of February). | Medium | UTC-only helpers; synthetic boundary cases added to the date tests. |
| R-8 | NFR-11 (500 notes < 2 s) with per-row SQL. | Low | Prepared statements, one transaction; AC-NFR-03 is a warning threshold. |
| R-9 | Commander's generated help may not match cli-interface §4 character for character (the spec example has uneven alignment on the `followup` line). | Low | See Q1. |
| R-10 | AC-ING-17 names an external path (`Downloads\notes (1)\notes`) that a test cannot rely on. | Low | Automated test uses a byte-identical copy in a temp folder with a different name; the Downloads path is a manual check only. |
| R-11 | Commander calls `process.exit` on usage errors by default, which would bypass `run()`'s exit-code mapping. | Low | `exitOverride()` and output redirection in M1. |
| R-12 | Strict UTF-8 detection must reject invalid bytes rather than replace them. | Low | `TextDecoder('utf-8', {fatal: true})`; AC-ING-14. |
| R-13 | `list` / `done` on a fresh home must not create files when there is nothing to read. | Low | Open read-only or check for the file first; covered by AC-LST-11 and AC-NFR-09. |
| R-14 | Composed email must match the spec example exactly (blank lines, indentation). | Low | Snapshot test against gmail-integration §6. |
| R-15 | Snapshot hash must be canonical (key order, item order) or re-runs create duplicate drafts. | Medium | Explicit canonical serialiser; AC-FUP-05 / -07 tests. |
| R-16 | Telling "definite" from "indeterminate" MCP failures depends on SDK error types (request timeout vs connection closed after send). | Medium: wrong class could delete a pending row for a draft that exists | Classify on our own state (was the call sent?) rather than on error messages; stub variants for each case. |
| R-17 | On Windows, spawning `npx` without a shell fails with `ENOENT` unless the command is `npx.cmd` or the SDK uses cross-spawn. You are on Windows. | Medium: real use only | Check the SDK version's behaviour in M8; document a Windows-safe `command` in the README; e2e stub uses `node` directly. |
| R-18 | A buggy or malicious Gmail MCP server could send when asked to draft. | High impact, outside our control | S-2/S-3 checks reject send-capable tools; residual risk documented (A-07); manual smoke test checks Sent is empty. |
| R-19 | AC-NFR-04 asks for Windows, macOS and Linux runs; there is no CI or git remote yet. | Low | See Q2. |
| R-20 | The repo `.gitignore` ignores every `people.json`, so a test fixture with that name would be silently left out of version control. | Low | Fixture is named `people.fixture.json` and copied into the temp home as `people.json`. |

---

## 3. Decisions (approved 2026-12-01: every recommendation below was accepted)

| # | Question | Approved resolution |
|---|---|---|
| Q1 | AC-NFR-02 says `--help` output "matches cli-interface §3/§4". Commander pads every command to the longest name, so its real output will likely differ from the §4 example in whitespace on some lines. Should the test compare exactly (and I hand-format help), or may I update the §4 example to the real commander output once it is built? | Update the spec example after you see the actual output (a documentation-only spec change, shown to you for approval). Hand-formatting help adds code for no user benefit. |
| Q2 | AC-NFR-04 needs runs on Windows, macOS and Linux. Should M9 add a GitHub Actions matrix workflow (it runs once a remote exists), or is a Windows-only local run plus documentation enough for now? | Add the workflow file in M9; it costs nothing until a remote exists. |
| Q3 | The manual smoke test (gmail-integration §9) needs a real Gmail MCP server that you choose and authorise. Do you want it run as part of M9, or left as a documented step for later? | Leave it documented; run it with you once you have chosen a server. No automated test will ever touch real Gmail. |
| Q4 | Commits: the repository has no commits yet. Should I commit at the end of each milestone (after your go-ahead), or leave committing to you? | Commit per milestone after your go-ahead, so each milestone is a reviewable unit. |
