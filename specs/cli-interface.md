# actiontrack — CLI Interface

| | |
|---|---|
| Version | 1.0 (Phase 2, approved 2026-12-01) |
| Implements | FR-ING-10, FR-LST-*, FR-DON-*, FR-FUP-*, NFR-12 |
| Behaviour | [functional-spec.md](functional-spec.md) |

All examples use the fixture `notes/` folder, an empty store before the first ingest, and **today = 2026-12-01**. Names and email addresses come from an example `people.json` (example.com addresses).

---

## 1. Synopsis

```
actiontrack ingest <folder>
actiontrack list [--all] [--owner <name>]
actiontrack done <id>
actiontrack followup <owner> [--dry-run] [--force]
actiontrack --help | --version
actiontrack <command> --help
```

## 2. Conventions

| Topic | Rule |
|---|---|
| Streams | Results go to **stdout**, including the ingest summary and its list of skipped and ignored files (FR-ING-10). Warnings and errors go to **stderr**. |
| Colour | None. Output is plain text and stable for tests and pipes. |
| Arguments | Names and paths containing spaces must be quoted by the shell: `actiontrack followup "Priya Nair"`, `actiontrack ingest "notes (1)"`. |
| Case | Owner names are matched case-insensitively. IDs accept an optional `#` (`done #3`). |
| Errors | One line `actiontrack: <message>`, then optionally `  hint: <next step>`. |
| Environment | `ACTIONTRACK_HOME` (store and config dir, default `~/.actiontrack`), `ACTIONTRACK_DEBUG=1` (stack traces, MCP server stderr). |
| Files in home | `actiontrack.db`, `people.json`, `gmail-mcp.json` |

## 3. Commands

### 3.1 ingest

```
Usage: actiontrack ingest <folder>

Read the Markdown meeting notes (*.md, top level only) in <folder> and add their
action items to the local store. Repeated items are merged; re-running is safe.
Source files are never modified.

Arguments:
  folder      path to a folder of meeting notes

Options:
  -h, --help  display help for command
```

**First run on the fixture folder** (stdout):
```
$ actiontrack ingest notes
Ingested C:\workspace\New folder\actiontrack\notes

Files    36 found: 33 ingested, 2 skipped, 1 ignored
  skipped  2026-09-09-notes-final-v2.md   empty file
  skipped  scratch.md                     binary content (not a text file)
  ignored  2026-09-19-offsite-draft.txt   not a .md file

Actions  119 found → 96 new items, 0 updated, 0 unchanged (23 repeats merged)
         13 done in notes · 7 ambiguous owner · 5 unassigned · 4 unknown due date

17 warnings (see below)
```
(stderr):
```
2026-09-03-billing-migration-sync.md:12  W_DUE_UNKNOWN        due "before cutover" cannot be resolved; left unknown
2026-09-17-billing-migration-sync.md:9   W_OWNER_AMBIGUOUS    "Priya" could be Priya Nair or Priya Shah; not assigned
2026-09-18-design-review.md:14           W_DUE_UNKNOWN        due "before the next review" cannot be resolved; left unknown
2026-09-23-standup.md                    W_ATTENDEES_MISSING  no attendee list
2026-09-23-standup.md:8                  W_OWNER_AMBIGUOUS    "Rahul" could be Rahul Mehta or Rahul Verma; not assigned
2026-09-23-standup.md:9                  W_OWNER_ROSTER       "Sam" resolved to Sam Okafor (not in attendee list)
2026-09-30-q4-offsite.md:16              W_OWNER_AMBIGUOUS    "Priya" could be Priya Nair or Priya Shah; not assigned
2026-09-30-q4-offsite.md:17              W_OWNER_AMBIGUOUS    "Rahul" could be Rahul Mehta or Rahul Verma; not assigned
2026-10-03-sales-pipeline.md             W_DATE_UNPARSEABLE   meeting date "sometime last week" not understood; relative due dates left unknown
2026-10-03-sales-pipeline.md:6           W_DUE_UNKNOWN        due "by Friday" needs a meeting date; left unknown
2026-10-07-standup.md:9                  W_OWNER_AMBIGUOUS    "Rahul" could be Rahul Mehta or Rahul Verma; not assigned
2026-10-08-billing-go-no-go.md:9         W_OWNER_AMBIGUOUS    "Priya" could be Priya Nair or Priya Shah; not assigned
untitled.md                              W_DATE_MISSING       no meeting date; relative due dates left unknown
untitled.md                              W_ATTENDEES_MISSING  no attendee list
untitled.md:1                            W_OWNER_ROSTER       "Sam" resolved to Sam Okafor (not in attendee list)
untitled.md:2                            W_OWNER_AMBIGUOUS    "Priya" could be Priya Nair or Priya Shah; not assigned
untitled.md:2                            W_DUE_UNKNOWN        due "by Friday" needs a meeting date; left unknown
```

Skip and ignore lines use these reasons: `empty file`, `binary content (not a text file)`, `not valid UTF-8 text`, `could not be read (<error code>)` (e.g. `EACCES`), `not a .md file`, `directory (not scanned)`. Warning messages follow the templates in functional-spec §1.9.

**Second run, nothing changed**:
```
$ actiontrack ingest notes
Ingested C:\workspace\New folder\actiontrack\notes

Files    36 found: 33 ingested, 2 skipped, 1 ignored
  …(same skipped/ignored lines)…

Actions  119 found → 0 new items, 0 updated, 96 unchanged
No changes.

17 warnings (see below)
```
Warnings describe the notes themselves, so they are repeated on every ingest.

**Errors**:
```
$ actiontrack ingest missing-folder
actiontrack: folder not found: missing-folder
  hint: pass the path to a folder containing .md meeting notes
(exit 1)
```

### 3.2 list

```
Usage: actiontrack list [options]

Show action items. By default only open items, soonest due first.

Options:
  --all           include completed items
  --owner <name>  only items owned by this person (full name, alias or unique first name)
  -h, --help      display help for command
```

**Default** (excerpt; 83 rows in total):
```
$ actiontrack list
ID  Status   Due                                 Owner                             Task                                                 Source
3   overdue  2026-09-03                          Anita Desai                       share first wireframes                               2026-09-01-quote-portal-kickoff.md:11
5   overdue  2026-09-03                          Rahul Mehta                       open the repo access request                         2026-09-02-standup.md:9
8   overdue  2026-09-07                          Rahul Verma                       review the schema mapping doc                        2026-09-17-billing-migration-sync.md:12
11  overdue  2026-09-09                          Rahul Mehta                       finish login screen                                  2026-09-08-quote-portal-weekly.md:10
9   overdue  2026-09-11                          Priya Shah                        draft the test plan for invoice rounding             2026-09-03-billing-migration-sync.md:11
13  overdue  2026-09-11                          Karan Joshi                       send the vendor invoice list                         2026-09-09-qa-standup.md:9
15  overdue  2026-09-11                          Lena Fischer                      pull Acme's usage report for the last 6 months       2026-09-10-acme-renewal-prep.md:9
…
10  open     unknown ("before cutover")          Sam Okafor                        snapshot the production DB                           2026-09-03-billing-migration-sync.md:12
32  open     unknown ("before the next review")  (unassigned: Everyone)            review the prototype                                 2026-09-18-design-review.md:14
67  open     unknown ("by Friday")               Meera Iyer                        chase Orbit Labs                                     2026-10-03-sales-pipeline.md:6
96  open     unknown ("by Friday")               Priya? (Priya Nair|Priya Shah)    send the slides                                      untitled.md:2
6   open     —                                   Sam Okafor                        share the VPN guide                                  2026-09-02-standup.md:10
…
83 open · 59 overdue · 24 without due date (20 not set, 4 unknown)
```
Excerpt. Column widths are computed over **all** 83 rows (longest Due, Owner and Task values come from rows not shown); columns are separated by two spaces and values are never truncated (L-4).

**Filtered**:
```
$ actiontrack list --owner "Priya Nair"
ID  Status   Due         Owner       Task                             Source
45  overdue  2026-10-02  Priya Nair  prepare the renewal one-pager    2026-10-14-acme-renewal-wrapup.md:12
60  overdue  2026-10-02  Priya Nair  share the Q4 roadmap draft       2026-09-30-standup.md:12
74  overdue  2026-10-08  Priya Nair  write the beta test checklist    2026-10-06-quote-portal-weekly.md:12
91  overdue  2026-10-20  Priya Nair  collect beta feedback from Acme  2026-10-13-quote-portal-weekly.md:11
4 open · 4 overdue · 0 without due date (0 not set, 0 unknown)
```

**Empty store / errors**:
```
$ actiontrack list
No action items yet. Run: actiontrack ingest <folder>

$ actiontrack list --owner Priya
actiontrack: "Priya" matches more than one person: Priya Nair, Priya Shah
  hint: use the full name, e.g. --owner "Priya Nair"
(exit 1)
```

### 3.3 done

```
Usage: actiontrack done <id>

Mark an action item as done. Source notes are not modified.

Arguments:
  id          the item ID shown by "actiontrack list" (e.g. 12 or #12)

Options:
  -h, --help  display help for command
```

```
$ actiontrack done 3
Marked #3 done: share first wireframes (Anita Desai)

$ actiontrack done 3
#3 is already done (via CLI on 2026-12-01)

$ actiontrack done 1
#1 is already done (checked in 2026-09-15-quote-portal-weekly.md, meeting of 2026-09-15)

$ actiontrack done 999
actiontrack: no action item #999
  hint: run "actiontrack list --all" to see IDs
(exit 1)

$ actiontrack done abc
actiontrack: invalid id "abc": expected a positive number such as 12
(exit 1)
```

### 3.4 followup

```
Usage: actiontrack followup [options] <owner>

Create ONE Gmail draft to <owner> listing their open action items.
The email is never sent: review and send it yourself from Gmail.

Arguments:
  owner       full name, alias or unique first name

Options:
  --dry-run   show the draft without contacting Gmail
  --force     create a draft even if an identical one exists or a previous attempt is unconfirmed
  -h, --help  display help for command
```

```
$ actiontrack followup "Priya Nair" --dry-run
To:      priya.nair@example.com
Subject: Follow-up: your open action items (4)

Hi Priya,
…(body exactly as specified in gmail-integration.md §6)…

(dry run — no draft created)

$ actiontrack followup "Priya Nair"
Draft created in Gmail for Priya Nair <priya.nair@example.com>: 4 open items
Draft ID: r-5829…   It has NOT been sent; review and send it from Gmail Drafts.

$ actiontrack followup "Priya Nair"
A draft with the same 4 items already exists for Priya Nair (draft r-5829…, created 2026-12-01).
Nothing to do. Use --force to create another.

$ actiontrack followup Priya
actiontrack: "Priya" matches more than one person: Priya Nair, Priya Shah
  hint: use the full name, e.g. actiontrack followup "Priya Nair"
(exit 1)

$ actiontrack followup "Lena Fischer"      # no email configured
actiontrack: no email address for Lena Fischer in C:\Users\me\.actiontrack\people.json
  hint: add {"name": "Lena Fischer", "email": "…"} to that file
(exit 1)

$ actiontrack followup "Sam Okafor"        # MCP server not reachable
actiontrack: could not reach the Gmail MCP server (E_GMAIL_UNAVAILABLE): spawn npx ENOENT
  hint: check "command" in C:\Users\me\.actiontrack\gmail-mcp.json; no draft was created
(exit 2)
```

## 4. `--help` (top level)

```
Usage: actiontrack [options] [command]

Track action items from Markdown meeting notes and draft follow-up emails.

Options:
  -V, --version               output the version number
  -h, --help                  display help for command

Commands:
  ingest <folder>             read meeting notes and add their action items
  list [options]              show action items (open by default)
  done <id>                   mark an action item as done
  followup [options] <owner>  create a Gmail DRAFT listing an owner's open items (never sends)
  help [command]              display help for command
```

The help screens in §3 and §4 are the exact output of the pinned `commander` version (help width fixed at 120 columns, so output does not depend on the terminal). Example column padding was aligned to that output during M1 (decision Q1 of the implementation plan).

## 5. Error codes

| Code | Exit | Message pattern |
|---|---|---|
| `E_USAGE` | 1 | missing or unknown argument/option (from the argument parser) |
| `E_FOLDER` | 1 | folder not found / not a directory / not readable |
| `E_ID_INVALID` | 1 | invalid id "…": expected a positive number |
| `E_ID_NOT_FOUND` | 1 | no action item #N |
| `E_OWNER_AMBIGUOUS` | 1 | "X" matches more than one person: A, B |
| `E_OWNER_UNKNOWN` | 1 | no person named "X" (known people: run `actiontrack list`) |
| `E_EMAIL_MISSING` | 1 | no email address for X in <people.json> |
| `E_CONFIG` | 1 | invalid people.json: <detail> |
| `E_GMAIL_CONFIG` | 1 | gmail-mcp.json missing or invalid, draft tool not offered by the server, or a send-capable tool configured |
| `E_DRAFT_UNCONFIRMED` | 1 | a previous draft attempt for X may have succeeded; check Gmail Drafts, then re-run with --force |
| `E_STORE` | 2 | cannot open or update the store: <detail> |
| `E_GMAIL_UNAVAILABLE` | 2 | could not start or connect to the Gmail MCP server |
| `E_GMAIL_TOOL` | 2 | the Gmail MCP server reported an error (e.g. not authorised), or its reply did not confirm the draft with a draft ID |
| `E_GMAIL_TIMEOUT` | 2 | no response from the Gmail MCP server within 30 s |
| `E_INTERNAL` | 2 | unexpected error (E_INTERNAL); hint: set ACTIONTRACK_DEBUG=1 for details |

## 6. Exit codes

| Exit | Meaning |
|---|---|
| **0** | Success, including runs with warnings, skipped files and no-ops (already done, nothing to follow up, identical draft exists, dry run) |
| **1** | User, input or configuration problem the user can fix: bad arguments, unknown ID or owner, ambiguous owner, missing folder, invalid config, unconfirmed earlier draft |
| **2** | Runtime or external failure: store I/O or corruption, Gmail MCP server unavailable, erroring or timing out, internal error |
