// Error classes and codes (architecture §6, cli-interface §5).
// Malformed notes are never errors: they produce warnings or skip reasons (BR-06).

/** Codes for problems the user can fix. Exit code 1. */
export type UserErrorCode =
  | 'E_USAGE'
  | 'E_FOLDER'
  | 'E_ID_INVALID'
  | 'E_ID_NOT_FOUND'
  | 'E_OWNER_AMBIGUOUS'
  | 'E_OWNER_UNKNOWN'
  | 'E_EMAIL_MISSING'
  | 'E_CONFIG'
  | 'E_GMAIL_CONFIG'
  | 'E_DRAFT_UNCONFIRMED';

/** Codes for runtime or external failures. Exit code 2. */
export type ExternalErrorCode =
  | 'E_STORE'
  | 'E_GMAIL_UNAVAILABLE'
  | 'E_GMAIL_TOOL'
  | 'E_GMAIL_TIMEOUT'
  | 'E_INTERNAL';

export type ErrorCode = UserErrorCode | ExternalErrorCode;

export type ExitCode = 0 | 1 | 2;

/** An expected failure with a one-line message and an optional next step. */
export abstract class AppError<C extends ErrorCode = ErrorCode> extends Error {
  abstract readonly exit: 1 | 2;
  readonly code: C;
  readonly hint: string | undefined;

  constructor(code: C, message: string, hint?: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.code = code;
    this.hint = hint;
  }
}

export class UserError extends AppError<UserErrorCode> {
  override readonly name = 'UserError';
  readonly exit = 1 as const;
}

export class ExternalError extends AppError<ExternalErrorCode> {
  override readonly name = 'ExternalError';
  readonly exit = 2 as const;
}

export type GmailErrorCode = 'E_GMAIL_CONFIG' | 'E_GMAIL_UNAVAILABLE' | 'E_GMAIL_TOOL' | 'E_GMAIL_TIMEOUT';

/**
 * A failure of the Gmail draft integration (gmail-integration §8). `outcome`
 * says whether a draft can exist: `definite` = it certainly does not;
 * `indeterminate` = the request may have reached Gmail.
 */
export class GmailError extends AppError<GmailErrorCode> {
  override readonly name = 'GmailError';
  readonly exit: 1 | 2;
  readonly outcome: 'definite' | 'indeterminate';

  constructor(code: GmailErrorCode, message: string, outcome: 'definite' | 'indeterminate', hint?: string, cause?: unknown) {
    super(code, message, hint, cause);
    this.exit = code === 'E_GMAIL_CONFIG' ? 1 : 2;
    this.outcome = outcome;
  }
}
