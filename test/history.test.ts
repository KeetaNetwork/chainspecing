import fs from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getChainHistory, INGEST_THROTTLE_MS, type Env } from '../src/worker/storage';

const NOW = Date.UTC(2026, 11, 14, 12);
const DAY_MS = 86_400_000;

// Runs the worker's real SQL against db/schema.sql on an in-memory SQLite database
function createTestDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  const prepare = (sql: string, args: SQLInputValue[] = []) => ({
    bind: (...next: SQLInputValue[]) => prepare(sql, next),
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
  });
  const KV = { get: async () => null, put: async () => {} };
  return { sqlite, env: { DB: { prepare }, KV } as unknown as Env };
}

describe('Chain history', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('covers the full 24 hours of a network publishing at the maximum allowed rate', async () => {
    vi.useFakeTimers({ now: NOW });
    const { sqlite, env } = createTestDb();
    const insert = sqlite.prepare(
      `INSERT INTO samples_raw (slug, ts, window_seconds, tps, tx_count_window, source)
       VALUES ('alpha', ?, 30, 1, 30, 'pqc-push')`,
    );
    for (let ts = NOW - DAY_MS; ts <= NOW; ts += INGEST_THROTTLE_MS) insert.run(ts);

    const points = await getChainHistory(env, 'alpha', '24h');

    expect(points[0].ts).toBe(NOW - DAY_MS);
    expect((NOW - points[points.length - 1].ts) / 3_600_000).toBe(0);
  });
});
