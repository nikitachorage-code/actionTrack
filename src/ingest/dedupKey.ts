// De-duplication key (data-model §6, BR-05): exact match on normalised owner
// part + task part. No fuzzy matching (decision Q8). Pure.
import type { OwnerStatus, ResolvedToken } from './types.js';

const ARTICLES = new Set(['a', 'an', 'the']);

/**
 * Task part: the task (due phrase already removed) → NFKC → lowercase →
 * apostrophes deleted → every character outside [a-z0-9%] becomes a space →
 * the tokens a/an/the removed → whitespace collapsed.
 */
export function normalizeTask(task: string): string {
  return task
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’‘ʼ]/g, '')
    .replace(/[^a-z0-9%]/g, ' ')
    .split(/\s+/)
    .filter((t) => t !== '' && !ARTICLES.has(t))
    .join(' ');
}

function ownerPart(owners: readonly ResolvedToken[], ownerStatus: OwnerStatus, unassignedLabel: string | null): string {
  if (ownerStatus === 'unassigned') return `u:${(unassignedLabel ?? '').toLowerCase()}`;
  return owners
    .map((o) =>
      o.resolution === 'resolved' ? `p:${o.person.fullName.toLowerCase()}` : `r:${o.raw.toLowerCase().replace(/[@.]/g, '')}`,
    )
    .toSorted()
    .join('|');
}

/** `owner_part + "::" + task_part`. Collaborators are not part of the key. */
export function dedupKey(
  owners: readonly ResolvedToken[],
  ownerStatus: OwnerStatus,
  unassignedLabel: string | null,
  task: string,
): string {
  return `${ownerPart(owners, ownerStatus, unassignedLabel)}::${normalizeTask(task)}`;
}
