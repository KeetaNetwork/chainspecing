import type { TokenMarketData } from '../shared/types';

export interface CoinGeckoEnv {
  KV: KVNamespace;
  COINGECKO_API_KEY?: string;
  COINGECKO_API_TIER?: string; // optional hint: 'demo' | 'pro'
}

interface CoinGeckoMarketRow {
  id: string;
  current_price: number | null;
  price_change_percentage_24h: number | null;
  market_cap: number | null;
  fully_diluted_valuation: number | null;
  total_volume: number | null;
  market_cap_rank: number | null;
  image?: string | null;
}

interface CachedMarketEnvelope {
  fetchedAt: number;
  data: Record<string, TokenMarketData>;
}

// Strict 15-minute fresh window (~96 CoinGecko calls/day max globally, regardless of traffic)
const COINGECKO_FRESH_TTL_MS = 15 * 60_000;
// Keep last known prices in KV for 24h as stale fallback if CoinGecko ever rate-limits
const COINGECKO_KV_TTL_SEC = 86_400;
// After an upstream error, wait 5 minutes before retrying CoinGecko
const COINGECKO_BACKOFF_TTL_SEC = 300;

// In-isolate memory cache (0 KV reads on warm Worker isolates)
let memCache: { key: string; fetchedAt: number; data: Record<string, TokenMarketData> } | null = null;

async function fetchMarketsFromCoinGecko(
  env: CoinGeckoEnv,
  uniqueIds: string[],
): Promise<CoinGeckoMarketRow[] | null> {
  const apiKey = env.COINGECKO_API_KEY?.trim();
  const qs = `vs_currency=usd&ids=${encodeURIComponent(uniqueIds.join(','))}&price_change_percentage=24h`;

  const attempts: Array<{ url: string; headers: Record<string, string> }> = [];
  const baseHeaders: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'chainspecing.xyz/1.0',
  };

  if (apiKey) {
    const proAttempt = {
      url: `https://pro-api.coingecko.com/api/v3/coins/markets?${qs}`,
      headers: { ...baseHeaders, 'x-cg-pro-api-key': apiKey },
    };
    const demoAttempt = {
      url: `https://api.coingecko.com/api/v3/coins/markets?${qs}`,
      headers: { ...baseHeaders, 'x-cg-demo-api-key': apiKey },
    };
    if (env.COINGECKO_API_TIER?.toLowerCase() === 'pro') {
      attempts.push(proAttempt, demoAttempt);
    } else {
      attempts.push(demoAttempt, proAttempt);
    }
  } else {
    attempts.push({
      url: `https://api.coingecko.com/api/v3/coins/markets?${qs}`,
      headers: baseHeaders,
    });
  }

  for (const attempt of attempts) {
    try {
      const res = await fetch(attempt.url, {
        headers: attempt.headers,
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as unknown;
      if (Array.isArray(data)) {
        return data as CoinGeckoMarketRow[];
      }
    } catch {
      // Try next tier/endpoint
    }
  }
  return null;
}

export async function getCoinGeckoMarkets(
  env: CoinGeckoEnv,
  ids: string[],
): Promise<Record<string, TokenMarketData>> {
  const uniqueIds = Array.from(new Set(ids.filter((id) => Boolean(id) && id !== 'optional-coingecko-coin-id'))).sort();
  if (uniqueIds.length === 0) return {};

  const now = Date.now();
  const cacheKey = `coingecko:markets:v2:${uniqueIds.join(',')}`;

  // 1. In-isolate RAM cache (zero KV reads, zero CoinGecko calls)
  if (memCache && memCache.key === cacheKey && now - memCache.fetchedAt < COINGECKO_FRESH_TTL_MS) {
    return memCache.data;
  }

  // 2. Shared KV cache (fresh for 15 min; retained 24h for stale fallback)
  let staleEnvelope: CachedMarketEnvelope | null = null;
  const cachedRaw = await env.KV.get(cacheKey);
  if (cachedRaw) {
    try {
      const parsed = JSON.parse(cachedRaw) as CachedMarketEnvelope;
      if (parsed?.data && Object.values(parsed.data).some((m) => m.priceUsd != null)) {
        if (now - parsed.fetchedAt < COINGECKO_FRESH_TTL_MS) {
          memCache = { key: cacheKey, fetchedAt: parsed.fetchedAt, data: parsed.data };
          return parsed.data;
        }
        staleEnvelope = parsed;
      }
    } catch {
      // Ignore malformed cache
    }
  }

  // 3. Respect 5-minute negative-cache backoff if CoinGecko recently failed
  const backoff = await env.KV.get('coingecko:backoff');
  if (backoff) {
    return staleEnvelope?.data ?? buildLinkOnlyFallback(uniqueIds);
  }

  // 4. Fetch fresh data from CoinGecko (at most once every 15 minutes globally)
  const rows = await fetchMarketsFromCoinGecko(env, uniqueIds);
  if (!rows) {
    await env.KV.put('coingecko:backoff', String(now), { expirationTtl: COINGECKO_BACKOFF_TTL_SEC });
    return staleEnvelope?.data ?? buildLinkOnlyFallback(uniqueIds);
  }

  const out: Record<string, TokenMarketData> = {};
  for (const row of rows) {
    out[row.id] = {
      coingeckoId: row.id,
      priceUsd: row.current_price ?? null,
      priceChange24hPct: row.price_change_percentage_24h ?? null,
      marketCapUsd: row.market_cap ?? null,
      fdvUsd: row.fully_diluted_valuation ?? null,
      volume24hUsd: row.total_volume ?? null,
      marketCapRank: row.market_cap_rank ?? null,
      imageUrl: row.image ?? null,
      coingeckoUrl: `https://www.coingecko.com/en/coins/${encodeURIComponent(row.id)}`,
      updatedAt: now,
    };
  }
  for (const id of uniqueIds) {
    if (!out[id]) {
      out[id] = buildLinkOnlyEntry(id, now);
    }
  }

  if (Object.values(out).some((m) => m.priceUsd != null)) {
    const envelope: CachedMarketEnvelope = { fetchedAt: now, data: out };
    memCache = { key: cacheKey, fetchedAt: now, data: out };
    await env.KV.put(cacheKey, JSON.stringify(envelope), { expirationTtl: COINGECKO_KV_TTL_SEC });
    return out;
  }

  await env.KV.put('coingecko:backoff', String(now), { expirationTtl: COINGECKO_BACKOFF_TTL_SEC });
  return staleEnvelope?.data ?? out;
}

function buildLinkOnlyEntry(id: string, now: number): TokenMarketData {
  return {
    coingeckoId: id,
    priceUsd: null,
    priceChange24hPct: null,
    marketCapUsd: null,
    fdvUsd: null,
    volume24hUsd: null,
    marketCapRank: null,
    imageUrl: null,
    coingeckoUrl: `https://www.coingecko.com/en/coins/${encodeURIComponent(id)}`,
    updatedAt: now,
  };
}

function buildLinkOnlyFallback(ids: string[]): Record<string, TokenMarketData> {
  const now = Date.now();
  return Object.fromEntries(ids.map((id) => [id, buildLinkOnlyEntry(id, now)]));
}
