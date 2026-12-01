---
name: spec-review
description: Check actiontrack code, diffs, implementation plans or proposed behaviour changes against the approved specs in specs/ and the acceptance criteria, and report violations, scope creep, spec gaps and doc drift, each with a spec citation. Use before declaring an implementation task done, when reviewing a diff or PR, when evaluating an implementation plan or a proposed change, or when asked whether something matches the spec.
argument-hint: "[file paths | plan file | description of the change]  (empty = uncommitted changes)"
allowed-tools: Read, Grep, Glob, Bash(git status:*), Bash(git diff:*), Bash(git ls-files:*)
---

# spec-review

CLAUDE.md is already loaded and applies. This skill adds only the review procedure. `specs/` is normative: when code or a proposal disagrees with it, the spec wins unless the user approves a spec change.

## Purpose
Give a yes/no answer, rule by rule, to "does this change do exactly what the approved specs say, and nothing more?", with every finding traceable to a rule ID (FR-, BR-, NFR-, C-, P-, X-, T-, D-, O-, M-, L-, N-, F-, S-, R-, I-, AC-).

## When to use
- Before reporting an implementation task as finished.
- When reviewing a diff, a branch or a set of files.
- When reviewing an implementation plan or a proposed feature, flag or refactor, before any code is written.
- When the user asks "does this match the spec?" or "is this in scope?".

Not for: judging whether tests are *sufficient* (use `test-coverage-review`), or working out what one note should produce (use `meeting-note-parser`). This skill never edits specs.

## Input
`$ARGUMENTS` names what to review: file paths, a plan document, or a plain description of a proposed change.
If it is empty, review the uncommitted working tree: `git status --porcelain` and `git diff`. The repository may have no commits yet; in that case treat every file under `src/`, `tests/` and `package.json` as in scope (`git ls-files --others --exclude-standard`).

## Steps

1. **Fix the scope.** List every changed file, or every behaviour the proposal claims. For code, also find the callers and callees of changed functions (Grep), because a correct function can be wired in wrongly.

2. **Load the governing spec sections.** Read them from `specs/` every time; do not review from memory or from the CLAUDE.md summary.

   | Change touches | Read |
   |---|---|
   | `ingest/scan.ts` | functional-spec §1.2 (P-1…P-5); requirements FR-ING-01/02/11, BR-06 |
   | `ingest/parseNote.ts` | functional-spec §1.3 (P-6…P-12), §1.4 (X-1…X-7) |
   | `ingest/parseAction.ts` | functional-spec §1.5 (T-1…T-7) and its worked-examples table |
   | `ingest/dates.ts` | functional-spec §1.6 (D-1…D-14), P-9; acceptance-criteria §2.4 |
   | `ingest/owners.ts` | functional-spec §1.7 (O-1…O-8); acceptance-criteria §2.5 |
   | `ingest/dedupKey.ts` | data-model §6 |
   | `db/*` | data-model §2–§7, invariants I-1…I-5, the draft state machine |
   | `commands/ingest.ts` | functional-spec §1.1, §1.8 (M-1…M-8), §1.9, §1.11 |
   | `commands/list.ts` | functional-spec §2 (L-1…L-9); cli-interface §3.2 |
   | `commands/done.ts` | functional-spec §3 (N-1…N-6); cli-interface §3.3 |
   | `commands/followup.ts`, `followup/*` | functional-spec §4 (F-1…F-9); gmail-integration (all) |
   | `cli.ts`, `render.ts`, `errors.ts`, `bin.ts` | cli-interface §2–§6; architecture §6, §7 |
   | `config.ts` | data-model §2.1; gmail-integration §4 |
   | `package.json`, new imports | architecture §2 (allowed imports), §3 (dependencies); AC-SAFE-09, AC-NFR-08 |
   | anything in scope or out of scope | requirements §2, §7 (decision log) |

3. **Trace each change to rules.** For every behaviour, name the rule ID(s) that govern it and compare *literally*:
   - output strings, warning templates, column layout and separators, footer text;
   - error codes, exit codes, stdout vs stderr;
   - ordering rules (files P-5, occurrences M-1, list L-3, warnings §1.9, candidates O-7);
   - state transitions (item status, draft ledger states).
   "Close enough" is a violation when the spec gives exact text.

4. **Run the project-specific checks** in the next section against every changed area.

5. **Check acceptance impact.** Name the AC IDs that exercise the change (acceptance-criteria §9 maps requirements to ACs). If the change would alter any golden value in acceptance-criteria §2.1/§2.2 or a cli-interface example, it is a violation unless the user has approved a spec change.

6. **Check the decision log.** A change that re-opens a settled decision in requirements §7 (Q1–Q10, P2-1…P2-6) is a violation, not a discussion point.

7. **Classify and report** using the output format below. If code and tests exist, you may run `npm test` to confirm the claims you make, but judging test sufficiency belongs to `test-coverage-review`.

## Project-specific checks
These are the rules most easily broken while still "looking right".

**Dates and determinism**
- Relative dues resolve against the meeting date M, never today, the ingest date or `Date.now()` (BR-01, NFR-01). `dates.ts` takes M as an argument.
- The filename date is used only for ordering (P-5, P-10), never for due resolution (P2-4, D-14). With M unknown, only D-1 and D-2/D-3 *with an explicit year* resolve.
- Bare weekday = first such day *strictly after* M (D-4); `next <weekday>` = that day in the week after M's week (D-5); weeks run Monday–Sunday.
- `from …` and `for …` are never due phrases; `on X` needs an explicit date (T-6, Q7).
- Overdue is derived at display time, never stored; due today is not overdue (BR-08, L-6).

**Owners**
- An ambiguous owner is never assigned to a candidate; candidates are sorted alphabetically by full name everywhere (BR-04, O-7).
- Attendees of the meeting are preferred before the roster (O-4, O-5); a roster-only match raises `W_OWNER_ROSTER`.
- Owner names in action text never create a Person (O-6). Group words make the item unassigned with its label (O-1).
- Follow-up and `list --owner` include only resolved owners, including co-owned items whose other co-owner is ambiguous; never collaborators, ambiguous candidates or unassigned items (BR-14, F-2, E50).

**Ingest and store**
- All files are parsed before any write; the whole ingest is one transaction (§1.1, NFR-05, M-8).
- Malformed notes produce skip reasons or warnings, never exceptions, and never change the exit code (BR-06, architecture §6).
- IDs are assigned in P-5/M-1 order and never renumbered or reused (BR-12). Item `task`/owners come from the first occurrence (M-3); due from the latest due-stating occurrence (M-6, BR-15).
- Re-ingest refreshes `source_path`/`line`/`present`, does not recalculate owner or due resolution of existing occurrences, and never deletes (P-12, A-04).
- The only `DELETE` in the codebase removes a `pending` `followup_drafts` row after a definite Gmail failure (I-5).
- Emails are never stored in the DB (data-model §2, BR-13). All SQL lives in `db/` (architecture §2).

**Gmail**
- Only `initialize`, `tools/list` and one `tools/call` to the validated draft tool; no client capabilities (S-1, S-7).
- Tool-name, schema and static-argument checks S-2…S-4 run where gmail-integration §8 says, with the ledger effect it says.
- `gateway.ts` exports only `McpDraftGateway` with `createDraft`; `callTool(` appears nowhere else (S-5, AC-SAFE-01/07).
- Snapshot hash excludes date-dependent text (gmail-integration §6); pending check comes before the identical-snapshot check (F-7).
- The body contains no discussion text and no other person's address (NFR-08, R-5). Every success message says it has NOT been sent (S-8).

**Scope and structure**
- No commands, flags, config keys, dependencies, interfaces or layers beyond requirements §2.1 and architecture §2/§3 (NFR-14).
- Pure modules import no `fs`, `node:sqlite`, MCP SDK and read no clock (architecture §2).

## Finding categories
| Category | Meaning | Required action |
|---|---|---|
| **VIOLATION** | Contradicts a normative rule or changes a golden value | Fix the code, or ask the user to approve a spec change |
| **SCOPE** | Adds a feature, flag, command, dependency or abstraction outside approved scope | Remove it, or ask the user |
| **GAP** | The spec is silent or ambiguous on something the change must decide | Stop and ask the user; record the question, do not pick an answer |
| **DRIFT** | Behaviour is compliant but a non-normative doc (README, help text, comments) is now stale, or a spec needs an approved update | Update the doc; propose spec edits only for user approval |
| **OK** | Checked and compliant | List briefly so the coverage of the review is visible |

## Expected output
```
## Spec review: <scope>
Verdict: COMPLIANT | NOT COMPLIANT (<n> violations, <n> scope, <n> gaps, <n> drift)

### Findings
1. [VIOLATION] <file>:<line> — <what the code does>
   Spec: <rule ID> (<spec file> §<n>) says "<short quote>".
   Impact: <AC IDs / golden values affected>.  Fix: <smallest change that complies>.
2. [GAP] … Question for the user: <one precise question>.

### Checked and compliant
- <rule IDs> — <area>

### Acceptance criteria affected
<AC IDs that must pass for this change>

### Not reviewed
<anything out of reach, e.g. behaviour that depends on code not yet written>
```
Order findings by severity: Gmail safety and data integrity first, then business rules, then CLI contract, then everything else.

## Validation checklist
- [ ] Every changed file or proposed behaviour appears in a finding or in "checked and compliant".
- [ ] Every finding cites a rule ID and the spec section it comes from, read during this review.
- [ ] Exact strings, codes, exit codes and stream choices were compared literally.
- [ ] Gmail-safety checks were run if anything under `followup/`, `config.ts` or `package.json` changed.
- [ ] Golden-value impact (acceptance-criteria §2.1/§2.2) was considered.
- [ ] Gaps are phrased as questions for the user, not resolved by assumption.
- [ ] No spec file was edited.

## Common mistakes
- Reviewing against the CLAUDE.md summary or memory instead of reading the spec section.
- Reviewing only the changed lines and missing a caller that now passes the wrong argument (e.g. today instead of M).
- Accepting output that differs from cli-interface by spacing, punctuation, ordering or stream.
- Treating a spec gap as permission to choose, or "fixing" a violation by proposing a spec edit.
- Re-opening a decision already settled in requirements §7.
- Checking the success path only: negative paths must leave the store, ledger and notes unchanged as specified.
- Reporting style preferences as violations; only rules in `specs/` (and CLAUDE.md) count.
