// Orchestrates scan → parse → resolve → store (functional-spec §1).
// Implemented in milestone M4 of docs/implementation-plan.md.
import type { Deps } from '../deps.js';

export interface IngestInput {
  readonly folder: string;
}

export async function ingestCommand(_input: IngestInput, _deps: Deps): Promise<void> {
  throw new Error('ingest is not implemented yet (implementation plan M4)');
}
