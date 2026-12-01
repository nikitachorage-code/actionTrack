// Folder scanning and file classification (P-1 … P-4). The only file-system
// code in the ingest pipeline. Never writes to the folder (BR-11).
import { readdirSync, readFileSync, statSync, type Stats } from 'node:fs';
import { resolve } from 'node:path';
import { UserError } from '../errors.js';
import type { FileCandidate, ScanResult, SkipReason } from './types.js';

const FOLDER_HINT = 'pass the path to a folder containing .md meeting notes';

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;
/** Bytes counted as whitespace when deciding whether a file is empty. */
const WHITESPACE_BYTES = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20]);

function errorCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
    ? err.code
    : undefined;
}

/**
 * P-4 content checks, in spec order: empty (0 bytes, or only whitespace after an
 * optional BOM) → binary (contains a NUL byte) → not valid UTF-8. Returns null
 * when the file can be parsed.
 */
export function classifyBytes(bytes: Uint8Array): SkipReason | null {
  const start = UTF8_BOM.every((b, i) => bytes[i] === b) ? UTF8_BOM.length : 0;
  let blank = true;
  for (let i = start; i < bytes.length; i++) {
    if (!WHITESPACE_BYTES.has(bytes[i] ?? 0)) {
      blank = false;
      break;
    }
  }
  if (blank) return 'SKIP_EMPTY';
  if (bytes.includes(0)) return 'SKIP_BINARY';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return 'SKIP_ENCODING';
  }
  return null;
}

function statFolder(folder: string): Stats {
  try {
    return statSync(folder);
  } catch (err) {
    if (errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR') {
      throw new UserError('E_FOLDER', `folder not found: ${folder}`, FOLDER_HINT, err);
    }
    throw new UserError('E_FOLDER', `folder not readable: ${folder}`, FOLDER_HINT, err);
  }
}

function classifyEntry(folder: string, name: string): FileCandidate {
  const path = resolve(folder, name);
  const isMd = /\.md$/i.test(name);
  let stats: Stats;
  try {
    stats = statSync(path);
  } catch (err) {
    // A dangling link or an entry that vanished: unreadable if it claims to be a note.
    return isMd
      ? { status: 'skipped', name, path, reason: 'SKIP_UNREADABLE', ...codeOf(err) }
      : { status: 'ignored', name, path, reason: 'IGNORED_NOT_MD' };
  }
  if (stats.isDirectory()) return { status: 'ignored', name, path, reason: 'IGNORED_DIRECTORY' };
  if (!isMd) return { status: 'ignored', name, path, reason: 'IGNORED_NOT_MD' };

  let bytes: Uint8Array;
  try {
    bytes = readFileSync(path);
  } catch (err) {
    return { status: 'skipped', name, path, reason: 'SKIP_UNREADABLE', ...codeOf(err) };
  }
  const reason = classifyBytes(bytes);
  return reason === null ? { status: 'ok', name, path, bytes } : { status: 'skipped', name, path, reason };
}

function codeOf(err: unknown): { errorCode?: string } {
  const code = errorCode(err);
  return code === undefined ? {} : { errorCode: code };
}

/**
 * P-1 … P-4: lists the direct children of `folder` (non-recursive), skipping
 * hidden entries silently, and classifies each one. Throws E_FOLDER when the
 * folder is missing, not a directory or not readable.
 */
export function scanFolder(folder: string): ScanResult {
  const absolute = resolve(folder);
  if (!statFolder(folder).isDirectory()) {
    throw new UserError('E_FOLDER', `not a directory: ${folder}`, FOLDER_HINT);
  }
  let names: string[];
  try {
    names = readdirSync(absolute);
  } catch (err) {
    throw new UserError('E_FOLDER', `folder not readable: ${folder}`, FOLDER_HINT, err);
  }
  const files = names
    .filter((name) => !name.startsWith('.'))
    .toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((name) => classifyEntry(absolute, name));
  return { folder: absolute, files };
}
