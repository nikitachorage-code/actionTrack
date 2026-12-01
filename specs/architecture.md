# actiontrack — Architecture

| | |
|---|---|
| Version | 1.0 (Phase 2, approved 2026-12-01) |
| Implements | NFR-01 … NFR-14, C-01 … C-05 |
| Principles | Pure parsing core · one repository for all SQL · one gateway for Gmail · no other abstractions (NFR-14) |

---

## 1. Overview

```
            ┌──────────────────────────── bin.ts ────────────────────────────┐
            │ process entry: filter node:sqlite ExperimentalWarning, call run │
            └───────────────────────────────┬────────────────────────────────┘
                                            ▼
┌──────────────────────────────────── cli.ts ─────────────────────────────────────┐
│ commander wiring · argument validation · render output · map errors → exit code  │
└───────┬───────────────────┬───────────────────┬───────────────────┬─────────────┘
        ▼                   ▼                   ▼                   ▼
  commands/ingest     commands/list       commands/done      commands/followup
        │                   │                   │                   │
        ▼                   │                   │                   ▼
  ingest/* (PURE)           │                   │            followup/compose (PURE)
  scan·parseNote·parseAction│                   │                   │
  dates·owners·dedupKey     │                   │                   ▼
        │                   │                   │            followup/gateway ──► Gmail MCP server
        ▼                   ▼                   ▼                   │            (stdio, drafts only)
  ┌───────────────────────────── db/repo.ts (all SQL) ──────────────┴─┐
  │ node:sqlite · schema v1 · transactions · constraints (data-model)  │
  └───────────────────────────────────────────────────────────────────┘
        config.ts: ACTIONTRACK_HOME, people.json, gmail-mcp.json (zod-validated)
```

The design has three kinds of code:
1. **Pure functions** (no I/O, no clock). Parsing, resolution, de-duplication keys and email composition. Most tests target these.
2. **Effectful edges** (one module each). File system (`scan.ts`), database (`repo.ts`), Gmail (`gateway.ts`), console (`cli.ts`).
3. **Command orchestrators**. Short functions that call the pure code and the edges in order.

## 2. Source layout & module responsibilities

```
src/
  bin.ts                     entry point (shebang); warning filter; process.exitCode = await run(argv, realDeps)
  cli.ts                     run(argv, deps): commander program, help text, rendering, error→exit mapping
  errors.ts                  AppError {code, exit: 1|2, message, hint}; UserError(1), ExternalError(2)
  config.ts                  resolve home dir; load+validate people.json, gmail-mcp.json (zod)
  render.ts                  pure formatting: ingest report, list table, warnings, draft preview
  commands/
    ingest.ts                orchestrates scan → parse → resolve → repo.applyIngest → IngestReport
    list.ts                  repo.queryItems + overdue derivation → rows
    done.ts                  repo.markDone
    followup.ts              resolve owner → items → compose → ledger checks → gateway → ledger
  ingest/
    scan.ts                  readdir + read bytes + classify (empty/binary/encoding/unreadable)   [I/O]
    parseNote.ts             bytes→text, front matter, header lines, mdast walk → NoteMeta + RawOccurrence[]
    parseAction.ts           T-1…T-6: owner expression / task / due phrase
    dates.ts                 meeting-date parser (P-9) and due grammar + resolver (D-1…D-14)
    owners.ts                O-1…O-8 against a Roster value
    dedupKey.ts              normalizeTask + dedupKey (data-model §6)
  db/
    schema.ts                DDL v1 (data-model §7), migrations table, open(), PRAGMAs
    repo.ts                  every SQL statement: applyIngest (one tx), queryItems, getItem, markDone,
                             roster, draft ledger (insertPending, confirm, deletePending, abandon)
  followup/
    compose.ts               (person, items, meetings) → {to, subject, body, snapshotHash}
    gateway.ts               DraftGateway interface + McpDraftGateway (the only MCP client code)
tests/
  unit/                      dates, parseAction, owners, dedupKey, parseNote, compose, render
  integration/               ingest of ../notes (golden totals & items), list/done flows, followup with FakeDraftGateway
  safety/                    no-send static checks, config validation of draft tool, ledger state machine
  helpers/                   tempHome(), FakeDraftGateway, fixed clock
```

| Module | Allowed dependencies | Forbidden |
|---|---|---|
| `ingest/parseNote`, `parseAction`, `dates`, `owners`, `dedupKey`, `followup/compose`, `render` | each other, `remark`/`yaml` | `fs`, `node:sqlite`, MCP SDK, `Date.now()` |
| `ingest/scan` | `fs` | DB, MCP |
| `db/*` | `node:sqlite` | parsing, MCP, console |
| `followup/gateway` | MCP SDK | DB, console |
| `commands/*` | all of the above via their public functions | direct SQL, direct MCP calls |
| `cli`, `bin` | commands, render, errors, config | business logic |

These boundaries can be checked with a lint rule or a simple test that scans imports. NFR-14: no repository interfaces, service containers, event buses or plugin systems. The **only** interface is `DraftGateway`, because tests must replace Gmail.

## 3. Dependencies

| Package | Purpose | Notes |
|---|---|---|
| `commander` | argument parsing, `--help` | |
| `unified`, `remark-parse`, `remark-gfm`, `remark-frontmatter` | Markdown AST with task lists, tables and positions | correct handling of quotes, code and HTML (X-5) and line numbers (X-6) |
| `yaml` | front matter | YAML 1.2 core schema keeps dates as strings |
| `zod` | config validation | already used elsewhere in the workspace |
| `@modelcontextprotocol/sdk` | MCP client (stdio transport) | used only in `gateway.ts` |
| `node:sqlite` (built-in) | store | no native build; P2-2 |
| dev: `typescript`, `vitest`, `oxlint`, `@types/node` | build, test, lint | |

No date library: date math works on calendar dates in UTC-only helpers (`addDays`, `weekday`, `endOfMonth`), so time zones cannot affect results.

## 4. Data flow

### 4.1 ingest
```
argv.folder ─► scan(folder) ─► FileCandidate[] {name, bytes | skipReason}
   ─► parseNote(bytes) for each ok file ─► NoteMeta + RawOccurrence[]          (pure)
   ─► sort files (P-5)
   ─► roster = repo.roster() ∪ attendees(all notes) ∪ config.people            (read)
   ─► for each occurrence: parseAction → resolveOwner(roster, attendees) → resolveDue(meetingDate) → dedupKey   (pure)
   ─► repo.applyIngest(notes, occurrences, now)  ── BEGIN … COMMIT (or ROLLBACK)
   ─► IngestReport {files, counts, warnings} ─► render ─► stdout / stderr
```

### 4.2 list
```
repo.queryItems(filter) ─► attach overdue = deriveOverdue(item, deps.today()) ─► sort (L-3) ─► render table + footer
```

### 4.3 done
```
parse id ─► repo.getItem(id) ─► (missing → E_ID_NOT_FOUND) ─► (done → no-op message) ─► repo.markDone(id, now) ─► message
```

### 4.4 followup
```
resolve owner (repo.roster + config aliases) ─► repo.openItemsOwnedBy(person) ─► (none → message, exit 0)
 ─► config.emailFor(person) ─► compose(person, items, today) ─► (--dry-run → print, exit 0)
 ─► ledger checks (snapshot unchanged / pending) ─► repo.insertPending
 ─► gateway.createDraft({to, subject, body}) ─► repo.confirmDraft (tx: supersede old, pending→created)
                                            └► on failure: repo.deletePending (definite) or keep (indeterminate)
```

## 5. Separation of concerns: key decisions

| Concern | Where | Why |
|---|---|---|
| Relative date resolution | `dates.ts`, takes the meeting date as an argument | BR-01; deterministic (NFR-01) |
| "Today" | `deps.today()` injected into `list`/`followup` only | BR-08; testable |
| Overdue | derived in `commands/list` and `followup/compose`, never stored | BR-08 |
| De-duplication | `dedupKey.ts` (pure) + UNIQUE index in the DB | BR-05; the DB is the final safeguard |
| Draft-only guarantee | `gateway.ts` exposes only `createDraft`; config validation rejects send-like tools | BR-09 |
| Emails | read from `people.json` at follow-up time, never stored | BR-13 |
| Output formatting | `render.ts` (pure, snapshot-tested) | stable console contract |

## 6. Error-handling strategy

| Class | Exit | Examples | Handling |
|---|---|---|---|
| **Warning** (value, not thrown) | 0 | `W_OWNER_AMBIGUOUS`, `SKIP_BINARY` | Collected in the report and printed to stderr; processing continues (BR-06) |
| **UserError** | 1 | `E_FOLDER`, `E_ID_NOT_FOUND`, `E_OWNER_AMBIGUOUS`, `E_EMAIL_MISSING`, `E_CONFIG`, `E_GMAIL_CONFIG`, `E_DRAFT_UNCONFIRMED`, usage errors | Thrown, caught in `cli.ts`, printed as `actiontrack: <message>` + hint |
| **ExternalError** | 2 | `E_STORE`, `E_GMAIL_UNAVAILABLE`, `E_GMAIL_TOOL`, `E_GMAIL_TIMEOUT` | As above. The DB transaction is rolled back; the draft ledger follows [gmail-integration.md §8](gmail-integration.md#8-failure-handling) |
| **Unexpected** | 2 | bugs | `actiontrack: unexpected error (E_INTERNAL)` + `  hint: set ACTIONTRACK_DEBUG=1 for details`. Stack trace only with `ACTIONTRACK_DEBUG=1` |

Rules:
- Malformed **input** is never an exception. Parsers return results with warnings, and only scanning decides to skip a file.
- Every write path is a single transaction, so an error mid-way leaves no partial state (NFR-05).
- Error messages name the thing (file, ID, person) and the next step (`Run "actiontrack list --all" to see IDs.`).
- Secrets and email bodies are never included in error output. MCP server stderr is captured and shown only with `ACTIONTRACK_DEBUG=1`.

## 7. Runtime & packaging

- Node ≥ 24, ESM, TypeScript strict. `tsc` builds to `dist/`. `package.json` has `"bin": {"actiontrack": "dist/bin.js"}`. Local install via `npm link`.
- `bin.ts` installs a `process.on('warning')` filter that drops only the `ExperimentalWarning` for SQLite and passes every other warning through (P2-2).
- Home dir: `ACTIONTRACK_HOME` or `~/.actiontrack`, created on first write with user-only permissions where the OS supports it.
- Concurrency: unsupported (A-01). SQLite's own locking makes a second concurrent writer fail with `E_STORE` rather than corrupt data.

## 8. Testing strategy

| Layer | What | Fixture |
|---|---|---|
| Unit | Every D-, T-, O-, P-, X- rule with the examples from the functional spec; normalisation; compose; render snapshots | inline strings |
| Integration | `ingest notes/` into a temp home → golden totals and selected items ([acceptance-criteria.md §2](acceptance-criteria.md#2-ingest)); re-ingest idempotency; list ordering; done flows | `notes/` (36 files, byte-identical copies of the supplied notes) |
| Follow-up | Full flow with `FakeDraftGateway` (records calls; can fail definitely or indeterminately) | temp `people.json` |
| Safety | Static scan forbidding send APIs; config rejects send-like tools; the gateway exposes no other method | source tree |
| CLI e2e | Spawn `dist/bin.js` for `ingest`/`list`/`done` and exit codes | temp home |

The real Gmail MCP server is never called in automated tests. A manual smoke test is described in [gmail-integration.md §9](gmail-integration.md#9-testing).
