// Creates one Gmail DRAFT for an owner's open items; never sends (functional-spec §4,
// gmail-integration.md). Implemented in milestones M7 and M8 of docs/implementation-plan.md.
import type { Deps } from '../deps.js';

export interface FollowupInput {
  readonly owner: string;
  readonly dryRun: boolean;
  readonly force: boolean;
}

export async function followupCommand(_input: FollowupInput, _deps: Deps): Promise<void> {
  throw new Error('followup is not implemented yet (implementation plan M7)');
}
