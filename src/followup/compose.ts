// Follow-up email composition (gmail-integration §6). Pure: the person, their
// items and today's date in; recipient, subject, plain-text body and snapshot
// hash out. No discussion text from the notes is ever included (NFR-08).
import { createHash } from 'node:crypto';
import { compareByDue, isOverdue } from '../ingest/dates.js';
import type { StoredItem } from '../ingest/types.js';
import { ownerToken } from '../render.js';

/** A present occurrence of an item, as a `From:` line needs it. */
export interface ItemSource {
  readonly title: string;
  readonly meetingDate: string | null;
  readonly fileName: string;
  readonly line: number;
}

export interface FollowupItem {
  readonly item: StoredItem;
  /** Present occurrences, oldest first. */
  readonly sources: readonly ItemSource[];
}

export interface ComposedDraft {
  readonly to: string;
  readonly subject: string;
  readonly body: string;
  /** SHA-256 of the date-independent content (gmail-integration §6). */
  readonly snapshotHash: string;
  /** In body order. */
  readonly itemIds: readonly number[];
}

function dueLine(item: StoredItem, today: string): string {
  if (item.dueStatus === 'unknown') return `unknown ("${item.dueRaw ?? ''}")`;
  if (item.dueStatus !== 'resolved' || item.dueDate === null) return 'not set';
  if (isOverdue(item, today)) return `${item.dueDate} (overdue)`;
  return item.dueDate === today ? `${item.dueDate} (due today)` : item.dueDate;
}

/** Other owners of a co-owned item, as they appear in `list` (BR-14). */
function sharedWith(item: StoredItem, fullName: string): string[] {
  return item.owners.filter((o) => !(o.resolution === 'resolved' && o.fullName === fullName)).map(ownerToken);
}

/**
 * Composes one draft to `recipient` for `person`'s items (already selected per
 * F-2), sorted like `list`. The hash covers everything in the body except the
 * date-dependent parts ("as of", overdue / due today), so re-running on a later
 * day with the same items is not a change (FR-FUP-07).
 */
export function composeFollowup(
  person: { readonly fullName: string; readonly firstName: string },
  recipient: string,
  items: readonly FollowupItem[],
  today: string,
): ComposedDraft {
  const sorted = items.toSorted((a, b) => compareByDue(a.item, b.item));
  const subject = `Follow-up: your open action items (${sorted.length})`;

  const lines = [
    `Hi ${person.firstName},`,
    '',
    `Following up on action items from recent meetings that are still open for you (as of ${today}):`,
    '',
  ];
  sorted.forEach(({ item, sources }, n) => {
    lines.push(`${n + 1}. #${item.id} ${item.task}`, `   Due: ${dueLine(item, today)}`);
    const shared = sharedWith(item, person.fullName);
    if (shared.length > 0) lines.push(`   Shared with: ${shared.join(', ')}`);
    sources.forEach((s, i) => {
      lines.push(`${i === 0 ? '   From: ' : '         '}${s.title}, ${s.meetingDate ?? 'date unknown'} (${s.fileName}:${s.line})`);
    });
    lines.push('');
  });
  lines.push('Could you reply with a quick status for each, or let me know if any are already done?', '', 'Thanks');

  const snapshot = {
    recipient,
    subject,
    items: sorted
      .toSorted((a, b) => a.item.id - b.item.id)
      .map(({ item, sources }) => ({
        id: item.id,
        task: item.task,
        dueStatus: item.dueStatus,
        dueDate: item.dueDate,
        dueRaw: item.dueRaw,
        sharedWith: sharedWith(item, person.fullName),
        sources: sources.map((s) => `${s.fileName}:${s.line}`),
      })),
  };

  return {
    to: recipient,
    subject,
    body: `${lines.join('\n')}\n`,
    snapshotHash: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
    itemIds: sorted.map(({ item }) => item.id),
  };
}
