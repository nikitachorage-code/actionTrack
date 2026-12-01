// Lists stored items with derived overdue status (functional-spec §2).
// Implemented in milestone M5 of docs/implementation-plan.md.
import type { Deps } from '../deps.js';

export interface ListInput {
  readonly all: boolean;
  readonly owner: string | undefined;
}

export async function listCommand(_input: ListInput, _deps: Deps): Promise<void> {
  throw new Error('list is not implemented yet (implementation plan M5)');
}
