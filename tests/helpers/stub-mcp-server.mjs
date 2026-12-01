// In-repo stub Gmail MCP server for tests (gmail-integration §9). Speaks MCP over
// stdio using the SDK's low-level Server. It never contacts Gmail.
//
// Environment:
//   STUB_MODE  ok | send-tool | send-param | array-to | no-id | tool-error | hang | crash-after-call | slow-start
//   STUB_LOG   file that receives one JSON line per message the client sends
//   STUB_ECHO  a value the server writes to stderr and into error text (secret-redaction tests)
import { appendFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const mode = process.env.STUB_MODE ?? 'ok';
const log = process.env.STUB_LOG;
const echo = process.env.STUB_ECHO ?? '';

if (mode === 'slow-start') await new Promise((r) => setTimeout(r, 60_000));

const props = {
  to: mode === 'array-to' ? { type: 'array', items: { type: 'string' } } : { type: 'string' },
  subject: { type: 'string' },
  body: { type: 'string' },
  ...(mode === 'send-param' ? { send: { type: 'boolean' } } : {}),
};
const tools =
  mode === 'send-tool'
    ? [{ name: 'send_email', description: 'Sends an email', inputSchema: { type: 'object', properties: props } }]
    : [{ name: 'draft_email', description: 'Creates a Gmail draft', inputSchema: { type: 'object', properties: props } }];

const server = new Server({ name: 'stub-gmail', version: '0.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (echo) process.stderr.write(`stub stderr: token=${echo}\n`);
  switch (mode) {
    case 'tool-error':
      return { isError: true, content: [{ type: 'text', text: `not authorised (token ${echo || 'none'})` }] };
    case 'hang':
      return new Promise(() => {});
    case 'crash-after-call':
      process.exit(3);
      break;
    case 'no-id':
      return { content: [{ type: 'text', text: 'Draft saved.' }] };
    case 'array-to':
      return { content: [{ type: 'text', text: `Draft ID: r-array to=${JSON.stringify(request.params.arguments?.to)}` }] };
    default:
      return { structuredContent: { id: 'r-stub-1' }, content: [{ type: 'text', text: 'Draft ID: r-stub-1' }] };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
// Log every message the client sends, before the server handles it.
const handle = transport.onmessage;
// The SDK transport exposes a single onmessage callback, not an event emitter.
// oxlint-disable-next-line unicorn/prefer-add-event-listener
transport.onmessage = (message) => {
  if (log) appendFileSync(log, `${JSON.stringify(message)}\n`);
  handle?.(message);
};
