// End-to-end: spawn the built `dist/bin.js` like a user would (architecture §8,
// AC-NFR-02, AC-NFR-08 … 10). "Today" is the real clock here, so these tests
// avoid date-dependent output; in-process tests cover that with a fixed date.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NOTES_DIR, hashNotes } from '../helpers/fixtures.js';
import { REPO_ROOT } from '../helpers/sourceTree.js';
import { specBlock } from '../helpers/spec.js';
import { PEOPLE_FIXTURE, dbPath } from '../helpers/store.js';
import { listTree, makeTempDir } from '../helpers/tempDir.js';

const BIN = join(REPO_ROOT, 'dist', 'bin.js');
const STUB = join(REPO_ROOT, 'tests', 'helpers', 'stub-mcp-server.mjs');

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs the built CLI with ACTIONTRACK_HOME = `home`, from the repo root. */
function cli(home: string, args: readonly string[], extraEnv: Record<string, string> = {}): Run {
  const env: NodeJS.ProcessEnv = { ...process.env, ACTIONTRACK_HOME: home, ...extraEnv };
  delete env['ACTIONTRACK_DEBUG'];
  if (extraEnv['ACTIONTRACK_DEBUG'] !== undefined) env['ACTIONTRACK_DEBUG'] = extraEnv['ACTIONTRACK_DEBUG'];
  const r = spawnSync(process.execPath, [BIN, ...args], { cwd: REPO_ROOT, env, encoding: 'utf8', timeout: 60_000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

function homeWithPeople(): string {
  const home = makeTempDir('actiontrack-e2e-');
  copyFileSync(PEOPLE_FIXTURE, join(home, 'people.json'));
  return home;
}

// Each spawn starts a fresh Node process, so these tests get more than the default 5 s.
describe('built CLI (dist/bin.js)', { timeout: 60_000 }, () => {
  it('AC-NFR-08: dist/bin.js is an ESM executable with a shebang, built from strict TypeScript', () => {
    expect(readFileSync(BIN, 'utf8').startsWith('#!/usr/bin/env node\n')).toBe(true);
    const tsconfig = JSON.parse(readFileSync(join(REPO_ROOT, 'tsconfig.json'), 'utf8')) as { compilerOptions: Record<string, unknown> };
    expect(tsconfig.compilerOptions).toMatchObject({ strict: true, module: 'NodeNext', outDir: 'dist' });
  });

  it('AC-NFR-02: --help, --version and every command help exit 0 with the spec text', () => {
    const home = makeTempDir();
    expect(cli(home, ['--help'])).toEqual({ code: 0, stdout: specBlock('cli-interface.md', 'Usage: actiontrack [options] [command]'), stderr: '' });
    expect(cli(home, ['--version'])).toEqual({ code: 0, stdout: '0.1.0\n', stderr: '' });
    for (const [cmd, usage] of [
      ['ingest', 'Usage: actiontrack ingest <folder>'],
      ['list', 'Usage: actiontrack list [options]'],
      ['done', 'Usage: actiontrack done <id>'],
      ['followup', 'Usage: actiontrack followup [options] <owner>'],
    ] as const) {
      expect(cli(home, [cmd, '--help']).stdout, cmd).toBe(specBlock('cli-interface.md', usage));
    }
  });

  it('AC-ING-01 / AC-NFR-10: ingest prints the exact summary on stdout, the 17 warnings on stderr, and no Node warning', () => {
    const home = homeWithPeople();
    const r = cli(home, ['ingest', 'notes']);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(
      specBlock('cli-interface.md', '$ actiontrack ingest notes\nIngested').replace(/^\$ actiontrack ingest notes\nIngested [^\n]*\n/, `Ingested ${resolve(NOTES_DIR)}\n`),
    );
    expect(r.stderr).toBe(specBlock('cli-interface.md', '2026-09-03-billing-migration-sync.md:12'));
    expect(r.stderr).not.toMatch(/ExperimentalWarning|SQLite/);
  });

  it('exit codes 0 / 1 / 2 across the commands (cli-interface §6)', () => {
    const home = homeWithPeople();
    expect(cli(home, ['ingest', 'notes']).code).toBe(0);
    expect(cli(home, ['ingest', 'notes']).stdout).toContain('0 new items, 0 updated, 96 unchanged\nNo changes.\n');
    const list = cli(home, ['list']);
    expect(list.code).toBe(0);
    expect(list.stdout).toMatch(/\n83 open · \d+ overdue · 24 without due date \(20 not set, 4 unknown\)\n$/);
    expect(cli(home, ['list', '--owner', 'Priya']).code).toBe(1);
    expect(cli(home, ['done', '3'])).toMatchObject({ code: 0, stdout: 'Marked #3 done: share first wireframes (Anita Desai)\n' });
    expect(cli(home, ['done', '999']).code).toBe(1);
    expect(cli(home, ['done', 'abc']).code).toBe(1);
    expect(cli(home, ['list', '--bogus']).code).toBe(1);
    expect(cli(home, ['ingest', 'does-not-exist']).code).toBe(1);

    const corrupt = makeTempDir();
    writeFileSync(dbPath(corrupt), 'not a database\n'.repeat(100));
    const r = cli(corrupt, ['ingest', 'notes']);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/^actiontrack: cannot open the store .*\n  hint: /);
    expect(r.stderr).not.toContain('    at '); // no stack trace without ACTIONTRACK_DEBUG
  });

  it('followup: --dry-run works offline; without gmail-mcp.json it is E_GMAIL_CONFIG (exit 1)', () => {
    const home = homeWithPeople();
    cli(home, ['ingest', 'notes']);
    const dry = cli(home, ['followup', 'Priya Nair', '--dry-run']);
    expect(dry.code).toBe(0);
    expect(dry.stdout).toMatch(/^To:      priya\.nair@example\.com\nSubject: Follow-up: your open action items \(4\)\n\nHi Priya,\n/);
    expect(dry.stdout.endsWith('\n(dry run — no draft created)\n')).toBe(true);
    const r = cli(home, ['followup', 'Priya Nair']);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/^actiontrack: gmail-mcp\.json not found at /);
  });

  it('followup through a configured Gmail MCP server (the in-repo stub) creates a draft that is NOT sent', () => {
    const home = homeWithPeople();
    cli(home, ['ingest', 'notes']);
    const log = join(home, 'stub-log.jsonl');
    writeFileSync(
      join(home, 'gmail-mcp.json'),
      JSON.stringify({
        command: process.execPath,
        args: [STUB],
        env: { STUB_MODE: 'ok', STUB_LOG: log },
        draftTool: { name: 'draft_email', argumentMap: { to: 'to', subject: 'subject', body: 'body' }, draftId: { structuredPath: 'id' } },
      }),
    );
    const r = cli(home, ['followup', 'Sam']);
    expect(r).toEqual({
      code: 0,
      stdout:
        'Draft created in Gmail for Sam Okafor <sam.okafor@example.com>: 13 open items\n' +
        'Draft ID: r-stub-1   It has NOT been sent; review and send it from Gmail Drafts.\n',
      stderr: '',
    });
    const methods = readFileSync(log, 'utf8').trim().split('\n').map((l) => (JSON.parse(l) as { method: string }).method);
    expect(methods).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
    expect(cli(home, ['followup', 'Sam']).stdout).toMatch(/^A draft with the same 13 items already exists for Sam Okafor \(draft r-stub-1, created /);
  });

  it('AC-NFR-09: running every command from the repo root changes nothing in the repo or notes/', () => {
    const before = repoSnapshot();
    const notes = hashNotes();
    const home = homeWithPeople();
    for (const args of [['ingest', 'notes'], ['list', '--all'], ['done', '3'], ['followup', 'Sam', '--dry-run']]) cli(home, args);
    expect(repoSnapshot()).toEqual(before);
    expect(hashNotes()).toEqual(notes);
    expect(listTree(home)).toEqual(['actiontrack.db', 'people.json']);
  });
});

const SKIP = new Set(['node_modules', 'dist', '.git', 'coverage']);

/** SHA-256 of every file in the repo outside node_modules, dist and .git. */
function repoSnapshot(dir = REPO_ROOT, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const rel = `${prefix}${entry.name}`;
    if (entry.isDirectory()) repoSnapshot(join(dir, entry.name), `${rel}/`, out);
    else out[rel] = createHash('sha256').update(readFileSync(join(dir, entry.name))).digest('hex');
  }
  return out;
}
