// Reads example blocks from the specs so tests compare against the spec text itself.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './sourceTree.js';

export function specText(file: string): string {
  return readFileSync(join(REPO_ROOT, 'specs', file), 'utf8').replace(/\r\n/g, '\n');
}

/** Every fenced code block of a spec file, without the fences. */
export function specBlocks(file: string): string[] {
  return [...specText(file).matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map((m) => m[1] ?? '');
}

/** The first code block whose first line starts with `prefix`. */
export function specBlock(file: string, prefix: string): string {
  const block = specBlocks(file).find((b) => b.startsWith(prefix));
  if (block === undefined) throw new Error(`no block starting with ${JSON.stringify(prefix)} in ${file}`);
  return block;
}
