// Process-level helpers: warning filter (P2-2, architecture §7), local "today"
// (A-06), version.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { localCalendarDate, realDeps } from '../../src/deps.js';
import { VERSION } from '../../src/cli.js';
import { installWarningFilter, isSqliteExperimentalWarning } from '../../src/warningFilter.js';
import { REPO_ROOT } from '../helpers/sourceTree.js';

function warning(name: string, message: string): Error {
  const w = new Error(message);
  w.name = name;
  return w;
}

class FakeProcess {
  listeners: ((w: Error) => void)[] = [() => undefined];
  removeAllListeners(): void {
    this.listeners = [];
  }
  on(_event: 'warning', listener: (w: Error) => void): void {
    this.listeners.push(listener);
  }
  emit(w: Error): void {
    for (const l of this.listeners) l(w);
  }
}

describe('warning filter', () => {
  const sqliteWarning = warning('ExperimentalWarning', 'SQLite is an experimental feature and might change at any time');

  it('recognises only the SQLite experimental warning', () => {
    expect(isSqliteExperimentalWarning(sqliteWarning)).toBe(true);
    expect(isSqliteExperimentalWarning(warning('ExperimentalWarning', 'Type Stripping is an experimental feature'))).toBe(false);
    expect(isSqliteExperimentalWarning(warning('DeprecationWarning', 'SQLite something'))).toBe(false);
  });

  it('replaces the default printer, drops the SQLite warning and prints every other warning', () => {
    const proc = new FakeProcess();
    const written: string[] = [];
    installWarningFilter(proc, (t) => void written.push(t), 1234);
    expect(proc.listeners).toHaveLength(1);
    proc.emit(sqliteWarning);
    proc.emit(warning('DeprecationWarning', 'Buffer() is deprecated'));
    expect(written).toEqual(['(node:1234) DeprecationWarning: Buffer() is deprecated\n']);
  });
});

describe('deps', () => {
  it('today() is the local calendar date, not the UTC date (A-06)', () => {
    expect(localCalendarDate(new Date(2026, 11, 1, 0, 1))).toBe('2026-12-01');
    expect(localCalendarDate(new Date(2026, 11, 1, 23, 59))).toBe('2026-12-01');
    expect(localCalendarDate(new Date(2027, 0, 5))).toBe('2027-01-05');
  });

  it('realDeps() returns a date, an ISO timestamp and the process environment', () => {
    const deps = realDeps();
    expect(deps.today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(deps.now()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(deps.env).toBe(process.env);
  });
});

describe('version', () => {
  it('matches package.json', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string };
    expect(VERSION).toBe(pkg.version);
  });
});
