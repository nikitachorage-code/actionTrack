// Folder scanning and classification (P-1 … P-4; AC-ING-10 … 14, AC-ING-22 folder part).
import { chmodSync, cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UserError } from '../../src/errors.js';
import { classifyBytes, scanFolder } from '../../src/ingest/scan.js';
import type { FileCandidate } from '../../src/ingest/types.js';
import { NOTES_DIR, hashNotes } from '../helpers/fixtures.js';
import { listTree, makeTempDir } from '../helpers/tempDir.js';

function summary(files: readonly FileCandidate[]): string[] {
  return files.map((f) => `${f.name}:${f.status === 'ok' ? 'ok' : f.reason}`);
}

function expectFolderError(folder: string, message: string): void {
  try {
    scanFolder(folder);
    expect.unreachable();
  } catch (err) {
    expect(err).toBeInstanceOf(UserError);
    expect((err as UserError).code).toBe('E_FOLDER');
    expect((err as UserError).exit).toBe(1);
    expect((err as UserError).message).toBe(message);
    expect((err as UserError).hint).toBe('pass the path to a folder containing .md meeting notes');
  }
}

const bytesOf = (...bytes: number[]) => new Uint8Array(bytes);

describe('classifyBytes (P-4 order)', () => {
  it.each([
    ['0 bytes', bytesOf(), 'SKIP_EMPTY'],
    ['whitespace only', bytesOf(0x20, 0x0a, 0x09, 0x0d, 0x0a), 'SKIP_EMPTY'],
    ['BOM + whitespace', bytesOf(0xef, 0xbb, 0xbf, 0x0a), 'SKIP_EMPTY'],
    ['NUL byte', bytesOf(0x23, 0x00, 0x41), 'SKIP_BINARY'],
    ['NUL and invalid UTF-8 → binary first', bytesOf(0xc3, 0x28, 0x00), 'SKIP_BINARY'],
    ['invalid UTF-8 C3 28 (AC-ING-14)', bytesOf(0xc3, 0x28), 'SKIP_ENCODING'],
    ['truncated multi-byte', bytesOf(0x41, 0xe2, 0x82), 'SKIP_ENCODING'],
    ['plain text', bytesOf(0x23, 0x20, 0x41), null],
    ['UTF-8 em dash', bytesOf(0xe2, 0x80, 0x94), null],
  ])('%s → %s', (_label, bytes, reason) => {
    expect(classifyBytes(bytes)).toBe(reason);
  });
});

describe('scanFolder on the fixture notes (AC-ING-01 file totals)', () => {
  it('finds 36 entries: 33 ok, 2 skipped, 1 ignored', () => {
    const { folder, files } = scanFolder(NOTES_DIR);
    expect(folder).toBe(resolve(NOTES_DIR));
    expect(files).toHaveLength(36);
    expect(files.filter((f) => f.status === 'ok')).toHaveLength(33);
    expect(files.filter((f) => f.status !== 'ok').map((f) => `${f.name}:${f.status === 'ok' ? '' : f.reason}`)).toEqual([
      '2026-09-09-notes-final-v2.md:SKIP_EMPTY',
      '2026-09-19-offsite-draft.txt:IGNORED_NOT_MD',
      'scratch.md:SKIP_BINARY',
    ]);
  });

  it('lists files in code-point order of their names', () => {
    const names = scanFolder(NOTES_DIR).files.map((f) => f.name);
    expect(names).toEqual([...names].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(names.at(-1)).toBe('untitled.md');
  });

  it('never modifies the notes (BR-11, AC-ING-06)', () => {
    const before = hashNotes();
    scanFolder(NOTES_DIR);
    expect(hashNotes()).toEqual(before);
  });
});

describe('scanFolder on synthetic folders', () => {
  it('missing folder → E_FOLDER "folder not found" (AC-ING-10)', () => {
    const missing = join(makeTempDir(), 'does-not-exist');
    expectFolderError(missing, `folder not found: ${missing}`);
  });

  it('a file instead of a folder → E_FOLDER "not a directory" (AC-ING-11)', () => {
    const file = join(NOTES_DIR, '2026-09-02-standup.md');
    expectFolderError(file, `not a directory: ${file}`);
  });

  it('a folder with no .md files → nothing to ingest (AC-ING-12)', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, 'readme.txt'), 'hello');
    expect(summary(scanFolder(dir).files)).toEqual(['readme.txt:IGNORED_NOT_MD']);
    expect(scanFolder(makeTempDir()).files).toEqual([]);
  });

  it('reports a subdirectory as ignored and does not read it (AC-ING-13, P-2)', () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, 'old'));
    writeFileSync(join(dir, 'old', '2026-01-01-old.md'), '- [ ] Sam to fix it\n');
    mkdirSync(join(dir, 'archive.md'));
    writeFileSync(join(dir, 'a.md'), '- [ ] Sam to fix it\n');
    expect(summary(scanFolder(dir).files)).toEqual(['a.md:ok', 'archive.md:IGNORED_DIRECTORY', 'old:IGNORED_DIRECTORY']);
  });

  it('skips invalid UTF-8 and still returns the other files (AC-ING-14, BR-06)', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, 'bad.md'), Buffer.from([0xc3, 0x28]));
    writeFileSync(join(dir, 'good.md'), '- [ ] Sam to fix it\n');
    expect(summary(scanFolder(dir).files)).toEqual(['bad.md:SKIP_ENCODING', 'good.md:ok']);
  });

  it('skips hidden entries silently and matches .md case-insensitively (P-2, P-3)', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, '.hidden.md'), '- [ ] Sam to fix it\n');
    mkdirSync(join(dir, '.git'));
    writeFileSync(join(dir, 'UPPER.MD'), '- [ ] Sam to fix it\n');
    writeFileSync(join(dir, 'Mixed.Md'), '- [ ] Sam to fix it\n');
    writeFileSync(join(dir, 'notes.markdown'), '- [ ] Sam to fix it\n');
    writeFileSync(join(dir, 'blank.md'), '  \n\n');
    expect(summary(scanFolder(dir).files)).toEqual([
      'Mixed.Md:ok',
      'UPPER.MD:ok',
      'blank.md:SKIP_EMPTY',
      'notes.markdown:IGNORED_NOT_MD',
    ]);
  });

  it('returns the bytes of an ok file unchanged', () => {
    const dir = makeTempDir();
    const bytes = Buffer.from('﻿- [ ] Sam to fix it\r\n', 'utf8');
    writeFileSync(join(dir, 'a.md'), bytes);
    const [file] = scanFolder(dir).files;
    expect(file?.status === 'ok' && Buffer.from(file.bytes).equals(bytes)).toBe(true);
  });

  it('accepts a path with spaces and parentheses (AC-ING-22, NFR-10)', () => {
    const dir = join(makeTempDir(), 'notes (copy)');
    cpSync(NOTES_DIR, dir, { recursive: true });
    const { folder, files } = scanFolder(dir);
    expect(folder).toBe(resolve(dir));
    expect(files.filter((f) => f.status === 'ok')).toHaveLength(33);
  });

  it('writes nothing into the scanned folder', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, 'a.md'), '- [ ] Sam to fix it\n');
    scanFolder(dir);
    expect(listTree(dir)).toEqual(['a.md']);
  });

  // POSIX permissions cannot make a file unreadable on Windows, nor for root.
  const canRevokeRead = process.platform !== 'win32' && process.getuid?.() !== 0;
  it.runIf(canRevokeRead)('an unreadable .md file → SKIP_UNREADABLE with its error code', () => {
    const dir = makeTempDir();
    const file = join(dir, 'locked.md');
    writeFileSync(file, '- [ ] Sam to fix it\n');
    chmodSync(file, 0o000);
    try {
      expect(scanFolder(dir).files).toEqual([
        { status: 'skipped', name: 'locked.md', path: file, reason: 'SKIP_UNREADABLE', errorCode: 'EACCES' },
      ]);
    } finally {
      chmodSync(file, 0o600);
    }
  });
});
