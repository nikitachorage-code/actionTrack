# actiontrack

A local command-line tool that reads a folder of Markdown meeting notes, keeps one de-duplicated list of their action items (each traced back to the note and line it came from), lets you mark items done, and prepares **Gmail drafts** to follow up with owners.

**actiontrack never sends email.** It only creates drafts; you review and send them yourself from Gmail.

| Command | What it does |
|---|---|
| `actiontrack ingest <folder>` | Reads the top-level `*.md` notes in a folder and adds or merges their action items. Safe to re-run. Notes are never modified. |
| `actiontrack list [--all] [--owner <name>]` | Shows open items (or all), soonest due first, with overdue status and the source `file:line`. |
| `actiontrack done <id>` | Marks an item done. Completion is permanent. |
| `actiontrack followup <owner> [--dry-run] [--force]` | Creates one Gmail draft listing the owner's open items. `--dry-run` prints it instead. |

The behaviour is specified in [`specs/`](specs/); `specs/cli-interface.md` shows every output.

## Install

Requires Node.js 24 or later.

```
npm ci
npm run build
npm link        # puts `actiontrack` on your PATH
```

## Quick start

```
actiontrack ingest "path/to/notes"
actiontrack list
actiontrack list --owner "Priya Nair"
actiontrack done 12
actiontrack followup "Priya Nair" --dry-run
```

Warnings (ambiguous owners, unknown due dates, notes without a date, …) go to stderr after the ingest summary. They describe the notes, so they repeat on every ingest.

## Configuration

Everything lives in the actiontrack home folder: `~/.actiontrack`, or the folder named by `ACTIONTRACK_HOME`. Nothing is written to your notes or this repository.

| File | Purpose |
|---|---|
| `actiontrack.db` | The store (SQLite), created on the first `ingest`. |
| `people.json` | Names, aliases and email addresses. Optional for `ingest`/`list`/`done`; `followup` needs it. |
| `gmail-mcp.json` | How to start your Gmail MCP server. Needed only for `followup` without `--dry-run`. |

### people.json

```json
{
  "people": [
    { "name": "Priya Nair", "email": "priya.nair@example.com", "aliases": ["Priya N.", "PN"] },
    { "name": "Sam Okafor", "email": "sam.okafor@example.com" }
  ]
}
```

Email addresses come only from this file; they are never guessed or read from notes. Names and aliases must be unique (case-insensitive).

## Gmail setup

`followup` talks to a **Gmail MCP server** that runs on your machine and is authorised against your own Google account. actiontrack starts it over stdio, checks its draft tool, calls that tool once, and stops it. Google credentials stay with the server; actiontrack never sees them.

Choose a server that:

- runs locally over stdio (a command plus arguments);
- has a draft-creation tool taking a recipient, a subject and a plain-text body, which saves to **Drafts** and does not send;
- returns the draft's ID, as structured content or in its text (a reply without an ID is never treated as a created draft);
- handles Google OAuth itself, ideally with the narrow `gmail.compose` scope;
- reports failures as MCP errors.

Run the server's own sign-in step once before using `followup`; actiontrack never starts a sign-in.

Then create `gmail-mcp.json` in the actiontrack home:

```json
{
  "command": "npx",
  "args": ["-y", "<gmail-mcp-server-package>"],
  "env": {},
  "draftTool": {
    "name": "create_draft",
    "argumentMap": { "to": "to", "subject": "subject", "body": "body" },
    "staticArguments": {},
    "draftId": { "structuredPath": "id", "textPattern": "Draft ID: (\\S+)" }
  },
  "timeouts": { "connectMs": 15000, "callMs": 30000 }
}
```

- `argumentMap` maps actiontrack's `to` / `subject` / `body` onto the tool's parameter names.
- `draftId` says where the reply carries the draft ID; give `structuredPath`, `textPattern` or both. If the reply matches neither, actiontrack reports `E_GMAIL_TOOL` and treats the draft as unconfirmed.
- `env` values are passed to the server and never printed, not even in error messages.
- The server runs with the actiontrack home as its working directory.
- `npx` works on Windows too. If the server will not start, use the absolute path of its executable.

**Safety checks.** actiontrack refuses, before calling anything:

- a draft tool whose name does not contain `draft`, or contains `send`, `forward`, `reply`, `schedule`, `deliver` or `dispatch`;
- a draft tool whose parameters include anything like `send`, `schedule` or `deliver`;
- static arguments with such names, or that add recipients, make the draft a reply or attach files (`to`, `cc`, `bcc`, `from`, `replyTo`, `threadId`, `inReplyTo`, `attachments`).

The only requests it ever makes are `initialize`, `tools/list` and one `tools/call` to the draft tool. Every draft has exactly one recipient: the person's `email` from `people.json`.

**Residual risk.** Gmail has no draft-only permission, so a buggy or malicious server could still send when asked to create a draft. Many Gmail MCP servers also offer send, delete and filter tools and ask Google for broad access (for example `gmail.modify`). actiontrack never calls those tools, but the server's sign-in could. Use a server you trust.

**Manual smoke test** (do this once with your server, using your own address as the test recipient):

1. `actiontrack followup "<name>" --dry-run`: check the recipient and text.
2. `actiontrack followup "<name>"`: it should print a draft ID and "It has NOT been sent".
3. In Gmail, confirm the message is in **Drafts** and not in **Sent**.
4. Remove the server's stored Google credentials and run step 2 again with `--force`: it should fail with `E_GMAIL_TOOL` or `E_GMAIL_UNAVAILABLE`, never "Draft created". Then sign the server in again.

If a run ends with "a draft may have been created", check Gmail Drafts first. The next run refuses to create another draft until you add `--force`, so you never get silent duplicates.

## Troubleshooting

Exit codes: `0` success (including warnings and no-ops), `1` something you can fix (arguments, unknown or ambiguous owner, missing email, invalid config, unconfirmed earlier draft), `2` a runtime failure (store or Gmail server). Each error prints one line and a hint. Set `ACTIONTRACK_DEBUG=1` to see stack traces and the Gmail server's stderr, with configured `env` values redacted.

| Error | What to do |
|---|---|
| `E_FOLDER` | Pass a folder (quote paths with spaces). |
| `E_OWNER_AMBIGUOUS` / `E_OWNER_UNKNOWN` | Use the full name, or add an alias to `people.json`. |
| `E_EMAIL_MISSING` | Add the person's `email` to `people.json`. |
| `E_CONFIG` / `E_GMAIL_CONFIG` | Fix the file the message names. |
| `E_DRAFT_UNCONFIRMED` | Check Gmail Drafts; re-run with `--force` if the draft is not there. |
| `E_STORE` | The store could not be opened or updated; nothing was changed. |
| `E_GMAIL_UNAVAILABLE` / `E_GMAIL_TOOL` / `E_GMAIL_TIMEOUT` | Check the server command, its authorisation, and the message's hint. |

Concurrent runs against one home are not supported; a second writer fails with `E_STORE` rather than corrupting data.

## Development

```
npm run build   # tsc → dist/
npm test        # vitest (builds dist/ first for the end-to-end tests)
npm run lint    # oxlint
```

- Tests use temporary homes and a fixed "today" (2026-12-01). Gmail is always replaced, by `tests/helpers/fakeDraftGateway.ts` or the stub MCP server in `tests/helpers/stub-mcp-server.mjs`; the real Gmail is never contacted.
- `notes/` holds the golden fixture notes. They must stay byte-identical, including the deliberately broken ones.
- `tests/expected/items.json` holds the 96 golden items. If the specs change, regenerate it with `npm run build && node tests/tools/derive-golden-items.mjs` and review the diff against `specs/acceptance-criteria.md` §2.
- Working on the code with Claude: see `CLAUDE.md` and the skills in `.claude/skills/`.
