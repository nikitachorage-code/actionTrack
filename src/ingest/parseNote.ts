// Note parsing (P-6 … P-11, X-1 … X-7): bytes → meeting metadata + raw action
// occurrences + meeting-level warnings. Pure: no I/O, no clock. Malformed
// content never throws; it yields warnings or no occurrences (BR-06).
import type { ListItem, Nodes, Paragraph, Root, Table } from 'mdast';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { parse as parseYaml } from 'yaml';
import { filenameDate, parseMeetingDate } from './dates.js';
import type { MeetingWarning, NoteMeta, ParsedNote, RawOccurrence } from './types.js';

const processor = unified().use(remarkParse).use(remarkFrontmatter, ['yaml']).use(remarkGfm);

const OWNER_HEADERS = new Set(['owner', 'who', 'assignee']);
const ACTION_HEADERS = new Set(['action', 'task', 'item']);
const DUE_HEADERS = new Set(['due', 'due date', 'deadline', 'when']);

/** Collapses whitespace runs to one space and trims. */
function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** X-2: plain text with inline formatting stripped, links as their text, code spans as their content. */
function plainText(node: Nodes): string {
  switch (node.type) {
    case 'text':
    case 'inlineCode':
      return node.value;
    case 'break':
      return ' ';
    case 'html':
      return '';
    case 'image':
    case 'imageReference':
      return node.alt ?? '';
    default:
      return 'children' in node ? (node.children as Nodes[]).map(plainText).join('') : '';
  }
}

function startLine(node: Nodes): number | null {
  return node.position?.start.line ?? null;
}

// ---------------------------------------------------------------------------
// Metadata (P-6 … P-11)

interface HeaderFields {
  title?: string;
  date?: string;
  attendees?: readonly string[];
}

function splitAttendees(value: string): string[] {
  return value.split(/[,;]/).map((s) => s.trim()).filter((s) => s !== '');
}

function nonEmpty(value: string): string | undefined {
  const t = value.trim();
  return t === '' ? undefined : t;
}

/** A YAML scalar as trimmed text; anything else (lists, maps, null) counts as absent. */
function scalar(value: unknown): string | undefined {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? nonEmpty(String(value))
    : undefined;
}

/** P-6: front matter keys `title`, `date`, `attendees` (case-insensitive). Null when the YAML is invalid. */
function frontMatterFields(yamlText: string): HeaderFields | null {
  let data: unknown;
  try {
    data = parseYaml(yamlText, { schema: 'core' });
  } catch {
    return null;
  }
  if (data === null || data === undefined) return {};
  if (typeof data !== 'object' || Array.isArray(data)) return null;

  const byKey = new Map<string, unknown>();
  for (const [key, value] of Object.entries(data)) {
    const k = key.toLowerCase();
    if (!byKey.has(k)) byKey.set(k, value);
  }
  const fields: HeaderFields = {};
  const title = scalar(byKey.get('title'));
  if (title !== undefined) fields.title = title;
  const date = scalar(byKey.get('date'));
  if (date !== undefined) fields.date = date;
  if (byKey.has('attendees')) {
    const a = byKey.get('attendees');
    if (Array.isArray(a)) fields.attendees = a.map((x) => scalar(x)).filter((x): x is string => x !== undefined);
    else if (typeof a === 'string') fields.attendees = splitAttendees(a);
    else if (a === null) fields.attendees = [];
  }
  return fields;
}

/** P-7: the first `#` heading and `Date:` / `Attendees:` lines before the first `##` heading. */
function bodyFields(tree: Root, text: string): HeaderFields {
  const fields: HeaderFields = {};
  for (const child of tree.children) {
    if (child.type === 'heading' && child.depth === 2) break;
    if (child.type === 'heading' && child.depth === 1 && fields.title === undefined) {
      const heading = clean(plainText(child));
      const m = /^Meeting:\s*(.*)$/.exec(heading);
      const title = nonEmpty(m ? (m[1] ?? '') : heading);
      if (title !== undefined) fields.title = title;
    }
    if (child.type === 'paragraph' && child.position?.start.offset !== undefined && child.position.end.offset !== undefined) {
      for (const line of text.slice(child.position.start.offset, child.position.end.offset).split('\n')) {
        const date = /^\s*date:(.*)$/i.exec(line);
        if (date && fields.date === undefined) fields.date = (date[1] ?? '').trim();
        const attendees = /^\s*attendees:(.*)$/i.exec(line);
        if (attendees && fields.attendees === undefined) fields.attendees = splitAttendees(attendees[1] ?? '');
      }
    }
  }
  return fields;
}

// ---------------------------------------------------------------------------
// Occurrences (X-1 … X-7)

type Found =
  | { kind: 'checkbox'; line: number; checked: boolean; text: string }
  | { kind: 'action_line'; line: number; text: string }
  | { kind: 'table'; line: number; cells: { owner: string; action: string; due: string | null } };

class OccurrenceFinder {
  readonly found: Found[] = [];

  constructor(private readonly text: string) {}

  walk(node: Nodes): void {
    switch (node.type) {
      case 'blockquote': // X-5: nothing inside a quote, code block or HTML is an occurrence
      case 'code':
      case 'html':
      case 'yaml':
        return;
      case 'list':
        for (const item of node.children) this.listItem(item, node.ordered === true);
        return;
      case 'paragraph':
        this.actionLines(node);
        return;
      case 'table':
        this.tableRows(node);
        return;
      default:
        if ('children' in node) for (const child of node.children as Nodes[]) this.walk(child);
    }
  }

  /** X-1/X-2: a GFM task item in a bullet list (`-`, `*`, `+`) at any depth. */
  private listItem(item: ListItem, ordered: boolean): void {
    const line = startLine(item);
    let children = item.children;
    if (typeof item.checked === 'boolean' && !ordered && line !== null) {
      const [first, ...rest] = children;
      const text = first?.type === 'paragraph' ? clean(plainText(first)) : '';
      this.found.push({ kind: 'checkbox', line, checked: item.checked, text });
      // The first paragraph is the item text; nested lists are independent occurrences.
      if (first?.type === 'paragraph') children = rest;
    }
    for (const child of children) this.walk(child);
  }

  /** X-3: every line of a paragraph that starts with `ACTION:` (case-insensitive). */
  private actionLines(paragraph: Paragraph): void {
    const pos = paragraph.position;
    if (pos?.start.offset === undefined || pos.end.offset === undefined) return;
    const lines = this.text.slice(pos.start.offset, pos.end.offset).split('\n');
    lines.forEach((segment, i) => {
      if (/^ACTION:/i.test(segment.trimStart())) {
        this.found.push({ kind: 'action_line', line: pos.start.line + i, text: clean(segment) });
      }
    });
  }

  /** X-4: rows of a table whose header has an owner and an action column. */
  private tableRows(table: Table): void {
    const [header, ...rows] = table.children;
    if (!header) return;
    const names = header.children.map((cell) => clean(plainText(cell)).toLowerCase());
    const owner = names.findIndex((n) => OWNER_HEADERS.has(n));
    const action = names.findIndex((n) => ACTION_HEADERS.has(n));
    const due = names.findIndex((n) => DUE_HEADERS.has(n));
    if (owner < 0 || action < 0) return;
    for (const row of rows) {
      const line = startLine(row);
      if (line === null) continue;
      const cell = (i: number) => {
        const c = row.children[i];
        return c ? clean(plainText(c)) : '';
      };
      this.found.push({
        kind: 'table',
        line,
        cells: { owner: cell(owner), action: cell(action), due: due < 0 ? null : cell(due) },
      });
    }
  }
}

/** X-6/X-7: attach the verbatim source line and the ordinal among identical lines. */
function toOccurrences(found: readonly Found[], lines: readonly string[]): RawOccurrence[] {
  const seen = new Map<string, number>();
  return found
    .toSorted((a, b) => a.line - b.line)
    .map((f): RawOccurrence => {
      const rawText = lines[f.line - 1] ?? '';
      const ordinal = (seen.get(rawText) ?? 0) + 1;
      seen.set(rawText, ordinal);
      const base = { line: f.line, rawText, ordinal };
      switch (f.kind) {
        case 'checkbox':
          return { ...base, kind: 'checkbox', checked: f.checked, text: f.text };
        case 'action_line':
          return { ...base, kind: 'action_line', checked: false, text: f.text };
        case 'table':
          return { ...base, kind: 'table', checked: false, cells: f.cells };
      }
    });
}

// ---------------------------------------------------------------------------

/**
 * Parses one note. `bytes` must already have passed scan classification (P-4).
 * A leading BOM is removed and CRLF/CR become LF; line numbers stay those of the
 * original file.
 */
export function parseNote(fileName: string, bytes: Uint8Array): ParsedNote {
  const decoded = new TextDecoder('utf-8').decode(bytes);
  const text = (decoded.startsWith('﻿') ? decoded.slice(1) : decoded).replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const tree = processor.parse(text) as Root;
  const warnings: MeetingWarning[] = [];

  const first = tree.children[0];
  let front: HeaderFields = {};
  if (first?.type === 'yaml') {
    const parsed = frontMatterFields(first.value);
    if (parsed === null) warnings.push({ code: 'W_FRONTMATTER' });
    else front = parsed;
  }
  const body = bodyFields(tree, text);

  const title = front.title ?? body.title ?? fileName.replace(/\.md$/i, '');
  const dateRaw = nonEmpty(front.date ?? body.date ?? '') ?? null;
  const attendees = front.attendees ?? body.attendees;
  const fileDate = filenameDate(fileName);

  const date = parseMeetingDate(dateRaw);
  let meetingDate: string | null = null;
  if (date.status === 'missing') {
    warnings.push({ code: 'W_DATE_MISSING' });
  } else if (date.status === 'unparseable') {
    warnings.push({ code: 'W_DATE_UNPARSEABLE', raw: dateRaw ?? '' });
  } else {
    meetingDate = date.date;
    if (date.weekdayMismatch) warnings.push({ code: 'W_DATE_WEEKDAY', raw: dateRaw ?? '', date: date.date });
    if (fileDate !== null && fileDate !== date.date) {
      warnings.push({ code: 'W_DATE_FILENAME_MISMATCH', date: date.date, filenameDate: fileDate });
    }
  }
  if (attendees === undefined) warnings.push({ code: 'W_ATTENDEES_MISSING' });

  const meta: NoteMeta = {
    title,
    meetingDate,
    dateRaw,
    dateStatus: date.status,
    filenameDate: fileDate,
    attendees: attendees ?? [],
    hasAttendeeList: attendees !== undefined,
  };

  const finder = new OccurrenceFinder(text);
  finder.walk(tree);
  return { meta, occurrences: toOccurrences(finder.found, lines), warnings };
}
