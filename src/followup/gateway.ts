// The Gmail boundary (gmail-integration §2, S-5): one interface with one
// operation, creating a DRAFT. There is no send, reply or forward anywhere.
// McpDraftGateway, the real implementation over a Gmail MCP server, is added
// in milestone M8; tests use a fake.

export interface DraftRequest {
  /** Exactly one recipient (R-5). */
  readonly to: string;
  readonly subject: string;
  /** Plain text. */
  readonly body: string;
}

export interface DraftResult {
  /** The Gmail draft ID, or `(not reported)` when the server returned none (gmail-integration §4). */
  readonly draftId: string;
}

/**
 * Creates one Gmail draft. Failures are GmailError (errors.ts) whose `outcome`
 * tells the caller whether a draft may exist (gmail-integration §8).
 */
export interface DraftGateway {
  createDraft(request: DraftRequest): Promise<DraftResult>;
}

/** Builds a gateway for `home`, validating its configuration first (E_GMAIL_CONFIG). Never contacts Gmail. */
export type DraftGatewayFactory = (home: string) => DraftGateway;
