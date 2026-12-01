// AC-NFR-03 (NFR-11): 500 notes ingest in < 2 s; list and done in < 300 ms.
// Timings depend on the machine, so a slow run is reported as a warning, not a
// failure (acceptance-criteria §7). Correctness is asserted.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { makeHome, runIn } from '../helpers/store.js';
import { makeTempDir } from '../helpers/tempDir.js';

const NAMES = ['Ana Lima', 'Bo Chen', 'Cy Dee', 'Di Eve', 'Ed Fox'];

function writeNotes(dir: string, count: number): void {
  for (let n = 0; n < count; n++) {
    const day = String((n % 28) + 1).padStart(2, '0');
    const month = String((Math.floor(n / 28) % 12) + 1).padStart(2, '0');
    const date = `2026-${month}-${day}`;
    const lines = [`# Meeting: Sync ${n}`, `Date: ${date}`, `Attendees: ${NAMES.join(', ')}`, '', '## Action items'];
    for (let i = 0; i < 6; i++) lines.push(`- [${i === 5 ? 'x' : ' '}] ${NAMES[i % 5]!.split(' ')[0]} to handle task ${n}-${i} by Friday`);
    writeFileSync(join(dir, `${date}-sync-${String(n).padStart(3, '0')}.md`), `${lines.join('\n')}\n`);
  }
}

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const start = performance.now();
  const result = await fn();
  return [result, performance.now() - start];
}

function report(label: string, ms: number, limit: number): void {
  if (ms > limit) console.warn(`AC-NFR-03 warning: ${label} took ${ms.toFixed(0)} ms (target < ${limit} ms)`);
}

describe('AC-NFR-03 performance (warning threshold)', () => {
  it('ingests 500 notes, then lists and marks done', { timeout: 120_000 }, async () => {
    const dir = makeTempDir();
    writeNotes(dir, 500);
    const home = makeHome(false);

    const [ingest, ingestMs] = await timed(() => runIn(home, ['ingest', dir]));
    expect(ingest.code).toBe(0);
    expect(ingest.stdout).toContain('Files    500 found: 500 ingested, 0 skipped, 0 ignored');
    expect(ingest.stdout).toContain('Actions  3000 found → 3000 new items');
    report('ingest of 500 notes', ingestMs, 2000);

    const [list, listMs] = await timed(() => runIn(home, ['list', '--all']));
    expect(list.code).toBe(0);
    expect(list.stdout).toContain('· 500 done');
    report('list --all', listMs, 300);

    const [done, doneMs] = await timed(() => runIn(home, ['done', '1']));
    expect(done.code).toBe(0);
    report('done', doneMs, 300);
  });
});
