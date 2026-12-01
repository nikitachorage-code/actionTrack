// Toolchain checks (implementation plan M1, risk R-3): the built-in SQLite module
// must load inside Vitest, because every store test from M4 on depends on it.
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

describe('toolchain', () => {
  it('runs on Node >= 24', () => {
    const major = Number(process.versions.node.split('.')[0]);
    expect(major).toBeGreaterThanOrEqual(24);
  });

  it('loads node:sqlite and enforces CHECK constraints', () => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec('CREATE TABLE t (x INTEGER NOT NULL CHECK (x > 0))');
      db.prepare('INSERT INTO t (x) VALUES (?)').run(1);
      expect(() => db.prepare('INSERT INTO t (x) VALUES (?)').run(0)).toThrow(/CHECK/);
      expect(db.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 1 });
    } finally {
      db.close();
    }
  });
});
