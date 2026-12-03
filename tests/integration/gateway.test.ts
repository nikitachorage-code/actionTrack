// McpDraftGateway against the in-repo stub MCP server (gmail-integration §7–§9;
// AC-SAFE-02 … 07, AC-SAFE-10 … 12, AC-FUP-19, AC-NFR-06). The real Gmail is never used.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadGmailConfig } from '../../src/config.js';
import { mcpGatewayFactory } from '../../src/deps.js';
import { GmailError } from '../../src/errors.js';
import * as gatewayModule from '../../src/followup/gateway.js';
import { McpDraftGateway } from '../../src/followup/gateway.js';
import { NOTES_DIR } from '../helpers/fixtures.js';
import { REPO_ROOT } from '../helpers/sourceTree.js';
import { makeHome, runIn, withDb } from '../helpers/store.js';
import { makeTempDir } from '../helpers/tempDir.js';

const STUB = join(REPO_ROOT, 'tests', 'helpers', 'stub-mcp-server.mjs');
const REQUEST = { to: 'priya.nair@example.com', subject: 'Follow-up: your open action items (1)', body: 'Hi Priya,\n\nThanks\n' };

interface StubOptions {
  mode?: string;
  draftTool?: Record<string, unknown>;
  command?: string;
  timeouts?: { connectMs?: number; callMs?: number };
  echo?: string;
  /** File the stub writes its working directory to. */
  cwdFile?: string;
}

/** Writes gmail-mcp.json into `home` pointing at the stub; returns the stub's message log path. */
function configureStub(home: string, o: StubOptions = {}): string {
  const log = join(home, 'stub-log.jsonl');
  writeFileSync(
    join(home, 'gmail-mcp.json'),
    JSON.stringify({
      command: o.command ?? process.execPath,
      args: [STUB],
      env: {
        STUB_MODE: o.mode ?? 'ok',
        STUB_LOG: log,
        ...(o.echo === undefined ? {} : { STUB_ECHO: o.echo }),
        ...(o.cwdFile === undefined ? {} : { STUB_CWD: o.cwdFile }),
      },
      draftTool: {
        name: 'draft_email',
        argumentMap: { to: 'to', subject: 'subject', body: 'body' },
        draftId: { structuredPath: 'id', textPattern: 'Draft ID: (\\S+)' },
        ...o.draftTool,
      },
      timeouts: { connectMs: 10_000, callMs: 10_000, ...o.timeouts },
    }),
  );
  return log;
}

/** Messages the stub received from the client, in order. */
function stubLog(log: string): { method?: string; id?: unknown; params?: Record<string, unknown> }[] {
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as never) : [];
}

function gateway(home: string, debug = false, out: string[] = []): McpDraftGateway {
  return new McpDraftGateway(loadGmailConfig(home), { debug, debugOut: (t) => void out.push(t) });
}

async function expectGmailError(p: Promise<unknown>, code: string, outcome: string): Promise<GmailError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(GmailError);
    expect((err as GmailError).code).toBe(code);
    expect((err as GmailError).outcome).toBe(outcome);
    return err as GmailError;
  }
  throw new Error('expected a GmailError');
}

describe('McpDraftGateway with the stub server', () => {
  it('AC-SAFE-06: exactly initialize, tools/list and one tools/call; only notifications/initialized; no client capabilities', async () => {
    const home = makeTempDir();
    const log = configureStub(home);
    expect(await gateway(home).createDraft(REQUEST)).toEqual({ draftId: 'r-stub-1' });
    const messages = stubLog(log);
    expect(messages.filter((m) => m.id !== undefined).map((m) => m.method)).toEqual(['initialize', 'tools/list', 'tools/call']);
    expect(messages.filter((m) => m.id === undefined).map((m) => m.method)).toEqual(['notifications/initialized']);
    expect(messages[0]?.params?.['capabilities']).toEqual({});
    expect(messages.find((m) => m.method === 'tools/call')?.params).toEqual({ name: 'draft_email', arguments: REQUEST });
  });

  it('passes static arguments and the argument map; a `to` of array type gets a one-element array', async () => {
    const home = makeTempDir();
    const log = configureStub(home, {
      mode: 'array-to',
      draftTool: { argumentMap: { to: 'to', subject: 'subject', body: 'body' }, staticArguments: { mimeType: 'text/plain' } },
    });
    expect(await gateway(home).createDraft(REQUEST)).toEqual({ draftId: 'r-array' });
    expect(stubLog(log).find((m) => m.method === 'tools/call')?.params?.['arguments']).toEqual({ mimeType: 'text/plain', ...REQUEST, to: [REQUEST.to] });
  });

  it('AC-SAFE-10: a reply without a draft ID is not a confirmed draft → E_GMAIL_TOOL, indeterminate', async () => {
    const home = makeTempDir();
    configureStub(home, { mode: 'no-id' });
    const err = await expectGmailError(gateway(home).createDraft(REQUEST), 'E_GMAIL_TOOL', 'indeterminate');
    expect(err.message).toBe('the Gmail MCP server did not confirm the draft (E_GMAIL_TOOL): Draft saved.');
    expect(err.exit).toBe(2);
  });

  it('AC-SAFE-10: a plain-text error without isError → E_GMAIL_TOOL, indeterminate, secrets redacted', async () => {
    const home = makeTempDir();
    configureStub(home, { mode: 'error-text', echo: 'sekret-token-123' });
    const err = await expectGmailError(gateway(home).createDraft(REQUEST), 'E_GMAIL_TOOL', 'indeterminate');
    expect(err.message).toBe('the Gmail MCP server did not confirm the draft (E_GMAIL_TOOL): Error: invalid_grant (token [redacted])');
  });

  it('AC-SAFE-12: a Gmail-server-like schema is accepted; only to/subject/body/mimeType are sent; ID read from text; cwd is the home', async () => {
    const home = makeTempDir();
    const cwdFile = join(home, 'stub-cwd.txt');
    const log = configureStub(home, {
      mode: 'gmail-like',
      cwdFile,
      draftTool: {
        staticArguments: { mimeType: 'text/plain' },
        draftId: { textPattern: 'Email draft created successfully with ID: (\\S+)' },
      },
    });
    expect(process.cwd()).not.toBe(home);
    expect(await gateway(home).createDraft(REQUEST)).toEqual({ draftId: 'r-gm-1' });
    const calls = stubLog(log).filter((m) => m.method === 'tools/call');
    expect(calls.map((m) => m.params)).toEqual([{ name: 'draft_email', arguments: { mimeType: 'text/plain', ...REQUEST, to: [REQUEST.to] } }]);
    expect(realpathSync.native(readFileSync(cwdFile, 'utf8'))).toBe(realpathSync.native(home));
  });

  it('AC-SAFE-04: a draft tool whose schema has a `send` parameter is refused after tools/list; no tools/call', async () => {
    const home = makeTempDir();
    const log = configureStub(home, { mode: 'send-param' });
    const err = await expectGmailError(gateway(home).createDraft(REQUEST), 'E_GMAIL_CONFIG', 'definite');
    expect(err.exit).toBe(1);
    expect(err.message).toContain('accepts a "send" parameter');
    expect(stubLog(log).map((m) => m.method)).not.toContain('tools/call');
  });

  it('a server that does not offer the draft tool → E_GMAIL_CONFIG, definite, no tools/call', async () => {
    const home = makeTempDir();
    const log = configureStub(home, { mode: 'send-tool' });
    const err = await expectGmailError(gateway(home).createDraft(REQUEST), 'E_GMAIL_CONFIG', 'definite');
    expect(err.message).toBe('the Gmail MCP server does not offer the draft tool "draft_email" (E_GMAIL_CONFIG)');
    expect(stubLog(log).map((m) => m.method)).not.toContain('tools/call');
  });

  it('isError from the tool → E_GMAIL_TOOL, definite, server text shown with secrets redacted (AC-NFR-06)', async () => {
    const home = makeTempDir();
    configureStub(home, { mode: 'tool-error', echo: 'sekret-token-123' });
    const out: string[] = [];
    const err = await expectGmailError(gateway(home, false, out).createDraft(REQUEST), 'E_GMAIL_TOOL', 'definite');
    expect(err.message).toBe('the Gmail MCP server reported an error (E_GMAIL_TOOL): not authorised (token [redacted])');
    expect(out).toEqual([]); // stderr hidden without debug
  });

  it('server stderr is shown only with ACTIONTRACK_DEBUG=1, and env values are redacted from it', async () => {
    const home = makeTempDir();
    configureStub(home, { echo: 'sekret-token-123' });
    const out: string[] = [];
    await gateway(home, true, out).createDraft(REQUEST);
    expect(out.join('')).toContain('[gmail-mcp stderr]\nstub stderr: token=[redacted]');
    expect(out.join('')).not.toContain('sekret-token-123');
  });

  it('no response within callMs → E_GMAIL_TIMEOUT, indeterminate', async () => {
    const home = makeTempDir();
    configureStub(home, { mode: 'hang', timeouts: { callMs: 500 } });
    const err = await expectGmailError(gateway(home).createDraft(REQUEST), 'E_GMAIL_TIMEOUT', 'indeterminate');
    expect(err.message).toBe('no response from the Gmail MCP server within 1 s (E_GMAIL_TIMEOUT)');
    expect(err.exit).toBe(2);
  });

  it('the server exits after receiving the call → E_GMAIL_UNAVAILABLE, indeterminate', async () => {
    const home = makeTempDir();
    configureStub(home, { mode: 'crash-after-call' });
    await expectGmailError(gateway(home).createDraft(REQUEST), 'E_GMAIL_UNAVAILABLE', 'indeterminate');
  });

  it('a command that does not exist → E_GMAIL_UNAVAILABLE, definite, with the cli-interface §3.4 hint', async () => {
    const home = makeTempDir();
    configureStub(home, { command: join(home, 'no-such-server') });
    const err = await expectGmailError(gateway(home).createDraft(REQUEST), 'E_GMAIL_UNAVAILABLE', 'definite');
    // POSIX reports the spawn error; on Windows cross-spawn starts cmd.exe, which then exits.
    expect(err.message).toMatch(/^could not reach the Gmail MCP server \(E_GMAIL_UNAVAILABLE\): (.*ENOENT|the server exited before it was ready)$/);
    expect(err.hint).toBe(`check "command" in ${join(home, 'gmail-mcp.json')}; no draft was created`);
  });

  it('a server that never answers initialize → E_GMAIL_UNAVAILABLE after connectMs, definite', async () => {
    const home = makeTempDir();
    configureStub(home, { mode: 'slow-start', timeouts: { connectMs: 500 } });
    const err = await expectGmailError(gateway(home).createDraft(REQUEST), 'E_GMAIL_UNAVAILABLE', 'definite');
    expect(err.message).toContain('no response within 1 s');
  });
});

describe('AC-SAFE-07: the gateway module exposes nothing that could send', () => {
  it('runtime exports are only McpDraftGateway, whose only public method is createDraft', () => {
    expect(Object.keys(gatewayModule)).toEqual(['McpDraftGateway']);
    const methods = Object.getOwnPropertyNames(McpDraftGateway.prototype).filter((n) => n !== 'constructor');
    expect(methods).toEqual(['createDraft']);
  });
});

async function ingested(): Promise<string> {
  const home = makeHome();
  await runIn(home, ['ingest', NOTES_DIR]);
  return home;
}

function factoryFor(env: Record<string, string> = {}) {
  return mcpGatewayFactory(env, () => undefined);
}

function ledger(home: string) {
  return withDb(home, (db) => db.prepare('SELECT state, gmail_draft_id FROM followup_drafts').all());
}

describe('followup through the real gateway factory and the stub (end to end)', () => {
  it('creates the draft and records it; output says NOT sent', async () => {
    const home = await ingested();
    configureStub(home);
    const r = await runIn(home, ['followup', 'Priya Nair'], undefined, factoryFor());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('Draft ID: r-stub-1   It has NOT been sent');
    expect(ledger(home)).toEqual([{ state: 'created', gmail_draft_id: 'r-stub-1' }]);
  });

  it('AC-FUP-19: a bad command → E_GMAIL_UNAVAILABLE, exit 2, no ledger row', async () => {
    const home = await ingested();
    configureStub(home, { command: join(home, 'missing-server') });
    const r = await runIn(home, ['followup', 'Priya Nair'], undefined, factoryFor());
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(
      /^actiontrack: could not reach the Gmail MCP server \(E_GMAIL_UNAVAILABLE\): (.*ENOENT|the server exited before it was ready)\n  hint: check "command" in .*gmail-mcp\.json; no draft was created\n$/,
    );
    expect(ledger(home)).toEqual([]);
  });

  it.each([
    ['AC-SAFE-02', 'send_email'],
    ['AC-SAFE-03', 'draft_and_send'],
    ['S-2', 'create_message'],
  ])('%s: draftTool.name %j → E_GMAIL_CONFIG before launch; the stub receives nothing; exit 1', async (_id, name) => {
    const home = await ingested();
    const log = configureStub(home, { draftTool: { name } });
    const r = await runIn(home, ['followup', 'Priya Nair'], undefined, factoryFor());
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/^actiontrack: gmail-mcp\.json names ".*" as the draft tool/);
    expect(stubLog(log)).toEqual([]);
    expect(ledger(home)).toEqual([]);
  });

  it('AC-SAFE-04 end to end: the pending row is deleted after the schema check fails', async () => {
    const home = await ingested();
    configureStub(home, { mode: 'send-param' });
    const r = await runIn(home, ['followup', 'Priya Nair'], undefined, factoryFor());
    expect(r.code).toBe(1);
    expect(ledger(home)).toEqual([]);
  });

  it('AC-SAFE-05: a static argument `send: true` is rejected at config validation', async () => {
    const home = await ingested();
    const log = configureStub(home, { draftTool: { staticArguments: { send: true } } });
    const r = await runIn(home, ['followup', 'Priya Nair'], undefined, factoryFor());
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('sets the static argument "send"');
    expect(stubLog(log)).toEqual([]);
  });

  it.each(['to', 'cc', 'bcc', 'from', 'replyTo', 'threadId', 'inReplyTo', 'attachments'])(
    'AC-SAFE-11: a static argument %j is rejected at config validation; the stub receives nothing',
    async (key) => {
      const home = await ingested();
      const log = configureStub(home, { draftTool: { staticArguments: { [key]: ['someone@example.com'] } } });
      const r = await runIn(home, ['followup', 'Priya Nair'], undefined, factoryFor());
      expect(r.code).toBe(1);
      expect(r.stderr).toContain(`sets the static argument "${key}", which could add recipients`);
      expect(stubLog(log)).toEqual([]);
      expect(ledger(home)).toEqual([]);
    },
  );

  it('AC-SAFE-10 end to end: a plain-text error is not reported as a draft; the pending row is kept', async () => {
    const home = await ingested();
    configureStub(home, { mode: 'error-text' });
    const r = await runIn(home, ['followup', 'Priya Nair'], undefined, factoryFor());
    expect(r.code).toBe(2);
    expect(r.stdout).not.toContain('Draft created');
    expect(r.stderr).toBe(
      'actiontrack: the Gmail MCP server did not confirm the draft (E_GMAIL_TOOL): Error: invalid_grant (token none)\n' +
        '  hint: a draft may have been created; check Gmail Drafts, then re-run (use --force if none exists)\n',
    );
    expect(ledger(home)).toEqual([{ state: 'pending', gmail_draft_id: null }]);
  });

  it('a timeout keeps the pending row and tells the user to check Gmail (E42)', async () => {
    const home = await ingested();
    configureStub(home, { mode: 'hang', timeouts: { callMs: 500 } });
    const r = await runIn(home, ['followup', 'Priya Nair'], undefined, factoryFor());
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('hint: a draft may have been created; check Gmail Drafts');
    expect(ledger(home)).toEqual([{ state: 'pending', gmail_draft_id: null }]);
  });

  it('AC-NFR-06: an env secret never reaches stdout or stderr, even with ACTIONTRACK_DEBUG=1', async () => {
    const home = await ingested();
    const secret = 'sekret-token-123';
    configureStub(home, { mode: 'tool-error', echo: secret });
    const printed: string[] = [];
    const r = await runIn(home, ['followup', 'Priya Nair'], undefined, mcpGatewayFactory({ ACTIONTRACK_DEBUG: '1' }, (t) => void printed.push(t)));
    expect(r.code).toBe(2);
    expect(`${r.stdout}${r.stderr}${printed.join('')}`).not.toContain(secret);
  });
});
