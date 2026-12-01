// Error classes and formatting (architecture §6, cli-interface §2/§5), and item-ID
// validation (N-1, AC-DON-06).
import { describe, expect, it } from 'vitest';
import { formatError, parseItemId } from '../../src/cli.js';
import { AppError, ExternalError, UserError } from '../../src/errors.js';

describe('error classes', () => {
  it('UserError exits 1 and ExternalError exits 2', () => {
    const user = new UserError('E_FOLDER', 'folder not found: x', 'pass a folder');
    const external = new ExternalError('E_STORE', 'cannot open the store: locked');
    expect(user).toBeInstanceOf(AppError);
    expect(user.exit).toBe(1);
    expect(user.code).toBe('E_FOLDER');
    expect(user.hint).toBe('pass a folder');
    expect(external.exit).toBe(2);
    expect(external.hint).toBeUndefined();
  });

  it('keeps the cause', () => {
    const cause = new Error('SQLITE_BUSY');
    expect(new ExternalError('E_STORE', 'cannot update the store', undefined, cause).cause).toBe(cause);
  });
});

describe('formatError', () => {
  it('prints one line plus a hint for an AppError', () => {
    const err = new UserError('E_FOLDER', 'folder not found: missing-folder', 'pass the path to a folder containing .md meeting notes');
    expect(formatError(err, false)).toBe(
      'actiontrack: folder not found: missing-folder\n  hint: pass the path to a folder containing .md meeting notes\n',
    );
  });

  it('prints only the message line when there is no hint', () => {
    expect(formatError(new UserError('E_ID_INVALID', 'invalid id "abc": expected a positive number such as 12'), false)).toBe(
      'actiontrack: invalid id "abc": expected a positive number such as 12\n',
    );
  });

  it('hides unexpected errors behind E_INTERNAL without a stack (AC-NFR-05)', () => {
    const out = formatError(new TypeError('secret detail at /home/me'), false);
    expect(out).toBe('actiontrack: unexpected error (E_INTERNAL)\n  hint: set ACTIONTRACK_DEBUG=1 for details\n');
    expect(out).not.toContain('secret detail');
  });

  it('treats non-Error throwables as E_INTERNAL', () => {
    expect(formatError('boom', true)).toBe('actiontrack: unexpected error (E_INTERNAL)\n  hint: set ACTIONTRACK_DEBUG=1 for details\n');
  });

  it('adds the stack and its cause only in debug mode', () => {
    const cause = new Error('root cause');
    const err = new ExternalError('E_STORE', 'cannot update the store', undefined, cause);
    const out = formatError(err, true);
    expect(out.startsWith('actiontrack: cannot update the store\n')).toBe(true);
    expect(out).toContain('ExternalError: cannot update the store');
    expect(out).toContain('Caused by: Error: root cause');
    expect(formatError(err, false)).not.toContain('root cause');
  });
});

describe('parseItemId (N-1)', () => {
  it.each([
    ['3', 3],
    ['#3', 3],
    ['12', 12],
    ['#999', 999],
    ['9007199254740991', Number.MAX_SAFE_INTEGER],
  ])('accepts %s', (raw, id) => {
    expect(parseItemId(raw)).toBe(id);
  });

  it.each(['abc', '0', '#0', '-1', '1.5', '', '01', '##3', '3#', ' 3', '3 ', '1e3', '0x10', '+3', '١٢'])(
    'rejects %j with E_ID_INVALID',
    (raw) => {
      const call = () => parseItemId(raw);
      expect(call).toThrow(UserError);
      expect(call).toThrow(`invalid id "${raw}": expected a positive number such as 12`);
      try {
        call();
      } catch (err) {
        expect((err as UserError).code).toBe('E_ID_INVALID');
      }
    },
  );

  it('reports a well-formed ID beyond any storable value as not found (N-2)', () => {
    try {
      parseItemId('#99999999999999999999');
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(UserError);
      expect((err as UserError).code).toBe('E_ID_NOT_FOUND');
      expect((err as UserError).message).toBe('no action item #99999999999999999999');
      expect((err as UserError).hint).toBe('run "actiontrack list --all" to see IDs');
    }
  });
});
