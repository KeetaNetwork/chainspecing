import { KEETA_SDK_REP_ENDPOINTS } from '../generated/registry';
import type { SettlementHistogram } from '../shared/types';

export interface KeetaNodeStatsResponse {
  ledger?: {
    moment?: string;
    momentRange?: number;
    blockCount?: number;
    transactionCount?: number;
    representativeCount?: number;
    settlementTimes?: SettlementHistogram;
  };
}

export interface RepPollResult {
  endpoint: string;
  ok: boolean;
  latencyMs: number;
  ledger?: Required<Pick<NonNullable<KeetaNodeStatsResponse['ledger']>, 'blockCount' | 'transactionCount' | 'representativeCount'>> & {
    moment?: string;
    settlementTimes?: SettlementHistogram;
  };
}

export interface KeetaDagSnapshot {
  network: 'main' | 'test';
  timestamp: number;
  rawTotalTx: number;
  rawTotalBlocks: number;
  representativeCount: number;
  repsHealthy: number;
  repsTotal: number;
  repTxSkew: number;
  repLatencyMs: number;
  repEndpoints: string[];
  settlementTimes?: SettlementHistogram;
}

export interface SettlementStats {
  meanMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  sampleCount: number;
}

const FALLBACK_ENDPOINTS: Record<'main' | 'test', string[]> = {
  main: [
    'https://rep1.main.network.api.keeta.com/api',
    'https://rep2.main.network.api.keeta.com/api',
    'https://rep3.main.network.api.keeta.com/api',
    'https://rep4.main.network.api.keeta.com/api',
  ],
  test: [
    'https://rep1.test.network.api.keeta.com/api',
    'https://rep2.test.network.api.keeta.com/api',
  ],
};

export function getKeetaRepresentativeEndpoints(network: 'main' | 'test'): string[] {
  const sdkReps = KEETA_SDK_REP_ENDPOINTS[network];
  if (sdkReps && sdkReps.length > 0) return sdkReps;
  return FALLBACK_ENDPOINTS[network];
}

export function computeSettlementMetrics(
  current?: SettlementHistogram | null,
  previous?: SettlementHistogram | null,
): SettlementStats {
  if (!current) {
    return { meanMs: null, p50Ms: null, p95Ms: null, sampleCount: 0 };
  }

  const buildBuckets = (useDelta: boolean) => {
    const buckets: Array<{ low: number; high: number; mid: number; count: number }> = [];
    for (const [key, bucket] of Object.entries(current)) {
      if (!bucket || !Array.isArray(bucket.range)) continue;
      const [low, rawHigh] = bucket.range;
      if (low < 0) continue; // skip sentinel -1ms bucket
      const prevCount = useDelta ? (previous?.[key]?.count ?? 0) : 0;
      const count = bucket.count >= prevCount ? bucket.count - prevCount : bucket.count;
      if (count <= 0) continue;
      // Cap ExtraLong upper bound for realistic mean calculation
      const high = rawHigh > 120_000 ? 120_000 : rawHigh;
      const mid = (Math.max(0, low) + Math.max(0, high)) / 2;
      buckets.push({ low, high, mid, count });
    }
    buckets.sort((a, b) => a.low - b.low);
    return buckets;
  };

  let buckets = previous ? buildBuckets(true) : [];
  let total = buckets.reduce((acc, b) => acc + b.count, 0);
  if (total === 0) {
    buckets = buildBuckets(false);
    total = buckets.reduce((acc, b) => acc + b.count, 0);
  }
  if (total === 0) {
    return { meanMs: null, p50Ms: null, p95Ms: null, sampleCount: 0 };
  }

  const weightedSum = buckets.reduce((acc, b) => acc + b.mid * b.count, 0);
  const meanMs = Math.round(weightedSum / total);

  const percentile = (p: number): number => {
    const target = total * p;
    let cumulative = 0;
    for (const b of buckets) {
      cumulative += b.count;
      if (cumulative >= target) {
        return Math.round(b.mid);
      }
    }
    return Math.round(buckets[buckets.length - 1].mid);
  };

  return {
    meanMs,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    sampleCount: total,
  };
}

export function aggregateRepResults(network: 'main' | 'test', results: RepPollResult[], nowMs = Date.now()): KeetaDagSnapshot | null {
  const healthy = results.filter((r) => r.ok && r.ledger);
  if (healthy.length === 0) return null;

  const txCounts = healthy.map((r) => r.ledger!.transactionCount);
  const blockCounts = healthy.map((r) => r.ledger!.blockCount);
  const maxTx = Math.max(...txCounts);
  const minTx = Math.min(...txCounts);
  const maxBlocks = Math.max(...blockCounts);
  const avgLatency = Math.round(healthy.reduce((acc, r) => acc + r.latencyMs, 0) / healthy.length);

  // Pick the representative with the freshest (highest tx) ledger for histogram continuity
  const freshest = healthy.reduce((best, cur) =>
    cur.ledger!.transactionCount >= best.ledger!.transactionCount ? cur : best,
  );

  return {
    network,
    timestamp: nowMs,
    rawTotalTx: maxTx,
    rawTotalBlocks: maxBlocks,
    representativeCount: freshest.ledger!.representativeCount,
    repsHealthy: healthy.length,
    repsTotal: results.length,
    repTxSkew: maxTx - minTx,
    repLatencyMs: avgLatency,
    repEndpoints: healthy.map((r) => r.endpoint),
    settlementTimes: freshest.ledger!.settlementTimes,
  };
}

export async function pollKeetaNetworkLive(network: 'main' | 'test'): Promise<KeetaDagSnapshot | null> {
  const endpoints = getKeetaRepresentativeEndpoints(network);
  const results = await Promise.all(
    endpoints.map(async (endpoint): Promise<RepPollResult> => {
      const url = `${endpoint.replace(/\/$/, '')}/node/stats`;
      const t0 = Date.now();
      try {
        const res = await fetch(url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(4500),
        });
        const latencyMs = Date.now() - t0;
        if (!res.ok) {
          return { endpoint, ok: false, latencyMs };
        }
        const data = (await res.json()) as KeetaNodeStatsResponse;
        const ledger = data?.ledger;
        if (
          !ledger ||
          typeof ledger.transactionCount !== 'number' ||
          typeof ledger.blockCount !== 'number'
        ) {
          return { endpoint, ok: false, latencyMs };
        }
        return {
          endpoint,
          ok: true,
          latencyMs,
          ledger: {
            blockCount: ledger.blockCount,
            transactionCount: ledger.transactionCount,
            representativeCount: ledger.representativeCount ?? endpoints.length,
            moment: ledger.moment,
            settlementTimes: ledger.settlementTimes,
          },
        };
      } catch {
        return { endpoint, ok: false, latencyMs: Date.now() - t0 };
      }
    }),
  );

  return aggregateRepResults(network, results);
}
