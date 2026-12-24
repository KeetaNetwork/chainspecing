import type {
  ChainManifest,
  ChainProofRecord,
  ChainSummary,
  HistoryPoint,
  IngestMetricsPayload,
  SettlementHistogram,
} from '../shared/types';
import { CHAIN_MANIFESTS } from '../generated/registry';
import { getCoinGeckoMarkets } from './coingecko';
import { getManifestDnsVerification } from './dns-verify';
import { computeSettlementMetrics, pollKeetaNetworkLive } from './keeta-poller';

export interface Env {
  DB: D1Database;
  KV: KVNamespace;
  ASSETS: Fetcher;
  SITE_DOMAIN?: string;
  TERMS_VERSION?: string;
  ADMIN_TOKEN?: string;
  COINGECKO_API_KEY?: string;
  COINGECKO_API_TIER?: string;
}

interface ChainStateRow {
  slug: string;
  last_ts: number;
  last_tps: number;
  last_bps: number | null;
  last_ops_per_block: number | null;
  last_raw_total_tx: number | null;
  last_raw_block_count: number | null;
  tx_count_offset: number;
  block_count_offset: number;
  total_tx: number | null;
  total_blocks: number | null;
  max_tps_sustained: number;
  max_tps_sustained_at: number | null;
  max_tps_burst: number;
  max_tps_burst_at: number | null;
  last_block_time_ms: number | null;
  last_finality_ms: number | null;
  last_settlement_p50_ms: number | null;
  last_settlement_p95_ms: number | null;
  last_settlement_histogram_json: string | null;
  representative_count: number | null;
  reps_healthy: number | null;
  reps_total: number | null;
  rep_tx_skew: number | null;
  rep_latency_ms: number | null;
  last_proof_json: string | null;
  status_override: string | null;
}

const STALE_AFTER_MS = 5 * 60 * 1000;
export const INGEST_THROTTLE_MS = 30_000;
const SNAPSHOT_KV_KEY = 'snapshot:chains:v6';
const SNAPSHOT_KV_TTL_SEC = 120;
const SNAPSHOT_MEM_TTL_MS = 30_000;

let memChainsSnapshot: { ts: number; chains: ChainSummary[] } | null = null;

export function evaluateThrottle(
  lastAcceptedAtMs: number | null,
  nowMs = Date.now(),
  windowMs = INGEST_THROTTLE_MS,
): { allowed: boolean; retryAfterSec: number } {
  if (lastAcceptedAtMs == null || !Number.isFinite(lastAcceptedAtMs)) {
    return { allowed: true, retryAfterSec: 0 };
  }
  const elapsed = nowMs - lastAcceptedAtMs;
  if (elapsed < windowMs) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((windowMs - elapsed) / 1000)),
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export async function checkIngestThrottle(
  env: Env,
  slug: string,
  nowMs = Date.now(),
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const [kvRaw, dbRow] = await Promise.all([
    env.KV.get(`ingest_last:${slug}`),
    env.DB.prepare('SELECT last_ts FROM chain_state WHERE slug = ?').bind(slug).first<{ last_ts: number }>(),
  ]);
  const kvTs = kvRaw ? Number(kvRaw) : null;
  const dbTs = dbRow?.last_ts ?? null;
  const lastAccepted =
    kvTs != null && dbTs != null ? Math.max(kvTs, dbTs) : (kvTs ?? dbTs);
  return evaluateThrottle(lastAccepted, nowMs, INGEST_THROTTLE_MS);
}

export async function markIngestAccepted(env: Env, slug: string, nowMs = Date.now()): Promise<void> {
  await env.KV.put(`ingest_last:${slug}`, String(nowMs), { expirationTtl: 120 });
}

export function applyResetProofCounter(
  rawValue: number | null | undefined,
  prevRaw: number | null,
  prevOffset: number,
  baselineFloor = 0,
  allowReset = false,
): { raw: number | null; offset: number; effectiveTotal: number; wasReset: boolean } {
  if (rawValue == null || !Number.isFinite(rawValue)) {
    const effective = Math.max(baselineFloor, (prevRaw ?? 0) + prevOffset);
    return { raw: prevRaw, offset: prevOffset, effectiveTotal: effective, wasReset: false };
  }
  let offset = prevOffset;
  let wasReset = false;
  if (prevRaw != null && rawValue < prevRaw) {
    // Only treat a >50% drop on a testnet as a genuine ledger reset; small dips are representative sync skew.
    if (allowReset && rawValue < prevRaw * 0.5) {
      offset += prevRaw;
      wasReset = true;
    } else {
      const effective = Math.max(baselineFloor, prevRaw + prevOffset);
      return { raw: prevRaw, offset: prevOffset, effectiveTotal: effective, wasReset: false };
    }
  }
  const effectiveTotal = Math.max(baselineFloor, rawValue + offset);
  return { raw: rawValue, offset, effectiveTotal, wasReset };
}

export async function isChainBlocked(env: Env, manifest: ChainManifest): Promise<boolean> {
  if (manifest.listingStatus === 'suspended' || manifest.listingStatus === 'removed') {
    return true;
  }
  const kvOverride = await env.KV.get(`status:${manifest.slug}`);
  if (kvOverride === 'suspended' || kvOverride === 'removed') {
    return true;
  }
  return false;
}

export async function recordSample(params: {
  env: Env;
  manifest: ChainManifest;
  ts: number;
  windowSeconds: number;
  tps: number;
  txCountWindow: number;
  bps?: number | null;
  opsPerBlock?: number | null;
  rawTotalTx?: number | null;
  rawBlockCount?: number | null;
  blockTimeMs?: number | null;
  finalityMs?: number | null;
  settlementP50Ms?: number | null;
  settlementP95Ms?: number | null;
  settlementHistogram?: SettlementHistogram | null;
  maxTpsSustained?: number | null;
  maxTpsBurst?: number | null;
  representativeCount?: number | null;
  repsHealthy?: number | null;
  repsTotal?: number | null;
  repTxSkew?: number | null;
  repLatencyMs?: number | null;
  source: string;
  proof: ChainProofRecord;
}): Promise<{ rateLimited?: boolean; retryAfterSec?: number }> {
  const { env, manifest, ts } = params;

  const prev = await env.DB.prepare('SELECT * FROM chain_state WHERE slug = ?')
    .bind(manifest.slug)
    .first<ChainStateRow>();

  if (prev && params.source === 'pqc-push') {
    const check = evaluateThrottle(prev.last_ts, Date.now(), INGEST_THROTTLE_MS);
    if (!check.allowed) {
      return { rateLimited: true, retryAfterSec: check.retryAfterSec };
    }
  }

  const baseline = manifest.historicalBaseline;
  const allowReset = manifest.network === 'testnet';
  const txCounter = applyResetProofCounter(
    params.rawTotalTx,
    prev?.last_raw_total_tx ?? null,
    prev?.tx_count_offset ?? 0,
    baseline?.totalTransactionsAtCapture ?? 0,
    allowReset,
  );
  const blockCounter = applyResetProofCounter(
    params.rawBlockCount,
    prev?.last_raw_block_count ?? null,
    prev?.block_count_offset ?? 0,
    0,
    allowReset,
  );

  const prevSustained = Math.max(prev?.max_tps_sustained ?? 0, baseline?.maxTpsSustained ?? 0);
  const candidateSustained = Math.max(params.tps, params.maxTpsSustained ?? 0);
  const nextSustained = Math.max(prevSustained, candidateSustained);
  const nextSustainedAt = candidateSustained > prevSustained ? ts : (prev?.max_tps_sustained_at ?? null);

  const prevBurst = Math.max(prev?.max_tps_burst ?? 0, baseline?.maxTpsBurst ?? 0);
  const candidateBurst = Math.max(params.tps, params.maxTpsBurst ?? 0, params.maxTpsSustained ?? 0);
  const nextBurst = Math.max(prevBurst, candidateBurst);
  const nextBurstAt = candidateBurst > prevBurst ? ts : (prev?.max_tps_burst_at ?? null);

  const hourTs = Math.floor(ts / 3_600_000) * 3_600_000;

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO samples_raw (
        slug, ts, window_seconds, tps, bps, ops_per_block, tx_count_window,
        total_tx, block_count, block_time_ms, finality_ms,
        settlement_p50_ms, settlement_p95_ms,
        representative_count, reps_healthy, reps_total, rep_tx_skew, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      manifest.slug,
      ts,
      params.windowSeconds,
      params.tps,
      params.bps ?? null,
      params.opsPerBlock ?? null,
      params.txCountWindow,
      txCounter.effectiveTotal,
      blockCounter.effectiveTotal || null,
      params.blockTimeMs ?? null,
      params.finalityMs ?? null,
      params.settlementP50Ms ?? null,
      params.settlementP95Ms ?? null,
      params.representativeCount ?? null,
      params.repsHealthy ?? null,
      params.repsTotal ?? null,
      params.repTxSkew ?? null,
      params.source,
    ),

    env.DB.prepare(
      `INSERT INTO samples_hourly (
        slug, hour_ts, avg_tps, max_tps, avg_bps, avg_ops_per_block,
        tx_count, avg_block_time_ms, avg_finality_ms, sample_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(slug, hour_ts) DO UPDATE SET
        avg_tps = ((samples_hourly.avg_tps * samples_hourly.sample_count) + excluded.avg_tps) / (samples_hourly.sample_count + 1),
        max_tps = MAX(samples_hourly.max_tps, excluded.max_tps),
        avg_bps = COALESCE(
          ((samples_hourly.avg_bps * samples_hourly.sample_count) + excluded.avg_bps) / (samples_hourly.sample_count + 1),
          excluded.avg_bps,
          samples_hourly.avg_bps
        ),
        avg_ops_per_block = COALESCE(
          ((samples_hourly.avg_ops_per_block * samples_hourly.sample_count) + excluded.avg_ops_per_block) / (samples_hourly.sample_count + 1),
          excluded.avg_ops_per_block,
          samples_hourly.avg_ops_per_block
        ),
        tx_count = samples_hourly.tx_count + excluded.tx_count,
        avg_block_time_ms = COALESCE(
          ((samples_hourly.avg_block_time_ms * samples_hourly.sample_count) + excluded.avg_block_time_ms) / (samples_hourly.sample_count + 1),
          excluded.avg_block_time_ms,
          samples_hourly.avg_block_time_ms
        ),
        avg_finality_ms = COALESCE(
          ((samples_hourly.avg_finality_ms * samples_hourly.sample_count) + excluded.avg_finality_ms) / (samples_hourly.sample_count + 1),
          excluded.avg_finality_ms,
          samples_hourly.avg_finality_ms
        ),
        sample_count = samples_hourly.sample_count + 1`,
    ).bind(
      manifest.slug,
      hourTs,
      params.tps,
      params.tps,
      params.bps ?? null,
      params.opsPerBlock ?? null,
      params.txCountWindow,
      params.blockTimeMs ?? null,
      params.finalityMs ?? null,
    ),

    env.DB.prepare(
      `INSERT INTO chain_state (
        slug, last_ts, last_tps, last_bps, last_ops_per_block,
        last_raw_total_tx, last_raw_block_count, tx_count_offset, block_count_offset,
        total_tx, total_blocks,
        max_tps_sustained, max_tps_sustained_at, max_tps_burst, max_tps_burst_at,
        last_block_time_ms, last_finality_ms, last_settlement_p50_ms, last_settlement_p95_ms,
        last_settlement_histogram_json,
        representative_count, reps_healthy, reps_total, rep_tx_skew, rep_latency_ms,
        last_proof_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(slug) DO UPDATE SET
        last_ts = excluded.last_ts,
        last_tps = excluded.last_tps,
        last_bps = excluded.last_bps,
        last_ops_per_block = excluded.last_ops_per_block,
        last_raw_total_tx = excluded.last_raw_total_tx,
        last_raw_block_count = excluded.last_raw_block_count,
        tx_count_offset = excluded.tx_count_offset,
        block_count_offset = excluded.block_count_offset,
        total_tx = excluded.total_tx,
        total_blocks = excluded.total_blocks,
        max_tps_sustained = excluded.max_tps_sustained,
        max_tps_sustained_at = excluded.max_tps_sustained_at,
        max_tps_burst = excluded.max_tps_burst,
        max_tps_burst_at = excluded.max_tps_burst_at,
        last_block_time_ms = excluded.last_block_time_ms,
        last_finality_ms = excluded.last_finality_ms,
        last_settlement_p50_ms = excluded.last_settlement_p50_ms,
        last_settlement_p95_ms = excluded.last_settlement_p95_ms,
        last_settlement_histogram_json = COALESCE(excluded.last_settlement_histogram_json, chain_state.last_settlement_histogram_json),
        representative_count = excluded.representative_count,
        reps_healthy = excluded.reps_healthy,
        reps_total = excluded.reps_total,
        rep_tx_skew = excluded.rep_tx_skew,
        rep_latency_ms = excluded.rep_latency_ms,
        last_proof_json = excluded.last_proof_json`,
    ).bind(
      manifest.slug,
      ts,
      params.tps,
      params.bps ?? null,
      params.opsPerBlock ?? null,
      txCounter.raw,
      blockCounter.raw,
      txCounter.offset,
      blockCounter.offset,
      txCounter.effectiveTotal,
      blockCounter.effectiveTotal || null,
      nextSustained,
      nextSustainedAt,
      nextBurst,
      nextBurstAt,
      params.blockTimeMs ?? null,
      params.finalityMs ?? null,
      params.settlementP50Ms ?? null,
      params.settlementP95Ms ?? null,
      params.settlementHistogram ? JSON.stringify(params.settlementHistogram) : null,
      params.representativeCount ?? null,
      params.repsHealthy ?? null,
      params.repsTotal ?? null,
      params.repTxSkew ?? null,
      params.repLatencyMs ?? null,
      JSON.stringify(params.proof),
    ),
  ]);

  return {};
}

export async function pollAllKeetaNetworks(env: Env): Promise<void> {
  const keetaManifests = CHAIN_MANIFESTS.filter(
    (m) => m.ingestionMode === 'keeta-sdk-live' && m.keetaNetwork && m.listingStatus === 'active',
  );

  for (const manifest of keetaManifests) {
    const snap = await pollKeetaNetworkLive(manifest.keetaNetwork!);
    if (!snap) continue;

    const prev = await env.DB.prepare('SELECT * FROM chain_state WHERE slug = ?')
      .bind(manifest.slug)
      .first<ChainStateRow>();

    let tps = 0;
    let bps = 0;
    let txCountWindow = 0;
    let windowSeconds = 60;
    let opsPerBlock: number | null =
      snap.rawTotalBlocks > 0 ? Number((snap.rawTotalTx / snap.rawTotalBlocks).toFixed(2)) : null;

    if (prev && prev.last_raw_total_tx != null && snap.timestamp > prev.last_ts) {
      const dtSec = Math.max(1, (snap.timestamp - prev.last_ts) / 1000);
      windowSeconds = Math.round(dtSec);
      const isTrueTestnetReset =
        manifest.network === 'testnet' && snap.rawTotalTx < prev.last_raw_total_tx * 0.5;
      // Ignore lagging-rep dips (small negative deltas); never attribute a full ledger count as 1-minute TPS
      const dTx =
        snap.rawTotalTx >= prev.last_raw_total_tx
          ? snap.rawTotalTx - prev.last_raw_total_tx
          : isTrueTestnetReset
            ? snap.rawTotalTx
            : 0;
      const dBlocks =
        prev.last_raw_block_count != null && snap.rawTotalBlocks >= prev.last_raw_block_count
          ? snap.rawTotalBlocks - prev.last_raw_block_count
          : 0;
      txCountWindow = dTx;
      tps = Number((dTx / dtSec).toFixed(3));
      bps = Number((dBlocks / dtSec).toFixed(3));
      if (dBlocks > 0) {
        opsPerBlock = Number((dTx / dBlocks).toFixed(2));
      }
    }

    let prevHist: SettlementHistogram | null = null;
    if (prev?.last_settlement_histogram_json) {
      try {
        prevHist = JSON.parse(prev.last_settlement_histogram_json) as SettlementHistogram;
      } catch {
        prevHist = null;
      }
    }
    const settlement = computeSettlementMetrics(snap.settlementTimes, prevHist);

    await recordSample({
      env,
      manifest,
      ts: snap.timestamp,
      windowSeconds,
      tps,
      txCountWindow,
      bps,
      opsPerBlock,
      rawTotalTx: snap.rawTotalTx,
      rawBlockCount: snap.rawTotalBlocks,
      blockTimeMs: settlement.meanMs ?? manifest.historicalBaseline?.blockTimeMsAtCapture ?? null,
      finalityMs: settlement.p50Ms ?? settlement.meanMs ?? null,
      settlementP50Ms: settlement.p50Ms,
      settlementP95Ms: settlement.p95Ms,
      settlementHistogram: snap.settlementTimes ?? null,
      representativeCount: snap.representativeCount,
      repsHealthy: snap.repsHealthy,
      repsTotal: snap.repsTotal,
      repTxSkew: snap.repTxSkew,
      repLatencyMs: snap.repLatencyMs,
      source: 'keeta-sdk-live',
      proof: {
        mode: 'keeta-sdk-live',
        timestamp: snap.timestamp,
        repEndpoints: snap.repEndpoints,
      },
    });
  }

  // Prune old raw samples (>48h), hourly chart data (>30d), and expired nonces.
  // All-time top stats & high-water marks live in chain_state and are never pruned.
  const nowPrune = Date.now();
  const cutoffRaw = nowPrune - 48 * 3_600_000;
  const cutoffHourly = nowPrune - 30 * 86_400_000;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM samples_raw WHERE ts < ?').bind(cutoffRaw),
    env.DB.prepare('DELETE FROM samples_hourly WHERE hour_ts < ?').bind(cutoffHourly),
    env.DB.prepare('DELETE FROM used_nonces WHERE expires_at < ?').bind(nowPrune),
  ]);

  // Pre-warm global KV snapshot so web visitors read from edge/KV with 0 D1 reads
  await refreshChainsSnapshot(env);
}

export async function refreshChainsSnapshot(env: Env): Promise<ChainSummary[]> {
  const chains = await buildChainSummariesFromDb(env);
  const now = Date.now();
  memChainsSnapshot = { ts: now, chains };
  await env.KV.put(SNAPSHOT_KV_KEY, JSON.stringify({ ts: now, chains }), {
    expirationTtl: SNAPSHOT_KV_TTL_SEC,
  });
  return chains;
}

export async function getChainSummaries(env: Env): Promise<ChainSummary[]> {
  const now = Date.now();
  // 1. Warm in-isolate RAM cache (0 KV reads, 0 D1 reads)
  if (memChainsSnapshot && now - memChainsSnapshot.ts < SNAPSHOT_MEM_TTL_MS) {
    return memChainsSnapshot.chains;
  }

  // 2. Shared KV snapshot pre-warmed by the 1-minute cron (0 D1 reads)
  const cachedRaw = await env.KV.get(SNAPSHOT_KV_KEY);
  if (cachedRaw) {
    try {
      const parsed = JSON.parse(cachedRaw) as { ts: number; chains: ChainSummary[] };
      if (Array.isArray(parsed?.chains) && parsed.chains.length > 0) {
        memChainsSnapshot = { ts: parsed.ts, chains: parsed.chains };
        return parsed.chains;
      }
    } catch {
      // Fall through to DB rebuild
    }
  }

  // 3. Cold miss: rebuild from D1 + CoinGecko and cache in KV
  return refreshChainsSnapshot(env);
}

async function buildChainSummariesFromDb(env: Env): Promise<ChainSummary[]> {
  const now = Date.now();
  const visibleManifests: ChainManifest[] = [];
  for (const m of CHAIN_MANIFESTS) {
    if (!(await isChainBlocked(env, m))) {
      visibleManifests.push(m);
    }
  }

  const statesResult = await env.DB.prepare('SELECT * FROM chain_state').all<ChainStateRow>();
  const stateMap = new Map<string, ChainStateRow>();
  for (const row of statesResult.results ?? []) {
    stateMap.set(row.slug, row);
  }

  // Cold-boot convenience: if no Keeta state exists yet (or older than 60s on first hit), poll live immediately
  const needsKeetaBootstrap = visibleManifests.some(
    (m) => m.ingestionMode === 'keeta-sdk-live' && !stateMap.has(m.slug),
  );
  if (needsKeetaBootstrap) {
    await pollAllKeetaNetworks(env);
    const refreshed = await env.DB.prepare('SELECT * FROM chain_state').all<ChainStateRow>();
    stateMap.clear();
    for (const row of refreshed.results ?? []) {
      stateMap.set(row.slug, row);
    }
  }

  const oneHourAgo = now - 3_600_000;
  const oneDayAgo = now - 86_400_000;

  const coingeckoIds = visibleManifests
    .map((m) => m.coingeckoId)
    .filter((id): id is string => Boolean(id));
  const [marketMap, dnsEntries] = await Promise.all([
    getCoinGeckoMarkets(env, coingeckoIds),
    Promise.all(
      visibleManifests.map(async (m) => [m.slug, await getManifestDnsVerification(env, m)] as const),
    ),
  ]);
  const dnsMap = Object.fromEntries(dnsEntries);

  const summaries: ChainSummary[] = [];
  for (const manifest of visibleManifests) {
    const st = stateMap.get(manifest.slug);
    const baseline = manifest.historicalBaseline;

    const avg1hRow = await env.DB.prepare(
      'SELECT AVG(tps) AS avg_tps FROM samples_raw WHERE slug = ? AND ts >= ?',
    )
      .bind(manifest.slug, oneHourAgo)
      .first<{ avg_tps: number | null }>();

    const avg24hRow = await env.DB.prepare(
      'SELECT AVG(avg_tps) AS avg_tps FROM samples_hourly WHERE slug = ? AND hour_ts >= ?',
    )
      .bind(manifest.slug, oneDayAgo)
      .first<{ avg_tps: number | null }>();

    const sparkRows = await env.DB.prepare(
      'SELECT tps FROM samples_raw WHERE slug = ? ORDER BY ts DESC LIMIT 24',
    )
      .bind(manifest.slug)
      .all<{ tps: number }>();

    const sparkline = (sparkRows.results ?? []).map((r) => r.tps).reverse();
    const lastTs = st?.last_ts ?? null;
    const stale = lastTs == null ? true : now - lastTs > STALE_AFTER_MS;

    summaries.push({
      manifest,
      market: manifest.coingeckoId ? (marketMap[manifest.coingeckoId] ?? null) : null,
      dnsVerification: dnsMap[manifest.slug] ?? null,
      live: Boolean(st) && !stale,
      stale,
      lastUpdated: lastTs,
      realtimeTps: st?.last_tps ?? 0,
      realtimeTps1h: Number((avg1hRow?.avg_tps ?? st?.last_tps ?? 0).toFixed(3)),
      realtimeTps24h: Number((avg24hRow?.avg_tps ?? st?.last_tps ?? 0).toFixed(3)),
      bps: st?.last_bps ?? null,
      opsPerBlock: st?.last_ops_per_block ?? null,
      maxTpsSustained: Math.max(st?.max_tps_sustained ?? 0, baseline?.maxTpsSustained ?? 0),
      maxTpsBurst: Math.max(st?.max_tps_burst ?? 0, baseline?.maxTpsBurst ?? 0),
      totalTransactions: Math.max(st?.total_tx ?? 0, baseline?.totalTransactionsAtCapture ?? 0),
      totalBlocks: st?.total_blocks ?? null,
      blockTimeMs: st?.last_block_time_ms ?? baseline?.blockTimeMsAtCapture ?? null,
      finalityMs: st?.last_finality_ms ?? null,
      settlementP50Ms: st?.last_settlement_p50_ms ?? null,
      settlementP95Ms: st?.last_settlement_p95_ms ?? null,
      representativeCount: st?.representative_count ?? null,
      repsHealthy: st?.reps_healthy ?? null,
      repsTotal: st?.reps_total ?? null,
      repTxSkew: st?.rep_tx_skew ?? null,
      repLatencyMs: st?.rep_latency_ms ?? null,
      sparkline,
      hasProof: Boolean(st?.last_proof_json),
    });
  }

  return summaries;
}

export async function getChainHistory(env: Env, slug: string, range: string): Promise<HistoryPoint[]> {
  const safeRange = ['1h', '24h', '7d', '30d'].includes(range) ? range : '24h';
  const cacheKey = `history:v1:${slug}:${safeRange}`;
  const kvTtlSec = safeRange === '1h' || safeRange === '24h' ? 60 : 900;

  const cached = await env.KV.get(cacheKey);
  if (cached) {
    try {
      return JSON.parse(cached) as HistoryPoint[];
    } catch {
      // Refetch on malformed cache
    }
  }

  const now = Date.now();
  let points: HistoryPoint[];
  if (safeRange === '1h' || safeRange === '24h') {
    const since = now - (safeRange === '1h' ? 3_600_000 : 86_400_000);
    const rows = await env.DB.prepare(
      `SELECT ts, tps, bps, ops_per_block, tx_count_window, block_time_ms, finality_ms
       FROM samples_raw WHERE slug = ? AND ts >= ? ORDER BY ts ASC LIMIT 1440`,
    )
      .bind(slug, since)
      .all<{
        ts: number;
        tps: number;
        bps: number | null;
        ops_per_block: number | null;
        tx_count_window: number;
        block_time_ms: number | null;
        finality_ms: number | null;
      }>();

    points = (rows.results ?? []).map((r) => ({
      ts: r.ts,
      tps: r.tps,
      bps: r.bps,
      opsPerBlock: r.ops_per_block,
      txCount: r.tx_count_window,
      blockTimeMs: r.block_time_ms,
      finalityMs: r.finality_ms,
    }));
  } else {
    const since = now - (safeRange === '30d' ? 30 : 7) * 86_400_000;
    const rows = await env.DB.prepare(
      `SELECT hour_ts, avg_tps, max_tps, avg_bps, avg_ops_per_block, tx_count, avg_block_time_ms, avg_finality_ms
       FROM samples_hourly WHERE slug = ? AND hour_ts >= ? ORDER BY hour_ts ASC LIMIT 744`,
    )
      .bind(slug, since)
      .all<{
        hour_ts: number;
        avg_tps: number;
        max_tps: number;
        avg_bps: number | null;
        avg_ops_per_block: number | null;
        tx_count: number;
        avg_block_time_ms: number | null;
        avg_finality_ms: number | null;
      }>();

    points = (rows.results ?? []).map((r) => ({
      ts: r.hour_ts,
      tps: Number(r.avg_tps.toFixed(3)),
      maxTps: r.max_tps,
      bps: r.avg_bps,
      opsPerBlock: r.avg_ops_per_block,
      txCount: r.tx_count,
      blockTimeMs: r.avg_block_time_ms,
      finalityMs: r.avg_finality_ms,
    }));
  }

  await env.KV.put(cacheKey, JSON.stringify(points), { expirationTtl: kvTtlSec });
  return points;
}

export async function getChainProof(env: Env, slug: string): Promise<ChainProofRecord | null> {
  const row = await env.DB.prepare('SELECT last_proof_json FROM chain_state WHERE slug = ?')
    .bind(slug)
    .first<{ last_proof_json: string | null }>();
  if (!row?.last_proof_json) return null;
  try {
    return JSON.parse(row.last_proof_json) as ChainProofRecord;
  } catch {
    return null;
  }
}

export async function consumeNonce(env: Env, slug: string, nonce: string): Promise<boolean> {
  const existing = await env.DB.prepare('SELECT nonce FROM used_nonces WHERE nonce = ?')
    .bind(nonce)
    .first<{ nonce: string }>();
  if (existing) return false;
  await env.DB.prepare('INSERT INTO used_nonces (nonce, slug, expires_at) VALUES (?, ?, ?)')
    .bind(nonce, slug, Date.now() + 5 * 60_000)
    .run();
  return true;
}

export function validateIngestPayload(payload: IngestMetricsPayload): string | null {
  if (!payload || payload.schemaVersion !== '1') return 'schemaVersion must be "1"';
  if (typeof payload.tps !== 'number' || !Number.isFinite(payload.tps) || payload.tps < 0) {
    return 'tps must be a non-negative finite number';
  }
  if (
    typeof payload.windowSeconds !== 'number' ||
    !Number.isFinite(payload.windowSeconds) ||
    payload.windowSeconds <= 0 ||
    payload.windowSeconds > 86_400
  ) {
    return 'windowSeconds must be between 1 and 86400';
  }
  if (
    typeof payload.txCountWindow !== 'number' ||
    !Number.isFinite(payload.txCountWindow) ||
    payload.txCountWindow < 0
  ) {
    return 'txCountWindow must be a non-negative finite number';
  }
  return null;
}
