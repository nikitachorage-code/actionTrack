// `followup <owner> [--dry-run] [--force]` (functional-spec §4, gmail-integration §5–§8).
// Creates ONE Gmail draft; never sends (BR-09). Gmail is reached only through
// the injected gateway, and only after every local check has passed.
import { loadPeople, peopleConfigPath, resolveHome, type PeopleConfig } from '../config.js';
import {
  confirmDraft,
  deletePendingDraft,
  itemSources,
  liveDraft,
  pendingDraft,
  personIdByName,
  personNames,
  queryItems,
  recordDraftRequest,
} from '../db/repo.js';
import { openStore } from '../db/schema.js';
import type { Deps } from '../deps.js';
import { AppError, ExternalError, GmailError, UserError } from '../errors.js';
import { composeFollowup, type FollowupItem } from '../followup/compose.js';
import { personFromName } from '../ingest/owners.js';
import type { FollowupView } from '../render.js';
import { resolvePerson } from './list.js';

export interface FollowupInput {
  readonly owner: string;
  readonly dryRun: boolean;
  readonly force: boolean;
}

const MAY_EXIST_HINT = 'a draft may have been created; check Gmail Drafts, then re-run (use --force if none exists)';

/** R-3/R-4: the address of the people.json entry whose name or alias is the person's name. */
function emailFor(fullName: string, config: PeopleConfig | null, home: string): string {
  const key = fullName.toLowerCase();
  const entry = config?.people.find((p) => p.name.toLowerCase() === key || p.aliases.some((a) => a.toLowerCase() === key));
  if (entry?.email !== undefined) return entry.email;
  throw new UserError(
    'E_EMAIL_MISSING',
    `no email address for ${fullName} in ${config?.path ?? peopleConfigPath(home)}`,
    `add {"name": "${fullName}", "email": "…"} to that file`,
  );
}

export async function followupCommand(input: FollowupInput, deps: Deps): Promise<FollowupView> {
  const home = resolveHome(deps.env);
  const today = deps.today();

  // Read phase: resolve the person, select items, compose. Nothing is written.
  const reader = openStore(home, 'read');
  let fullName: string;
  let items: FollowupItem[] = [];
  try {
    fullName = resolvePerson(reader === null ? [] : personNames(reader), input.owner, home, (example) => `use the full name, e.g. actiontrack followup "${example}"`); // F-1
    if (reader !== null) {
      // F-2: open items where the person is a resolved owner (BR-07, BR-14).
      items = queryItems(reader, { includeDone: false, ownerFullName: fullName }).map((item) => ({ item, sources: itemSources(reader, item.id) }));
    }
  } finally {
    reader?.close();
  }
  if (items.length === 0) return { kind: 'nothing', name: fullName }; // F-3: no Gmail contact

  const config = loadPeople(home);
  const recipient = emailFor(fullName, config, home); // F-4
  const draft = composeFollowup({ fullName, firstName: personFromName(fullName).firstName }, recipient, items, today); // F-5
  if (input.dryRun) return { kind: 'dry-run', to: draft.to, subject: draft.subject, body: draft.body }; // F-6

  const db = openStore(home, 'write');
  if (db === null) throw new Error('store not opened for writing');
  try {
    const personId = personIdByName(db, fullName);
    if (personId === null) throw new Error(`person "${fullName}" is not in the store`);

    // F-7 duplicate guard: (1) an unconfirmed attempt, (2) an identical live draft.
    const pending = pendingDraft(db, personId);
    if (pending !== null && !input.force) {
      throw new UserError(
        'E_DRAFT_UNCONFIRMED',
        `a previous draft attempt for ${fullName} may have succeeded; check Gmail Drafts, then re-run with --force`,
      );
    }
    const live = liveDraft(db, personId);
    if (live !== null && live.snapshotHash === draft.snapshotHash && !input.force) {
      return { kind: 'unchanged', name: fullName, count: live.itemCount, draftId: live.gmailDraftId ?? '', createdAt: live.confirmedAt ?? '' };
    }

    // Configuration is validated before anything is written (gmail-integration §8).
    const gateway = deps.createDraftGateway(home);

    const requestId = recordDraftRequest(
      db,
      { personId, recipient, subject: draft.subject, snapshotHash: draft.snapshotHash, itemIds: draft.itemIds, abandonPendingId: pending?.id ?? null },
      deps.now(),
    );

    let draftId: string;
    try {
      ({ draftId } = await gateway.createDraft({ to: draft.to, subject: draft.subject, body: draft.body }));
    } catch (err) {
      if (err instanceof GmailError && err.outcome === 'definite') {
        deletePendingDraft(db, requestId); // the draft provably does not exist (I-5)
        throw err;
      }
      // Indeterminate (or unexpected): keep the pending row so a retry needs --force (E42).
      if (err instanceof GmailError) throw new GmailError(err.code, err.message, err.outcome, MAY_EXIST_HINT, err);
      throw err;
    }

    let superseded;
    try {
      superseded = confirmDraft(db, requestId, personId, draftId, deps.now());
    } catch (err) {
      const detail = err instanceof AppError ? err.message : String(err);
      throw new ExternalError(
        'E_STORE',
        `draft ${draftId} was created in Gmail, but recording it failed: ${detail}`,
        `check Gmail Drafts for draft ${draftId}; re-run with --force only if it is missing`,
        err,
      );
    }
    return {
      kind: 'created',
      name: fullName,
      to: recipient,
      count: draft.itemIds.length,
      draftId,
      superseded: superseded === null ? null : { draftId: superseded.gmailDraftId ?? '', createdAt: superseded.confirmedAt ?? '' },
    };
  } finally {
    db.close();
  }
}
