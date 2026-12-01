#!/usr/bin/env node
// Process entry point: install the warning filter, then load and run the CLI.
// The CLI is imported dynamically so the filter is in place before node:sqlite loads.
import { installWarningFilter } from './warningFilter.js';

installWarningFilter(process, (text) => void process.stderr.write(text), process.pid);

const { run } = await import('./cli.js');
const { realDeps } = await import('./deps.js');
process.exitCode = await run(process.argv, realDeps());
