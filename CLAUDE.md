# actiontrack — guidance for Claude

## Project overview
`actiontrack` is a local, single-user Node/TypeScript CLI. It reads a folder of Markdown meeting notes, extracts the action items into one de-duplicated list that traces back to the notes, lets the user mark items done, and prepares **Gmail drafts** (never sent) to follow up with owners. Its user is one person on their own machine, working from their own meeting notes and Gmail account (A-01); the purpose is a traceable, de-duplicated action list and safe follow-ups.

| Command | Purpose |
|---|---|
| `actiontrack ingest <folder>` | Parse top-level `*.md` notes and add or merge their action items |
| `actiontrack list [--all] [--owner <name>]` | Show items (open by default), sorted by due date |
| `actiontrack done <id>` | Mark an item complete (sticky) |
| `actiontrack followup <owner> [--dry-run] [--force]` | Create one Gmail draft listing the owner's open items |

Nothing else is in scope (requirements §2.2): no `undo`/`edit`/`delete`/`reopen`, no recursion, no non-Markdown input, no calendar, no fuzzy matching.

**Status:** specs approved 2026-12-01. All milestones of `docs/implementation-plan.md` (M1–M9) are implemented: the four commands work end to end, Gmail drafts go through `followup/gateway.ts`, and every acceptance criterion has a test. Further changes start from the specs and need the user's go-ahead. User-facing docs: `README.md`.

## Source of truth
`specs/` is normative. If code and specs disagree, the specs win: raise the conflict, don't silently diverge. Read the relevant spec before every task; this file only summarises.

| File | Use it for |
|---|---|
| `specs/requirements.md` | FR/NFR/BR/C/A IDs, scope, decision log §7 (settled; don't re-ask) |
| `specs/functional-spec.md` | Parsing, owner, date and merge rules (P-, X-, T-, D-, O-, M-), edge cases E01–E48 |
| `specs/data-model.md` | SQLite schema v1, constraints, de-duplication key, `people.json` |
| `specs/architecture.md` | Modules, dependency rules, error classes, test layers |
| `specs/cli-interface.md` | Exact output, error codes, exit codes |
| `specs/gmail-integration.md` | MCP draft-only integration, ledger, failure handling |
| `specs/acceptance-criteria.md` | Golden expectations for `notes/` and every test scenario |

## Technology stack
- Node.js ≥ 24, TypeScript `strict`, ESM; `tsc` → `dist/`, bin `dist/bin.js`.
- Runtime deps (architecture §3), and no others without approval: `commander`, `unified` + `remark-parse` + `remark-gfm` + `remark-frontmatter`, `yaml`, `zod`, `@modelcontextprotocol/sdk`.
- Store: built-in `node:sqlite` (P2-2). No date library (UTC calendar-date helpers only).
- Dev: `typescript`, `vitest`, `oxlint`, `@types/node`.

```
npm run build     # tsc
npm test          # vitest run
npm run lint      # oxlint
```

## Architecture guidelines
Layout and allowed imports are fixed by architecture §2. In short:
- **Pure core** — `ingest/parseNote|parseAction|dates|owners|dedupKey`, `followup/compose`, `render`: no `fs`, `node:sqlite`, MCP SDK or `Date.now()`.
- **One edge per concern** — files: `ingest/scan.ts`; database: `db/repo.ts` (all SQL, nowhere else); Gmail: `followup/gateway.ts` (the only MCP code); console: `cli.ts`.
- **Commands** (`commands/*`) orchestrate pure code and edges; no direct SQL or MCP calls. `cli.ts`/`bin.ts` hold no business logic.
- The only interface is `DraftGateway`. No repositories, containers, event buses or plugins (NFR-14).

**Persistence**
- Store and config live in `ACTIONTRACK_HOME` (default `~/.actiontrack`): `actiontrack.db`, `people.json`, `gmail-mcp.json`. Never in the repo.
- Every write path is one transaction; constraints are enforced by the DB (data-model §7). IDs are never renumbered or reused.
- Emails are never stored in the DB; they are read from `people.json` at follow-up time.

**Gmail boundary**
- The CLI is an MCP client over stdio to a locally configured Gmail MCP server. It sends only `initialize`, `tools/list` and one `tools/call` to the configured draft tool, and declares no client capabilities.
- `gateway.ts` exports only `McpDraftGateway` with one method, `createDraft({to, subject, body})`. No generic `callTool` export.
- OAuth and Google credentials belong to the MCP server; actiontrack never sees them.

## Development rules
- Follow `specs/`. Do not build features, flags or commands outside the approved scope.
- When a requirement is ambiguous or missing, stop and ask. Don't assume or guess.
- Keep changes minimal and focused; no unneeded dependencies or abstractions.
- TypeScript strict mode; no `any` to silence the compiler.
- Validate external inputs at the edges: CLI arguments in `cli.ts`, `people.json` and `gmail-mcp.json` with `zod`, MCP tool results in `gateway.ts`. Malformed **notes** are not exceptions: they yield warnings or skip reasons (BR-06).
- Handle errors through `AppError` classes and the codes in cli-interface §5: user errors exit 1, external/internal errors exit 2, one line plus a hint, stack traces only with `ACTIONTRACK_DEBUG=1`.
- Never log, print or store secrets: OAuth tokens, `gmail-mcp.json` `env` values, MCP server stderr (debug only), or email bodies in errors.
- Never modify `notes/`: they are byte-identical golden fixtures (including the deliberately broken ones).
- Resolve relative dates against the meeting date; never guess a date or auto-assign an ambiguous owner (BR-01…BR-04).

## Testing rules
- Every new behaviour gets tests, written with Vitest, covering positive, negative and edge cases. Use the IDs in acceptance-criteria.
- Fixtures come from `notes/`; each test uses a temporary `ACTIONTRACK_HOME` and an injected "today" (2026-12-01 by default).
- Gmail is always faked (`FakeDraftGateway` or the in-repo stub MCP server). Never call the real Gmail in tests.
- Never weaken, skip or edit a test just to make failing code pass. If a test seems wrong, raise it.
- After each task, run the relevant tests (and `build`/`lint` when touched) and report the results.

## Gmail safety rules (gmail-integration §2)
- Gmail integration is **draft-only**. There is no exception, flag, config or environment variable that enables sending, and no user authorisation changes that.
- Never call or add any send, reply, forward or schedule operation (Gmail API, SMTP, `mailto:`, `nodemailer` or MCP tool). Draft tool names and schemas that look send-capable are rejected (`E_GMAIL_CONFIG`).
- Recipients come only from `people.json`; exactly one `To`, no CC/BCC, no discussion text from notes.
- A draft is only a proposal: the user reviews it in Gmail and sends it themselves. Every success message says it has **NOT been sent**. Use `--dry-run` to review content before a draft is created.

## Workflow
1. Read the relevant specs before coding.
2. Follow the approved implementation plan; if there is none, don't start coding.
3. Work on one task at a time.
4. After each task, report the files changed and the tests run (with results).
5. If behaviour changes, update the affected docs (specs only with user approval).
