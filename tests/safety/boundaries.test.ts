// AC-NFR-07 (NFR-14, architecture §2): pure modules do no I/O and read no clock,
// SQL lives only in db/, the MCP SDK only in followup/gateway.ts.
import { describe, expect, it } from 'vitest';
import { checkBoundaries, readSourceTree, type SourceFile } from '../helpers/sourceTree.js';

const file = (rel: string, text: string): SourceFile => ({ rel, text });

describe('architecture boundaries (AC-NFR-07)', () => {
  it('src/ has no boundary violations', () => {
    const files = readSourceTree();
    expect(files.length).toBeGreaterThan(0);
    expect(checkBoundaries(files)).toEqual([]);
  });

  // The checker itself must catch each kind of violation, or the test above proves nothing.
  describe('checker', () => {
    it.each([
      ['fs in a pure module', file('ingest/dates.ts', "import { readFileSync } from 'node:fs';")],
      ['sqlite outside db/', file('commands/list.ts', "import { DatabaseSync } from 'node:sqlite';")],
      ['MCP SDK outside the gateway', file('commands/followup.ts', "import { Client } from '@modelcontextprotocol/sdk/client/index.js';")],
      ['SQL outside db/', file('commands/done.ts', "const q = 'UPDATE action_items SET status = 1';")],
      ['clock read in a pure module', file('ingest/dates.ts', 'const t = Date.now();')],
      ['argument-less new Date()', file('followup/compose.ts', 'const d = new Date();')],
      ['process.env outside deps', file('config.ts', "const h = process.env['HOME'];")],
      ['pure module importing an edge', file('render.ts', "import { open } from './db/schema.js';")],
      ['pure module importing a non-allowlisted package', file('ingest/owners.ts', "import z from 'zod';")],
      ['db importing parsing code', file('db/repo.ts', "import { parseNote } from '../ingest/parseNote.js';")],
      ['cli importing the database', file('cli.ts', "import { open } from './db/schema.js';")],
      ['cli importing parsing code', file('cli.ts', "import { resolveDue } from './ingest/dates.js';")],
      ['gateway importing the database', file('followup/gateway.ts', "import { open } from '../db/schema.js';")],
      ['child_process anywhere', file('config.ts', "import { spawn } from 'node:child_process';")],
      ['commander outside cli', file('commands/list.ts', "import { Command } from 'commander';")],
      ['dynamic import of sqlite', file('commands/ingest.ts', "const m = await import('node:sqlite');")],
      ['multi-line import', file('ingest/parseNote.ts', "import {\n  readFileSync,\n  statSync,\n} from 'node:fs';")],
    ])('flags %s', (_label, source) => {
      expect(checkBoundaries([source])).not.toEqual([]);
    });

    it.each([
      ['type-only import into cli', file('cli.ts', "import type { IngestReport } from './ingest/types.js';")],
      ['type-only import into db', file('db/repo.ts', "import type { RawOccurrence } from '../ingest/types.js';")],
      ['pure module importing a pure module', file('ingest/parseAction.ts', "import { resolveDue } from './dates.js';")],
      ['remark in a pure module', file('ingest/parseNote.ts', "import remarkGfm from 'remark-gfm';")],
      ['crypto in compose', file('followup/compose.ts', "import { createHash } from 'node:crypto';")],
      ['SQL in db/', file('db/repo.ts', "const q = 'SELECT id FROM action_items';")],
      ['clock in deps', file('deps.ts', 'const t = new Date();')],
      ['Date with an argument', file('ingest/dates.ts', "const d = new Date('2026-09-01T00:00:00Z');")],
    ])('allows %s', (_label, source) => {
      expect(checkBoundaries([source])).toEqual([]);
    });
  });
});
