import fs from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { ChainManifest } from '../src/shared/types';
import { recordSample, type Env } from '../src/worker/storage';

const HOUR_TS = Date.UTC(2026, 11, 1, 12);
const MINUTE_MS = 60_000;

// Runs the worker's real SQL against db/schema.sql on an in-memory SQLite database
function createTestDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  const prepare = (sql: string, args: SQLInputValue[] = []) => ({
    bind: (...next: SQLInputValue[]) => prepare(sql, next),
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    run: async () => sqlite.prepare(sql).run(...args),
  });
  const batch = async (statements: Array<ReturnType<typeof prepare>>) => {
    for (const statement of statements) await statement.run();
  };
  return { sqlite, env: { DB: { prepare, batch } } as unknown as Env };
}

async function recordMinutes(samples: Array<{ bps?: number; opsPerBlock?: number; latencyMs?: number }>) {
  const { sqlite, env } = createTestDb();
  for (const [minute, sample] of samples.entries()) {
    const ts = HOUR_TS + minute * MINUTE_MS;
    await recordSample({
      env,
      manifest: { slug: 'alpha', network: 'mainnet' } as ChainManifest,
      ts,
      windowSeconds: 60,
      tps: 1,
      txCountWindow: 60,
      bps: sample.bps,
      opsPerBlock: sample.opsPerBlock,
      blockTimeMs: sample.latencyMs,
      finalityMs: sample.latencyMs,
      source: 'keeta-sdk-live',
      proof: { mode: 'keeta-sdk-live', timestamp: ts },
    });
  }
  return sqlite.prepare('SELECT * FROM samples_hourly').get()!;
}

describe('Hourly rollup', () => {
  it('averages every metric over the samples of the hour', async () => {
    const row = await recordMinutes([
      { bps: 10, opsPerBlock: 2, latencyMs: 400 },
      { bps: 20, opsPerBlock: 4, latencyMs: 500 },
      { bps: 0, opsPerBlock: 9, latencyMs: 900 },
    ]);

    expect(row.sample_count).toBe(3);
    expect(row.avg_bps).toBeCloseTo(10);
    expect(row.avg_ops_per_block).toBeCloseTo(5);
    expect(row.avg_block_time_ms).toBeCloseTo(600);
    expect(row.avg_finality_ms).toBeCloseTo(600);
  });

  it('keeps the known average when a sample does not report a metric', async () => {
    const reportedFirst = await recordMinutes([{ bps: 10 }, {}]);
    expect(reportedFirst.avg_bps).toBe(10);
    expect(reportedFirst.avg_finality_ms).toBeNull();

    const reportedLater = await recordMinutes([{}, { bps: 10 }]);
    expect(reportedLater.avg_bps).toBe(10);
  });
});
