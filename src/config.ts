// Home directory and configuration files (C-05, data-model §2.1). Every file is
// validated here with zod; nothing invalid reaches the rest of the program.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { GmailError, UserError } from './errors.js';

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

// ---------------------------------------------------------------------------
// gmail-mcp.json (gmail-integration §4)

export function gmailConfigPath(home: string): string {
  return join(home, 'gmail-mcp.json');
}

export interface GmailConfig {
  readonly path: string;
  readonly command: string;
  readonly args: readonly string[];
  /** Passed to the server process; never printed (NFR-09). */
  readonly env: Readonly<Record<string, string>>;
  readonly draftTool: {
    readonly name: string;
    readonly argumentMap: { readonly to: string; readonly subject: string; readonly body: string };
    readonly staticArguments: Readonly<Record<string, unknown>>;
    readonly draftId: { readonly structuredPath?: string; readonly textPattern?: string };
  };
  readonly timeouts: { readonly connectMs: number; readonly callMs: number };
}

/** S-2: words that make a tool name, parameter or static argument send-capable. */
export const SEND_LIKE_TOOL = /send|forward|reply|schedule|deliver|dispatch/i;
/** S-3, S-4: parameter and static-argument names that could make a draft tool send. */
export const SEND_LIKE_PARAM = /send|schedule|deliver/i;
/** S-4, R-5: static-argument names that would add recipients, make the draft a reply or attach files. */
const RECIPIENT_OR_THREAD_ARG = /^(to|cc|bcc|from|reply[-_]?to|thread[-_]?id|in[-_]?reply[-_]?to|attachments?)$/i;

const nonEmpty = z.string().trim().min(1);
const gmailSchema = z
  .object({
    command: nonEmpty,
    args: z.array(z.string()).default([]),
    env: z.record(z.string(), z.string()).default({}),
    draftTool: z
      .object({
        name: nonEmpty,
        argumentMap: z.object({ to: nonEmpty, subject: nonEmpty, body: nonEmpty }).strict(),
        staticArguments: z.record(z.string(), z.unknown()).default({}),
        draftId: z.object({ structuredPath: nonEmpty.optional(), textPattern: nonEmpty.optional() }).strict().default({}),
      })
      .strict(),
    timeouts: z
      .object({ connectMs: z.number().int().positive().default(15_000), callMs: z.number().int().positive().default(30_000) })
      .strict()
      .default({ connectMs: 15_000, callMs: 30_000 }),
  })
  .strict();

function isValidPattern(pattern: string): boolean {
  try {
    return new RegExp(pattern) instanceof RegExp;
  } catch {
    return false;
  }
}

function gmailConfigError(path: string, detail: string, cause?: unknown): GmailError {
  return new GmailError('E_GMAIL_CONFIG', `gmail-mcp.json ${detail} (E_GMAIL_CONFIG)`, 'definite', `fix ${path}; see "Gmail setup" in the README. No draft was created`, cause);
}

/**
 * Loads and validates `gmail-mcp.json` (gmail-integration §4) before anything
 * is launched: S-2 (draft tool name) and S-4 (static arguments) are checked
 * here. Messages never include `env` values.
 */
export function loadGmailConfig(home: string): GmailConfig {
  const path = gmailConfigPath(home);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    const missing = typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT';
    throw gmailConfigError(path, missing ? `not found at ${path}` : `cannot be read at ${path}`, err);
  }
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ''));
  } catch (err) {
    throw gmailConfigError(path, 'is not valid JSON', err);
  }
  const parsed = gmailSchema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw gmailConfigError(path, `is invalid: ${(issue?.path ?? []).join('.') || '(top level)'}: ${issue?.message ?? 'invalid'}`);
  }
  const c = parsed.data;

  // S-2: the draft tool must look like a draft tool and nothing else.
  if (!/draft/i.test(c.draftTool.name) || SEND_LIKE_TOOL.test(c.draftTool.name)) {
    throw gmailConfigError(path, `names "${c.draftTool.name}" as the draft tool, but only a tool named for drafts, and not for sending, may be used`);
  }
  // S-4: no static argument may switch sending on.
  const sendKey = Object.keys(c.draftTool.staticArguments).find((k) => SEND_LIKE_PARAM.test(k));
  if (sendKey !== undefined) {
    throw gmailConfigError(path, `sets the static argument "${sendKey}", which could make the tool send`);
  }
  // S-4, R-5: one recipient only, a new message, no attachments.
  const recipientKey = Object.keys(c.draftTool.staticArguments).find((k) => RECIPIENT_OR_THREAD_ARG.test(k));
  if (recipientKey !== undefined) {
    throw gmailConfigError(path, `sets the static argument "${recipientKey}", which could add recipients, make the draft a reply or attach files`);
  }
  // G-4: without a way to read the draft ID, no draft could ever be confirmed.
  if (c.draftTool.draftId.structuredPath === undefined && c.draftTool.draftId.textPattern === undefined) {
    throw gmailConfigError(path, 'does not say how to read the draft ID: set draftTool.draftId.structuredPath, draftTool.draftId.textPattern or both');
  }
  if (c.draftTool.draftId.textPattern !== undefined && !isValidPattern(c.draftTool.draftId.textPattern)) {
    throw gmailConfigError(path, 'has an invalid draftId.textPattern');
  }

  const draftId: { structuredPath?: string; textPattern?: string } = {};
  if (c.draftTool.draftId.structuredPath !== undefined) draftId.structuredPath = c.draftTool.draftId.structuredPath;
  if (c.draftTool.draftId.textPattern !== undefined) draftId.textPattern = c.draftTool.draftId.textPattern;
  return {
    path,
    command: c.command,
    args: c.args,
    env: c.env,
    draftTool: { name: c.draftTool.name, argumentMap: c.draftTool.argumentMap, staticArguments: c.draftTool.staticArguments, draftId },
    timeouts: c.timeouts,
  };
}
