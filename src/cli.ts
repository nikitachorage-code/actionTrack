// Command-line wiring (architecture §2): argument parsing and validation, help
// text, output and the error → exit-code mapping. No business logic lives here.
import { Command, CommanderError } from 'commander';
import { doneCommand } from './commands/done.js';
import { followupCommand } from './commands/followup.js';
import { ingestCommand } from './commands/ingest.js';
import { listCommand } from './commands/list.js';
import type { Deps } from './deps.js';
import { AppError, UserError, type ExitCode } from './errors.js';
import { renderDone, renderFollowup, renderIngestReport, renderList } from './render.js';

/** Kept in sync with package.json "version" (checked by tests/unit/runtime.test.ts). */
export const VERSION = '0.1.0';

/**
 * Fixed help width so help output does not depend on the terminal (cli-interface §2:
 * output is stable). Wide enough that no help line in cli-interface §3/§4 wraps.
 */
const HELP_WIDTH = 120;

const ID_PATTERN = /^#?[1-9][0-9]*$/;

/** Validates an item ID argument (N-1). Accepts an optional leading `#`. */
export function parseItemId(raw: string): number {
  if (!ID_PATTERN.test(raw)) {
    throw new UserError('E_ID_INVALID', `invalid id "${raw}": expected a positive number such as 12`);
  }
  const digits = raw.startsWith('#') ? raw.slice(1) : raw;
  const id = Number(digits);
  if (!Number.isSafeInteger(id)) {
    // Well-formed but beyond any ID the store can hold, so it cannot exist (N-2).
    throw new UserError('E_ID_NOT_FOUND', `no action item #${digits}`, 'run "actiontrack list --all" to see IDs');
  }
  return id;
}

/** One error line, an optional hint line, and a stack trace only in debug mode (architecture §6). */
export function formatError(err: unknown, debug: boolean): string {
  let out =
    err instanceof AppError
      ? `actiontrack: ${err.message}\n${err.hint === undefined ? '' : `  hint: ${err.hint}\n`}`
      : 'actiontrack: unexpected error (E_INTERNAL)\n  hint: set ACTIONTRACK_DEBUG=1 for details\n';
  if (debug && err instanceof Error) {
    out += `${err.stack ?? String(err)}\n`;
    if (err.cause instanceof Error) out += `Caused by: ${err.cause.stack ?? String(err.cause)}\n`;
  }
  return out;
}

interface UsageContext {
  /** Name of the (sub)command whose arguments failed to parse. */
  command: string | undefined;
}

function buildProgram(deps: Deps, usage: UsageContext): Command {
  const program = new Command('actiontrack');

  const configure = (cmd: Command): Command =>
    cmd
      .exitOverride()
      .configureHelp({ helpWidth: HELP_WIDTH })
      .configureOutput({
        writeOut: (text) => deps.stdout.write(text),
        writeErr: (text) => deps.stderr.write(text),
        // Parse errors are reported by run() in the standard error format instead.
        outputError: () => {
          usage.command = cmd === program ? undefined : cmd.name();
        },
      });

  configure(program)
    .description('Track action items from Markdown meeting notes and draft follow-up emails.')
    .version(VERSION, '-V, --version', 'output the version number');

  configure(program.command('ingest'))
    .summary('read meeting notes and add their action items')
    .description(
      'Read the Markdown meeting notes (*.md, top level only) in <folder> and add their\n' +
        'action items to the local store. Repeated items are merged; re-running is safe.\n' +
        'Source files are never modified.',
    )
    .usage('<folder>')
    .argument('<folder>', 'path to a folder of meeting notes')
    .action(async (folder: string) => {
      const { stdout, stderr } = renderIngestReport(await ingestCommand({ folder }, deps));
      deps.stdout.write(stdout);
      if (stderr !== '') deps.stderr.write(stderr);
    });

  configure(program.command('list'))
    .summary('show action items (open by default)')
    .description('Show action items. By default only open items, soonest due first.')
    .option('--all', 'include completed items')
    .option('--owner <name>', 'only items owned by this person (full name, alias or unique first name)')
    .action(async (opts: { all?: boolean; owner?: string }) => {
      deps.stdout.write(renderList(await listCommand({ all: opts.all === true, owner: opts.owner }, deps)));
    });

  configure(program.command('done'))
    .summary('mark an action item as done')
    .description('Mark an action item as done. Source notes are not modified.')
    .usage('<id>')
    .argument('<id>', 'the item ID shown by "actiontrack list" (e.g. 12 or #12)')
    .action(async (rawId: string) => {
      deps.stdout.write(renderDone(await doneCommand({ id: parseItemId(rawId) }, deps)));
    });

  configure(program.command('followup'))
    .summary("create a Gmail DRAFT listing an owner's open items (never sends)")
    .description(
      'Create ONE Gmail draft to <owner> listing their open action items.\n' +
        'The email is never sent: review and send it yourself from Gmail.',
    )
    .argument('<owner>', 'full name, alias or unique first name')
    .option('--dry-run', 'show the draft without contacting Gmail')
    .option('--force', 'create a draft even if an identical one exists or a previous attempt is unconfirmed')
    .action(async (owner: string, opts: { dryRun?: boolean; force?: boolean }) => {
      deps.stdout.write(renderFollowup(await followupCommand({ owner, dryRun: opts.dryRun === true, force: opts.force === true }, deps)));
    });

  return program;
}

/** Commander's own exits: help and version are successes; anything else is a usage error. */
function commanderExit(err: CommanderError, usage: UsageContext, deps: Deps): ExitCode {
  if (err.code === 'commander.helpDisplayed' || err.code === 'commander.version') return 0;
  // `help [command]` exits 0; help printed to stderr because no command was given exits 1.
  if (err.code === 'commander.help') return err.exitCode === 0 ? 0 : 1;
  const message = err.message.replace(/^error: /, '');
  const helpCmd = usage.command === undefined ? 'actiontrack --help' : `actiontrack ${usage.command} --help`;
  deps.stderr.write(formatError(new UserError('E_USAGE', message, `run "${helpCmd}" for usage`), false));
  return 1;
}

/** Runs the CLI. `argv` is in Node's form: [node, script, ...args]. Never throws. */
export async function run(argv: readonly string[], deps: Deps): Promise<ExitCode> {
  const debug = deps.env['ACTIONTRACK_DEBUG'] === '1';
  const usage: UsageContext = { command: undefined };
  try {
    await buildProgram(deps, usage).parseAsync(argv, { from: 'node' });
    return 0;
  } catch (err) {
    if (err instanceof CommanderError) return commanderExit(err, usage, deps);
    deps.stderr.write(formatError(err, debug));
    return err instanceof AppError ? err.exit : 2;
  }
}
