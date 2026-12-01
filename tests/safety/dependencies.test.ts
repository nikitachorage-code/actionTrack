// AC-SAFE-09 (S-6) and architecture §3: only the approved packages are dependencies,
// and nothing able to send mail is installed, directly or transitively.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../helpers/sourceTree.js';

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  engines?: Record<string, string>;
  bin?: Record<string, string>;
  type?: string;
}

const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as PackageJson;
const lock = JSON.parse(readFileSync(join(REPO_ROOT, 'package-lock.json'), 'utf8')) as {
  packages: Record<string, unknown>;
};

const APPROVED_RUNTIME = [
  '@modelcontextprotocol/sdk',
  'commander',
  'remark-frontmatter',
  'remark-gfm',
  'remark-parse',
  'unified',
  'yaml',
  'zod',
];
const APPROVED_DEV = ['@types/node', 'oxlint', 'typescript', 'vitest'];

/** Package names that send mail or talk to Gmail directly. */
const MAIL_PACKAGE = /(^|\/)(nodemailer|googleapis|@googleapis\/gmail|gmail[\w-]*|[\w-]*smtp[\w-]*|emailjs|@sendgrid\/[\w-]+|mailgun[\w.-]*|postmark|@aws-sdk\/client-ses[\w-]*|sendmail)$/i;

describe('dependencies (AC-SAFE-09, architecture §3)', () => {
  it('runtime dependencies are exactly the approved set', () => {
    expect(Object.keys(pkg.dependencies ?? {}).toSorted()).toEqual(APPROVED_RUNTIME);
  });

  it('dev dependencies are exactly the approved set', () => {
    expect(Object.keys(pkg.devDependencies ?? {}).toSorted()).toEqual(APPROVED_DEV);
  });

  it('every dependency is pinned to an exact version', () => {
    const all = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const [name, version] of Object.entries(all)) {
      expect(version, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it('no installed package (direct or transitive) is a mail-sending library', () => {
    const names = Object.keys(lock.packages)
      .filter((p) => p.startsWith('node_modules/'))
      .map((p) => p.slice(p.lastIndexOf('node_modules/') + 'node_modules/'.length));
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => MAIL_PACKAGE.test(n))).toEqual([]);
  });

  it('is an ESM package for Node >= 24 with the actiontrack bin (C-01)', () => {
    expect(pkg.type).toBe('module');
    expect(pkg.engines?.['node']).toBe('>=24');
    expect(pkg.bin).toEqual({ actiontrack: 'dist/bin.js' });
  });
});
