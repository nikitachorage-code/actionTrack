// FakeDraftGateway (architecture §8, gmail-integration §9): records every
// createDraft call and can fail definitely or indeterminately. Never contacts Gmail.
import { GmailError } from '../../src/errors.js';
import type { DraftGateway, DraftGatewayFactory, DraftRequest, DraftResult } from '../../src/followup/gateway.js';

export type FakeMode = 'ok' | 'definite-error' | 'timeout';

export class FakeDraftGateway implements DraftGateway {
  /** Every request received, across all gateways built by this fake's factory. */
  readonly calls: DraftRequest[] = [];
  /** How many times the factory built a gateway (i.e. config was "validated"). */
  built = 0;
  mode: FakeMode = 'ok';
  private next = 1;

  async createDraft(request: DraftRequest): Promise<DraftResult> {
    this.calls.push(request);
    if (this.mode === 'definite-error') {
      throw new GmailError('E_GMAIL_TOOL', 'the Gmail MCP server reported an error (E_GMAIL_TOOL): not authorised', 'definite', 'no draft was created');
    }
    if (this.mode === 'timeout') {
      throw new GmailError('E_GMAIL_TIMEOUT', 'no response from the Gmail MCP server within 30 s (E_GMAIL_TIMEOUT)', 'indeterminate');
    }
    return { draftId: `r-${this.next++}` };
  }

  readonly factory: DraftGatewayFactory = () => {
    this.built++;
    return this;
  };
}

/** A factory for tests that must never reach Gmail (AC-NFR-01). */
export const throwingFactory: DraftGatewayFactory = () => {
  throw new Error('a Gmail gateway was constructed');
};
