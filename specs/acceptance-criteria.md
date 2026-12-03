# actiontrack — Acceptance Criteria

| | |
|---|---|
| Version | 1.0 (Phase 2, approved 2026-12-01) |
| Covers | Every FR-*, BR-* and NFR-* in [requirements.md](requirements.md) (matrix in §9) |
| Scenario types | **P** positive · **N** negative · **E** edge case · **S** safety |

---

## 1. Test conventions

| Item | Value |
|---|---|
| Fixture notes | `notes/`: the 36 supplied files, byte-identical copies (SHA-256 verified) |
| Home | a fresh temporary `ACTIONTRACK_HOME` per test |
| Today | **2026-12-01** unless a scenario says otherwise (injected clock) |
| `people.json` | all 9 attendees with `<first>.<last>@example.com`; aliases `Priya N.` → Priya Nair, `Priya S.` → Priya Shah (variants noted per test) |
| Gmail | `FakeDraftGateway` (modes `ok` / `definite-error` / `timeout`) or the stub MCP server. The real Gmail is never used. |
| "No Gmail contact" | the fake records 0 calls / the stub records 0 requests |

---

## 2. Ingest

### 2.1 Golden totals

After `ingest notes` into an empty store:

| Metric | Expected |
|---|---|
| Files found / `.md` / ingested / skipped / ignored | 36 / 35 / **33** / **2** / **1** |
| Skipped | `2026-09-09-notes-final-v2.md` (`SKIP_EMPTY`), `scratch.md` (`SKIP_BINARY`) |
| Ignored | `2026-09-19-offsite-draft.txt` (`IGNORED_NOT_MD`) |
| Meetings stored | 33 (`date_status`: 31 parsed, 1 unparseable, 1 missing) |
| People stored | 9 from attendees, plus config-only people (none with the fixture config) |
| Occurrences | **119** (117 `checkbox`, 1 `table`, 1 `action_line`); 13 checked |
| Action items | **96** (96 new, 0 updated, 0 unchanged); 23 repeat occurrences merged |
| Status | 13 done (`1, 2, 4, 7, 17, 19, 20, 38, 47, 59, 61, 82, 85`), 83 open |
| Owner status | 84 resolved · 7 ambiguous (`27, 39, 54, 55, 75, 77, 96`) · 5 unassigned (`18, 32, 33, 56, 63`) · 0 unknown |
| Due status | 70 resolved · 4 unknown (`10, 32, 67, 96`) · 22 none |
| Overdue on 2026-12-01 | 59 |
| Warnings | **17**: 7 `W_OWNER_AMBIGUOUS`, 2 `W_OWNER_ROSTER`, 4 `W_DUE_UNKNOWN`, 2 `W_ATTENDEES_MISSING`, 1 `W_DATE_UNPARSEABLE`, 1 `W_DATE_MISSING` (exact lines in [cli-interface.md §3.1](cli-interface.md#31-ingest)) |

### 2.2 Golden items (selected)

| ID | Owner(s) | Task | Due (status) | Status | Occurrences (`file:line`) |
|---|---|---|---|---|---|
| 1 | Priya Nair | send the revised quote to Acme | 2026-09-11 | done (note, 2026-09-15) | 09-01-quote-portal-kickoff:9, 09-08-quote-portal-weekly:9, 09-15-quote-portal-weekly:9 |
| 3 | Anita Desai | share first wireframes | 2026-09-03 | open | 09-01-quote-portal-kickoff:11 |
| 8 | Rahul Verma | review the schema mapping doc | 2026-09-07 | open | 09-03-billing-migration-sync:10, 09-17-billing-migration-sync:12 |
| 10 | Sam Okafor | snapshot the production DB | unknown `before cutover` | open | 09-03-billing-migration-sync:12 |
| 17 | Meera Iyer | book the renewal call with Acme's CTO | 2026-09-30 | done (note, 2026-10-14) | 09-10:11, 09-28:9, 10-14:11 |
| 21 | Rahul Verma | estimate the SSO work | 2026-09-28 | open | 09-14:11, 09-24:12 |
| 22 | Lena Fischer | collect 5 customer quotes for the landing page | 2026-10-02 | open | 09-14:12 (due 2026-09-30), 09-24:11 (due 2026-10-02) |
| 23 | Anita Desai | share updated wireframes | 2026-09-24 | open | 09-15:10, 09-22:9 |
| 27 | ambiguous: Priya Nair \| Priya Shah | sign off the cutover checklist | 2026-09-21 | open | 09-17-billing-migration-sync:9 |
| 29 | Anita Desai | audit colour contrast on the dashboard | 2026-09-21 | open | 09-18-design-review:11 |
| 30 | Anita Desai, Rahul Mehta | agree on the component API | 2026-09-23 | open | 09-18-design-review:12 |
| 31 | Lena Fischer (collaborator Priya Nair) | collect user feedback on the prototype | 2026-09-25 | open | 09-18-design-review:13 |
| 32 | unassigned: Everyone | review the prototype | unknown `before the next review` | open | 09-18-design-review:14 |
| 37 | Karan Joshi | refund affected customers | none | open | 09-21-incident-review:17 (only) |
| 40 | Sam Okafor | rotate the staging credentials | none | open | 09-23-standup:9 |
| 48 | Sam Okafor | schedule cutover for Saturday 10 Oct | none | open | 09-29:11 |
| 49 | Karan Joshi | freeze invoice edits from 9 Oct | none | open | 09-29:12, 10-08:11 |
| 51 | Karan Joshi | validate targets against the budget | 2026-10-05 | open | 09-30-q4-offsite:10 (nested) |
| 52 | Lena Fischer | run the customer survey, results | 2026-10-15 | open | 09-30-q4-offsite:11 |
| 57 | Anita Desai | Refresh the brand kit | 2026-10-09 | open | 09-30-q4-offsite:22 (`table`) |
| 58 | Karan Joshi | circulate the offsite summary | 2026-10-01 | open | 09-30-q4-offsite:24 (`action_line`) |
| 59 | Karan Joshi | approve the Q4 cloud spend | 2026-10-02 | done (note, 2026-10-02) | 09-30-standup:11, 10-02-finance-sync:9 |
| 64 | Sam Okafor | cut cloud costs by 10% — proposal | 2026-10-09 | open | 10-02-finance-sync:10 |
| 67 | Meera Iyer | chase Orbit Labs | unknown `by Friday` | open | 10-03-sales-pipeline:6 |
| 69 | Rahul Verma | start SSO spike | 2026-10-13 | open | 10-05-onboarding-retro:9 |
| 72 | Meera Iyer | demo the portal to Acme | 2026-10-14 | open | 10-06:10 |
| 82 | Karan Joshi | revoke access for the two ex-contractors | none | done (note, 2026-10-09) | 10-09-security-review:21 |
| 92 | Meera Iyer | follow up on the demo | none | open | 10-13:12 |
| 94 | Lena Fischer | schedule the quarterly business review for November | none | open | 10-14:10 |
| 95 | Sam Okafor | chase the vendor | none | open | untitled:1 |
| 96 | ambiguous: Priya Nair \| Priya Shah | send the slides | unknown `by Friday` | open | untitled:2 |

The implementation phase will turn the full list of 96 items into `tests/expected/items.json`, checked against this table.

### 2.3 Scenarios

| ID | Type | Given / When | Then | Covers |
|---|---|---|---|---|
| AC-ING-01 | P | empty store; `ingest notes` | Totals exactly as §2.1; exit 0 | FR-ING-01…10 |
| AC-ING-02 | P | as above | Every item in §2.2 matches on all columns | FR-ING-06/07, BR-01, BR-05, BR-15 |
| AC-ING-03 | P | as above | stderr has exactly the 17 warning lines listed in cli-interface §3.1, in that order | FR-ING-10 |
| AC-ING-04 | P | ingest twice | 2nd run: `0 new items, 0 updated, 96 unchanged`, "No changes."; row counts in every table unchanged; IDs identical | FR-ING-09, NFR-02 |
| AC-ING-05 | P | after ingest | Every item has ≥ 1 occurrence. For every occurrence, line `line` of `meetings.source_path` (CR removed) equals `raw_text` exactly | FR-ING-08, NFR-03 |
| AC-ING-06 | S | SHA-256 of all 36 files before and after ingest | Identical | FR-ING-12, BR-11 |
| AC-ING-07 | E | after ingest | No occurrence has `raw_text` starting with `>` (blockquote), or containing `Owner to remediate`, `hardware tokens` or `Book the venue` | FR-ING-05 |
| AC-ING-08 | E | after ingest | Q4 offsite produced 9 occurrences (lines 9, 10, 11, 12, 16, 17, 18, 22, 24) | FR-ING-04 |
| AC-ING-09 | E | after ingest | finance-sync (CRLF, `[X]`, `*`, `+`, em dash) produced 4 occurrences; line 9 is checked and closes #59 | FR-ING-02/04 |
| AC-ING-10 | N | `ingest does-not-exist` | `E_FOLDER`, exit 1; the store file is not created (or is unchanged if it existed) | FR-ING-11 |
| AC-ING-11 | N | `ingest notes/2026-09-02-standup.md` (a file) | `E_FOLDER` "not a directory", exit 1 | FR-ING-11 |
| AC-ING-12 | E | folder with no `.md` files | `0 ingested`, no items, exit 0 | P-1…P-3 |
| AC-ING-13 | E | folder with a subdirectory `old/` that contains notes | `old` reported `IGNORED_DIRECTORY`; its notes are not read | P-2 |
| AC-ING-14 | E | `.md` file with bytes `C3 28` (invalid UTF-8, no NUL) | `SKIP_ENCODING`; the other files are ingested | BR-06 |
| AC-ING-15 | E | note with front matter `---\ntitle: [unclosed\n---` | `W_FRONTMATTER`; body still parsed; its actions ingested | P-6 |
| AC-ING-16 | E | copy of `notes/`; ingest; in the copy of `2026-09-02-standup.md`, append `- [ ] Sam to order snacks by Friday` and delete line 10 (`Sam to share the VPN guide`); re-ingest | 1 new item (#97, due 2026-09-04); #6's occurrence has `present = 0`; #6 still exists; all other IDs unchanged | P-12, A-04, BR-12 |
| AC-ING-17 | E | ingest `notes/`, then ingest the original `Downloads\notes (1)\notes` | 0 new items (same file names and content) | A-03 |
| AC-ING-18 | E | synthetic: note 2026-01-10 `- [x] Sam to file taxes`, note 2026-01-20 `- [ ] Sam to file taxes` | One item, done; `W_REOPEN_IGNORED` on the 01-20 line | BR-10, M-5 |
| AC-ING-19 | E | synthetic: attendees `Ana Lima`; `- [ ] Bob to fix it` | `owner_status = unknown`; `W_OWNER_UNKNOWN`; no Person "Bob" created | O-6 |
| AC-ING-20 | N | inject a failure on the 50th insert during the merge | `E_STORE`, exit 2; all row counts equal to before the run | NFR-05, M-8 |
| AC-ING-21 | P | ingest into two fresh homes | Identical table contents, apart from `*_at` timestamps | NFR-01 |
| AC-ING-22 | E | folder path containing spaces and parentheses (`notes (copy)`) | Works as AC-ING-01 | NFR-10 |
| AC-ING-23 | E | `ACTIONTRACK_HOME` points at a corrupt (non-SQLite) `actiontrack.db` | `E_STORE`, exit 2; the file is not overwritten | NFR-04 |
| AC-ING-24 | P | after AC-ING-01 and after AC-ING-16 | Invariants hold: I-1 every item has ≥ 1 occurrence; I-2 status equals "any occurrence checked or CLI done"; I-3 item due fields equal the latest due-stating occurrence; I-4 `owner_status` agrees with `item_owners`; I-5 no person, meeting, occurrence or item row count ever decreases | data-model §7 |
| AC-ING-25 | E | synthetic note with `- [ ] Sam to by Friday` plus a valid line | `W_EMPTY_TASK` on the first line; the valid line is ingested; exit 0 | T-7, BR-06 |
| AC-ING-26 | E | after AC-ING-17 | Every meeting's `source_path` points into the second folder (refreshed even though the content is unchanged) | P-12 |

### 2.4 Due-date resolution (unit, rules D-1 … D-14, T-6)

| # | Meeting date | Text | Expected |
|---|---|---|---|
| AC-DATE-01 | 2026-09-01 (Tue) | `by Friday` | 2026-09-04 |
| AC-DATE-02 | 2026-09-01 | `by Thursday` | 2026-09-03 |
| AC-DATE-03 | 2026-09-18 (Fri) | `by Mon` | 2026-09-21 |
| AC-DATE-04 | 2026-09-04 (Fri) synthetic | `by Friday` | 2026-09-11 (strictly after) |
| AC-DATE-05 | 2026-10-05 (Mon) | `by next Tuesday` | 2026-10-13 |
| AC-DATE-06 | 2026-09-02 | `by tomorrow` | 2026-09-03 |
| AC-DATE-07 | 2026-09-21 | `by EOD tomorrow` | 2026-09-22 |
| AC-DATE-08 | 2026-10-08 | `by EOD` | 2026-10-08 |
| AC-DATE-09 | 2026-09-30 | `… summary tomorrow` (no keyword) | 2026-10-01 |
| AC-DATE-10 | 2026-09-03 (Thu) | `by end of next week` | 2026-09-11 |
| AC-DATE-11 | 2026-09-14 | `by end of month` | 2026-09-30 |
| AC-DATE-12 | 2026-09-30 | `by mid-October` | 2026-10-15 |
| AC-DATE-13 | 2026-09-30 | `by Oct 3rd` / `by Oct 5th` | 2026-10-03 / 2026-10-05 |
| AC-DATE-14 | 2026-09-30 | `results due 15 October` | 2026-10-15 |
| AC-DATE-15 | 2026-09-14 | `by Wed 16 Sep` | 2026-09-16, no warning |
| AC-DATE-16 | 2026-09-14 synthetic | `by Tue 16 Sep` | 2026-09-16 + `W_DUE_WEEKDAY` |
| AC-DATE-17 | 2026-12-20 synthetic | `by 5 Jan` | 2027-01-05 + `W_DUE_YEAR_ROLLED` |
| AC-DATE-18 | 2026-10-02 | `cut cloud costs by 10% — proposal by 2026-10-09` | 2026-10-09; task keeps `by 10%` |
| AC-DATE-19 | 2026-10-06 | `on 2026-10-14` | 2026-10-14 |
| AC-DATE-20 | 2026-10-13 | `follow up on the demo` | none |
| AC-DATE-21 | 2026-09-29 | `from 9 Oct` / `for Saturday 10 Oct` | none (text stays in task) |
| AC-DATE-22 | 2026-09-03 | `before cutover` | unknown, raw kept, warning |
| AC-DATE-23 | unknown (untitled) | `by Friday` | unknown, warning |
| AC-DATE-24 | unknown | `by 2026-10-09` | 2026-10-09 (explicit year still resolves) |
| AC-DATE-25 | unknown | `by 10 Sep` | unknown (no year anchor) |
| AC-DATE-26 | 2026-09-08 | `by next sprint` | unknown + `W_DUE_UNKNOWN` |
| AC-DATE-27 | any | resolver called twice with a different system clock | same results (never reads the clock) |
| AC-DATE-28 | — (meeting-date parsing, P-9) | header `Date: 9 September 2026` / `Monday, 14 September 2026` / `sometime last week` | 2026-09-09 / 2026-09-14 / unparseable |

### 2.5 Owner resolution (unit, rules O-1 … O-8)

| # | Meeting attendees | Owner text | Expected |
|---|---|---|---|
| AC-OWN-01 | Priya Nair, Rahul Mehta, Anita Desai, Sam Okafor | `Priya` | resolved Priya Nair |
| AC-OWN-02 | Karan Joshi, Sam Okafor, Rahul Verma, Priya Shah, Priya Nair | `Priya` | ambiguous {Priya Nair, Priya Shah}; never resolved |
| AC-OWN-03 | same as 02 | `Priya S.` / `Priya N.` | Priya Shah / Priya Nair |
| AC-OWN-04 | none (no list) | `Rahul` | ambiguous {Rahul Mehta, Rahul Verma} |
| AC-OWN-05 | none | `Sam` | Sam Okafor + `W_OWNER_ROSTER` |
| AC-OWN-06 | Anita Desai, Rahul Mehta, … | `@anita:` | Anita Desai |
| AC-OWN-07 | Anita Desai, Rahul Mehta, … | `Anita & Rahul` | owners Anita Desai + Rahul Mehta |
| AC-OWN-08 | Lena Fischer, Priya Nair, … | `Lena (with Priya)` | owner Lena Fischer; collaborator Priya Nair |
| AC-OWN-09 | any | `Everyone`, `Team`, `Someone`, `TBD` | unassigned with that label |
| AC-OWN-10 | any | text with no `X to` prefix (`Book the venue`) | unassigned, label null, task = full text |
| AC-OWN-11 | Ana Lima | `Bob` | unknown, `W_OWNER_UNKNOWN` |
| AC-OWN-12 | people.json alias `PN` → Priya Nair | `PN` | Priya Nair |
| AC-OWN-13 | Ana Lima | `Need to fix the build` | owner `Need` → unknown + `W_OWNER_UNKNOWN` (surfaced, not dropped) |
| AC-OWN-14 | Priya Shah listed before Priya Nair (09-17) | `Priya` | candidates stored and shown as `Priya Nair\|Priya Shah` (alphabetical) |

---

## 3. List

| ID | Type | Given / When | Then | Covers |
|---|---|---|---|---|
| AC-LST-01 | P | after ingest; `list` | 83 rows, all `status ∈ {open, overdue}`. Order starts `3, 5, 8, 11, 9, 13, 15, 16…`. The unknown-due block is `10, 32, 67, 96`, followed by no-due items in ID order starting with `6`. Exit 0 | FR-LST-01/02 |
| AC-LST-02 | P | same | Footer `83 open · 59 overdue · 24 without due date (20 not set, 4 unknown)` | FR-LST-05, BR-08 |
| AC-LST-03 | P | same | #8 Source = `2026-09-17-billing-migration-sync.md:12` (latest occurrence), Due = 2026-09-07 | FR-LST-02, BR-15 |
| AC-LST-04 | P | same | #27 Owner = `Priya? (Priya Nair\|Priya Shah)`; #32 Owner = `(unassigned: Everyone)`; #10 Due = `unknown ("before cutover")` | FR-LST-03, BR-02/03/04 |
| AC-LST-05 | P | `list --all` | 96 rows; done items show `done` and are never `overdue`; footer adds `· 13 done` | FR-LST-04, BR-08 |
| AC-LST-06 | P | `list --owner "Priya Nair"` | Rows `45, 60, 74, 91` only (not #31 collaborator, not ambiguous #27/#54/#77/#96) | FR-LST-04, BR-14 |
| AC-LST-07 | P | `list --owner "Rahul Mehta"` | Includes #30 (co-owned) | BR-14 |
| AC-LST-08 | N | `list --owner Priya` | `E_OWNER_AMBIGUOUS` listing both; exit 1 | FR-LST-04, BR-04 |
| AC-LST-09 | N | `list --owner Bob` | `E_OWNER_UNKNOWN`; exit 1 | FR-LST-04 |
| AC-LST-10 | E | today = 2026-09-21 | #27 and #29 (due 2026-09-21) show `open` (due today ≠ overdue); #8 shows `overdue` | BR-08 |
| AC-LST-11 | E | empty store | `No action items yet. Run: actiontrack ingest <folder>`; exit 0 | FR-LST-06 |
| AC-LST-12 | S | DB file hash before/after `list` | Unchanged | L-9 |
| AC-LST-13 | N | `list --bogus` | usage error, exit 1 | NFR-12 |

## 4. Done

| ID | Type | Given / When | Then | Covers |
|---|---|---|---|---|
| AC-DON-01 | P | `done 3` | `Marked #3 done: share first wireframes (Anita Desai)`; exit 0; #3 has `done_source = cli`, `done_at` set; `list` shows 82 rows | FR-DON-01 |
| AC-DON-02 | P | `done #3` | Same as AC-DON-01 (`#` accepted) | N-1 |
| AC-DON-03 | E | `done 3` twice | 2nd: `#3 is already done (via CLI on …)`; exit 0; row unchanged | FR-DON-02 |
| AC-DON-04 | E | `done 1` (done in a note) | `#1 is already done (checked in 2026-09-15-quote-portal-weekly.md, meeting of 2026-09-15)`; exit 0 | FR-DON-02 |
| AC-DON-05 | N | `done 999` | `E_ID_NOT_FOUND`; exit 1; DB unchanged | FR-DON-03 |
| AC-DON-06 | N | `done abc`, `done 0`, `done -1`, `done 1.5`, `done` (missing) | `E_ID_INVALID` / usage error; exit 1; DB unchanged | FR-DON-03 |
| AC-DON-07 | E | `done 3`, then re-ingest `notes` | #3 still done; `0 new`; no `W_REOPEN_IGNORED` (its only occurrence is older than the CLI completion) | FR-DON-04, BR-10 |
| AC-DON-08 | E | `done 27` (ambiguous item) | Works; exit 0 | N-6 |
| AC-DON-09 | S | note hashes before/after `done` | Unchanged | BR-11 |

## 5. Follow-up

| ID | Type | Given / When | Then | Covers |
|---|---|---|---|---|
| AC-FUP-01 | P | `followup "Priya Nair"` (fake ok) | Exactly 1 `createDraft` call: `to = priya.nair@example.com`; subject `Follow-up: your open action items (4)`; body lists `#45, #60, #74, #91` in that order, each with due, `(overdue)` and `From:` lines, matching gmail-integration §6 exactly. 1 ledger row `created`; stdout says it has NOT been sent; exit 0 | FR-FUP-01…06 |
| AC-FUP-02 | P | same | Body does not contain #1 or #47 (done), #31 (collaborator only), or #27/#54/#77/#96 (ambiguous) | BR-07, BR-14 |
| AC-FUP-03 | P | `followup Sam` | Resolves to Sam Okafor; 13 items in order `28, 34, 64, 78, 53, 79, 86, 10, 6, 40, 48, 73, 95`; #10 shows `Due: unknown ("before cutover")`; #6 shows `Due: not set` | F-1, F-5 |
| AC-FUP-04 | P | `followup "Rahul Mehta"` and `followup "Anita Desai"` | Both drafts contain #30 with `Shared with:` naming the other | BR-14 |
| AC-FUP-05 | E | run AC-FUP-01 twice | 2nd run: 0 gateway calls; message "already exists … draft <id>"; exit 0; ledger unchanged | FR-FUP-07, NFR-02 |
| AC-FUP-06 | E | AC-FUP-01; `done 60`; `followup "Priya Nair"` | 1 call with 3 items; old row `superseded`, new row `created`; stdout names the previous draft as out of date | P2-3, BR-07 |
| AC-FUP-07 | E | AC-FUP-01 with today 2026-12-01, re-run with today 2026-12-02 | 0 calls (snapshot hash ignores the date) | FR-FUP-07 |
| AC-FUP-08 | P | `followup "Priya Nair" --dry-run` with no `gmail-mcp.json` | Prints To/Subject/Body; 0 calls; ledger unchanged; exit 0 | FR-FUP-08, NFR-06 |
| AC-FUP-09 | N | `followup Priya` | `E_OWNER_AMBIGUOUS` (Priya Nair, Priya Shah); 0 calls; exit 1 | FR-FUP-01, BR-04 |
| AC-FUP-10 | N | `followup Bob` | `E_OWNER_UNKNOWN`; 0 calls; exit 1 | FR-FUP-01 |
| AC-FUP-11 | E | `done 5 11 24 30` (one at a time), then `followup "Rahul Mehta"` | `Nothing to follow up …`; 0 calls; exit 0 | FR-FUP-03 |
| AC-FUP-12 | N | people.json without Lena; `followup "Lena Fischer"` | `E_EMAIL_MISSING`; 0 calls; no ledger row; exit 1 | FR-FUP-04, BR-13 |
| AC-FUP-13 | N | people.json missing entirely; `followup Sam` | `E_EMAIL_MISSING` naming the expected file path; exit 1 | BR-13 |
| AC-FUP-14 | N | fake `definite-error` | `E_GMAIL_TOOL`; exit 2; **no** ledger row. Re-run with fake ok → exactly 1 draft | FR-FUP-09 |
| AC-FUP-15 | E | fake `timeout` | `E_GMAIL_TIMEOUT`; exit 2; 1 `pending` row. Re-run (ok) without `--force` → `E_DRAFT_UNCONFIRMED`, 0 calls, exit 1. Re-run with `--force` → pending `abandoned`, 1 call, `created` | FR-FUP-07/09, E42 |
| AC-FUP-16 | E | `--force` with an unchanged snapshot | 1 call; previous `superseded` | P2-6 |
| AC-FUP-17 | S | `followup "Sam Okafor"` | Body contains none of: `pen-test`, `Forty-one customers`, `Discussion`, `idempotency key` (discussion text), nor any other person's email | NFR-08, R-5 |
| AC-FUP-18 | E | today = 2026-10-09; `followup Sam` | #64 and #78 (due 2026-10-09) show `(due today)`; #28 shows `(overdue)` | BR-08 |
| AC-FUP-19 | N | `gmail-mcp.json` with a bad `command` (stub not found) | `E_GMAIL_UNAVAILABLE`; exit 2; no ledger row | gmail §8 |
| AC-FUP-20 | E | synthetic `Anita & Priya to prepare X` where both Priyas attend | Item ambiguous; included in Anita Desai's draft (with `Shared with: Priya? (Priya Nair\|Priya Shah)`); in neither Priya's draft | F-2, BR-14, E50 |
| AC-FUP-21 | E | AC-FUP-01; a new note restates #45 (adds a source); `followup "Priya Nair"` | Snapshot changed → 1 new draft; previous `superseded` | gmail §6 snapshot hash |
| AC-FUP-22 | E | pending row exists **and** an identical created draft exists; run without `--force` | `E_DRAFT_UNCONFIRMED`, exit 1 (the pending check comes first) | F-7 |

## 6. Gmail safety

| ID | Type | Given / When | Then | Covers |
|---|---|---|---|---|
| AC-SAFE-01 | S | static scan of `src/` | No match for `send_email`, `sendMessage`, `drafts.send`, `messages.send`, `nodemailer`, `smtp`, `mailto:`. `callTool(` appears only in `followup/gateway.ts` | BR-09, S-5, S-6 |
| AC-SAFE-02 | S | `gmail-mcp.json` `draftTool.name = "send_email"` | `E_GMAIL_CONFIG` before launch; the stub receives 0 requests; exit 1 | S-2 |
| AC-SAFE-03 | S | `draftTool.name = "draft_and_send"` | `E_GMAIL_CONFIG` (contains "send") | S-2 |
| AC-SAFE-04 | S | stub's `draft_email` schema includes `send: boolean` | `E_GMAIL_CONFIG` after `tools/list`; no `tools/call`; pending row deleted | S-3 |
| AC-SAFE-05 | S | `staticArguments: {"send": true}` | `E_GMAIL_CONFIG` at config validation | S-4 |
| AC-SAFE-06 | S | successful run against the stub | The stub log shows exactly these **requests**: `initialize`, `tools/list`, one `tools/call(draft_email)`. The only **notification** from the client is `notifications/initialized`. The client declared no capabilities | S-1, S-7 |
| AC-SAFE-07 | S | import `followup/gateway.ts` | Runtime exports are only `McpDraftGateway` (whose public method is only `createDraft`) and types | S-5 |
| AC-SAFE-08 | S | every successful `followup` output | Contains `NOT been sent` | S-8 |
| AC-SAFE-09 | S | `package.json` dependencies | No Gmail REST/SMTP/mail-sending packages | S-6 |
| AC-SAFE-10 | S | the stub returns a result without `isError` and without a draft ID (`"Draft saved."`, or `"Error: invalid_grant …"` as plain text) | `E_GMAIL_TOOL` with the server text (env secrets redacted); exit 2; the pending row is **kept**; no `created` row; output does not say "Draft created"; hint says to check Gmail Drafts. A `gmail-mcp.json` with neither `draftId.structuredPath` nor `draftId.textPattern` → `E_GMAIL_CONFIG` | G-4, §4, §8 |
| AC-SAFE-11 | S | `staticArguments` containing any of `to`, `cc`, `bcc`, `from`, `replyTo`, `threadId`, `inReplyTo`, `attachments` | `E_GMAIL_CONFIG` at config validation; the stub receives 0 requests; exit 1 | S-4, R-5 |
| AC-SAFE-12 | S | successful run against the stub with a Gmail-server-like `draft_email` schema (array `to`, `cc`, `bcc`, `threadId`, `inReplyTo`, `attachments`, `mimeType`), started from another working directory | Accepted by S-3; the call's arguments are exactly `to` (one-element array), `subject`, `body` and the static `mimeType`; the draft ID is read by `textPattern`; the server's working directory is `$ACTIONTRACK_HOME` | §3, §4, R-5 |

## 7. Non-functional

| ID | Type | Scenario | Then | Covers |
|---|---|---|---|---|
| AC-NFR-01 | P | gateway factory replaced with one that throws if constructed | `ingest`, `list`, `done`, `followup --dry-run` all succeed (no network path) | NFR-06 |
| AC-NFR-02 | P | `--help` on the top level and each command | Exit 0; output matches cli-interface §3/§4 | NFR-12 |
| AC-NFR-03 | P | 500 synthetic notes | `ingest` < 2 s; `list` and `done` < 300 ms each (CI warning threshold, not a hard failure) | NFR-11 |
| AC-NFR-04 | P | run the suite on Windows, macOS and Linux CI | Identical results; CRLF fixture passes | NFR-10 |
| AC-NFR-05 | N | `ACTIONTRACK_DEBUG` unset; force `E_INTERNAL` | One-line error without a stack; exit 2 | NFR-04 |
| AC-NFR-06 | S | `gmail-mcp.json` `env` contains a secret; any error path | The secret never appears in stdout or stderr | NFR-09 |
| AC-NFR-07 | P | import-boundary test | Pure modules import no `fs`, `node:sqlite` or MCP SDK; nothing outside `db/` contains SQL | NFR-14, architecture §2 |
| AC-NFR-08 | P | `npm run build` and `npm run lint` | `tsc` succeeds with `strict: true`, ESM output, Node ≥ 24 engine; oxlint clean | C-01 |
| AC-NFR-09 | S | run every command from inside the repo with `ACTIONTRACK_HOME` set to a temp dir | No file is created or changed inside the repo or `notes/`; `actiontrack.db` exists only in the temp home | C-04, C-05 |
| AC-NFR-10 | P | stdout vs stderr in AC-ING-01 | Summary, including the skipped/ignored file lines, on stdout; warnings on stderr | NFR-12 |

## 8. Business-rule checklist (Phase 2 brief)

| Brief rule | Requirement | Verified by |
|---|---|---|
| Relative due dates use the meeting date | BR-01 | AC-DATE-01…13, AC-DATE-27, AC-ING-02 |
| Unresolvable dates stay unknown | BR-02 | AC-DATE-22…26, AC-LST-04 |
| Missing owners are unassigned | BR-03 | AC-OWN-09/10, AC-LST-04 |
| Ambiguous owners are not auto-assigned | BR-04 | AC-OWN-02/04, AC-ING-02 (#27, #96), AC-FUP-02/09, AC-LST-08 |
| Duplicates are merged with all sources kept | BR-05 | AC-ING-02 (#1, #17, #22, #59), AC-ING-04/05 |
| Malformed notes are reported and skipped | BR-06 | AC-ING-01/14/15, golden skipped list |
| Completed items are excluded from follow-ups | BR-07 | AC-FUP-02/06 |
| Overdue is derived from due date and status | BR-08 | AC-LST-02/05/10, AC-FUP-18 |
| Drafts only | BR-09 | AC-SAFE-01…09 |

## 9. Traceability matrix

| Requirement | Acceptance criteria |
|---|---|
| FR-ING-01 | AC-ING-01, AC-ING-13, AC-ING-22 |
| FR-ING-02 | AC-ING-01, AC-ING-09, AC-ING-14 |
| FR-ING-03 | AC-ING-02, AC-DATE-28, AC-ING-15 |
| FR-ING-04 | AC-ING-08, AC-ING-09 |
| FR-ING-05 | AC-ING-07 |
| FR-ING-06 | AC-ING-02, AC-DATE-*, AC-OWN-* |
| FR-ING-07 | AC-ING-02 |
| FR-ING-08 | AC-ING-05 |
| FR-ING-09 | AC-ING-04, AC-ING-17 |
| FR-ING-10 | AC-ING-01, AC-ING-03 |
| FR-ING-11 | AC-ING-10, AC-ING-11 |
| FR-ING-12 | AC-ING-06 |
| FR-LST-01…06 | AC-LST-01…11 |
| FR-DON-01…04 | AC-DON-01…07 |
| FR-FUP-01 | AC-FUP-03, AC-FUP-09, AC-FUP-10 |
| FR-FUP-02 | AC-FUP-02, AC-FUP-04 |
| FR-FUP-03 | AC-FUP-11 |
| FR-FUP-04 | AC-FUP-12, AC-FUP-13 |
| FR-FUP-05 | AC-FUP-01, AC-FUP-17 |
| FR-FUP-06 | AC-FUP-01, AC-SAFE-06 |
| FR-FUP-07 | AC-FUP-05, AC-FUP-07, AC-FUP-15 |
| FR-FUP-08 | AC-FUP-08 |
| FR-FUP-09 | AC-FUP-14, AC-FUP-15, AC-FUP-19 |
| BR-01…09 | §8 |
| BR-10 | AC-ING-18, AC-DON-07 |
| BR-11 | AC-ING-06, AC-DON-09 |
| BR-12 | AC-ING-02, AC-ING-04, AC-ING-16 |
| BR-13 | AC-FUP-12, AC-FUP-13 |
| BR-14 | AC-FUP-02, AC-FUP-04, AC-LST-06, AC-LST-07 |
| BR-15 | AC-ING-02 (#22), AC-LST-03 |
| NFR-01 | AC-ING-21, AC-DATE-27 |
| NFR-02 | AC-ING-04, AC-FUP-05 |
| NFR-03 | AC-ING-05 |
| NFR-04 | AC-ING-23, AC-NFR-05 |
| NFR-05 | AC-ING-20 |
| NFR-06 | AC-NFR-01, AC-FUP-08 |
| NFR-07 | AC-SAFE-01…09 |
| NFR-08 | AC-FUP-17 |
| NFR-09 | AC-NFR-06 |
| NFR-10 | AC-ING-22, AC-NFR-04, AC-ING-09 |
| NFR-11 | AC-NFR-03 |
| NFR-12 | AC-NFR-02, AC-NFR-10, AC-LST-13 |
| NFR-13 | §1 conventions, AC-FUP-* (fake gateway) |
| NFR-14 | AC-NFR-07 |
| C-01 | AC-NFR-08 |
| C-02 | AC-SAFE-06, AC-FUP-19 |
| C-03 | AC-SAFE-01…09 |
| C-04 | AC-ING-06, AC-DON-09, AC-NFR-09 |
| C-05 | AC-NFR-09 |
| A-01 | *Untested premise* (single process). Only the safe-failure part is covered: a second writer gets `E_STORE` (architecture §7) |
| A-02 | AC-ING-01 (9 people from attendee lists) |
| A-03 | AC-ING-17, AC-ING-26 |
| A-04 | AC-ING-16 |
| A-05 | *Premise* behind BR-01; verified indirectly by AC-DATE-* |
| A-06 | AC-LST-10, AC-FUP-18 (injected "today") |
| A-07 | *Untested premise* (trust in the external MCP server); mitigated by AC-SAFE-02…06 |
| Data-model invariants I-1…I-5 | AC-ING-24 |
