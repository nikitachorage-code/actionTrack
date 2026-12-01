---
name: test-coverage-review
description: Audit actiontrack's Vitest suite against the acceptance criteria (AC-*), spec rule IDs and edge cases E01–E50 to find untested business rules, CLI commands, options and exit codes, error paths, and integration boundaries (file system, node:sqlite store, Gmail MCP gateway, spawned CLI), plus weak or misleading tests. Use after adding or changing behaviour or tests, before declaring a task done, when planning which tests to write, or when asked whether something is well tested.
argument-hint: "[ingest | list | done | followup | safety | nfr | all]  [test or source paths]"
allowed-tools: Read, Grep, Glob, Bash(npm test:*), Bash(npx vitest:*), Bash(grep:*)
---

# test-coverage-review

CLAUDE.md is already loaded and applies (its testing rules are not repeated here). This skill adds only the coverage-audit procedure. The required behaviour is defined by `specs/acceptance-criteria.md`; its §9 traceability matrix maps every FR, BR, NFR and C to acceptance criteria.

## Purpose
Answer "which specified behaviours would still pass if they were broken?" Coverage here means **spec traceability**: every acceptance criterion and rule ID has at least one test whose assertions would fail if that behaviour changed. Line coverage is secondary and only a hint.

## When to use
- After implementing or changing behaviour, before reporting the task done.
- After adding or editing tests.
- When planning tests for an implementation task (with no tests yet, the output becomes a test plan).
- When the user asks whether an area is well tested.

Not for: checking whether the code itself matches the spec (`spec-review`), or deriving the expected result for a specific note (`meeting-note-parser`; use it to get expected values for proposed tests).

## Input
`$ARGUMENTS`: an area (`ingest`, `list`, `done`, `followup`, `safety`, `nfr`, `all`) and/or paths. Empty means the areas touched by uncommitted changes; if that cannot be determined, `all`.

## Steps

1. **Build the required list** for the scope from the specs:
   ```
   grep -oE 'AC-[A-Z]+-[0-9]+' specs/acceptance-criteria.md | sort -u
   grep -oE '\bE[0-9]{2}\b' specs/functional-spec.md | sort -u
   ```
   Add the rule IDs of the area (P-, X-, T-, D-, O-, M- in functional-spec §1; L- §2; N- §3; F- §4; S- and R- in gmail-integration), every error code in cli-interface §5, the exit codes in §6, and invariants I-1…I-5 (data-model §7).

2. **Inventory the tests.** Glob `tests/**/*.test.ts` and the helpers (`tests/helpers/`: temp home, `FakeDraftGateway`, fixed clock, stub MCP server). Grep test titles for AC and rule IDs. If `tests/` has no tests yet, say so and go straight to step 6, producing a plan.

3. **Map requirements to tests by reading the assertions.** A test counts for a requirement only if it asserts the "Then" column of that AC (or the rule's stated result). A matching title alone is not coverage. Mark each item:
   - **Covered**: asserted exactly as specified.
   - **Weak**: exercised, but the assertion would survive a regression (see "Test quality" below).
   - **Partial**: some of the "Then" clauses asserted, others not (e.g. exit code checked, store-unchanged not checked).
   - **Missing**: no test.

4. **Check each dimension** with the checklists below.

5. **Run the suite**: `npm test` (and `npx vitest run <path>` for a focused area). Report pass/fail/skip counts and any failure verbatim. Do not add a coverage provider: `@vitest/coverage-v8` is not an approved dependency, so propose it to the user rather than installing it.

6. **Report** in the format below, with gaps prioritised and concrete proposed tests. Do not write tests unless the user asks; when asked, follow CLAUDE.md's testing rules.

## Dimension checklists

**Business rules**
- [ ] BR-01…BR-15 each have a test asserting the rule (acceptance-criteria §8 and §9 list the expected ACs).
- [ ] Every D-1…D-14 and T-6 branch has a unit test using the AC-DATE cases, including D-14's explicit-year exception (AC-DATE-24/25) and clock independence (AC-DATE-27).
- [ ] Every O-1…O-8 branch has a unit test (AC-OWN-01…14), including alphabetical candidates and "surfaced, not dropped" unknown owners.
- [ ] Dedup key construction and the documented non-merges (data-model §6 examples).
- [ ] Merge rules M-2…M-7: counts new / updated / unchanged / repeats merged, latest due (BR-15), sticky done and reopen guard (AC-ING-18).
- [ ] Invariants I-1…I-5 after first ingest and after re-ingest of an edited note (AC-ING-24).

**CLI commands** (for each of `ingest`, `list`, `done`, `followup`)
- [ ] Success path with exact stdout text from cli-interface §3.
- [ ] No-op paths exit 0: re-ingest, already done, nothing to follow up, identical draft, dry run.
- [ ] Every option: `list --all`, `list --owner`, `done #<id>`, `followup --dry-run`, `followup --force`.
- [ ] Every applicable error code with its exit code, message pattern and hint; usage errors (missing argument, unknown option, AC-LST-13).
- [ ] stdout vs stderr placement (AC-NFR-10); `--help` for the program and each command (AC-NFR-02).
- [ ] At least one spawned `dist/bin.js` run per command checking exit codes (architecture §8).

**Edge cases**
- [ ] Every E-case in functional-spec §5 maps to a test (the numbering is not sequential: E47–E50 appear out of order).
- [ ] Synthetic cases ("— (synthetic)") build their notes in a temp dir.
- [ ] Malformed notes: empty, binary, invalid UTF-8, bad front matter, empty task (AC-ING-14/15/25), each continuing the run.
- [ ] Paths with spaces and parentheses (AC-ING-22, E45); CRLF fixture (AC-ING-09).

**Error handling**
- [ ] Every negative test also asserts the side effects the spec requires: store unchanged or rolled back, ledger state, 0 gateway calls, notes unchanged.
- [ ] Rollback on an injected mid-merge failure (AC-ING-20); corrupt store not overwritten (AC-ING-23).
- [ ] Gmail failure classes and ledger effects from gmail-integration §8 (AC-FUP-14/15/19/22).
- [ ] `E_INTERNAL` prints one line without a stack unless `ACTIONTRACK_DEBUG=1` (AC-NFR-05).
- [ ] Secrets from `gmail-mcp.json` `env` never appear in any output (AC-NFR-06).

**Integration boundaries**
- [ ] File system: real temp folders, subdirectory and hidden-file handling, notes' SHA-256 unchanged after every command (AC-ING-06, AC-DON-09, AC-NFR-09).
- [ ] Store: a real `node:sqlite` database in a temp `ACTIONTRACK_HOME`, not a mock, so constraints and transactions are what is tested; DB hash unchanged by `list` (AC-LST-12).
- [ ] Gmail flows: `FakeDraftGateway` in modes `ok`, `definite-error`, `timeout`.
- [ ] Gateway: `McpDraftGateway` against the in-repo stub MCP server, asserting the exact request log and no client capabilities (AC-SAFE-02…06).
- [ ] Static safety: forbidden send APIs, `callTool(` only in `gateway.ts`, gateway exports, dependencies (AC-SAFE-01/07/09).
- [ ] Module boundaries: pure modules import no `fs`, `node:sqlite` or MCP SDK; SQL only in `db/` (AC-NFR-07).
- [ ] Offline: `ingest`, `list`, `done`, `followup --dry-run` succeed with a gateway factory that throws (AC-NFR-01).

## Test quality (mark as Weak)
- Asserts only the exit code, `toBeTruthy()` or "does not throw" where the spec gives exact values.
- Uses `toContain` or a regex where the spec gives the exact line (golden warnings, list rows, footer, draft body).
- Snapshot generated from the current code rather than checked against the cli-interface or gmail-integration text.
- Expected values computed by calling the code under test (circular), instead of taken from the spec.
- Negative test that never checks the store, ledger or gateway call count.
- Reads the real clock or uses a "today" other than the scenario's (2026-12-01 unless stated).
- Shares an `ACTIONTRACK_HOME` or depends on test order.
- Mocks `fs` or `node:sqlite` in an integration test.
- Contains `.skip`, `.only`, `.todo`, `it.fails` or a platform-conditional skip without a recorded reason.

## Expected output
```
## Test coverage review: <scope>
Suite: <passed>/<total> passed, <n> skipped, <n> failed   (npm test)
Coverage: <covered> covered · <partial> partial · <weak> weak · <missing> missing  (of <n> required items)

### Gaps (highest priority first)
P1 Gmail safety, data integrity, business rules
P2 CLI contract and error handling
P3 Other edge cases, performance, help text
| Pri | Requirement | Spec | Status | Problem |
|---|---|---|---|---|

### Proposed tests
| ID covered | Layer (unit / integration / safety / e2e) | File | Given / When / Then | Key assertions |
|---|---|---|---|---|

### Coverage matrix
| Requirement | Test(s) | Status |
|---|---|---|
(grouped by dimension; omit for a narrow scope if the gaps table says it all)

### Failures
<verbatim failing test names and messages, or "none">
```

## Validation checklist
- [ ] The required list came from the spec files, not from the existing tests.
- [ ] Every item in scope has a status, and each Covered status was confirmed by reading the assertion.
- [ ] Negative and error tests were checked for side-effect assertions.
- [ ] The suite was run, and its result is reported as it came out.
- [ ] Every proposed test names its AC or rule ID, its layer and its fixture (or temp-dir synthetic note).
- [ ] No test, expectation or fixture was changed during the review.

## Common mistakes
- Counting a test as coverage because its title mentions the AC ID.
- Measuring only line coverage; a line can run with no assertion on its result.
- Checking the success path of a command and skipping its error codes and no-op paths.
- Accepting a `FakeDraftGateway` test as proof of S-1…S-7; those need the stub MCP server.
- Proposing tests that would modify `notes/` or call the real Gmail server.
- Treating a failing test as wrong without evidence; report it, and raise doubts about the test itself with the user.
- Proposing tests for behaviour outside the approved scope.
