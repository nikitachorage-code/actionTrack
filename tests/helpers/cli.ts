// Runs the CLI in-process with injected dependencies (fixed clock, captured output).
import { run } from '../../src/cli.js';
import type { Deps } from '../../src/deps.js';
import type { ExitCode } from '../../src/errors.js';
import type { DraftGatewayFactory } from '../../src/followup/gateway.js';

/** Default injected "today" for every test (acceptance-criteria §1). */
export const DEFAULT_TODAY = '2026-12-01';
export const DEFAULT_NOW = '2026-12-01T09:00:00.000Z';

export interface CapturedDeps extends Deps {
  readonly out: string[];
  readonly err: string[];
}

export interface TestDepsOptions {
  env?: Record<string, string | undefined>;
  today?: string;
  now?: string;
  createDraftGateway?: DraftGatewayFactory;
}

export function testDeps(options: TestDepsOptions = {}): CapturedDeps {
  const out: string[] = [];
  const err: string[] = [];
  const today = options.today ?? DEFAULT_TODAY;
  const now = options.now ?? DEFAULT_NOW;
  return {
    env: { ...options.env },
    today: () => today,
    now: () => now,
    stdout: { write: (text) => void out.push(text) },
    stderr: { write: (text) => void err.push(text) },
    // Gmail is never reachable unless a test supplies a fake (CLAUDE.md testing rules).
    createDraftGateway:
      options.createDraftGateway ??
      (() => {
        throw new Error('this test did not expect a Gmail gateway to be created');
      }),
    out,
    err,
  };
}

export interface CliResult {
  code: ExitCode;
  stdout: string;
  stderr: string;
}

/** `args` are the words after `actiontrack`, e.g. ['list', '--all']. */
export async function runCli(args: readonly string[], deps: CapturedDeps = testDeps()): Promise<CliResult> {
  const code = await run(['node', 'actiontrack', ...args], deps);
  return { code, stdout: deps.out.join(''), stderr: deps.err.join('') };
}
