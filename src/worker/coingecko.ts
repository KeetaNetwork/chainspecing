import type { TokenMarketData } from '../shared/types';

export interface CoinGeckoEnv {
  KV: KVNamespace;
  COINGECKO_API_KEY?: string;
  COINGECKO_API_TIER?: string; // 'demo' (default) | 'pro'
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
      return JSON.parse(cached) as Record<string, TokenMarketData>;
    } catch {
      // Ignore malformed cache entry and refetch
    }
  }

  const isPro = env.COINGECKO_API_TIER?.toLowerCase() === 'pro';
  const baseUrl = isPro ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
  const url = `${baseUrl}/coins/markets?vs_currency=usd&ids=${encodeURIComponent(uniqueIds.join(','))}&price_change_percentage=24h`;

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'chainspecing.xyz/1.0',
  };
  if (env.COINGECKO_API_KEY) {
    headers[isPro ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'] = env.COINGECKO_API_KEY;
  }

  try {
    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) {
      return buildLinkOnlyFallback(uniqueIds);
    }
    const rows = (await res.json()) as CoinGeckoMarketRow[];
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
    // Ensure any linked ID still gets a clean CoinGecko URL even if omitted by API
    for (const id of uniqueIds) {
      if (!out[id]) {
        out[id] = buildLinkOnlyEntry(id, now);
      }
    }
    await env.KV.put(cacheKey, JSON.stringify(out), { expirationTtl: CACHE_TTL_SECONDS });
    return out;
  } catch {
    return buildLinkOnlyFallback(uniqueIds);
  }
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
