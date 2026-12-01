---
name: meeting-note-parser
description: Trace, rule by rule, what actiontrack must extract from a Markdown meeting note — file classification, metadata (title, date, attendees), action occurrences, owner and due-date resolution, warnings, completion and de-duplication — including malformed or binary files, ambiguous or unknown people, missing owners, missing or unparseable dates and repeated items. Use when implementing or debugging src/ingest/*, deriving expected values for a fixture or synthetic note, explaining a golden-total or warning mismatch, or when asked what actiontrack would extract from a note.
argument-hint: "<note path | folder | pasted note text>"
allowed-tools: Read, Grep, Glob, Bash(node -e:*), Bash(od:*)
---

# meeting-note-parser

CLAUDE.md is already loaded and applies. This skill adds only the tracing procedure. The rules live in `specs/functional-spec.md` §1 and `specs/data-model.md` §6; read the sections named in each step rather than working from memory.

## Purpose
Produce the exact, deterministic result the spec requires for a note: what is skipped, what metadata is read, which lines become occurrences, how each owner and due date resolves, which warnings appear (text and order), and which occurrences merge into one item. Use the result as expected values for tests, as a reference while writing parser code, or to explain why the program's output differs from the golden files.

This is a spec trace, not interpretation. Never "read the intent" of a line: if the grammar does not match, the spec's fallback applies (unknown owner, unknown or no due date, not extracted). If no rule covers a case, report it as a spec gap.

## When to use
- Writing or changing `ingest/scan`, `parseNote`, `parseAction`, `dates`, `owners` or `dedupKey`.
- Building expected values for a new synthetic note (always in a temp dir, never in `notes/`).
- A golden total, item or warning line in acceptance-criteria §2 or cli-interface §3.1 does not match.
- The user asks what a given note would produce.

Not for: reviewing a whole change against the specs (`spec-review`) or judging test sufficiency (`test-coverage-review`).

## Input
`$ARGUMENTS`: one or more note paths, a folder, or pasted note text. For a folder, trace files in P-5 order, because order fixes IDs and merges.

**State the roster before resolving owners.** Owner resolution depends on the store, this run's attendees and `people.json` (§1.7). Defaults:
- Fixture set (tests, acceptance-criteria §1): roster = the 9 attendees Anita Desai, Karan Joshi, Lena Fischer, Meera Iyer, Priya Nair, Priya Shah, Rahul Mehta, Rahul Verma, Sam Okafor; aliases `Priya N.` → Priya Nair, `Priya S.` → Priya Shah.
- Single note into an empty store with no config: roster = that note's attendees only. The same line can resolve differently (e.g. `untitled.md` alone: `Sam` is unknown, not Sam Okafor).

## Steps

1. **Classify the file** (P-1…P-5). Hidden → skipped silently; directory → `IGNORED_DIRECTORY`; not `.md` (case-insensitive) → `IGNORED_NOT_MD`. For `.md`, check the bytes in this order: empty or whitespace-only → binary (NUL byte) → invalid UTF-8 → unreadable. Inspect bytes, not rendered text (the Read tool can hide NULs):
   ```
   node -e "const b=require('fs').readFileSync(process.argv[1]);let u=true;try{new TextDecoder('utf-8',{fatal:true}).decode(b)}catch{u=false}console.log({bytes:b.length,blank:b.toString('latin1').trim()==='',nul:b.includes(0),utf8:u,bom:b.subarray(0,3).equals(Buffer.from([0xef,0xbb,0xbf])),crlf:b.includes(Buffer.from('\r\n'))})" "<file>"
   ```
   A skipped file contributes nothing else: no metadata, no occurrences, no warnings beyond its skip line.

2. **Normalise for parsing.** Strip a leading BOM; treat CRLF/CR as LF. Line numbers always refer to the original file, counting front-matter lines.

3. **Read metadata** (P-6…P-11).
   - Front matter (`---` … `---`, YAML 1.2 core, keys case-insensitive) beats body lines. Invalid YAML → `W_FRONTMATTER`, block ignored, body still parsed.
   - Body header, before the first `##`: `# Meeting: <title>` or first `#` heading; `Date:` and `Attendees:` lines.
   - Title falls back to the file name without extension, silently.
   - Meeting date: only the P-9 formats, with a year. Record `date_status` = parsed / missing / unparseable and the matching warning; contradicting weekday → `W_DATE_WEEKDAY`.
   - Filename date (`YYYY-MM-DD` prefix): ordering only; differs from a parsed date → `W_DATE_FILENAME_MISMATCH`.
   - Attendees split on `,` or `;`, trimmed; none → `W_ATTENDEES_MISSING`.

4. **Find occurrences** (X-1…X-7). Walk the Markdown structure, not lines of text:
   - GFM task items with `-`, `*`, `+` at any depth and in any section; `[x]` and `[X]` are checked. A nested item stands alone, without its parent's text.
   - Paragraph lines starting with `ACTION:` (case-insensitive).
   - Rows of a table whose header has an owner column (`Owner`/`Who`/`Assignee`) and an action column (`Action`/`Task`/`Item`); optional due column.
   - Excluded: anything in a blockquote, fenced or indented code block or HTML comment/node; plain bullets; prose.
   - For each: `line`, verbatim `raw_text` (no terminator), `kind`, `checked`, and `ordinal` for repeated identical lines in the same file.

5. **Split the action text** (T-1…T-7) in order: strip `ACTION:` → `@handle` → owner grammar before the first ` to ` → otherwise no owner. Then extract the due phrase from the task text by trying T-6 (a)…(f) in order; the phrase must run to the end of the text. Remove it and trim trailing separators. Empty task → not extracted, `W_EMPTY_TASK`. Check against the worked-examples table in §1.5.

6. **Resolve owners** (O-1…O-8) token by token against the stated roster: exact name or alias → `First L.` → first name or handle, preferring this meeting's attendees, then the roster. Record resolved / ambiguous (candidates alphabetical) / unknown, the warning, and the item's aggregate `owner_status`. Collaborators (`with …`) are resolved but do not affect `owner_status`.

7. **Resolve due dates** (D-1…D-14) against this note's meeting date M only. If M is not parsed, only ISO dates and explicit dates *with a year* resolve; everything else is unknown with the "needs a meeting date" message. Compute weekdays and offsets with a tool, not mentally:
   ```
   node -e "const d=new Date('2026-09-18T00:00:00Z');console.log(['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getUTCDay()])"
   ```

8. **Build de-duplication keys** (data-model §6): owner part from owner tokens only (resolved `p:<full name>`, ambiguous/unknown `r:<raw, '@' and '.' removed>`, unassigned `u:<label>`), sorted and joined with `|`; task part normalised (NFKC, lowercase, apostrophes deleted, non-`[a-z0-9%]` → space, drop `a`/`an`/`the`, collapse). Compare keys:
   - same occurrence identity (file, raw_text, ordinal) seen before → unchanged (M-2);
   - same key as an earlier occurrence → merged into that item (M-3);
   - different key → a new item, even when the wording is close.

9. **Apply status and due merging** (M-4…M-6): any checked occurrence makes the item done (`done_at` = M of the first checked one); an unchecked occurrence dated after `done_at` → `W_REOPEN_IGNORED`; the item's due comes from the latest due-stating occurrence.

10. **List warnings** in §1.9 order and format: files in P-5 order; meeting-level warnings (front matter, date, attendees) before occurrence warnings by line; owner before due on the same line; message templates exactly as specified.

11. **Compare with golden data** when the note is a fixture: acceptance-criteria §2.1 (totals), §2.2 (items), AC-ING-07/08/09, and the warning lines in cli-interface §3.1. Any mismatch is either a trace error (re-check the step) or a spec gap; never adjust the golden expectation.

## Malformed and tricky inputs in the fixtures
| Situation | Fixture | Expected (rule) |
|---|---|---|
| Empty file | `2026-09-09-notes-final-v2.md` | `SKIP_EMPTY` (P-4) |
| Binary with fake `# Meeting` text | `scratch.md` | `SKIP_BINARY`; never parsed (P-4) |
| Not Markdown | `2026-09-19-offsite-draft.txt` | `IGNORED_NOT_MD` (P-3) |
| No header, date or attendees | `untitled.md` | title `untitled`; `W_DATE_MISSING`, `W_ATTENDEES_MISSING`; `by Friday` unknown (D-14) |
| Unparseable date | `2026-10-03-sales-pipeline.md` | `sometime last week` → unparseable; ordered by filename date (P-9, P-10) |
| YAML front matter | `2026-09-16-standup.md`, `2026-09-30-standup.md` | metadata from YAML (P-6) |
| Attendees missing only | `2026-09-23-standup.md` | `Rahul` ambiguous, `Sam` roster-resolved (O-5) |
| Blockquote, code fence, HTML comment | incident review 09-21, security review 10-09 | not extracted (X-5) |
| Nested, `*`/`+`, table, `ACTION:` | `2026-09-30-q4-offsite.md` | 9 occurrences (AC-ING-08) |
| CRLF, `[X]`, em dash | `2026-10-02-finance-sync.md` | parsed like LF; `[X]` checked (AC-ING-09) |

## Expected output
```
## Note trace: <file>   (roster: <fixture | stated list>)
Classification: ingested | skipped <CODE> | ignored <CODE>
Metadata: title "<…>" · date <YYYY-MM-DD | missing | unparseable "<raw>"> · filename date <…> · attendees [<…> | none]

| Line | Kind | ✓ | Raw text | Owner expr → resolution | Task | Due raw → result | Dedup key | Rules |
|---|---|---|---|---|---|---|---|---|

Not extracted: <line — reason (rule)>   (blockquote, code, comment, prose, empty task)
Merges: <occurrence> → same key as <file:line>  |  "none"
Warnings (exact stderr lines, in order):
<file:line  CODE  message>
Golden comparison: matches | <differences>
Spec gaps / questions: <none | precise questions for the user>
```
For a folder, add the running item IDs and the totals in the shape of acceptance-criteria §2.1.

## Validation checklist
- [ ] Byte-level classification was checked with a tool, in P-4 order.
- [ ] The roster used for owner resolution is stated.
- [ ] Every candidate line in the file is either an occurrence or listed under "Not extracted" with its rule.
- [ ] Line numbers are original-file lines; `raw_text` is verbatim.
- [ ] Each due date was resolved against this note's M (or marked unknown per D-14), with weekdays computed by a tool.
- [ ] Ambiguous owners list candidates alphabetically and are not assigned.
- [ ] Dedup keys follow data-model §6 exactly; no merge rests on similarity alone.
- [ ] Warnings use the exact templates, alignment and order from functional-spec §1.9.
- [ ] Fixture results match acceptance-criteria §2 or the mismatch is explained.
- [ ] No file in `notes/` was modified; synthetic notes live only in a temp dir.

## Common mistakes
- Using the filename date or today to resolve `by Friday` in a note without a usable date (P2-4, D-14).
- Resolving a bare weekday to M itself when M is that weekday; it is the *next* one (D-4, AC-DATE-04).
- Treating `from 9 Oct`, `for Saturday 10 Oct`, `on the demo` or `by 10%` as due dates (T-6, E30–E32).
- Picking one Priya or Rahul because it "seems likely" (BR-04, O-7).
- Reading `Need to fix the build` as ownerless; `Need` is a name-shaped token, so it is an unknown owner with a warning (T-3, AC-OWN-13).
- Creating a person from a name that appears only in action text (O-6).
- Including a collaborator in the dedup key or in `owner_status` (§6, O-8).
- Merging `share first wireframes` with `share updated wireframes`, or keeping the due phrase in the task when building the key.
- Counting lines after removing front matter, or after CRLF normalisation changed the count.
- Extracting checkboxes from blockquotes, code or HTML comments, or adding the parent's text to a nested item.
- Trusting the Read tool's view of a binary file instead of checking for NUL bytes.
