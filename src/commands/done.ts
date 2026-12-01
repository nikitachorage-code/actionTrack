// Marks an item done from the CLI (functional-spec §3).
// Implemented in milestone M6 of docs/implementation-plan.md.
import type { Deps } from '../deps.js';

export interface DoneInput {
  /** Already validated by cli.ts (N-1). */
  readonly id: number;
}

export async function doneCommand(_input: DoneInput, _deps: Deps): Promise<void> {
  throw new Error('done is not implemented yet (implementation plan M6)');
}
