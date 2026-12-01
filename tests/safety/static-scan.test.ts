// AC-SAFE-01 (BR-09, S-5, S-6): no send path exists in src/, and callTool( appears
// only in followup/gateway.ts.
import { describe, expect, it } from 'vitest';
import { checkNoSend, readSourceTree } from '../helpers/sourceTree.js';

describe('no-send static scan (AC-SAFE-01)', () => {
  it('src/ contains no send API, mail library or mailto: link', () => {
    expect(checkNoSend(readSourceTree())).toEqual([]);
  });

  describe('scanner', () => {
    it.each([
      ['send_email', "const tool = 'send_email';"],
      ['sendMessage', 'gmail.sendMessage(msg);'],
      ['drafts.send', 'users.drafts.send({});'],
      ['messages.send', 'users.messages.send({});'],
      ['nodemailer', "import nodemailer from 'nodemailer';"],
      ['SMTP', 'const host = "SMTP.example.com";'],
      ['mailto:', 'open("mailto:a@example.com");'],
    ])('flags %s', (_label, text) => {
      expect(checkNoSend([{ rel: 'commands/followup.ts', text }])).not.toEqual([]);
    });

    it('flags callTool( outside the gateway and allows it inside', () => {
      const text = 'await client.callTool({ name, arguments: args });';
      expect(checkNoSend([{ rel: 'commands/followup.ts', text }])).not.toEqual([]);
      expect(checkNoSend([{ rel: 'followup/gateway.ts', text }])).toEqual([]);
    });
  });
});
