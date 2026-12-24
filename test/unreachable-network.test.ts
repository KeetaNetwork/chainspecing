import fs from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getKeetaRepresentativeEndpoints } from '../src/worker/keeta-poller';
import { getChainSummaries, pollAllKeetaNetworks, type Env } from '../src/worker/storage';

const MAX_STATE_READS = 20;
const MAIN_REPS = getKeetaRepresentativeEndpoints('main');
const TEST_REPS = getKeetaRepresentativeEndpoints('test');

// Runs the worker's real SQL against db/schema.sql on an in-memory SQLite database
function createTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  let stateReads = 0;
  const prepare = (sql: string, args: SQLInputValue[] = []) => ({
    bind: (...next: SQLInputValue[]) => prepare(sql, next),
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    all: async () => {
      // Turns an endless rebuild into a failure instead of a hanging test run
      if (sql === 'SELECT * FROM chain_state' && ++stateReads > MAX_STATE_READS) {
        throw new Error('chain_state is read over and over');
      }
      return { results: sqlite.prepare(sql).all(...args) };
    },
    run: async () => sqlite.prepare(sql).run(...args),
  });
  const batch = async (statements: Array<ReturnType<typeof prepare>>) => {
    for (const statement of statements) await statement.run();
  };
  const entries = new Map<string, string>();
  const KV = {
    get: async (key: string) => entries.get(key) ?? null,
    put: async (key: string, value: string) => {
      entries.set(key, value);
    },
  };
  return { DB: { prepare, batch }, KV } as unknown as Env;
}

// Only the mainnet representatives answer; every other request fails
function stubNetwork() {
  const statsRequests: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/node/stats')) statsRequests.push(url);
    if (!MAIN_REPS.some((rep) => url.startsWith(rep))) throw new TypeError('fetch failed');
    return Response.json({
      ledger: { blockCount: 100, transactionCount: 200, moment: new Date().toISOString() },
    });
  });
  return statsRequests;
}

describe('Keeta network without stored state and without a reachable representative', () => {
  let statsRequests: string[];

  beforeEach(() => {
    statsRequests = stubNetwork();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is listed as not live, next to the networks that answer', async () => {
    const chains = await getChainSummaries(createTestEnv());

    const live = new Map(chains.map((chain) => [chain.manifest.slug, chain.live]));
    expect(live.get('keeta-mainnet')).toBe(true);
    expect(live.get('keeta-testnet')).toBe(false);
  });

  it('is polled once per scheduled run', async () => {
    await pollAllKeetaNetworks(createTestEnv());

    expect(statsRequests).toHaveLength(MAIN_REPS.length + TEST_REPS.length);
  });
});
