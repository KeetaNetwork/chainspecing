import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as KeetaNet from '@keetanetwork/keetanet-client';

interface HistoryBlock {
  date?: string;
  operations?: unknown[];
}

interface HistoryEntry {
  $id?: string;
  $timestamp?: string;
  voteStaple?: {
    blocks?: HistoryBlock[];
  };
}

interface HistoryResponse {
  history?: HistoryEntry[];
  nextKey?: string | null;
}

interface MinuteBucket {
  ts: number;
  txCount: number;
  blockCount: number;
  settlementSumMs: number;
  settlementCount: number;
}

interface HourBucket {
  hourTs: number;
  txCount: number;
  blockCount: number;
  maxSecondTps: number;
  maxMinuteTps: number;
  settlementSumMs: number;
  settlementCount: number;
  activeMinutes: number;
}

interface Checkpoint {
  network: 'main' | 'test';
  slug: string;
  cursor: string | null;
  pagesFetched: number;
  staplesProcessed: number;
  oldestTs: number | null;
  maxSecondTps: number;
  maxMinuteTps: number;
  hours: Record<string, HourBucket>;
  minutes: Record<string, MinuteBucket>;
}

const BACKFILL_DIR = path.resolve(process.cwd(), '.backfill');

function getFlag(name: string): string | undefined {
  const idx = process.argv.indexOf(name);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

function printUsage() {
  console.log(`Keeta Historical Backfill Script (chainspecing.xyz)

Walks Keeta's representative ledger history (/api/node/ledger/history) backward,
counting exact parallel DAG operations per block, blocks/sec, settlement latency,
and hourly/minute throughput buckets, then generates (and optionally imports) D1 SQL.

Usage:
  pnpm backfill:keeta [options]

Options:
  --network main|test|both   Which Keeta network(s) to backfill (default: both)
  --days <N|all>             Number of days back to walk, or "all" to genesis (default: 30)
  --page-size <N>            Staples per API page (default: 200)
  --max-pages <N>            Optional safety cap on pages per network (default: unlimited)
  --resume                   Resume from .backfill/checkpoint-<network>.json if present
  --out <path>               Output SQL file path (default: .backfill/keeta-backfill.sql)
  --execute                  Run wrangler d1 execute automatically after generating SQL
  --remote                   Target remote Cloudflare D1 (used with --execute)
  --local                    Target local D1 (default when --execute is set without --remote)
  --help                     Show this help
`);
}

async function fetchHistoryPage(
  endpoints: string[],
  pageSize: number,
  cursor: string | null,
): Promise<HistoryResponse> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const endpoint = endpoints[attempt % endpoints.length].replace(/\/$/, '');
    const qs = new URLSearchParams({ limit: String(pageSize) });
    if (cursor) qs.set('start', cursor);
    const url = `${endpoint}/node/ledger/history?${qs.toString()}`;
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status} from ${url}`);
      } else {
        return (await res.json()) as HistoryResponse;
      }
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
  }
  throw lastErr ?? new Error('Failed to fetch Keeta history page');
}

async function backfillNetwork(params: {
  network: 'main' | 'test';
  cutoffMs: number | null;
  pageSize: number;
  maxPages: number | null;
  resume: boolean;
}): Promise<Checkpoint> {
  const { network, cutoffMs, pageSize, maxPages, resume } = params;
  const slug = network === 'main' ? 'keeta-mainnet' : 'keeta-testnet';
  const endpoints = KeetaNet.Client.Config.getDefaultConfig(network).representatives.map((r) => r.endpoints.api);
  const checkpointPath = path.join(BACKFILL_DIR, `checkpoint-${network}.json`);

  let state: Checkpoint;
  if (resume && fs.existsSync(checkpointPath)) {
    state = JSON.parse(fs.readFileSync(checkpointPath, 'utf8')) as Checkpoint;
    console.log(
      `[${slug}] Resuming from page ${state.pagesFetched} (${state.staplesProcessed.toLocaleString()} staples, oldest ${state.oldestTs ? new Date(state.oldestTs).toISOString() : 'n/a'})`,
    );
  } else {
    state = {
      network,
      slug,
      cursor: null,
      pagesFetched: 0,
      staplesProcessed: 0,
      oldestTs: null,
      maxSecondTps: 0,
      maxMinuteTps: 0,
      hours: {},
      minutes: {},
    };
  }

  const rawCutoffMs = Date.now() - 48 * 3_600_000;
  const secondCounts = new Map<number, number>();
  const seenCursors = new Set<string>();
  if (state.cursor) seenCursors.add(state.cursor);

  console.log(
    `[${slug}] Starting backfill via ${endpoints[0]} (cutoff: ${cutoffMs ? new Date(cutoffMs).toISOString() : 'genesis'})...`,
  );

  let reachedCutoff = false;
  while (true) {
    if (maxPages != null && state.pagesFetched >= maxPages) {
      console.log(`[${slug}] Reached --max-pages=${maxPages}, stopping.`);
      break;
    }

    const page = await fetchHistoryPage(endpoints, pageSize, state.cursor);
    const entries = page.history ?? [];
    if (entries.length === 0) {
      console.log(`[${slug}] Reached end of history (empty page).`);
      break;
    }

    state.pagesFetched += 1;

    for (const entry of entries) {
      const tsStr = entry.$timestamp;
      if (!tsStr) continue;
      const ts = Date.parse(tsStr);
      if (!Number.isFinite(ts)) continue;

      if (cutoffMs != null && ts < cutoffMs) {
        reachedCutoff = true;
        break;
      }

      if (state.oldestTs == null || ts < state.oldestTs) {
        state.oldestTs = ts;
      }

      const blocks = entry.voteStaple?.blocks ?? [];
      const blockCount = blocks.length;
      let txCount = 0;
      let settleSum = 0;
      let settleCnt = 0;

      for (const blk of blocks) {
        txCount += Array.isArray(blk.operations) && blk.operations.length > 0 ? blk.operations.length : 1;
        if (blk.date) {
          const blkTs = Date.parse(blk.date);
          if (Number.isFinite(blkTs)) {
            const delta = ts - blkTs;
            if (delta >= 0 && delta <= 120_000) {
              settleSum += delta;
              settleCnt += 1;
            }
          }
        }
      }

      state.staplesProcessed += 1;

      const secTs = Math.floor(ts / 1000) * 1000;
      const secTotal = (secondCounts.get(secTs) ?? 0) + txCount;
      secondCounts.set(secTs, secTotal);
      if (secTotal > state.maxSecondTps) state.maxSecondTps = secTotal;

      const hourTs = Math.floor(ts / 3_600_000) * 3_600_000;
      const hourKey = String(hourTs);
      let h = state.hours[hourKey];
      if (!h) {
        h = {
          hourTs,
          txCount: 0,
          blockCount: 0,
          maxSecondTps: 0,
          maxMinuteTps: 0,
          settlementSumMs: 0,
          settlementCount: 0,
          activeMinutes: 0,
        };
        state.hours[hourKey] = h;
      }
      h.txCount += txCount;
      h.blockCount += blockCount;
      h.settlementSumMs += settleSum;
      h.settlementCount += settleCnt;
      if (secTotal > h.maxSecondTps) h.maxSecondTps = secTotal;

      const minTs = Math.floor(ts / 60_000) * 60_000;
      const minKey = String(minTs);
      if (ts >= rawCutoffMs) {
        let m = state.minutes[minKey];
        if (!m) {
          m = { ts: minTs, txCount: 0, blockCount: 0, settlementSumMs: 0, settlementCount: 0 };
          state.minutes[minKey] = m;
        }
        m.txCount += txCount;
        m.blockCount += blockCount;
        m.settlementSumMs += settleSum;
        m.settlementCount += settleCnt;
        const minTps = m.txCount / 60;
        if (minTps > h.maxMinuteTps) h.maxMinuteTps = minTps;
        if (minTps > state.maxMinuteTps) state.maxMinuteTps = minTps;
      }
    }

    if (reachedCutoff) {
      console.log(`[${slug}] Reached target date cutoff.`);
      break;
    }

    const next = page.nextKey ?? null;
    if (!next || seenCursors.has(next)) {
      console.log(`[${slug}] Reached genesis / end of cursor pagination.`);
      break;
    }
    seenCursors.add(next);
    state.cursor = next;

    if (state.pagesFetched % 25 === 0) {
      fs.writeFileSync(checkpointPath, JSON.stringify(state), 'utf8');
      console.log(
        `[${slug}] Page ${state.pagesFetched} | ${state.staplesProcessed.toLocaleString()} staples | oldest: ${state.oldestTs ? new Date(state.oldestTs).toISOString() : 'n/a'} | hours: ${Object.keys(state.hours).length}`,
      );
    }
  }

  // Finalize per-hour active minute counts & peak minute TPS
  for (const m of Object.values(state.minutes)) {
    const hKey = String(Math.floor(m.ts / 3_600_000) * 3_600_000);
    const h = state.hours[hKey];
    if (h) {
      h.activeMinutes += 1;
      const minTps = m.txCount / 60;
      if (minTps > h.maxMinuteTps) h.maxMinuteTps = minTps;
    }
  }

  fs.writeFileSync(checkpointPath, JSON.stringify(state), 'utf8');
  console.log(
    `[${slug}] Done: ${state.staplesProcessed.toLocaleString()} staples across ${Object.keys(state.hours).length} hourly buckets and ${Object.keys(state.minutes).length} recent 1m buckets (peak 1s: ${state.maxSecondTps} tx/s).`,
  );
  return state;
}

function sqlNum(n: number | null | undefined): string {
  return n == null || !Number.isFinite(n) ? 'NULL' : String(Number(n.toFixed(4)));
}

function generateSql(checkpoints: Checkpoint[]): string {
  const lines: string[] = [
    '-- Generated by scripts/backfill-keeta.ts',
    `-- Timestamp: ${new Date().toISOString()}`,
    '',
  ];

  for (const cp of checkpoints) {
    const slug = cp.slug.replace(/'/g, "''");
    lines.push(`-- === ${cp.slug} (${cp.staplesProcessed} staples, ${Object.keys(cp.hours).length} hours) ===`);

    const sortedHours = Object.values(cp.hours).sort((a, b) => a.hourTs - b.hourTs);
    for (const h of sortedHours) {
      const avgTps = h.txCount / 3600;
      const maxTps = Math.max(h.maxMinuteTps, avgTps);
      const avgBps = h.blockCount / 3600;
      const avgOpsPerBlock = h.blockCount > 0 ? h.txCount / h.blockCount : null;
      const avgLatency = h.settlementCount > 0 ? h.settlementSumMs / h.settlementCount : null;
      const sampleCount = Math.max(1, h.activeMinutes || 60);

      lines.push(
        `INSERT INTO samples_hourly (slug, hour_ts, avg_tps, max_tps, avg_bps, avg_ops_per_block, tx_count, avg_block_time_ms, avg_finality_ms, sample_count) ` +
          `VALUES ('${slug}', ${h.hourTs}, ${sqlNum(avgTps)}, ${sqlNum(maxTps)}, ${sqlNum(avgBps)}, ${sqlNum(avgOpsPerBlock)}, ${h.txCount}, ${sqlNum(avgLatency)}, ${sqlNum(avgLatency)}, ${sampleCount}) ` +
          `ON CONFLICT(slug, hour_ts) DO UPDATE SET ` +
          `avg_tps = excluded.avg_tps, max_tps = MAX(samples_hourly.max_tps, excluded.max_tps), ` +
          `avg_bps = excluded.avg_bps, avg_ops_per_block = excluded.avg_ops_per_block, ` +
          `tx_count = MAX(samples_hourly.tx_count, excluded.tx_count), ` +
          `avg_block_time_ms = COALESCE(excluded.avg_block_time_ms, samples_hourly.avg_block_time_ms), ` +
          `avg_finality_ms = COALESCE(excluded.avg_finality_ms, samples_hourly.avg_finality_ms), ` +
          `sample_count = MAX(samples_hourly.sample_count, excluded.sample_count);`,
      );
    }

    const sortedMinutes = Object.values(cp.minutes).sort((a, b) => a.ts - b.ts);
    if (sortedMinutes.length > 0) {
      const minStart = sortedMinutes[0].ts;
      const minEnd = sortedMinutes[sortedMinutes.length - 1].ts;
      lines.push(
        `DELETE FROM samples_raw WHERE slug = '${slug}' AND source = 'keeta-backfill' AND ts BETWEEN ${minStart} AND ${minEnd};`,
      );
      for (const m of sortedMinutes) {
        const tps = m.txCount / 60;
        const bps = m.blockCount / 60;
        const opsPerBlock = m.blockCount > 0 ? m.txCount / m.blockCount : null;
        const latency = m.settlementCount > 0 ? m.settlementSumMs / m.settlementCount : null;
        lines.push(
          `INSERT INTO samples_raw (slug, ts, window_seconds, tps, bps, ops_per_block, tx_count_window, block_time_ms, finality_ms, source) ` +
            `VALUES ('${slug}', ${m.ts}, 60, ${sqlNum(tps)}, ${sqlNum(bps)}, ${sqlNum(opsPerBlock)}, ${m.txCount}, ${sqlNum(latency)}, ${sqlNum(latency)}, 'keeta-backfill');`,
        );
      }
    }

    if (cp.maxMinuteTps > 0 || cp.maxSecondTps > 0) {
      lines.push(
        `UPDATE chain_state SET ` +
          `max_tps_sustained = MAX(max_tps_sustained, ${sqlNum(cp.maxMinuteTps)}), ` +
          `max_tps_burst = MAX(max_tps_burst, ${sqlNum(cp.maxSecondTps)}) ` +
          `WHERE slug = '${slug}';`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}

async function main() {
  if (hasFlag('--help') || hasFlag('-h')) {
    printUsage();
    return;
  }

  const networkArg = (getFlag('--network') ?? 'both').toLowerCase();
  const daysArg = (getFlag('--days') ?? '30').toLowerCase();
  const pageSize = Math.max(10, Math.min(500, Number(getFlag('--page-size') ?? '200')));
  const maxPagesRaw = getFlag('--max-pages');
  const maxPages = maxPagesRaw ? Number(maxPagesRaw) : null;
  const resume = hasFlag('--resume');
  const execute = hasFlag('--execute');
  const remote = hasFlag('--remote');
  const outPath = path.resolve(process.cwd(), getFlag('--out') ?? '.backfill/keeta-backfill.sql');

  const networks: Array<'main' | 'test'> =
    networkArg === 'main' ? ['main'] : networkArg === 'test' ? ['test'] : ['main', 'test'];

  const cutoffMs = daysArg === 'all' ? null : Date.now() - Number(daysArg) * 86_400_000;
  if (daysArg !== 'all' && (!Number.isFinite(cutoffMs) || Number(daysArg) <= 0)) {
    console.error(`Invalid --days value: "${daysArg}". Use a positive number or "all".`);
    process.exit(1);
  }

  fs.mkdirSync(BACKFILL_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const results: Checkpoint[] = [];
  for (const net of networks) {
    results.push(await backfillNetwork({ network: net, cutoffMs, pageSize, maxPages, resume }));
  }

  const sql = generateSql(results);
  fs.writeFileSync(outPath, sql, 'utf8');
  console.log(`\nWrote backfill SQL (${(Buffer.byteLength(sql) / 1024).toFixed(1)} KB) to ${outPath}`);

  if (execute) {
    const targetFlag = remote ? '--remote' : '--local';
    console.log(`Executing backfill SQL against ${remote ? 'REMOTE' : 'LOCAL'} D1...`);
    execFileSync('npx', ['wrangler', 'd1', 'execute', 'chainspecing-db', targetFlag, '--yes', `--file=${outPath}`], {
      stdio: 'inherit',
    });
  } else {
    console.log(`\nTo import into Cloudflare D1:\n  npx wrangler d1 execute chainspecing-db --remote --yes --file=${path.relative(process.cwd(), outPath)}`);
  }
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
