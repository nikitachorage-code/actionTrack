// Home resolution and people.json validation (data-model §2.1, C-05).
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPeople, resolveHome } from '../../src/config.js';
import { UserError } from '../../src/errors.js';
import { makeTempDir } from '../helpers/tempDir.js';

function withPeople(content: string): string {
  const home = makeTempDir();
  writeFileSync(join(home, 'people.json'), content);
  return home;
}

function configError(home: string): UserError {
  try {
    loadPeople(home);
  } catch (err) {
    expect(err).toBeInstanceOf(UserError);
    expect((err as UserError).code).toBe('E_CONFIG');
    expect((err as UserError).hint).toBe(`fix ${join(home, 'people.json')}`);
    return err as UserError;
  }
  throw new Error('expected E_CONFIG');
}

describe('resolveHome', () => {
  it('uses ACTIONTRACK_HOME, else ~/.actiontrack', () => {
    expect(resolveHome({ ACTIONTRACK_HOME: '/tmp/at home' })).toBe(resolve('/tmp/at home'));
    expect(resolveHome({})).toBe(join(homedir(), '.actiontrack'));
    expect(resolveHome({ ACTIONTRACK_HOME: '  ' })).toBe(join(homedir(), '.actiontrack'));
  });
});

describe('loadPeople', () => {
  it('returns null when the file does not exist', () => {
    expect(loadPeople(makeTempDir())).toBeNull();
  });

  it('reads names, emails and aliases (a BOM is tolerated; email is optional at load time)', () => {
    const home = withPeople('﻿{"people":[{"name":" Priya  Nair ","email":"priya.nair@example.com","aliases":["Priya N."]},{"name":"Sam Okafor"}]}');
    expect(loadPeople(home)).toEqual({
      path: join(home, 'people.json'),
      people: [
        { name: 'Priya Nair', email: 'priya.nair@example.com', aliases: ['Priya N.'] },
        { name: 'Sam Okafor', email: undefined, aliases: [] },
      ],
    });
  });

  it.each([
    ['{', /^invalid people\.json: not valid JSON/],
    ['[]', /^invalid people\.json: /],
    ['{"people":[{"email":"a@example.com"}]}', /^invalid people\.json: entry 1: name: /],
    ['{"people":[{"name":""}]}', /^invalid people\.json: entry 1 \(""\): name: name must not be empty$/],
    ['{"people":[{"name":"A B","email":"nope"}]}', /^invalid people\.json: entry 1 \("A B"\): email: email is not a valid address$/],
    ['{"people":[{"name":"A B","emial":"a@example.com"}]}', /^invalid people\.json: entry 1 \("A B"\): /],
    ['{"people":[{"name":"A B"},{"name":"a  b"}]}', /^invalid people\.json: "a b" is listed more than once$/],
    ['{"people":[{"name":"A B","aliases":["AB"]},{"name":"C D","aliases":["ab"]}]}', /^invalid people\.json: alias "ab" of "C D" is already used by "A B"$/],
    ['{"people":[{"name":"A B"},{"name":"C D","aliases":["a b"]}]}', /^invalid people\.json: alias "a b" of "C D" is already used by "A B"$/],
  ])('%s → E_CONFIG naming the problem', (content, message) => {
    expect(configError(withPeople(content)).message).toMatch(message);
  });
});
