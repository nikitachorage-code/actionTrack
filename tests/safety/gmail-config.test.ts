// gmail-mcp.json validation (gmail-integration §4, S-2, S-4; AC-SAFE-02/03/05).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadGmailConfig } from '../../src/config.js';
import { GmailError } from '../../src/errors.js';
import { makeTempDir } from '../helpers/tempDir.js';

const valid = {
  command: 'npx',
  args: ['-y', 'some-gmail-mcp-server'],
  env: { GMAIL_TOKEN: 'secret-value-1234' },
  draftTool: {
    name: 'draft_email',
    argumentMap: { to: 'to', subject: 'subject', body: 'body' },
    staticArguments: { mimeType: 'text/plain' },
    draftId: { structuredPath: 'id', textPattern: 'Draft ID: (\\S+)' },
  },
};

function homeWith(config: unknown): string {
  const home = makeTempDir();
  writeFileSync(join(home, 'gmail-mcp.json'), typeof config === 'string' ? config : JSON.stringify(config));
  return home;
}

function configError(home: string): GmailError {
  try {
    loadGmailConfig(home);
  } catch (err) {
    expect(err).toBeInstanceOf(GmailError);
    expect((err as GmailError).code).toBe('E_GMAIL_CONFIG');
    expect((err as GmailError).exit).toBe(1);
    expect((err as GmailError).outcome).toBe('definite');
    return err as GmailError;
  }
  throw new Error('expected E_GMAIL_CONFIG');
}

describe('loadGmailConfig', () => {
  it('reads a valid file and applies the default timeouts (15 s / 30 s)', () => {
    const home = homeWith(valid);
    expect(loadGmailConfig(home)).toEqual({
      path: join(home, 'gmail-mcp.json'),
      command: 'npx',
      args: ['-y', 'some-gmail-mcp-server'],
      env: { GMAIL_TOKEN: 'secret-value-1234' },
      draftTool: {
        name: 'draft_email',
        argumentMap: { to: 'to', subject: 'subject', body: 'body' },
        staticArguments: { mimeType: 'text/plain' },
        draftId: { structuredPath: 'id', textPattern: 'Draft ID: (\\S+)' },
      },
      timeouts: { connectMs: 15_000, callMs: 30_000 },
    });
  });

  it('a missing file → E_GMAIL_CONFIG naming the expected path', () => {
    const home = makeTempDir();
    expect(configError(home).message).toBe(`gmail-mcp.json not found at ${join(home, 'gmail-mcp.json')} (E_GMAIL_CONFIG)`);
  });

  it.each([
    ['not JSON', '{'],
    ['no command', { ...valid, command: '' }],
    ['argumentMap missing body', { ...valid, draftTool: { ...valid.draftTool, argumentMap: { to: 'to', subject: 'subject' } } }],
    ['unknown key', { ...valid, sendNow: true }],
    ['negative timeout', { ...valid, timeouts: { callMs: -1 } }],
    ['bad text pattern', { ...valid, draftTool: { ...valid.draftTool, draftId: { textPattern: '(' } } }],
  ])('%s → E_GMAIL_CONFIG', (_label, config) => {
    configError(homeWith(config));
  });

  it.each(['send_email', 'draft_and_send', 'forward_draft', 'reply_draft', 'schedule_draft', 'deliver_draft', 'dispatch_draft', 'create_message', 'compose'])(
    'S-2: draft tool name %j is refused (AC-SAFE-02/03)',
    (name) => {
      configError(homeWith({ ...valid, draftTool: { ...valid.draftTool, name } }));
    },
  );

  it.each(['create_draft', 'draft_email', 'gmail_create_draft', 'DraftMessage'])('S-2: %j is accepted', (name) => {
    expect(loadGmailConfig(homeWith({ ...valid, draftTool: { ...valid.draftTool, name } })).draftTool.name).toBe(name);
  });

  it.each([{ send: true }, { send: false }, { sendAt: '2026-12-02' }, { scheduleTime: 'x' }, { deliver: 1 }])(
    'S-4: static arguments %j are refused (AC-SAFE-05)',
    (staticArguments) => {
      configError(homeWith({ ...valid, draftTool: { ...valid.draftTool, staticArguments } }));
    },
  );

  it.each([
    { to: ['x@example.com'] },
    { cc: ['x@example.com'] },
    { BCC: ['x@example.com'] },
    { from: 'x@example.com' },
    { replyTo: 'x@example.com' },
    { reply_to: 'x@example.com' },
    { threadId: 't-1' },
    { thread_id: 't-1' },
    { inReplyTo: '<m@example.com>' },
    { 'in-reply-to': '<m@example.com>' },
    { attachments: ['/etc/passwd'] },
    { attachment: 'C:\\secret.txt' },
  ])('S-4: static arguments %j are refused (AC-SAFE-11)', (staticArguments) => {
    expect(configError(homeWith({ ...valid, draftTool: { ...valid.draftTool, staticArguments } })).message).toContain(
      'which could add recipients, make the draft a reply or attach files',
    );
  });

  it.each([{ mimeType: 'text/plain' }, { format: 'plain', isHtml: false }, { toneOf: 'x', ccNote: 'y' }])('S-4: static arguments %j are accepted', (staticArguments) => {
    expect(loadGmailConfig(homeWith({ ...valid, draftTool: { ...valid.draftTool, staticArguments } })).draftTool.staticArguments).toEqual(staticArguments);
  });

  it.each([
    ['empty draftId', { name: 'draft_email', argumentMap: valid.draftTool.argumentMap, draftId: {} }],
    ['no draftId', { name: 'draft_email', argumentMap: valid.draftTool.argumentMap }],
  ])('AC-SAFE-10: %s → E_GMAIL_CONFIG (a draft could never be confirmed)', (_label, draftTool) => {
    expect(configError(homeWith({ ...valid, draftTool })).message).toBe(
      'gmail-mcp.json does not say how to read the draft ID: set draftTool.draftId.structuredPath, draftTool.draftId.textPattern or both (E_GMAIL_CONFIG)',
    );
  });

  it('error messages never contain env values (NFR-09)', () => {
    const err = configError(homeWith({ ...valid, draftTool: { ...valid.draftTool, name: 'send_email' } }));
    expect(`${err.message}${err.hint ?? ''}`).not.toContain('secret-value-1234');
  });
});
