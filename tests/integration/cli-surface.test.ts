// The command-line surface (cli-interface §1–§6): help, version, usage errors,
// ID validation and the error → exit-code mapping. Behaviour of the commands
// themselves is tested from M4 on.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCli, testDeps } from '../helpers/cli.js';
import { REPO_ROOT } from '../helpers/sourceTree.js';
import { listTree, makeTempDir } from '../helpers/tempDir.js';

/** Help screens as printed in specs/cli-interface.md, keyed by their Usage line. */
function specHelpScreens(): Map<string, string> {
  const spec = readFileSync(join(REPO_ROOT, 'specs', 'cli-interface.md'), 'utf8').replace(/\r\n/g, '\n');
  const screens = new Map<string, string>();
  for (const m of spec.matchAll(/```\n(Usage: actiontrack[^\n]*\n[\s\S]*?)```/g)) {
    const block = m[1] ?? '';
    screens.set(block.split('\n', 1)[0] ?? '', block);
  }
  return screens;
}

describe('help (AC-NFR-02, NFR-12)', () => {
  const screens = specHelpScreens();

  it('the spec documents five help screens', () => {
    expect([...screens.keys()].toSorted()).toEqual([
      'Usage: actiontrack [options] [command]',
      'Usage: actiontrack done <id>',
      'Usage: actiontrack followup [options] <owner>',
      'Usage: actiontrack ingest <folder>',
      'Usage: actiontrack list [options]',
    ]);
  });

  it.each([
    [['--help'], 'Usage: actiontrack [options] [command]'],
    [['-h'], 'Usage: actiontrack [options] [command]'],
    [['help'], 'Usage: actiontrack [options] [command]'],
    [['ingest', '--help'], 'Usage: actiontrack ingest <folder>'],
    [['help', 'ingest'], 'Usage: actiontrack ingest <folder>'],
    [['list', '--help'], 'Usage: actiontrack list [options]'],
    [['done', '--help'], 'Usage: actiontrack done <id>'],
    [['followup', '--help'], 'Usage: actiontrack followup [options] <owner>'],
    [['followup', '-h'], 'Usage: actiontrack followup [options] <owner>'],
  ])('%j prints the spec help on stdout and exits 0', async (args, usage) => {
    const r = await runCli(args);
    expect(r.code).toBe(0);
    expect(r.stderr).toBe('');
    expect(r.stdout).toBe(screens.get(usage));
  });

  it('followup help says the email is never sent (S-8 spirit, BR-09)', async () => {
    expect((await runCli(['followup', '--help'])).stdout).toContain('The email is never sent');
    expect((await runCli(['--help'])).stdout).toContain('(never sends)');
  });

  it('with no command prints help on stderr and exits 1', async () => {
    const r = await runCli([]);
    expect(r.code).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toBe(screens.get('Usage: actiontrack [options] [command]'));
  });
});

describe('version', () => {
  it.each([['--version'], ['-V']])('%s prints the version and exits 0', async (flag) => {
    const r = await runCli([flag]);
    expect(r).toEqual({ code: 0, stdout: '0.1.0\n', stderr: '' });
  });
});

describe('usage errors (E_USAGE, exit 1)', () => {
  it.each([
    // AC-LST-13: `list --bogus` is a usage error, exit 1
    [['list', '--bogus'], "actiontrack: unknown option '--bogus'\n  hint: run \"actiontrack list --help\" for usage\n"],
    [['bogus'], "actiontrack: unknown command 'bogus'\n  hint: run \"actiontrack --help\" for usage\n"],
    [['--bogus'], "actiontrack: unknown option '--bogus'\n  hint: run \"actiontrack --help\" for usage\n"],
    [['ingest'], "actiontrack: missing required argument 'folder'\n  hint: run \"actiontrack ingest --help\" for usage\n"],
    [['done'], "actiontrack: missing required argument 'id'\n  hint: run \"actiontrack done --help\" for usage\n"],
    [['followup'], "actiontrack: missing required argument 'owner'\n  hint: run \"actiontrack followup --help\" for usage\n"],
    [['list', '--owner'], "actiontrack: option '--owner <name>' argument missing\n  hint: run \"actiontrack list --help\" for usage\n"],
  ])('%j', async (args, stderr) => {
    const r = await runCli(args);
    expect(r).toEqual({ code: 1, stdout: '', stderr });
  });

  it('rejects extra arguments (AC-FUP-11 runs done one ID at a time)', async () => {
    const r = await runCli(['done', '5', '11']);
    expect(r.code).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toBe(
      "actiontrack: too many arguments for 'done'. Expected 1 argument but got 2: 5, 11.\n" +
        '  hint: run "actiontrack done --help" for usage\n',
    );
  });
});

describe('done <id> validation (N-1, AC-DON-06)', () => {
  // `-1` reaches the ID check because commander passes negative numbers through as arguments.
  it.each(['abc', '0', '-1', '1.5', '#0', '01'])('done %s → E_ID_INVALID, exit 1, nothing written', async (raw) => {
    const home = makeTempDir();
    const r = await runCli(['done', raw], testDeps({ env: { ACTIONTRACK_HOME: home } }));
    expect(r).toEqual({
      code: 1,
      stdout: '',
      stderr: `actiontrack: invalid id "${raw}": expected a positive number such as 12\n`,
    });
    expect(listTree(home)).toEqual([]);
  });

  it('an option-like ID is a usage error, exit 1', async () => {
    const r = await runCli(['done', '--3']);
    expect(r).toEqual({
      code: 1,
      stdout: '',
      stderr: "actiontrack: unknown option '--3'\n  hint: run \"actiontrack done --help\" for usage\n",
    });
  });
});

// E_INTERNAL forced by an output sink that throws: independent of how commands are implemented.
function brokenStdout(env: Record<string, string>) {
  const deps = testDeps({ env });
  return { ...deps, stdout: { write: () => { throw new Error('EPIPE: stdout closed /secret/path'); } } };
}

describe('unexpected errors (AC-NFR-05, NFR-04)', () => {
  it('prints one line and a hint, no stack, exit 2', async () => {
    const r = await runCli(['--version'], brokenStdout({}));
    expect(r).toEqual({
      code: 2,
      stdout: '',
      stderr: 'actiontrack: unexpected error (E_INTERNAL)\n  hint: set ACTIONTRACK_DEBUG=1 for details\n',
    });
  });

  it('adds the stack trace only with ACTIONTRACK_DEBUG=1', async () => {
    const r = await runCli(['--version'], brokenStdout({ ACTIONTRACK_DEBUG: '1' }));
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/^actiontrack: unexpected error \(E_INTERNAL\)\n  hint: .*\nError: EPIPE: stdout closed \/secret\/path\n\s+at /);
  });

  it('ACTIONTRACK_DEBUG values other than 1 do not enable stacks', async () => {
    const r = await runCli(['--version'], brokenStdout({ ACTIONTRACK_DEBUG: 'true' }));
    expect(r.stderr).not.toContain('EPIPE');
  });
});
