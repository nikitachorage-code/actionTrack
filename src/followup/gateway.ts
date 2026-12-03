// The Gmail boundary (gmail-integration §2): one interface with one operation,
// creating a DRAFT. McpDraftGateway is the only MCP client code (S-5). It sends
// `initialize`, `tools/list` and exactly one `tools/call` to the configured,
// validated draft tool, and declares no client capabilities (S-1, S-7).
// There is no send, reply or forward anywhere.
import { dirname } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CallToolResultSchema, ErrorCode, McpError, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { SEND_LIKE_PARAM, type GmailConfig } from '../config.js';
import { GmailError } from '../errors.js';

export interface DraftRequest {
  /** Exactly one recipient (R-5). */
  readonly to: string;
  readonly subject: string;
  /** Plain text. */
  readonly body: string;
}

export interface DraftResult {
  /** The Gmail draft ID read from the tool result (gmail-integration §4, G-4). */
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

export interface McpGatewayOptions {
  /** ACTIONTRACK_DEBUG=1: the server's stderr is shown after the call. */
  readonly debug: boolean;
  readonly debugOut: (text: string) => void;
}

const MAX_SERVER_TEXT = 300;

/** Draft-only gateway over a locally configured Gmail MCP server (stdio). */
export class McpDraftGateway implements DraftGateway {
  readonly #config: GmailConfig;
  readonly #options: McpGatewayOptions;

  constructor(config: GmailConfig, options: McpGatewayOptions) {
    this.#config = config;
    this.#options = options;
  }

  async createDraft(request: DraftRequest): Promise<DraftResult> {
    const config = this.#config;
    // NFR-09: configured env values (tokens, keys) never appear in anything we print.
    const redact = (text: string) =>
      Object.values(config.env)
        .filter((v) => v.length >= 4)
        .reduce((t, secret) => t.split(secret).join('[redacted]'), text);
    const fail = (code: GmailError['code'], message: string, outcome: GmailError['outcome'], hint: string | undefined, cause?: unknown) =>
      new GmailError(code, redact(message).slice(0, MAX_SERVER_TEXT), outcome, hint, cause);
    const noDraft = `check "command" in ${config.path}; no draft was created`;

    const transport = new StdioClientTransport({
      command: config.command,
      args: [...config.args],
      env: { ...getDefaultEnvironment(), ...config.env },
      cwd: dirname(config.path), // §4: the actiontrack home, never the user's current folder
      stderr: 'pipe',
    });
    const serverErr: string[] = [];
    transport.stderr?.on('data', (chunk: Buffer) => serverErr.push(chunk.toString('utf8')));
    const client = new Client({ name: 'actiontrack', version: '0.1.0' }, { capabilities: {} }); // S-7

    try {
      // Connect and find the tool (definite failures: nothing has been asked of Gmail yet).
      let tool: Tool;
      try {
        tool = await withTimeout(this.#connectAndFindTool(client, transport), config.timeouts.connectMs);
      } catch (err) {
        if (err instanceof GmailError) throw err;
        const reason =
          err === TIMED_OUT
            ? `no response within ${Math.round(config.timeouts.connectMs / 1000)} s`
            : err instanceof McpError && err.code === ErrorCode.ConnectionClosed
              ? 'the server exited before it was ready' // e.g. a missing command started through cmd.exe on Windows
              : describe(err);
        throw fail('E_GMAIL_UNAVAILABLE', `could not reach the Gmail MCP server (E_GMAIL_UNAVAILABLE): ${reason}`, 'definite', noDraft, err);
      }

      // S-3: a draft tool that *can* send is not used, even if we would not set that flag.
      const params = tool.inputSchema.properties ?? {};
      const sendParam = Object.keys(params).find((p) => SEND_LIKE_PARAM.test(p));
      if (sendParam !== undefined) {
        throw fail(
          'E_GMAIL_CONFIG',
          `the draft tool "${tool.name}" accepts a "${sendParam}" parameter, so it could send email; refusing to use it (E_GMAIL_CONFIG)`,
          'definite',
          `choose a draft-only tool in ${config.path}; no draft was created`,
        );
      }

      const { argumentMap, staticArguments } = config.draftTool;
      const toIsArray = (params[argumentMap.to] as { type?: unknown } | undefined)?.type === 'array';
      const args: Record<string, unknown> = {
        ...staticArguments,
        [argumentMap.to]: toIsArray ? [request.to] : request.to,
        [argumentMap.subject]: request.subject,
        [argumentMap.body]: request.body,
      };

      // The one call (S-1). From here on a failure may mean the draft exists.
      let result;
      try {
        result = await client.request(
          { method: 'tools/call', params: { name: tool.name, arguments: args } },
          CallToolResultSchema,
          { timeout: config.timeouts.callMs },
        );
      } catch (err) {
        throw this.#classifyCallError(err, fail);
      }
      if (result.isError === true) {
        const text = textOf(result.content) || 'no details given';
        throw fail('E_GMAIL_TOOL', `the Gmail MCP server reported an error (E_GMAIL_TOOL): ${text}`, 'definite', 'no draft was created');
      }
      // G-4, §8: only a draft ID confirms the draft. Some servers report errors as
      // plain text without isError, so a reply without one may or may not mean a draft exists.
      const text = textOf(result.content);
      const draftId = this.#draftId(result.structuredContent, text);
      if (draftId === null) {
        throw fail(
          'E_GMAIL_TOOL',
          `the Gmail MCP server did not confirm the draft (E_GMAIL_TOOL): ${text || 'its reply has no draft ID'}`,
          'indeterminate',
          undefined,
        );
      }
      return { draftId };
    } finally {
      await client.close().catch(() => undefined); // always terminate the server process
      if (this.#options.debug && serverErr.length > 0) {
        this.#options.debugOut(`[gmail-mcp stderr]\n${redact(serverErr.join('').trimEnd())}\n`);
      }
    }
  }

  async #connectAndFindTool(client: Client, transport: StdioClientTransport): Promise<Tool> {
    const config = this.#config;
    await client.connect(transport);
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const list = await client.listTools(cursor === undefined ? undefined : { cursor });
      const tool = list.tools.find((t) => t.name === config.draftTool.name);
      if (tool) return tool;
      cursor = list.nextCursor;
      if (cursor === undefined) break;
    }
    throw new GmailError(
      'E_GMAIL_CONFIG',
      `the Gmail MCP server does not offer the draft tool "${config.draftTool.name}" (E_GMAIL_CONFIG)`,
      'definite',
      `check draftTool.name in ${config.path}; no draft was created`,
    );
  }

  /** gmail-integration §8: only an explicit error from the server proves no draft exists. */
  #classifyCallError(
    err: unknown,
    fail: (code: GmailError['code'], message: string, outcome: GmailError['outcome'], hint: string | undefined, cause?: unknown) => GmailError,
  ): GmailError {
    const seconds = Math.round(this.#config.timeouts.callMs / 1000);
    if (err instanceof McpError && err.code === ErrorCode.RequestTimeout) {
      return fail('E_GMAIL_TIMEOUT', `no response from the Gmail MCP server within ${seconds} s (E_GMAIL_TIMEOUT)`, 'indeterminate', undefined, err);
    }
    if (err instanceof McpError && err.code === ErrorCode.ConnectionClosed) {
      return fail('E_GMAIL_UNAVAILABLE', 'the Gmail MCP server stopped before confirming the draft (E_GMAIL_UNAVAILABLE)', 'indeterminate', undefined, err);
    }
    if (err instanceof McpError) {
      return fail('E_GMAIL_TOOL', `the Gmail MCP server reported an error (E_GMAIL_TOOL): ${err.message}`, 'definite', 'no draft was created', err);
    }
    // A reply we could not read: the server may still have created the draft.
    return fail('E_GMAIL_TOOL', `unexpected reply from the Gmail MCP server (E_GMAIL_TOOL): ${describe(err)}`, 'indeterminate', undefined, err);
  }

  /** gmail-integration §4 `draftId`: a structured path, else a text pattern, else null (not confirmed). */
  #draftId(structured: unknown, text: string): string | null {
    const { structuredPath, textPattern } = this.#config.draftTool.draftId;
    if (structuredPath !== undefined) {
      let value: unknown = structured;
      for (const key of structuredPath.split('.')) value = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;
      if (typeof value === 'string' || typeof value === 'number') return String(value);
    }
    if (textPattern !== undefined) {
      const m = new RegExp(textPattern).exec(text);
      if (m) return m[1] ?? m[0];
    }
    return null;
  }
}

const TIMED_OUT = Symbol('timed out');

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(TIMED_OUT), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function textOf(content: readonly { type: string; text?: unknown }[]): string {
  return content
    .filter((c) => c.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text as string)
    .join('\n')
    .trim();
}
