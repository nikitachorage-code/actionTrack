// Drops only node:sqlite's ExperimentalWarning and prints every other process
// warning as Node normally would (architecture §7, decision P2-2).

interface WarningSource {
  removeAllListeners(event: 'warning'): unknown;
  on(event: 'warning', listener: (warning: Error) => void): unknown;
}

export function isSqliteExperimentalWarning(warning: Error): boolean {
  return warning.name === 'ExperimentalWarning' && /\bSQLite\b/i.test(warning.message);
}

/**
 * Replaces Node's default warning printer. Must run before node:sqlite is
 * loaded, which is why bin.ts imports the rest of the program dynamically.
 */
export function installWarningFilter(
  source: WarningSource,
  writeErr: (text: string) => void,
  pid: number,
): void {
  source.removeAllListeners('warning');
  source.on('warning', (warning) => {
    if (isSqliteExperimentalWarning(warning)) return;
    writeErr(`(node:${pid}) ${warning.name}: ${warning.message}\n`);
  });
}
