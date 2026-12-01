// `list [--all] [--owner <name>]` (functional-spec §2). Read-only (L-9).
import { loadPeople, resolveHome } from '../config.js';
import { countItems, personNames, queryItems } from '../db/repo.js';
import { openStore } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { UserError } from '../errors.js';
import { isOverdue } from '../ingest/dates.js';
import { buildRoster, lookupName } from '../ingest/owners.js';
import type { StoredItem } from '../ingest/types.js';
import type { ListView } from '../render.js';

export interface ListInput {
  readonly all: boolean;
  readonly owner: string | undefined;
}

function dueRank(i: StoredItem): number {
  return i.dueStatus === 'resolved' ? 0 : i.dueStatus === 'unknown' ? 1 : 2;
}

/** L-3: resolved due dates ascending, then unknown, then none; ties by ID. */
export function byDue(a: StoredItem, b: StoredItem): number {
  const ra = dueRank(a);
  const rb = dueRank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0 && a.dueDate !== b.dueDate) return (a.dueDate ?? '') < (b.dueDate ?? '') ? -1 : 1;
  return a.id - b.id;
}

/**
 * F-1 without meeting context: full name or alias → `First L.` → a first name
 * unique in the roster (stored people ∪ people.json). Shared by `list --owner`
 * and `followup`.
 */
export function resolvePerson(storedNames: readonly string[], name: string, home: string, usageHint: (example: string) => string): string {
  const config = loadPeople(home);
  const people = config?.people ?? [];
  const roster = buildRoster(
    [...storedNames, ...people.map((p) => p.name)],
    people.flatMap((p) => p.aliases.map((a) => [a, p.name] as const)),
  );
  const { resolution } = lookupName(name, roster, null);
  if (resolution.resolution === 'resolved') return resolution.person.fullName;
  if (resolution.resolution === 'ambiguous') {
    throw new UserError(
      'E_OWNER_AMBIGUOUS',
      `"${name}" matches more than one person: ${resolution.candidates.join(', ')}`,
      usageHint(resolution.candidates[0] ?? ''),
    );
  }
  throw new UserError('E_OWNER_UNKNOWN', `no person named "${name}" (known people: run "actiontrack list")`);
}

export async function listCommand(input: ListInput, deps: Deps): Promise<ListView> {
  const home = resolveHome(deps.env);
  const db = openStore(home, 'read');
  if (db === null) return { kind: 'empty' }; // L-8: no store yet, and none is created
  try {
    if (countItems(db) === 0) return { kind: 'empty' };
    const ownerFullName =
      input.owner === undefined
        ? null
        : resolvePerson(personNames(db), input.owner, home, (example) => `use the full name, e.g. --owner "${example}"`);
    const today = deps.today();
    const rows = queryItems(db, { includeDone: input.all, ownerFullName })
      .toSorted(byDue)
      .map((item) => ({ ...item, overdue: isOverdue(item, today) }));
    if (rows.length === 0) return { kind: 'no-match' };

    const open = rows.filter((r) => r.status === 'open');
    return {
      kind: 'rows',
      rows,
      footer: {
        open: open.length,
        overdue: open.filter((r) => r.overdue).length,
        notSet: open.filter((r) => r.dueStatus === 'none').length,
        unknown: open.filter((r) => r.dueStatus === 'unknown').length,
        done: input.all ? rows.length - open.length : null,
      },
    };
  } finally {
    db.close();
  }
}
