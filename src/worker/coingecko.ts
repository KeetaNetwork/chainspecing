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

const CACHE_TTL_SECONDS = 300; // 5-minute edge cache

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
  }
  attempts.push({
    url: `https://api.coingecko.com/api/v3/coins/markets?${qs}`,
    headers: baseHeaders,
  });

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

  const cacheKey = `coingecko:markets:${uniqueIds.join(',')}`;
  const cached = await env.KV.get(cacheKey);
  if (cached) {
    try {
      const parsed = JSON.parse(cached) as Record<string, TokenMarketData>;
      // Only serve cached data if at least one price populated
      if (Object.values(parsed).some((m) => m.priceUsd != null)) {
        return parsed;
      }
    } catch {
      // Ignore malformed cache entry and refetch
    }
  }

  const rows = await fetchMarketsFromCoinGecko(env, uniqueIds);
  if (!rows) {
    return buildLinkOnlyFallback(uniqueIds);
  }

  const now = Date.now();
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
    await env.KV.put(cacheKey, JSON.stringify(out), { expirationTtl: CACHE_TTL_SECONDS });
  }
  return out;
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
