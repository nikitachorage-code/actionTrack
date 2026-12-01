// Static checks over src/: architecture boundaries (architecture §2, AC-NFR-07)
// and the no-send scan (gmail-integration S-5/S-6, AC-SAFE-01).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SRC_ROOT = join(REPO_ROOT, 'src');

export interface SourceFile {
  /** Path relative to src/, with forward slashes, e.g. `db/repo.ts`. */
  rel: string;
  text: string;
}

export function readSourceTree(root = SRC_ROOT): SourceFile[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((rel) => rel.endsWith('.ts'))
    .toSorted()
    .map((rel) => ({ rel: rel.split('\\').join('/'), text: readFileSync(join(root, rel), 'utf8') }));
}

/** Module id of a source file: path without extension, e.g. `db/repo`. */
export function moduleId(rel: string): string {
  return rel.replace(/\.(ts|js)$/, '');
}

export interface ImportRef {
  /** Module id for a relative import (`db/repo`), or the bare specifier (`node:fs`). */
  target: string;
  local: boolean;
  typeOnly: boolean;
}

const IMPORT_PATTERNS: { re: RegExp; typeGroup: number | null; specGroup: number }[] = [
  { re: /^\s*import\s+(type\s+)?[^'";]*?\s+from\s+['"]([^'"]+)['"]/gm, typeGroup: 1, specGroup: 2 },
  { re: /^\s*export\s+(type\s+)?[^'";]*?\s+from\s+['"]([^'"]+)['"]/gm, typeGroup: 1, specGroup: 2 },
  { re: /^\s*import\s+['"]([^'"]+)['"]/gm, typeGroup: null, specGroup: 1 },
  { re: /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g, typeGroup: null, specGroup: 1 },
];

export function importsOf(file: SourceFile): ImportRef[] {
  const refs: ImportRef[] = [];
  for (const { re, typeGroup, specGroup } of IMPORT_PATTERNS) {
    for (const m of file.text.matchAll(re)) {
      const spec = m[specGroup] ?? '';
      const typeOnly = typeGroup !== null && m[typeGroup] !== undefined;
      if (spec.startsWith('.')) {
        const target = moduleId(posix.normalize(posix.join(posix.dirname(file.rel), spec)));
        refs.push({ target, local: true, typeOnly });
      } else {
        refs.push({ target: spec, local: false, typeOnly });
      }
    }
  }
  return refs;
}

/** Pure core: no I/O, no clock (architecture §2). */
export const PURE_MODULES = new Set([
  'ingest/parseNote',
  'ingest/parseAction',
  'ingest/dates',
  'ingest/owners',
  'ingest/dedupKey',
  'ingest/types',
  'followup/compose',
  'render',
]);

/** The only packages pure modules may import. */
const PURE_EXTERNALS = new Set([
  'unified',
  'remark-parse',
  'remark-gfm',
  'remark-frontmatter',
  'yaml',
  'mdast',
  'node:crypto',
]);

const FS_MODULES = new Set(['fs', 'node:fs', 'fs/promises', 'node:fs/promises']);
const SQLITE_MODULES = new Set(['sqlite', 'node:sqlite']);
const CHILD_PROCESS_MODULES = new Set(['child_process', 'node:child_process']);

const SQL_PATTERN =
  /\b(SELECT\s+[\w*(]|INSERT\s+(OR\s+\w+\s+)?INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+(TABLE|INDEX|UNIQUE|TRIGGER)|BEGIN(\s+IMMEDIATE|\s+TRANSACTION)?\s*;|COMMIT\s*;|ROLLBACK\b|PRAGMA\s+\w+)/;
const CLOCK_PATTERN = /\bDate\.now\s*\(|\bnew\s+Date\s*\(\s*\)|\bperformance\.now\s*\(/;
const ENV_PATTERN = /\bprocess\.env\b/;

const inDb = (id: string) => id.startsWith('db/');
const inCommands = (id: string) => id.startsWith('commands/');

/** Local modules (non-type imports) each edge may use. */
function allowedLocal(id: string, target: string): boolean {
  if (PURE_MODULES.has(id)) return PURE_MODULES.has(target);
  if (inDb(id)) return inDb(target) || target === 'errors';
  if (id === 'followup/gateway') return target === 'errors' || target === 'config'; // never db/, commands or console
  if (id === 'ingest/scan') return target === 'errors' || target === 'ingest/types';
  if (id === 'cli' || id === 'bin') {
    return (
      inCommands(target) ||
      ['render', 'errors', 'config', 'deps', 'warningFilter', 'cli'].includes(target)
    );
  }
  if (inCommands(id)) return target !== 'cli' && target !== 'bin';
  return true;
}

/** Returns one message per boundary violation; empty when the tree is clean. */
export function checkBoundaries(files: readonly SourceFile[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    const id = moduleId(file.rel);
    const report = (msg: string) => violations.push(`${file.rel}: ${msg}`);

    for (const ref of importsOf(file)) {
      if (ref.local) {
        if (!ref.typeOnly && !allowedLocal(id, ref.target)) report(`may not import ${ref.target}`);
        if (PURE_MODULES.has(id) && ref.typeOnly && !PURE_MODULES.has(ref.target)) {
          report(`pure module may not depend on ${ref.target}`);
        }
        continue;
      }
      const pkg = ref.target;
      if (SQLITE_MODULES.has(pkg) && !inDb(id)) report('node:sqlite is allowed only in db/');
      if (pkg.startsWith('@modelcontextprotocol/') && id !== 'followup/gateway') {
        report('the MCP SDK is allowed only in followup/gateway.ts');
      }
      if (FS_MODULES.has(pkg) && !(id === 'ingest/scan' || id === 'config' || inDb(id))) {
        report('file-system access is allowed only in ingest/scan, config and db/');
      }
      if (CHILD_PROCESS_MODULES.has(pkg)) report('child_process is not allowed in src/');
      if (pkg === 'commander' && id !== 'cli') report('commander is allowed only in cli.ts');
      if (PURE_MODULES.has(id) && !ref.typeOnly && !PURE_EXTERNALS.has(pkg)) {
        report(`pure module may not import ${pkg}`);
      }
    }

    if (!inDb(id) && SQL_PATTERN.test(file.text)) report('SQL is allowed only in db/');
    if (id !== 'deps' && CLOCK_PATTERN.test(file.text)) report('the clock may be read only in deps.ts');
    if (id !== 'deps' && ENV_PATTERN.test(file.text)) report('process.env may be read only in deps.ts');
  }
  return violations;
}

/** Literals that would indicate a send path (AC-SAFE-01). */
export const FORBIDDEN_SEND_PATTERNS: readonly RegExp[] = [
  /send_email/i,
  /sendMessage/i,
  /drafts\.send/i,
  /messages\.send/i,
  /nodemailer/i,
  /smtp/i,
  /mailto:/i,
];

export function checkNoSend(files: readonly SourceFile[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    for (const re of FORBIDDEN_SEND_PATTERNS) {
      if (re.test(file.text)) violations.push(`${file.rel}: contains ${re.source}`);
    }
    if (/\bcallTool\s*\(/.test(file.text) && file.rel !== 'followup/gateway.ts') {
      violations.push(`${file.rel}: callTool( outside followup/gateway.ts`);
    }
  }
  return violations;
}
