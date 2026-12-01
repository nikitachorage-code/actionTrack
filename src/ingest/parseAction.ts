// Action-text parsing (T-1 … T-7): split an occurrence into owner tokens, task
// text and due phrase. Pure. Owner names are not resolved here (owners.ts) and
// due phrases are not resolved here (dates.ts resolveDue).
import { isExplicitDate, parseDueExpr } from './dates.js';
import type { DuePhrase, OwnerToken, ParsedAction, RawOccurrence } from './types.js';

/** T-4 group and placeholder words (case-insensitive). */
const GROUP_WORDS = new Set([
  'everyone', 'everybody', 'all', 'team', 'the team', 'someone', 'somebody',
  'anyone', 'tbd', 'tba', 'n/a', 'unassigned', '?',
]);

/**
 * A name-shaped token (T-3): a capitalised word, optionally followed by a
 * capitalised surname and/or an initial: `Priya`, `Priya N.`, `Priya Nair`.
 */
const NAME_SHAPED = /^\p{Lu}[\p{L}'’-]*(?:\s+\p{Lu}[\p{L}'’-]*)?(?:\s+\p{Lu}\.)?$/u;

/** Joiners between owner tokens: `&`, `and`, `,`, `/`. */
const JOINER = /\s*[&,/]\s*|\s+and\s+/i;

const SEPARATORS_AT_END = /[\s—–\-,:;]+$/u;

export interface ActionContext {
  /** Configured aliases from people.json, lowercased (T-3 alias tokens). */
  readonly aliases: ReadonlySet<string>;
}

export type ActionParse =
  | { readonly ok: true; readonly action: ParsedAction }
  | { readonly ok: false; readonly warning: { readonly code: 'W_EMPTY_TASK' } };

function isGroupWord(text: string): boolean {
  return GROUP_WORDS.has(text.trim().toLowerCase());
}

function isNameToken(text: string, ctx: ActionContext): boolean {
  return isGroupWord(text) || ctx.aliases.has(text.toLowerCase()) || NAME_SHAPED.test(text);
}

/** Splits a list of name tokens; null if any part is not a name token. */
function nameTokens(text: string, ctx: ActionContext): string[] | null {
  const whole = text.trim();
  if (whole === '') return null;
  // A group word or alias may itself contain a joiner character (`n/a`).
  if (isGroupWord(whole) || ctx.aliases.has(whole.toLowerCase())) return [whole];
  const parts = whole.split(JOINER).map((p) => p.trim());
  return parts.every((p) => p !== '' && isNameToken(p, ctx)) ? parts : null;
}

interface OwnerParts {
  readonly owners: readonly string[];
  readonly collaborators: readonly string[];
}

/** T-3 owner grammar: name tokens, optionally followed by `(with <name tokens>)`. */
function ownerGrammar(expr: string, ctx: ActionContext): OwnerParts | null {
  const withPart = /^(.*?)\s*\(\s*with\s+([^()]+)\)\s*$/i.exec(expr);
  const mainText = withPart ? (withPart[1] ?? '') : expr;
  const owners = nameTokens(mainText, ctx);
  if (owners === null) return null;
  if (!withPart) return { owners, collaborators: [] };
  const collaborators = nameTokens(withPart[2] ?? '', ctx);
  return collaborators === null ? null : { owners, collaborators };
}

const toToken = (raw: string): OwnerToken => ({ raw, name: raw.startsWith('@') ? raw.slice(1) : raw });

function ownerFields(
  ownerExpr: string | null,
  parts: OwnerParts,
): Pick<ParsedAction, 'ownerExpr' | 'owners' | 'collaborators' | 'groupLabel'> {
  const persons = parts.owners.filter((t) => !isGroupWord(t));
  const group = parts.owners.find((t) => isGroupWord(t)) ?? null;
  return {
    ownerExpr,
    owners: persons.map(toToken),
    collaborators: parts.collaborators.filter((t) => !isGroupWord(t)).map(toToken),
    // O-1: the label is kept only when no person owns the item.
    groupLabel: persons.length === 0 ? group : null,
  };
}

/** Positions of a whole-word keyword: preceded by start or whitespace, followed by whitespace. */
function keywordPositions(text: string, keyword: string): number[] {
  const re = new RegExp(`(?:^|(?<=\\s))${keyword}(?=\\s)`, 'gi');
  return [...text.matchAll(re)].map((m) => m.index);
}

function trimTask(text: string): string {
  return text.replace(SEPARATORS_AT_END, '').trim();
}

interface DueSplit {
  readonly task: string;
  readonly due: DuePhrase | null;
}

/**
 * T-6: finds the due phrase at the end of the task text. Steps (a) … (f) are
 * tried in order and the first match wins. Trailing `.` and `;` are ignored
 * when looking for the end of the text.
 */
export function splitDue(text: string): DueSplit {
  const body = text.replace(/[\s.;]+$/, '');
  const phraseAt = (start: number): string => body.slice(start).trim();
  const afterKeyword = (start: number, keyword: string): string => body.slice(start + keyword.length).trim();
  const result = (start: number, expr: DuePhrase['expr']): DueSplit => ({
    task: trimTask(body.slice(0, start)),
    due: { raw: phraseAt(start), expr },
  });

  const byOrDue = [
    ...keywordPositions(body, 'by').map((i) => ({ i, kw: 'by' })),
    ...keywordPositions(body, 'due').map((i) => ({ i, kw: 'due' })),
  ].toSorted((a, b) => b.i - a.i);

  // (a) `by X` / `due X`: the rightmost X that parses fully with grammar D.
  for (const { i, kw } of byOrDue) {
    const expr = parseDueExpr(afterKeyword(i, kw));
    if (expr) return result(i, expr);
  }
  // (b) `on X` where X is an explicit date.
  for (const i of keywordPositions(body, 'on').toReversed()) {
    const expr = parseDueExpr(afterKeyword(i, 'on'));
    if (isExplicitDate(expr)) return result(i, expr);
  }
  // (c) a trailing bare today / tomorrow / EOD / EOD today / EOD tomorrow / end of day.
  const bare = /(?:^|\s)(eod today|eod tomorrow|end of day|today|tomorrow|eod)$/i.exec(body);
  if (bare) {
    const start = body.length - (bare[1] ?? '').length;
    return result(start, parseDueExpr(bare[1] ?? ''));
  }
  // (d) a trailing `before <anything>` → unknown.
  const before = keywordPositions(body, 'before').at(-1);
  if (before !== undefined) return result(before, null);
  // (e) a trailing `by X` / `due X` where X does not parse → unknown.
  const lastByOrDue = byOrDue[0];
  if (lastByOrDue !== undefined) return result(lastByOrDue.i, null);
  // (f) no due phrase.
  return { task: text.trim(), due: null };
}

function finish(
  owner: Pick<ParsedAction, 'ownerExpr' | 'owners' | 'collaborators' | 'groupLabel'>,
  split: DueSplit,
): ActionParse {
  // T-7: an action with no task text is not extracted.
  if (split.task === '') return { ok: false, warning: { code: 'W_EMPTY_TASK' } };
  return { ok: true, action: { ...owner, task: split.task, due: split.due } };
}

/** T-1 … T-7 for a checkbox item or an `ACTION:` line. */
export function parseActionText(text: string, ctx: ActionContext): ActionParse {
  const t = text.replace(/^\s*ACTION:\s*/i, '').trim(); // T-1

  // T-2: `@handle` (optionally followed by `:`) at the start.
  const handle = /^(@[\p{L}\p{N}_][\p{L}\p{N}_.-]*?):?(?:\s+|$)(.*)$/su.exec(t);
  if (handle) {
    const raw = handle[1] ?? '';
    return finish(ownerFields(raw.slice(1), { owners: [raw], collaborators: [] }), splitDue(handle[2] ?? ''));
  }

  // T-3: the text before the first ` to `, if it matches the owner grammar.
  const to = t.indexOf(' to ');
  if (to > 0) {
    const expr = t.slice(0, to).trim();
    const parts = ownerGrammar(expr, ctx);
    if (parts) return finish(ownerFields(expr, parts), splitDue(t.slice(to + ' to '.length)));
  }

  // T-5: no owner expression; the whole text is the task.
  return finish({ ownerExpr: null, owners: [], collaborators: [], groupLabel: null }, splitDue(t));
}

/** X-4 table row: owner from the owner cell, task from the action cell, due from the due cell (grammar D, no keyword). */
export function parseTableRow(
  cells: { readonly owner: string; readonly action: string; readonly due: string | null },
  ctx: ActionContext,
): ActionParse {
  const ownerCell = cells.owner.trim();
  let owner: Pick<ParsedAction, 'ownerExpr' | 'owners' | 'collaborators' | 'groupLabel'>;
  if (ownerCell === '') {
    owner = { ownerExpr: null, owners: [], collaborators: [], groupLabel: null };
  } else {
    // A cell that is not a list of names is kept as one unknown token rather than dropped.
    owner = ownerFields(ownerCell, ownerGrammar(ownerCell, ctx) ?? { owners: [ownerCell], collaborators: [] });
  }
  const dueCell = (cells.due ?? '').trim();
  const due: DuePhrase | null = dueCell === '' ? null : { raw: dueCell, expr: parseDueExpr(dueCell) };
  return finish(owner, { task: trimTask(cells.action), due });
}

/** Parses any raw occurrence (X-1 … X-4) into owner / task / due. */
export function parseOccurrence(occurrence: RawOccurrence, ctx: ActionContext): ActionParse {
  return occurrence.kind === 'table' ? parseTableRow(occurrence.cells, ctx) : parseActionText(occurrence.text, ctx);
}
