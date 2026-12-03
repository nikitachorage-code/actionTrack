# actiontrack — Gmail Integration (MCP, drafts only)

| | |
|---|---|
| Version | 1.0 (Phase 2, approved 2026-12-01) |
| Implements | FR-FUP-01 … FR-FUP-09, BR-07, BR-09, BR-13, BR-14, NFR-07 … NFR-09 |
| Decision | **P2-1 (approved 2026-12-01)**: MCP transport replaces discovery Q3 "REST API". The specific Gmail MCP server is chosen at setup time and must meet §3 |

---

## 1. Purpose & context

`actiontrack followup <owner>` prepares **one Gmail draft** addressed to the owner, listing their open action items. The user reviews and sends it themselves from Gmail.

- `actiontrack` is an **MCP client**. It starts a locally configured **Gmail MCP server** over stdio and calls exactly one tool on it: the server's draft-creation tool.
- The claude.ai "Gmail" connector on the user's account **cannot** be used. It is reachable only from Claude, not from a standalone program. The user therefore installs a Gmail MCP server that runs locally and authorises it against their own Google account.
- `actiontrack` never sees Google credentials. Authentication (OAuth) belongs entirely to the MCP server (NFR-09).

---

## 2. Prohibition on sending email

> **actiontrack MUST NEVER send email.** It creates drafts only. This rule has no exceptions, no flag, no configuration option and no environment variable that relaxes it.

| # | Normative rule |
|---|---|
| S-1 | The only MCP request that changes anything is `tools/call` for the configured **draft tool**. The only other request is `tools/list`, which checks the tool exists. No other tool is ever called. |
| S-2 | The draft tool name must contain `draft` and must **not** match `/send\|forward\|reply\|schedule\|deliver\|dispatch/i`. Otherwise `E_GMAIL_CONFIG` is raised and nothing is called. |
| S-3 | If the draft tool's input schema (from `tools/list`) declares any property matching `/send\|schedule\|deliver/i`, it is rejected with `E_GMAIL_CONFIG`. A tool that *can* send is not used, even when we would not set that flag. |
| S-4 | `staticArguments` in the config must not contain keys matching `/send\|schedule\|deliver/i`, or values `true` for such keys. They also must not contain keys that add recipients, make the draft a reply or attach files: names matching `/^(to\|cc\|bcc\|from\|reply[-_]?to\|thread[-_]?id\|in[-_]?reply[-_]?to\|attachments?)$/i` (R-5). This is checked by config validation. |
| S-5 | `gateway.ts` exposes exactly one operation, `createDraft({to, subject, body})`. There is no generic `callTool` export and no `send`, `reply` or `forward` method anywhere in the codebase. |
| S-6 | No Gmail REST client, SMTP library or `mailto:` launcher is a dependency. |
| S-7 | The MCP client declares **no** client capabilities (no sampling, roots or elicitation), so the server cannot ask `actiontrack` to act for it. |
| S-8 | Every user-facing message after creating a draft states that it has **not** been sent. |
| S-9 | Automated tests enforce S-1 … S-6 ([acceptance-criteria.md §6](acceptance-criteria.md#6-gmail-safety)). |

Residual risk: a malicious or buggy MCP server could send when asked to draft. This is mitigated by A-07 (a vetted server) and by S-3. It is documented for the user in the setup notes.

---

## 3. Gmail MCP server requirements

The server chosen under P2-1 must:

| # | Requirement |
|---|---|
| G-1 | Run locally and speak MCP over **stdio** (a launch command plus args). |
| G-2 | Offer a draft-creation tool that accepts a recipient, a subject and a plain-text body. |
| G-3 | Create the draft in the authenticated user's own Gmail account (Drafts folder) and **not** send it. |
| G-4 | Return a draft identifier in the tool result, either as `structuredContent` or as text that matches a configurable pattern. A result without one does not count as a created draft (§8). |
| G-5 | Handle Google OAuth itself, ideally with the narrowest scope that can create drafts (`gmail.compose`). Note that Gmail has no draft-only scope. |
| G-6 | Report failures through MCP (`isError: true` or a JSON-RPC error), not as a successful result. |

## 4. Configuration — `$ACTIONTRACK_HOME/gmail-mcp.json`

```json
{
  "command": "npx",
  "args": ["-y", "<gmail-mcp-server-package>"],
  "env": {},
  "draftTool": {
    "name": "draft_email",
    "argumentMap": { "to": "to", "subject": "subject", "body": "body" },
    "staticArguments": { "mimeType": "text/plain" },
    "draftId": { "structuredPath": "id", "textPattern": "Draft ID: (\\S+)" }
  },
  "timeouts": { "connectMs": 15000, "callMs": 30000 }
}
```

| Field | Rule |
|---|---|
| `command`, `args`, `env` | Launch the server (stdio). Its working directory is `$ACTIONTRACK_HOME`, so files in the folder where `actiontrack` was run cannot affect it. `env` values are passed through and never printed. |
| `draftTool.name` | Required; validated by S-2. |
| `draftTool.argumentMap` | Maps our `to` / `subject` / `body` onto the tool's parameter names. All three are required. If the tool's parameter for `to` is an array type, a one-element array is passed. |
| `draftTool.staticArguments` | Optional fixed extra arguments; validated by S-4. |
| `draftTool.draftId` | How to read the draft ID: `structuredPath`, `textPattern` or both; at least one is required. If neither matches the tool result, the draft is **not** confirmed: `E_GMAIL_TOOL`, indeterminate (§8). This covers servers that report errors as plain text without `isError`. |
| `timeouts` | Defaults: 15 s to connect and list tools, 30 s for the draft call. |

A missing or invalid file raises `E_GMAIL_CONFIG` (exit 1) with a pointer to these setup notes. `--dry-run` does not need the file.

---

## 5. Owner & email resolution

| Step | Rule |
|---|---|
| R-1 | Resolve `<owner>` to **one** Person (functional-spec F-1): full name or alias → `First L.` → a first name unique in the roster. |
| R-2 | 0 matches → `E_OWNER_UNKNOWN`. 2+ matches → `E_OWNER_AMBIGUOUS`, listing every full name. Nothing is guessed (BR-04). |
| R-3 | The recipient is the `email` of the `people.json` entry whose `name` (or alias) matches the Person's full name, case-insensitively. |
| R-4 | No entry, or no `email` → `E_EMAIL_MISSING` (exit 1). Addresses are **never** inferred (no `first.last@domain` guessing) and never read from note contents (BR-13). |
| R-5 | Exactly one recipient in `To`. No CC/BCC. No other person's address appears anywhere in the draft. |

## 6. Draft content

Composed by `followup/compose.ts` (pure). It uses the person's open items where they are a resolved owner (BR-14), sorted like `list` (due ascending, then unknown, then not set; ties by ID).

- **Subject**: `Follow-up: your open action items (<N>)`
- **Body** (plain text, UTF-8). Example for Priya Nair on 2026-12-01:

```
Hi Priya,

Following up on action items from recent meetings that are still open for you (as of 2026-12-01):

1. #45 prepare the renewal one-pager
   Due: 2026-10-02 (overdue)
   From: Acme renewal check-in, 2026-09-28 (2026-09-28-acme-renewal-checkin.md:12)
         Acme renewal wrap-up, 2026-10-14 (2026-10-14-acme-renewal-wrapup.md:12)

2. #60 share the Q4 roadmap draft
   Due: 2026-10-02 (overdue)
   From: Team standup, 2026-09-30 (2026-09-30-standup.md:12)

3. #74 write the beta test checklist
   Due: 2026-10-08 (overdue)
   From: Quote portal weekly, 2026-10-06 (2026-10-06-quote-portal-weekly.md:12)

4. #91 collect beta feedback from Acme
   Due: 2026-10-20 (overdue)
   From: Quote portal weekly, 2026-10-13 (2026-10-13-quote-portal-weekly.md:11)

Could you reply with a quick status for each, or let me know if any are already done?

Thanks
```

| Element | Rule |
|---|---|
| Greeting | The person's first name |
| Due line | `YYYY-MM-DD`, adding ` (overdue)` when BR-08 holds or ` (due today)` when due = today · `unknown ("<due_raw>")` · `not set` |
| From lines | One per **present** occurrence, oldest first: `<meeting title>, <meeting date or "date unknown"> (<file>:<line>)` |
| Co-owned | Adds `   Shared with: <other owners>` |
| Excluded | Done items (BR-07); items where this person is only an ambiguous candidate; unassigned items; collaborator-only items (BR-14); **any discussion text** (NFR-08). A co-owned item where this person is a resolved owner is included even if another co-owner is ambiguous. |
| No open items | No draft (F-3) |

**Snapshot hash** = SHA-256 of canonical JSON `{recipient, subject, items: [{id, task, dueStatus, dueDate, dueRaw, sharedWith: [names], sources: ["file:line", …]}] sorted by id}`. It covers everything in the body **except** the date-dependent parts ("as of", `(overdue)`, `(due today)`). Any content change (a new source meeting, a changed co-owner, a slipped due date) therefore counts as a change, while re-running on a later day with the same items does not.

## 7. Draft creation behaviour

```
compose ─► --dry-run? ─yes─► print To/Subject/Body, exit 0 (no config, no MCP, no store write)
   │ no
   ▼
ledger: pending row for this person?
   ├─ yes, no --force ─► E_DRAFT_UNCONFIRMED (exit 1)
   ├─ yes, --force    ─► mark it abandoned, continue
   ▼
ledger: created row with the same snapshot hash?
   ├─ yes, no --force ─► "A draft with the same N items already exists … (draft <id>)", exit 0
   ▼
INSERT pending row (person, recipient, subject, hash, item_ids)            [committed before the call]
   ▼
start MCP server → initialize → tools/list → validate S-2/S-3 → tools/call(draftTool)
   ├─ success ─► TX: previous created row → superseded; pending → created (gmail_draft_id, confirmed_at)
   │            print "Draft created … It has NOT been sent …"; if superseded: print
   │            "Previous draft <id> (<date>) is now out of date; delete it from Gmail Drafts if not needed."
   ├─ definite failure ─► DELETE pending row; error (§8)
   └─ indeterminate failure ─► keep pending row; error E_GMAIL_TIMEOUT / E_GMAIL_UNAVAILABLE with the hint
                              "a draft may have been created; check Gmail Drafts, then re-run (use --force if none exists)"
   ▼
close transport, terminate server process
```

Guarantees:
- **No duplicate drafts from re-runs**: the same snapshot gives no new draft (FR-FUP-07, E39).
- **No silent duplicates after a crash**: a pending row blocks automatic retries until the user confirms with `--force` (E42).
- **At most one live draft per person** in the ledger (unique partial index, [data-model.md §7](data-model.md#7-database-constraints)). Superseded drafts may still exist in Gmail; the user is told which ones (P2-3). The integration cannot delete or update drafts, by design (S-1).
- The ledger never claims a draft exists without the server confirming it.

## 8. Failure handling

| Failure | Detected at | Class | Exit | Ledger |
|---|---|---|---|---|
| `gmail-mcp.json` missing or invalid; draft tool name fails S-2; static args fail S-4 | before launch | `E_GMAIL_CONFIG` | 1 | untouched (no pending row written) |
| Server command cannot start (`ENOENT`, crash on start) | launch | `E_GMAIL_UNAVAILABLE` | 2 | pending deleted (definite) |
| `initialize` / `tools/list` fails or exceeds `connectMs` | connect | `E_GMAIL_UNAVAILABLE` | 2 | pending deleted (definite) |
| Draft tool not offered, or its schema fails S-3 | after `tools/list` | `E_GMAIL_CONFIG` | 1 | pending deleted (definite) |
| Tool result `isError: true` (e.g. not authorised, invalid address) or a JSON-RPC error | call | `E_GMAIL_TOOL` (server message shown, secrets redacted) | 2 | pending deleted (definite) |
| Tool result without `isError` but with no draft ID matching `draftId` (e.g. `"Error: invalid_grant"` as plain text) | call | `E_GMAIL_TOOL`: `the Gmail MCP server did not confirm the draft (E_GMAIL_TOOL): <server text>` (secrets redacted) | 2 | **pending kept** (indeterminate) |
| No response within `callMs`, or the transport closed after the call was sent | call | `E_GMAIL_TIMEOUT` / `E_GMAIL_UNAVAILABLE` | 2 | **pending kept** (indeterminate) |
| Store write fails after a successful call | confirm | `E_STORE` | 2 | pending kept; the message includes the draft ID so the user can check |

The MCP server's stderr is captured; it is shown only with `ACTIONTRACK_DEBUG=1`. The server process is always terminated on exit, including on errors.

## 9. Testing

| Level | Approach |
|---|---|
| Unit | `compose` snapshot tests (Priya Nair example above); snapshot hash stability across days; due-line variants |
| Flow | `FakeDraftGateway` with modes `ok`, `definite-error`, `timeout`; checks the ledger states and messages for E38–E44 |
| Gateway | `McpDraftGateway` against an in-repo **stub MCP server** (test helper) that offers `draft_email`, plus variants offering `send_email`, a schema with `send: boolean`, a Gmail-server-like schema (array `to`, `cc`, `bcc`, `threadId`, `attachments`), and replies with no draft ID or a plain-text error; checks S-1 … S-4, G-4 and that only `tools/list` + one `tools/call` occur |
| Static | Test scans `src/` and fails on `send_email`, `drafts.send`, `messages.send`, `nodemailer`, `smtp`, `mailto:`, or any `callTool(` outside `gateway.ts` |
| Manual smoke | With the real server and a test recipient (the user's own address): run `followup --dry-run`, then `followup`; confirm the message appears in Gmail **Drafts** and nothing appears in **Sent**. Then remove the server's stored Google credentials and re-run: expect `E_GMAIL_TOOL` and a kept pending row, not "Draft created" |
