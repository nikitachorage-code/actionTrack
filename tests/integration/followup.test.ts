// `actiontrack followup` with FakeDraftGateway (functional-spec §4, gmail-integration
// §5–§8, cli-interface §3.4; AC-FUP-01 … 18, 20 … 22, AC-SAFE-08, AC-NFR-01).
// The real Gmail is never used.
import { copyFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { realDeps } from '../../src/deps.js';
import { GmailError } from '../../src/errors.js';
import { NOTES_DIR } from '../helpers/fixtures.js';
import { FakeDraftGateway, throwingFactory } from '../helpers/fakeDraftGateway.js';
import { specBlock } from '../helpers/spec.js';
import { PEOPLE_FIXTURE, dbPath, makeHome, rowCounts, runIn, withDb } from '../helpers/store.js';
import { makeTempDir } from '../helpers/tempDir.js';

const PRIYA_BODY = specBlock('gmail-integration.md', 'Hi Priya,');

interface Ledger {
  state: string;
  gmail_draft_id: string | null;
  recipient: string;
  item_ids: string;
}
const ledger = (home: string) =>
  withDb(home, (db) => db.prepare('SELECT state, gmail_draft_id, recipient, item_ids FROM followup_drafts ORDER BY id').all()) as unknown as Ledger[];

async function setup(): Promise<{ home: string; fake: FakeDraftGateway; run: (args: string[], today?: string) => ReturnType<typeof runIn> }> {
  const home = makeHome();
  await runIn(home, ['ingest', NOTES_DIR]);
  const fake = new FakeDraftGateway();
  return { home, fake, run: (args, today) => runIn(home, args, today, fake.factory) };
}

/** `#45, #60` → the item numbers in body order. */
const itemsIn = (body: string) => [...body.matchAll(/^\d+\. #(\d+) /gm)].map((m) => Number(m[1]));

describe('creating a draft (fake gateway ok)', () => {
  it('AC-FUP-01 / AC-SAFE-08: one draft to Priya Nair with the exact §6 body; ledger "created"; NOT sent', async () => {
    const { home, fake, run } = await setup();
    const r = await run(['followup', 'Priya Nair']);
    expect(r).toEqual({
      code: 0,
      stdout:
        'Draft created in Gmail for Priya Nair <priya.nair@example.com>: 4 open items\n' +
        'Draft ID: r-1   It has NOT been sent; review and send it from Gmail Drafts.\n',
      stderr: '',
    });
    expect(fake.calls).toEqual([{ to: 'priya.nair@example.com', subject: 'Follow-up: your open action items (4)', body: PRIYA_BODY }]);
    expect(ledger(home)).toEqual([{ state: 'created', gmail_draft_id: 'r-1', recipient: 'priya.nair@example.com', item_ids: '[45,60,74,91]' }]);
  });

  it('AC-FUP-02: done, collaborator-only and ambiguous items are not in the body (BR-07, BR-14)', async () => {
    const { fake, run } = await setup();
    await run(['followup', 'Priya Nair']);
    const ids = itemsIn(fake.calls[0]!.body);
    for (const excluded of [1, 47, 31, 27, 54, 77, 96]) expect(ids).not.toContain(excluded);
  });

  it('AC-FUP-03: "Sam" resolves to Sam Okafor; 13 items in list order; unknown and missing dues', async () => {
    const { fake, run } = await setup();
    expect((await run(['followup', 'Sam'])).stdout).toContain('Draft created in Gmail for Sam Okafor <sam.okafor@example.com>: 13 open items');
    const body = fake.calls[0]!.body;
    expect(itemsIn(body)).toEqual([28, 34, 64, 78, 53, 79, 86, 10, 6, 40, 48, 73, 95]);
    expect(body).toContain('8. #10 snapshot the production DB\n   Due: unknown ("before cutover")\n');
    expect(body).toContain('9. #6 share the VPN guide\n   Due: not set\n');
  });

  it('AC-FUP-04: a co-owned item is in both owners’ drafts, naming the other', async () => {
    const { fake, run } = await setup();
    await run(['followup', 'Rahul Mehta']);
    await run(['followup', 'Anita Desai']);
    expect(fake.calls[0]!.body).toContain('#30 agree on the component API\n   Due: 2026-09-23 (overdue)\n   Shared with: Anita Desai\n');
    expect(fake.calls[1]!.body).toContain('#30 agree on the component API\n   Due: 2026-09-23 (overdue)\n   Shared with: Rahul Mehta\n');
  });

  it('AC-FUP-17: no discussion text and no other person’s address (NFR-08, R-5)', async () => {
    const { fake, run } = await setup();
    await run(['followup', 'Sam Okafor']);
    const { to, body, subject } = fake.calls[0]!;
    for (const text of ['pen-test', 'Forty-one customers', 'Discussion', 'idempotency key']) expect(body).not.toContain(text);
    expect(to).toBe('sam.okafor@example.com');
    expect(`${subject}\n${body}`.match(/[\w.]+@example\.com/g) ?? []).toEqual([]);
  });

  it('AC-FUP-18: on 2026-10-09 items due that day say "(due today)", earlier ones "(overdue)"', async () => {
    const { fake, run } = await setup();
    await run(['followup', 'Sam'], '2026-10-09');
    const body = fake.calls[0]!.body;
    expect(body).toContain('#64 cut cloud costs by 10% — proposal\n   Due: 2026-10-09 (due today)\n');
    expect(body).toContain('#78 confirm rollback plan\n   Due: 2026-10-09 (due today)\n');
    expect(body).toContain('#28 run the dry-run migration on staging\n   Due: 2026-09-22 (overdue)\n');
    expect(body).toContain('#86 decommission the old billing DB\n   Due: 2026-10-30\n');
    expect(body).toContain('(as of 2026-10-09)');
  });

  it('AC-FUP-20 / E50: an item co-owned with an ambiguous name goes to the resolved owner only', async () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, '2026-01-10-x.md'), '# Meeting: X\nDate: 2026-01-10\nAttendees: Anita Desai, Priya Nair, Priya Shah\n\n- [ ] Anita & Priya to prepare the deck by 2026-01-20\n');
    const home = makeHome();
    await runIn(home, ['ingest', dir]);
    const fake = new FakeDraftGateway();
    await runIn(home, ['followup', 'Anita Desai'], undefined, fake.factory);
    expect(fake.calls[0]!.body).toContain('   Shared with: Priya? (Priya Nair|Priya Shah)\n');
    for (const p of ['Priya Nair', 'Priya Shah']) {
      expect((await runIn(home, ['followup', p], undefined, fake.factory)).stdout).toBe(`Nothing to follow up: ${p} has no open action items.\n`);
    }
    expect(fake.calls).toHaveLength(1);
  });
});

describe('duplicate guard and changes (F-7, F-8, P2-3)', () => {
  it('AC-FUP-05: re-running with nothing changed creates no second draft', async () => {
    const { home, fake, run } = await setup();
    await run(['followup', 'Priya Nair']);
    const before = ledger(home);
    const r = await run(['followup', 'Priya Nair']);
    expect(r).toEqual({
      code: 0,
      stdout: 'A draft with the same 4 items already exists for Priya Nair (draft r-1, created 2026-12-01).\nNothing to do. Use --force to create another.\n',
      stderr: '',
    });
    expect(fake.calls).toHaveLength(1);
    expect(ledger(home)).toEqual(before);
  });

  it('AC-FUP-06: after `done 60` a new draft with 3 items supersedes the old one', async () => {
    const { home, fake, run } = await setup();
    await run(['followup', 'Priya Nair']);
    await run(['done', '60']);
    const r = await run(['followup', 'Priya Nair']);
    expect(r.stdout).toBe(
      'Draft created in Gmail for Priya Nair <priya.nair@example.com>: 3 open items\n' +
        'Draft ID: r-2   It has NOT been sent; review and send it from Gmail Drafts.\n' +
        'Previous draft r-1 (2026-12-01) is now out of date; delete it from Gmail Drafts if not needed.\n',
    );
    expect(itemsIn(fake.calls[1]!.body)).toEqual([45, 74, 91]);
    expect(ledger(home).map((d) => [d.state, d.gmail_draft_id])).toEqual([['superseded', 'r-1'], ['created', 'r-2']]);
  });

  it('AC-FUP-07: re-running on a later day with the same items is not a change', async () => {
    const { fake, run } = await setup();
    await run(['followup', 'Priya Nair'], '2026-12-01');
    expect((await run(['followup', 'Priya Nair'], '2026-12-02')).stdout).toMatch(/^A draft with the same 4 items already exists/);
    expect(fake.calls).toHaveLength(1);
  });

  it('AC-FUP-16: --force with an unchanged snapshot creates another draft and supersedes the old one', async () => {
    const { home, fake, run } = await setup();
    await run(['followup', 'Priya Nair']);
    const r = await run(['followup', 'Priya Nair', '--force']);
    expect(r.stdout).toContain('Draft ID: r-2   It has NOT been sent');
    expect(r.stdout).toContain('Previous draft r-1 (2026-12-01) is now out of date');
    expect(fake.calls).toHaveLength(2);
    expect(ledger(home).map((d) => d.state)).toEqual(['superseded', 'created']);
  });

  it('AC-FUP-21: a new source for an item changes the snapshot → a new draft', async () => {
    const { home, fake, run } = await setup();
    await run(['followup', 'Priya Nair']);
    const dir = makeTempDir();
    writeFileSync(join(dir, '2026-10-20-acme-followup.md'), '# Meeting: Acme follow-up\nDate: 2026-10-20\nAttendees: Priya Nair, Meera Iyer\n\n- [ ] Priya to prepare the renewal one-pager by Friday\n');
    await runIn(home, ['ingest', dir]);
    const r = await run(['followup', 'Priya Nair']);
    expect(r.stdout).toContain('Draft ID: r-2');
    expect(fake.calls[1]!.body).toContain('         Acme follow-up, 2026-10-20 (2026-10-20-acme-followup.md:5)\n');
    expect(ledger(home).map((d) => d.state)).toEqual(['superseded', 'created']);
  });
});

describe('failures (F-9, gmail-integration §8)', () => {
  it('AC-FUP-14: a definite Gmail error → exit 2, no ledger row; a retry creates exactly one draft', async () => {
    const { home, fake, run } = await setup();
    fake.mode = 'definite-error';
    expect(await run(['followup', 'Priya Nair'])).toEqual({
      code: 2,
      stdout: '',
      stderr: 'actiontrack: the Gmail MCP server reported an error (E_GMAIL_TOOL): not authorised\n  hint: no draft was created\n',
    });
    expect(ledger(home)).toEqual([]);
    fake.mode = 'ok';
    expect((await run(['followup', 'Priya Nair'])).code).toBe(0);
    expect(ledger(home).map((d) => d.state)).toEqual(['created']);
  });

  it('AC-FUP-15 / E42: an indeterminate failure keeps a pending row; retries need --force', async () => {
    const { home, fake, run } = await setup();
    fake.mode = 'timeout';
    expect(await run(['followup', 'Priya Nair'])).toEqual({
      code: 2,
      stdout: '',
      stderr:
        'actiontrack: no response from the Gmail MCP server within 30 s (E_GMAIL_TIMEOUT)\n' +
        '  hint: a draft may have been created; check Gmail Drafts, then re-run (use --force if none exists)\n',
    });
    expect(ledger(home).map((d) => d.state)).toEqual(['pending']);

    fake.mode = 'ok';
    expect(await run(['followup', 'Priya Nair'])).toEqual({
      code: 1,
      stdout: '',
      stderr: 'actiontrack: a previous draft attempt for Priya Nair may have succeeded; check Gmail Drafts, then re-run with --force\n',
    });
    expect(fake.calls).toHaveLength(1);

    expect((await run(['followup', 'Priya Nair', '--force'])).code).toBe(0);
    expect(fake.calls).toHaveLength(2);
    expect(ledger(home).map((d) => d.state)).toEqual(['abandoned', 'created']);
  });

  it('AC-FUP-22: the pending check comes before the identical-snapshot check', async () => {
    const { home, fake, run } = await setup();
    await run(['followup', 'Priya Nair']);
    fake.mode = 'timeout';
    await run(['followup', 'Priya Nair', '--force']); // leaves a pending row next to the created one
    fake.mode = 'ok';
    const r = await run(['followup', 'Priya Nair']);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/^actiontrack: a previous draft attempt for Priya Nair may have succeeded/);
    expect(ledger(home).map((d) => d.state)).toEqual(['created', 'pending']);
  });

  it('a gateway configuration error comes before any ledger write (E_GMAIL_CONFIG, exit 1)', async () => {
    const { home } = await setup();
    const counts = rowCounts(home);
    const r = await runIn(home, ['followup', 'Priya Nair'], undefined, () => {
      throw new GmailError('E_GMAIL_CONFIG', 'gmail-mcp.json is missing', 'definite', 'see the Gmail setup notes');
    });
    expect(r).toEqual({ code: 1, stdout: '', stderr: 'actiontrack: gmail-mcp.json is missing\n  hint: see the Gmail setup notes\n' });
    expect(rowCounts(home)).toEqual(counts);
  });

  it('the real factory without a gmail-mcp.json → E_GMAIL_CONFIG, exit 1, nothing written', async () => {
    const { home } = await setup();
    const r = await runIn(home, ['followup', 'Priya Nair'], undefined, realDeps().createDraftGateway);
    expect(r).toEqual({
      code: 1,
      stdout: '',
      stderr:
        `actiontrack: gmail-mcp.json not found at ${join(home, 'gmail-mcp.json')} (E_GMAIL_CONFIG)\n` +
        `  hint: fix ${join(home, 'gmail-mcp.json')}; see "Gmail setup" in the README. No draft was created\n`,
    });
    expect(ledger(home)).toEqual([]);
  });

  it('a store failure after Gmail confirmed the draft reports the draft ID and keeps the pending row', async () => {
    const { home, run } = await setup();
    const db = new DatabaseSync(dbPath(home));
    db.exec("CREATE TRIGGER no_confirm BEFORE UPDATE ON followup_drafts WHEN NEW.state = 'created' BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    db.close();
    const r = await run(['followup', 'Priya Nair']);
    expect(r.code).toBe(2);
    expect(r.stderr).toBe(
      'actiontrack: draft r-1 was created in Gmail, but recording it failed: cannot update the store: disk full\n' +
        '  hint: check Gmail Drafts for draft r-1; re-run with --force only if it is missing\n',
    );
    expect(ledger(home).map((d) => d.state)).toEqual(['pending']);
  });
});

describe('no Gmail contact (owner, email and dry-run paths)', () => {
  it('AC-FUP-08 / AC-NFR-01: --dry-run prints the draft without a gateway or gmail-mcp.json; store unchanged', async () => {
    const { home } = await setup();
    const before = rowCounts(home);
    const r = await runIn(home, ['followup', 'Priya Nair', '--dry-run'], undefined, throwingFactory);
    expect(r).toEqual({
      code: 0,
      stdout: `To:      priya.nair@example.com\nSubject: Follow-up: your open action items (4)\n\n${PRIYA_BODY}\n(dry run — no draft created)\n`,
      stderr: '',
    });
    expect(rowCounts(home)).toEqual(before);
  });

  it('AC-NFR-01: ingest, list and done never build a gateway', async () => {
    const home = makeHome();
    for (const args of [['ingest', NOTES_DIR], ['list'], ['list', '--all'], ['done', '3']]) {
      expect((await runIn(home, args, undefined, throwingFactory)).code, args.join(' ')).toBe(0);
    }
  });

  it('AC-FUP-09: an ambiguous owner is E_OWNER_AMBIGUOUS, exit 1, no Gmail contact', async () => {
    const { fake, run } = await setup();
    expect(await run(['followup', 'Priya'])).toEqual({
      code: 1,
      stdout: '',
      stderr: 'actiontrack: "Priya" matches more than one person: Priya Nair, Priya Shah\n  hint: use the full name, e.g. actiontrack followup "Priya Nair"\n',
    });
    expect(fake.built).toBe(0);
  });

  it('AC-FUP-10: an unknown owner is E_OWNER_UNKNOWN, exit 1, no Gmail contact', async () => {
    const { fake, run } = await setup();
    const r = await run(['followup', 'Bob']);
    expect(r.code).toBe(1);
    expect(r.stderr).toBe('actiontrack: no person named "Bob" (known people: run "actiontrack list")\n');
    expect(fake.built).toBe(0);
  });

  it('AC-FUP-11: an owner with no open items gets a message, exit 0, no draft', async () => {
    const { home, fake, run } = await setup();
    for (const id of ['5', '11', '24', '30']) await run(['done', id]);
    expect(await run(['followup', 'Rahul Mehta'])).toEqual({ code: 0, stdout: 'Nothing to follow up: Rahul Mehta has no open action items.\n', stderr: '' });
    expect(fake.built).toBe(0);
    expect(ledger(home)).toEqual([]);
  });

  it('AC-FUP-12: no email for the owner in people.json → E_EMAIL_MISSING, exit 1, no ledger row', async () => {
    const { home, fake, run } = await setup();
    writeFileSync(join(home, 'people.json'), JSON.stringify({ people: [{ name: 'Sam Okafor', email: 'sam.okafor@example.com' }] }));
    expect(await run(['followup', 'Lena Fischer'])).toEqual({
      code: 1,
      stdout: '',
      stderr: `actiontrack: no email address for Lena Fischer in ${join(home, 'people.json')}\n  hint: add {"name": "Lena Fischer", "email": "…"} to that file\n`,
    });
    expect(fake.built).toBe(0);
    expect(ledger(home)).toEqual([]);
  });

  it('AC-FUP-13: no people.json at all → E_EMAIL_MISSING naming the expected path', async () => {
    const { home, run } = await setup();
    rmSync(join(home, 'people.json'));
    const r = await run(['followup', 'Sam']);
    expect(r.code).toBe(1);
    expect(r.stderr).toBe(`actiontrack: no email address for Sam Okafor in ${join(home, 'people.json')}\n  hint: add {"name": "Sam Okafor", "email": "…"} to that file\n`);
  });

  it('an entry whose alias is the person’s full name gives the address too (R-3)', async () => {
    const { home, fake, run } = await setup();
    writeFileSync(join(home, 'people.json'), JSON.stringify({ people: [{ name: 'Nair, Priya', email: 'pn@example.com', aliases: ['Priya Nair'] }] }));
    await run(['followup', 'Priya Nair']);
    expect(fake.calls[0]!.to).toBe('pn@example.com');
  });

  it('with no store yet a configured person has nothing to follow up, and no store is created', async () => {
    const home = makeTempDir();
    copyFileSync(PEOPLE_FIXTURE, join(home, 'people.json'));
    const r = await runIn(home, ['followup', 'Sam'], undefined, throwingFactory);
    expect(r).toEqual({ code: 0, stdout: 'Nothing to follow up: Sam Okafor has no open action items.\n', stderr: '' });
    expect(existsSync(dbPath(home))).toBe(false);
  });
});
