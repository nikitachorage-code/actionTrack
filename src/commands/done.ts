// `done <id>` (functional-spec §3). Completion is sticky (BR-10); notes are never touched (N-5).
import { resolveHome } from '../config.js';
import { firstCheckedOccurrence, getItem, markDoneByCli } from '../db/repo.js';
import { openStore, storeExists } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { UserError } from '../errors.js';
import type { DoneView } from '../render.js';

export interface DoneInput {
  /** Already validated by cli.ts (N-1). */
  readonly id: number;
}

function notFound(id: number): UserError {
  return new UserError('E_ID_NOT_FOUND', `no action item #${id}`, 'run "actiontrack list --all" to see IDs'); // N-2
}

export async function doneCommand(input: DoneInput, deps: Deps): Promise<DoneView> {
  const home = resolveHome(deps.env);
  if (!storeExists(home)) throw notFound(input.id); // nothing ingested yet; create nothing
  const db = openStore(home, 'write');
  if (db === null) throw notFound(input.id);
  try {
    const item = getItem(db, input.id);
    if (item === null) throw notFound(input.id);
    if (item.status === 'done') {
      // N-4: no-op that reports how it was completed.
      if (item.doneSource === 'cli') return { kind: 'already-cli', id: item.id, doneAt: item.doneAt ?? '' };
      const checked = firstCheckedOccurrence(db, item.id);
      return { kind: 'already-note', id: item.id, fileName: checked?.fileName ?? '', meetingDate: checked?.meetingDate ?? null };
    }
    markDoneByCli(db, item.id, deps.now()); // N-3
    return { kind: 'marked', item };
  } finally {
    db.close();
  }
}
