# actiontrack — Claude Code development conversation

A chronological record of how `actiontrack` was built with Claude Code, from 2026-12-01 to 2026-12-03.

**Sources.** This summary comes from the Claude Code session transcripts for this work, the project's memory notes, and the repository (git history, `specs/`, `docs/`, `CLAUDE.md`). The prompts quoted below are the user's own words, shortened where marked "…". Replies are summarised, not quoted. Where the transcripts don't show a decision, this document says so rather than filling the gap.

**Where the work happened.** Every session ran with its working directory at `C:\workspace\New folder\new`, an unrelated React + Vite app. The actiontrack project itself is at `C:\workspace\New folder\actiontrack`. Because of this, the project's `CLAUDE.md` and skills didn't load automatically, and Claude read them directly.

| Session (short id) | Dates | Covered |
|---|---|---|
| `e2817367` | 2026-12-01 | Phase 1 discovery, Phase 2 specifications |
| `6df70cda` | 2026-12-01 | Phase 3: `CLAUDE.md` |
| `32bf28af` | 2026-12-01 | Phase 4: custom skills |
| `aeacc2c6` | 2026-12-01 | Phase 5 plan, milestones M1–M9, CI, `list` speed-up |
| `87e562a5` | 2026-12-01 | GitHub push preparation, author-email rewrite, first push |
| `72349b8c` | 2026-12-01 to 02 | Placeholder milestone brief; Gmail MCP integration review and fixes |
| `e6363cbe` | 2026-12-03 | This document |

---

## 1. Original assignment and requirements

The user's first prompt (Phase 1) set the assignment:

> I need to build a CLI application called `actiontrack` based on the provided scenario.
> Before writing any code, perform a thorough discovery and requirement-analysis phase.

Its requirements:

- **Four commands:** `actiontrack ingest <folder>`, `actiontrack list`, `actiontrack done <id>`, `actiontrack followup <owner>`.
- **Read every note:** inspect all 30+ meeting notes, "Do not inspect only a sample", including long, messy and deliberately malformed files.
- **Edge cases to cover:** duplicates across meetings, missing owners and due dates, people who share a first name, malformed Markdown, relative dates (today, tomorrow, Friday, next week), ambiguous identities, re-ingesting a folder, and Gmail failures or duplicate drafts.
- **No silent assumptions:** "Do not silently make assumptions. Document proposed decisions and ask me to approve important decisions."
- **Constraints:**
  - "Do not implement anything yet."
  - "Preserve traceability between every action item and its original source file."
  - "Gmail integration must create drafts only. Sending emails is strictly prohibited."

The user ran the project in phases (discovery → specification → `CLAUDE.md` → skills → plan → milestones). They sent each phase's brief as a pasted prompt and approved each phase before the next began.

The "provided scenario" document was never found in the repository or the notes bundle. With the user's approval (discovery Q1), the discovery document became the requirements baseline.

## 2. Repository and meeting-notes discovery (Phase 1)

**Deliverable:** `C:\Users\…\Downloads\notes (1)\docs\actiontrack-discovery.md`. It is outside this repository and wasn't copied in.

**Repository findings**
- The working folder (`New folder\new`) was an unrelated React + Vite app, with no CLI, no tests and no git. Claude proposed a new Node 24 + TypeScript project in its own folder.
- A claude.ai Gmail connector existed on the account, but a standalone CLI can't call it. Gmail also has no permission level that allows drafts but not sending, so "drafts only" would have to be enforced in code and tests.

**Meeting-note findings** (all 36 files were read in full, including hidden characters)

| Finding | Detail |
|---|---|
| Layout | 25 notes share one clean layout. The rest vary: YAML front matter (2), dates in words (2), `Date: sometime last week`, no attendees line, `untitled.md` with no title, date or attendees. |
| Unusable files | One empty file, `scratch.md` (binary junk), and one `.txt` file. |
| Formatting | One file has CRLF line endings, `[X]` checkboxes and `*`/`+` bullets. The Q4 offsite note puts tasks outside the "Action items" section: a nested list, a table and an `ACTION:` line. |
| Traps | Three checkboxes sit inside a quote, a code block and an HTML comment, and aren't real actions. |
| Volume | 119 real task lines, about 96 distinct tasks after merging repeats (18 tasks repeat across meetings). |
| People | Two Priyas and two Rahuls. 7 tasks stay ambiguous even after checking who attended. |
| Due dates | Friday, next Tuesday, EOD tomorrow, end of next week, mid-October, Oct 3rd… Some date-like phrases aren't deadlines ("from 9 Oct", "by 10%"). |
| Email addresses | No note contains one, so a people file is needed. |

**Decisions.** The document asked 18 questions, each with a recommendation. The user replied **"Approve defaults"**, which approved Q1–Q10:
- the discovery doc is the baseline;
- the project lives in a new `actiontrack` folder;
- Gmail via the REST API, restricted to drafts (later superseded, see P2-1);
- emails come from `people.json`;
- relative dates are anchored on the meeting date;
- a bare "Friday" means the first Friday strictly after the meeting, and "next Tuesday" means the Tuesday of the following week;
- deadline keywords are `by`, `due` and `on <date>`, while `from`/`for` aren't deadlines;
- duplicates merge only on an exact match (no fuzzy matching);
- done is sticky;
- ambiguous owners are flagged and left out of follow-ups.

Q11–Q18 were kept as working assumptions and settled in Phase 2.

## 3. Specification-driven development approach

The approach came from the user's briefs and was written into `CLAUDE.md` and the plan:

- **Specs come first.** `specs/` is normative. If code and specs disagree, the conflict is raised with the user, never silently resolved.
- **Approval gates.** No phase or milestone started without an explicit go-ahead ("Approve defaults", "Approve all six", "Approve", "Approve Phase 4", "Approve as recommended", "Start M1", "Commit M1", …).
- **Tests from the specs.** Expected values come from the specs or are derived by hand from the notes, never from the program's own output. Tests are never changed just to make code pass.
- **Every spec change is approved.** For example, the help-text padding (Q1), the warning wording and the stdout stream rule. Each was proposed, approved, then written into the specs.
- **Rule IDs everywhere.** Requirements and rules carry IDs (FR, NFR, BR, C, A, P, X, T, D, O, M, L, N, F, S, R, I, G). Acceptance-criteria IDs (AC-*) map back to them, and tests name them.

## 4. Specifications created (Phase 2)

**Prompt:** the user pasted the target folder tree (`notes/`, `specs/` with seven files, `CLAUDE.md`, `src/`, `tests/`, `package.json`).

**Result:** the project was created at `C:\workspace\New folder\actiontrack`, with git initialised and nothing committed. The 36 notes were copied byte for byte into `notes/`, and `.gitattributes` stops git from converting their line endings.

| Spec | Contents |
|---|---|
| `requirements.md` | Numbered requirements and business rules, scope, and the decision log (§7) |
| `functional-spec.md` | Parsing, owner, date and merge rules, plus edge cases tied to real note lines |
| `data-model.md` | SQLite schema whose constraints enforce the rules, and the de-duplication key |
| `architecture.md` | Modules, allowed imports, error classes, test layers |
| `cli-interface.md` | Exact console output, error codes, exit codes |
| `gmail-integration.md` | Drafts-only MCP design. "Never send" is enforced four ways: by design, config checks, runtime checks and tests |
| `acceptance-criteria.md` | Golden expectations for the 36 notes (119 action lines, 96 items, 17 warnings, 59 overdue), positive, negative, edge and safety tests, and a traceability matrix |

**Verification.** An independent reviewer subagent recomputed every golden number from the notes using only the written rules, and all matched. It also found 23 places where the wording, read literally, wouldn't give those results, or where documents contradicted each other. One example: a rule against deleting rows clashed with the draft ledger, which deletes one kind of row. All 23 were fixed.

**Two choices Claude made while fixing those findings,** offered for the user to reverse:
- A shared task whose other co-owner is ambiguous still goes to the resolved owner's follow-up.
- An unrecognised capitalised word in the owner position (for example "Need to fix X") becomes an unknown owner with a warning.

The user's reply ("Approve all six") didn't comment on them separately.

**Phase 2 decisions** (the user replied **"Approve all six"**; recorded in `requirements.md` §7.2):

| # | Decision |
|---|---|
| P2-1 | Gmail goes through a **local Gmail MCP server**: the CLI is an MCP client over stdio and calls only the draft tool. This replaces the Phase 1 REST approach. The server is chosen at setup in `gmail-mcp.json`. |
| P2-2 | The store uses Node's built-in **`node:sqlite`**, with its "experimental" warning hidden in the CLI entry point only. |
| P2-3 | If an owner's items changed since their last draft, create a new draft, mark the old one superseded, and tell the user they can delete it in Gmail. |
| P2-4 | A note with a missing or unparseable date has an **unknown** meeting date, so its relative due dates are unknown. The filename date is used only for ordering. This revised discovery Q13. |
| P2-5 | Remaining defaults: group owners are unassigned, each co-owner gets the item, `list --all/--owner`, store in `~/.actiontrack` (`ACTIONTRACK_HOME` overrides), items are extracted from any section, no recursive scan, and the O-5 roster fallback with a warning. |
| P2-6 | `followup --dry-run` (preview without Gmail) and `--force` (create a draft despite an unchanged snapshot or an unconfirmed earlier attempt). |

## 5. CLAUDE.md creation (Phase 3)

**Prompt** (excerpt):

> Phase 3: Create CLAUDE.md … Use the approved specifications as the source of truth … Keep CLAUDE.md concise and avoid duplicating the full specification documents.
> After creating it, explain the purpose of each section and verify that its instructions do not conflict with the specifications.

**Result:** a root `CLAUDE.md` (88 lines at the time) with these sections: project overview, source of truth, technology stack, architecture guidelines, development rules, testing rules, Gmail safety rules and workflow. It points into `specs/` rather than copying them.

**Conflict check.** No contradictions were found. Three rules from the brief needed careful wording:
- **"Never send an email without authorization"** could imply that sending is allowed once authorised. The specs never allow sending, so `CLAUDE.md` says no authorisation enables it.
- **"Validate external inputs"** applies strictly to CLI arguments, the two config files and Gmail server responses. Bad notes give warnings, not errors, as the specs require.
- **"Update documentation when behavior changes"**: spec changes need the user's approval.

Two other points were raised:
- The user's numbering called this "Phase 3", while the specs used "Phase 3" for implementation. The status line avoids phase numbers.
- The skills shown in the folder tree weren't created in this phase.

The user replied **"Approve"**. Later, only the status line changed: it was updated after the plan was approved and again after M9.

## 6. Custom skills (Phase 4)

**Prompt** (excerpt):

> Phase 4: Create Custom Claude Skills … Create these skills: 1. `spec-review` 2. `meeting-note-parser` 3. `test-coverage-review` … Do not create unnecessary skills or duplicate CLAUDE.md instructions … Do not implement application functionality during this phase.

**Result:** `.claude/skills/<name>/SKILL.md`. Each skill has frontmatter (`name`, `description`, `argument-hint`, `allowed-tools`) and opens by saying `CLAUDE.md` already applies. It then gives only its own procedure and cites spec rule IDs instead of restating rules.

| Skill | Purpose | Project-specific content |
|---|---|---|
| `spec-review` | Check a diff, files, a plan or a proposed change against `specs/` and the acceptance criteria. Findings are labelled VIOLATION, SCOPE, GAP, DRIFT or OK, each with a rule citation. | Which spec sections govern each module, plus easy-to-miss violations (filename date used for dues, an ambiguous owner silently assigned, a `callTool(` outside the gateway, a snapshot hash that includes the date). |
| `meeting-note-parser` | Trace, rule by rule, what must be extracted from a note or folder: file type, metadata, actions, owner and due date, warnings, duplicates. Anything the rules don't cover is flagged as a spec gap, not guessed. | State the known-people list first (for example, `untitled.md` gives a different owner without it), byte and weekday checks, and a table of the tricky fixture notes. |
| `test-coverage-review` | Check every acceptance criterion, rule ID, edge case and error code against tests that really assert the result. Each is marked covered, partial, weak or missing, and gaps are ranked. | Checklists for business rules, commands, edge cases, errors and integration boundaries (files, SQLite, the Gmail fake and stub, the built CLI). No line-coverage tool, because that dependency isn't approved. |

**Invocation.** Project skills load only in a Claude Code session opened at the actiontrack folder. Because these sessions ran from `New folder\new`, Claude followed the skill files by reading them directly. The user replied **"Approve Phase 4"**. `CLAUDE.md` wasn't changed to mention the skills.

## 7. Implementation planning (Phase 5)

**Prompt** (excerpt):

> Phase 5: Implementation Planning … Break the work into independently testable milestones … The implementation should follow this sequence: 1. Project initialization and CLI setup … 9. End-to-end testing and documentation … Never send emails. Add tests before or alongside implementation … Do not implement anything yet.

**Result:** `docs/implementation-plan.md`, with:
- §0, how every milestone runs: read specs → tests first → implement → build/lint/test → `spec-review` and `test-coverage-review` → report → wait for the go-ahead;
- milestones M1–M9 in the user's order;
- risks R-1 to R-20;
- open questions Q1–Q4.

The biggest risk (R-1) was that the golden totals and item IDs had been derived by hand. The mitigation was to derive the 96 items independently before writing the store, and to raise any disagreement rather than adjust tests.

The user replied **"Approve as recommended"**:

| # | Approved answer |
|---|---|
| Q1 | Update the `cli-interface` help example to commander's real output, with approval |
| Q2 | Add a GitHub Actions workflow for Windows, macOS and Linux in M9 |
| Q3 | Document the manual Gmail smoke test; run it later with the server the user chooses |
| Q4 | One commit per milestone, after the go-ahead |

**Concise re-brief.** During M3/M4 the user sent a shorter planning brief:

> Let's keep the implementation planning phase focused and time-efficient. I don't need an exhaustive implementation plan … Present the implementation plan in a concise table and recommend the first milestone to implement.

That brief also said "Do not implement the application yet", but M1–M3 were already built and committed. Claude paused M4 and pointed out the clash. It replied with a one-table plan showing the real status, and recommended M4 next. The user replied **"Resume M4"**. From then on, Claude kept planning output short: tables and one recommendation.

## 8. Implementation, technical decisions and discussions

### 8.1 Milestones

| Milestone | Original commit | Commit after email rewrite | Tests passing when reported |
|---|---|---|---|
| M1: setup and CLI skeleton | `5644776` | `882b26d` | 107 |
| M2: note scanning and parsing | `7c0d8e1` | `055efda` | 243 (+1 skipped) |
| M3: action parsing, due dates, owners, dedup key | `53d194c` | `40dc239` | 478 (+1 skipped) |
| M4: store, merge and `ingest` | `3dbbc79` | `26011c2` | 572 (+1 skipped) |
| M5 + M6: `list` and `done` | `d012d3f` | `f3ccba8` | 617 (+1 skipped) |
| M7: `followup` with a fake gateway | `55a0262` | `d52afa3` | 650 (+1 skipped) |
| M8: Gmail MCP draft gateway | — | `93dcb29` | 698 (+1 skipped) |
| M9: end-to-end tests, README, CI | — | `9965dde` | 706 (+1 skipped) |
| `list` speed-up | — | `ff0cf8c` | 706 (+1 skipped) |

The one skipped test is the unreadable-file test. File permissions can't make a file unreadable on Windows, so it runs only on Linux and macOS.

### 8.2 Decisions approved during implementation

| When | Decision | How it was approved |
|---|---|---|
| M1 | Help-text padding in `cli-interface` §3.2, §3.4 and §4 aligned to commander's output, plus a sentence fixing help width at 120 columns (plan Q1) | Raised in the M1 report; committed with M1 |
| After M3 | Message text for `W_FRONTMATTER`, `W_DATE_WEEKDAY`, `W_DATE_FILENAME_MISMATCH`, `W_DUE_WEEKDAY`, `W_DUE_YEAR_ROLLED`, and skip reasons `not valid UTF-8 text` and `could not be read (<error code>)`, added to functional-spec §1.9 and cli-interface §3.1 | "Yes, both as proposed" |
| After M3 | Rule X-3: `- ACTION: …` in a plain bullet counts as an occurrence (test added) | "Yes, both as proposed" |
| M4 | Skipped and ignored file lines stay on **stdout** as part of the ingest summary. Wording in cli-interface §2 and AC-NFR-10 changed to match the §3.1 example | "Yes, and commit M4" |
| Gmail review | Fixes 1–3 (see §8.4) | "Approve 1–3" |

### 8.3 Choices Claude made where the spec was silent

Each was reported to the user at the time. None changes the fixture results.

- **M3:**
  - the rightmost `before` or unparseable `by` phrase is the due phrase;
  - a person next to a group word (`Sam & Team`) keeps the person;
  - a table owner cell outside the name grammar is one unknown token;
  - a table due cell outside the grammar is unknown.
- **M4:**
  - new attendees on a re-ingested note are linked but none are unlinked (no deletes outside the draft ledger);
  - an undated note counts as the latest when picking a due date.
- **M5/M6:**
  - the Source column prefers occurrences still present in the note;
  - the "without due date" footer counts open items only, also with `--all`;
  - an item checked in an undated note reports "meeting date unknown".
- **M7:**
  - the `Shared with:` line goes after `Due:`;
  - a person in `people.json` with nothing ingested gets "Nothing to follow up".
- **M8:**
  - every `env` value of 4 or more characters is redacted from all messages, including the server's stderr under `ACTIONTRACK_DEBUG=1`;
  - the gateway may import `config.ts` (a boundary-rule change);
  - the Gmail gateway factory moved from M1's `deps` to M7, where its interface is defined (reported as a plan deviation in M1).

### 8.4 Other notable technical discussions

- **Golden data (R-1).** In M4, `tests/tools/derive-golden-items.mjs` derived the 96 expected items with a separate in-memory merge model. The resulting `tests/expected/items.json` matched acceptance-criteria §2.1 and all 31 rows of §2.2, which cleared the risk.
- **Built-in SQLite.** `node:sqlite` loads under Vitest (R-3 cleared). Each ingest runs in one transaction, and a failure injected at the 50th insert rolls everything back.
- **Determinism.** Only `deps.ts` may read the clock or `process.env`, and an import-boundary test enforces this. A no-send scan and the boundary tests were in place from M1.
- **Duplicate drafts.** The follow-up snapshot hash ignores the date. A Gmail timeout keeps a "pending" ledger row, so the next run needs `--force`. A definite Gmail error deletes the pending row, and this is the only `DELETE` in the codebase (I-5).
- **Windows and MCP.** The MCP SDK starts servers with `cross-spawn`, so `npx` works on Windows (R-17 cleared). A missing command then shows "the server exited before it was ready" instead of `ENOENT`, still reported as `E_GMAIL_UNAVAILABLE`.
- **CI and performance.**
  - The first CI run passed on all three systems: Ubuntu and macOS 707 passed, Windows 706 + 1 skipped.
  - It showed one warning-only performance result: `list --all` over 3,000 items took 413 ms on Windows, against a 300 ms target.
  - The user said **"Yes, speed up list"**. `repo.readItems` now batches the owner and latest-source queries, which took it from 1,229 ms to 34 ms locally. The next CI run was green with no performance warnings.
- **GitHub push** (session `87e562a5`).
  - **Prompt:** "I want to push the current actiontrack project to GitHub so I can share it … Do not commit or push yet. Show me the files that will be committed and wait for my approval."
  - **Check:** `.gitignore` already excluded `node_modules/`, `dist/`, `.env*`, `*.db`, `people.json` and `gmail-mcp.json`, and no secrets were found.
  - **Email fix:** the user said **"Fix email first"**. The author email on the first six commits was rewritten to the user's work address, set for this repo only.
  - **Push:** `master` was pushed to https://github.com/nikitachorage-code/actionTrack. The old history is kept locally at `refs/backup/master-before-email-fix`, which was not pushed.
  - **Not done:** adding `.claude/settings.local.json` to `.gitignore` was suggested but not done.
- **Placeholder brief.**
  - On 2026-12-01 the user sent a milestone brief that still contained `[MILESTONE NAME]`.
  - Claude didn't implement anything. It replied that all nine milestones were done and asked which work was meant.
- **Gmail MCP integration review** (2026-12-02).
  - **Prompt** (excerpt): "Review the Gmail MCP configuration and available tools … Do not guess owner email addresses … Wait for approval before implementing the Gmail integration."
  - **What was reviewed:** no Gmail MCP server was installed on the machine. Claude read the published source and README of `@gongrzhe/server-gmail-autoauth-mcp` 1.1.11 but didn't install or run it. Choosing the server remains the user's call.
  - **Gap found:** when the token has expired or been revoked, that server returns `"Error: …"` as normal text, without `isError`. actiontrack treated this as success.
  - **Fixes:** the user replied **"Approve 1–3"**:
    1. A draft ID is now required. Without one, actiontrack reports `E_GMAIL_TOOL` and keeps the pending row. A config with no way to read the ID is rejected.
    2. `staticArguments` may not set `to`, `cc`, `bcc`, `from`, `replyTo`, `threadId`, `inReplyTo` or `attachments`.
    3. The server is started with `ACTIONTRACK_HOME` as its working directory.
  - **Tests:** 734 passed and 1 skipped. Earlier full runs had timeout failures while the machine's CPU was saturated.
  - **New acceptance criteria:** AC-SAFE-10 to 12.
  - **Other changes:** the specs (gmail-integration, acceptance-criteria, cli-interface) and the README were updated. The README now warns that the server's Google access is broad enough to send mail.

## 9. Current status and pending work

Status as of 2026-12-03:

**Done**
- M1–M9 and the `list` speed-up are committed and pushed. `master` is in sync with `origin/master` at `ff0cf8c`.
- CI (GitHub Actions, Node 24, Ubuntu, macOS and Windows) passed on `ff0cf8c` with no performance warnings.
- All four commands work end to end. Every acceptance criterion in the committed specs has a test that names it.

**Not done or not verified**
- **Gmail review fixes are uncommitted.** The three fixes from 2026-12-02 are only in the working tree: 10 modified files in `README.md`, three specs, `src/config.ts`, `src/followup/gateway.ts` and four test files. They aren't committed or pushed, and CI hasn't run on them.
- **Real Gmail is untested.** No Gmail MCP server has been chosen, installed or authorised. The manual smoke test (gmail-integration §9 and the README) hasn't been run, so drafts have never been created in a real Gmail account.
- **Two minor points from M1 are unanswered:**
  - `done` with a well-formed ID larger than `MAX_SAFE_INTEGER` reports `E_ID_NOT_FOUND`, and the spec doesn't cover this case;
  - architecture §2 doesn't list `src/deps.ts` or `src/warningFilter.ts`.
- **Housekeeping:**
  - `.claude/settings.local.json` isn't in `.gitignore`;
  - the local backup ref `refs/backup/master-before-email-fix` still exists;
  - the branch is named `master`.
- **This document** (`docs/claude-conversation.md`) is new and not committed.
