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
per-minute & per-second peak bursts, and continuous hourly buckets, then writes
and optionally imports SQL per network immediately as each finishes.

Usage:
  pnpm backfill:keeta [options]

Options:
  --network main|test|both   Which Keeta network(s) to backfill (default: both)
  --days <N>                 Number of days back to walk, capped at 30 (default: 30)
  --page-size <N>            Staples per API page (default: 200)
  --max-pages <N>            Optional safety cap on pages per network (default: unlimited)
  --resume                   Resume from .backfill/checkpoint-<network>.json if present
  --from-checkpoint          Skip network fetch; generate/import SQL from existing checkpoint JSON
  --out <path>               Output SQL file path (default: .backfill/keeta-backfill-<net>.sql)
  --execute                  Run wrangler d1 execute automatically after each network finishes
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
  fromCheckpoint: boolean;
}): Promise<Checkpoint> {
  const { network, cutoffMs, pageSize, maxPages, resume, fromCheckpoint } = params;
  const slug = network === 'main' ? 'keeta-mainnet' : 'keeta-testnet';
  const checkpointPath = path.join(BACKFILL_DIR, `checkpoint-${network}.json`);

  if (fromCheckpoint) {
    if (!fs.existsSync(checkpointPath)) {
      throw new Error(`Checkpoint not found at ${checkpointPath}`);
    }
    const existing = JSON.parse(fs.readFileSync(checkpointPath, 'utf8')) as Checkpoint;
    console.log(
      `[${slug}] Loaded checkpoint: ${existing.staplesProcessed.toLocaleString()} staples, ${Object.keys(existing.hours).length} hourly buckets, ${Object.keys(existing.minutes).length} 1m buckets.`,
    );
    return existing;
  }

  const endpoints = KeetaNet.Client.Config.getDefaultConfig(network).representatives.map((r) => r.endpoints.api);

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
  // Track per-minute tx counts across the ENTIRE backfill span (so hourly peak TPS is accurate for all 30d/all-time)
  const allMinuteCounts = new Map<number, number>();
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

      const minTs = Math.floor(ts / 60_000) * 60_000;
      const minTotal = (allMinuteCounts.get(minTs) ?? 0) + txCount;
      allMinuteCounts.set(minTs, minTotal);
      const minTpsAll = minTotal / 60;
      if (minTpsAll > state.maxMinuteTps) state.maxMinuteTps = minTpsAll;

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
      if (minTpsAll > h.maxMinuteTps) h.maxMinuteTps = minTpsAll;

      if (ts >= rawCutoffMs) {
        const minKey = String(minTs);
        let m = state.minutes[minKey];
        if (!m) {
          m = { ts: minTs, txCount: 0, blockCount: 0, settlementSumMs: 0, settlementCount: 0 };
          state.minutes[minKey] = m;
        }
        m.txCount += txCount;
        m.blockCount += blockCount;
        m.settlementSumMs += settleSum;
        m.settlementCount += settleCnt;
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

  // Finalize active minute counts per hour
  const minutesByHour = new Map<number, number>();
  for (const minTs of allMinuteCounts.keys()) {
    const hTs = Math.floor(minTs / 3_600_000) * 3_600_000;
    minutesByHour.set(hTs, (minutesByHour.get(hTs) ?? 0) + 1);
  }
  for (const [hTs, cnt] of minutesByHour.entries()) {
    const h = state.hours[String(hTs)];
    if (h) h.activeMinutes = Math.max(h.activeMinutes, cnt);
  }

  fs.writeFileSync(checkpointPath, JSON.stringify(state), 'utf8');
  console.log(
    `[${slug}] Done: ${state.staplesProcessed.toLocaleString()} staples across ${Object.keys(state.hours).length} active hours & ${Object.keys(state.minutes).length} recent 1m buckets (peak 1s: ${state.maxSecondTps} tx/s, peak 1m: ${state.maxMinuteTps.toFixed(2)} tx/s).`,
  );
  return state;
}

function sqlNum(n: number | null | undefined): string {
  return n == null || !Number.isFinite(n) ? 'NULL' : String(Number(n.toFixed(4)));
}

function generateSqlForCheckpoint(cp: Checkpoint): string {
  const lines: string[] = [
    '-- Generated by scripts/backfill-keeta.ts',
    `-- Network: ${cp.slug} | Timestamp: ${new Date().toISOString()}`,
    '',
  ];

  const slug = cp.slug.replace(/'/g, "''");
  const retentionCutoffMs = Date.now() - 30 * 86_400_000;
  const sortedActiveHours = Object.values(cp.hours)
    .filter((h) => h.hourTs >= retentionCutoffMs)
    .sort((a, b) => a.hourTs - b.hourTs);

  lines.push(`DELETE FROM samples_hourly WHERE slug = '${slug}' AND hour_ts < ${retentionCutoffMs};`);

  // Emit continuous hourly series (filling quiet hours with 0 TPS so 7D/30D charts have unbroken resolution)
  if (sortedActiveHours.length > 0) {
    const firstHour = sortedActiveHours[0].hourTs;
    const lastHour = sortedActiveHours[sortedActiveHours.length - 1].hourTs;
    const spanHours = Math.round((lastHour - firstHour) / 3_600_000);
    const fillZeroHours = spanHours <= 24 * 90; // fill continuous hours up to 90 days

    const emittedHours: HourBucket[] = [];
    if (fillZeroHours) {
      for (let hTs = firstHour; hTs <= lastHour; hTs += 3_600_000) {
        emittedHours.push(
          cp.hours[String(hTs)] ?? {
            hourTs: hTs,
            txCount: 0,
            blockCount: 0,
            maxSecondTps: 0,
            maxMinuteTps: 0,
            settlementSumMs: 0,
            settlementCount: 0,
            activeMinutes: 0,
          },
        );
      }
    } else {
      emittedHours.push(...sortedActiveHours);
    }

    lines.push(`-- === ${cp.slug} (${cp.staplesProcessed} staples, ${emittedHours.length} hourly buckets) ===`);

    for (const h of emittedHours) {
      const avgTps = h.txCount / 3600;
      const maxTps = Math.max(h.maxMinuteTps, h.maxSecondTps > 0 ? Math.min(h.maxSecondTps, h.txCount) : 0, avgTps);
      const avgBps = h.blockCount / 3600;
      const avgOpsPerBlock = h.blockCount > 0 ? h.txCount / h.blockCount : null;
      const avgLatency = h.settlementCount > 0 ? h.settlementSumMs / h.settlementCount : null;
      const sampleCount = Math.max(1, h.activeMinutes || 60);

      lines.push(
        `INSERT INTO samples_hourly (slug, hour_ts, avg_tps, max_tps, avg_bps, avg_ops_per_block, tx_count, avg_block_time_ms, avg_finality_ms, sample_count) ` +
          `VALUES ('${slug}', ${h.hourTs}, ${sqlNum(avgTps)}, ${sqlNum(maxTps)}, ${sqlNum(avgBps)}, ${sqlNum(avgOpsPerBlock)}, ${h.txCount}, ${sqlNum(avgLatency)}, ${sqlNum(avgLatency)}, ${sampleCount}) ` +
          `ON CONFLICT(slug, hour_ts) DO UPDATE SET ` +
          `avg_tps = MAX(samples_hourly.avg_tps, excluded.avg_tps), max_tps = MAX(samples_hourly.max_tps, excluded.max_tps), ` +
          `avg_bps = COALESCE(excluded.avg_bps, samples_hourly.avg_bps), ` +
          `avg_ops_per_block = COALESCE(excluded.avg_ops_per_block, samples_hourly.avg_ops_per_block), ` +
          `tx_count = MAX(samples_hourly.tx_count, excluded.tx_count), ` +
          `avg_block_time_ms = COALESCE(excluded.avg_block_time_ms, samples_hourly.avg_block_time_ms), ` +
          `avg_finality_ms = COALESCE(excluded.avg_finality_ms, samples_hourly.avg_finality_ms), ` +
          `sample_count = MAX(samples_hourly.sample_count, excluded.sample_count);`,
      );
    }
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

  return lines.join('\n');
}

function clearHistoryKvCache(slug: string, remote: boolean) {
  if (!remote) return;
  for (const range of ['1h', '24h', '7d', '30d']) {
    try {
      execFileSync(
        'npx',
        ['wrangler', 'kv', 'key', 'delete', '--binding=KV', '--remote', `history:v1:${slug}:${range}`],
        { stdio: 'ignore' },
      );
    } catch {
      // Ignore if key does not exist
    }
  }
}

async function main() {
  if (hasFlag('--help') || hasFlag('-h')) {
    printUsage();
    return;
  }

  const networkArg = (getFlag('--network') ?? 'both').toLowerCase();
  const pageSize = Math.max(10, Math.min(500, Number(getFlag('--page-size') ?? '200')));
  const maxPagesRaw = getFlag('--max-pages');
  const maxPages = maxPagesRaw ? Number(maxPagesRaw) : null;
  const resume = hasFlag('--resume');
  const fromCheckpoint = hasFlag('--from-checkpoint');
  const execute = hasFlag('--execute');
  const remote = hasFlag('--remote');
  const customOut = getFlag('--out');

  const networks: Array<'main' | 'test'> =
    networkArg === 'main' ? ['main'] : networkArg === 'test' ? ['test'] : ['main', 'test'];

  const daysNum = Number(getFlag('--days') ?? '30');
  if (!fromCheckpoint && (!Number.isFinite(daysNum) || daysNum <= 0)) {
    console.error(`Invalid --days value: "${daysNum}". Use a positive number up to 30.`);
    process.exit(1);
  }
  const cappedDays = Math.min(30, daysNum);
  const cutoffMs = Date.now() - cappedDays * 86_400_000;

  fs.mkdirSync(BACKFILL_DIR, { recursive: true });

  for (const net of networks) {
    const cp = await backfillNetwork({
      network: net,
      cutoffMs,
      pageSize,
      maxPages,
      resume,
      fromCheckpoint,
    });
    const outPath = path.resolve(
      process.cwd(),
      customOut && networks.length === 1 ? customOut : path.join('.backfill', `keeta-backfill-${net}.sql`),
    );
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const sql = generateSqlForCheckpoint(cp);
    fs.writeFileSync(outPath, sql, 'utf8');
    console.log(`[${cp.slug}] Wrote SQL (${(Buffer.byteLength(sql) / 1024).toFixed(1)} KB) to ${outPath}`);

    if (execute) {
      const targetFlag = remote ? '--remote' : '--local';
      console.log(`[${cp.slug}] Importing into ${remote ? 'REMOTE' : 'LOCAL'} D1...`);
      execFileSync('npx', ['wrangler', 'd1', 'execute', 'chainspecing-db', targetFlag, '--yes', `--file=${outPath}`], {
        stdio: 'inherit',
      });
      clearHistoryKvCache(cp.slug, remote);
      console.log(`[${cp.slug}] Imported and cleared KV history cache!`);
    } else {
      console.log(
        `To import ${cp.slug}:\n  npx wrangler d1 execute chainspecing-db --remote --yes --file=${path.relative(process.cwd(), outPath)}`,
      );
    }
  }
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
