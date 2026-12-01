// The golden fixture notes (read only; never written to).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './sourceTree.js';

export const NOTES_DIR = join(REPO_ROOT, 'notes');

export function readNote(name: string): Uint8Array {
  return readFileSync(join(NOTES_DIR, name));
}

/** SHA-256 of every file in notes/, keyed by name (AC-ING-06, BR-11). */
export function hashNotes(dir = NOTES_DIR): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const name of readdirSync(dir).toSorted()) {
    hashes[name] = createHash('sha256').update(readFileSync(join(dir, name))).digest('hex');
  }
  return hashes;
}

/** Original lines of a file after BOM removal, split on CRLF, CR or LF (X-6). */
export function sourceLines(bytes: Uint8Array): string[] {
  const text = new TextDecoder('utf-8').decode(bytes);
  return (text.startsWith('﻿') ? text.slice(1) : text).split(/\r\n|\r|\n/);
}

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}
