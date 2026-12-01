// Temporary directories (e.g. a fresh ACTIONTRACK_HOME per test), always removed.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, onTestFinished } from 'vitest';

/** Directories made outside a test (e.g. in beforeAll), removed when the test file ends. */
const fileScoped: string[] = [];
afterAll(() => {
  for (const dir of fileScoped.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export function makeTempDir(prefix = 'actiontrack-test-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  } catch {
    fileScoped.push(dir); // not inside a test: clean up after the whole file
  }
  return dir;
}

/** Every file and directory below `dir`, as relative paths. */
export function listTree(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' }).toSorted();
}
