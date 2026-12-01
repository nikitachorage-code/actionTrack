// Home directory and configuration files (C-05, data-model §2.1). Every file is
// validated here with zod; nothing invalid reaches the rest of the program.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { UserError } from './errors.js';

/** `ACTIONTRACK_HOME`, else `~/.actiontrack` (architecture §7). */
export function resolveHome(env: Readonly<Record<string, string | undefined>>): string {
  const configured = env['ACTIONTRACK_HOME'];
  return resolve(configured !== undefined && configured.trim() !== '' ? configured : join(homedir(), '.actiontrack'));
}

export function peopleConfigPath(home: string): string {
  return join(home, 'people.json');
}

export interface PersonConfig {
  readonly name: string;
  readonly email: string | undefined;
  readonly aliases: readonly string[];
}

export interface PeopleConfig {
  readonly path: string;
  readonly people: readonly PersonConfig[];
}

const personSchema = z
  .object({
    name: z.string().trim().min(1, 'name must not be empty'),
    email: z.email('email is not a valid address').optional(),
    aliases: z.array(z.string().trim().min(1, 'aliases must not be empty')).optional(),
  })
  .strict();

const peopleSchema = z.object({ people: z.array(personSchema) }).strict();

function invalid(path: string, detail: string, cause?: unknown): UserError {
  return new UserError('E_CONFIG', `invalid people.json: ${detail}`, `fix ${path}`, cause);
}

/**
 * Reads `people.json` (data-model §2.1). A missing file is allowed and gives
 * null; an unreadable or invalid file is E_CONFIG naming the offending entry.
 */
export function loadPeople(home: string): PeopleConfig | null {
  const path = peopleConfigPath(home);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') return null;
    throw invalid(path, `cannot read ${path}`, err);
  }

  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ''));
  } catch (err) {
    throw invalid(path, `not valid JSON (${err instanceof Error ? err.message : String(err)})`, err);
  }

  const parsed = peopleSchema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path ?? [];
    const index = where[0] === 'people' && typeof where[1] === 'number' ? where[1] : null;
    const rawName = index === null ? undefined : (data as { people?: { name?: unknown }[] }).people?.[index]?.name;
    const entry = index === null ? '' : `entry ${index + 1}${typeof rawName === 'string' ? ` ("${rawName}")` : ''}: `;
    const field = where.slice(index === null ? 0 : 2).join('.');
    throw invalid(path, `${entry}${field === '' ? '' : `${field}: `}${issue?.message ?? 'invalid'}`);
  }

  const people = parsed.data.people.map((p) => ({ name: p.name.replace(/\s+/g, ' '), email: p.email, aliases: p.aliases ?? [] }));
  const owners = new Map<string, string>(); // lowercased name or alias → the entry's name
  for (const p of people) {
    const key = p.name.toLowerCase();
    if (owners.has(key)) throw invalid(path, `"${p.name}" is listed more than once`);
    owners.set(key, p.name);
  }
  for (const p of people) {
    for (const alias of p.aliases) {
      const key = alias.toLowerCase();
      const taken = owners.get(key);
      if (taken !== undefined) throw invalid(path, `alias "${alias}" of "${p.name}" is already used by "${taken}"`);
      owners.set(key, p.name);
    }
  }
  return { path, people };
}
