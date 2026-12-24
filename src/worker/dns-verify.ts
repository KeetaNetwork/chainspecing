import { evaluateDnsSummary, verifyManifestDnsLive } from '../shared/dns';
import type { ChainManifest, DnsVerificationSummary } from '../shared/types';

export interface DnsCacheEnv {
  KV: KVNamespace;
}

// Cache DNS TXT verification results for 1 hour (minimal external DoH lookups, near-$0 cost)
const DNS_CACHE_TTL_SEC = 3600;
const DNS_MEM_TTL_MS = 15 * 60_000;
// A failed lookup is not a verdict on the record: retry after a minute (the shortest TTL KV accepts)
const DNS_FAILED_TTL_SEC = 60;

const memDnsCache = new Map<string, { ts: number; summary: DnsVerificationSummary }>();

function hasFailedLookup(summary: DnsVerificationSummary): boolean {
  return summary.domains.some((d) => d.lookupFailed);
}

export async function getManifestDnsVerification(
  env: DnsCacheEnv,
  manifest: ChainManifest,
  forceRefresh = false,
): Promise<DnsVerificationSummary | null> {
  const domains = manifest.dnsVerificationDomains ?? [];
  if (domains.length === 0) return null;

  const now = Date.now();
  const keySig = manifest.publisherKeys
    .filter((k) => k.status === 'active')
    .map((k) => k.id)
    .sort()
    .join(',');
  const cacheKey = `dns:verify:v1:${manifest.slug}:${domains.join(',')}:${keySig}`;

  if (!forceRefresh) {
    const mem = memDnsCache.get(cacheKey);
    if (mem) {
      const memTtlMs = hasFailedLookup(mem.summary) ? DNS_FAILED_TTL_SEC * 1000 : DNS_MEM_TTL_MS;
      if (now - mem.ts < memTtlMs) return mem.summary;
    }

    const cachedRaw = await env.KV.get(cacheKey);
    if (cachedRaw) {
      try {
        const parsed = JSON.parse(cachedRaw) as DnsVerificationSummary;
        memDnsCache.set(cacheKey, { ts: now, summary: parsed });
        return parsed;
      } catch {
        // Ignore malformed cache
      }
    }
  }

  const summary = await verifyManifestDnsLive(manifest);
  if (!summary) return null;

  memDnsCache.set(cacheKey, { ts: now, summary });
  await env.KV.put(cacheKey, JSON.stringify(summary), {
    expirationTtl: hasFailedLookup(summary) ? DNS_FAILED_TTL_SEC : DNS_CACHE_TTL_SEC,
  });
  return summary;
}

export async function verifySigningKeyDnsApproval(
  env: DnsCacheEnv,
  manifest: ChainManifest,
  signingKeyId: string,
): Promise<{ required: boolean; approved: boolean; summary: DnsVerificationSummary | null }> {
  const domains = manifest.dnsVerificationDomains ?? [];
  const required =
    domains.length > 0 &&
    manifest.ingestionMode === 'pqc-push' &&
    manifest.requireDnsApproval !== false;

  if (!required) {
    return { required: false, approved: true, summary: null };
  }

  // First check cached DNS results; if signingKeyId isn't approved yet (e.g. fresh key rotation), do one live check
  let summary = await getManifestDnsVerification(env, manifest, false);
  if (summary) {
    const evalCached = evaluateDnsSummary({
      policy: manifest.dnsApprovalPolicy ?? 'any',
      domains: summary.domains,
      requiredKeyId: signingKeyId,
    });
    if (evalCached.approved) {
      return { required: true, approved: true, summary: evalCached };
    }
  }

  summary = await getManifestDnsVerification(env, manifest, true);
  if (!summary) {
    return { required: true, approved: false, summary: null };
  }
  const evalFresh = evaluateDnsSummary({
    policy: manifest.dnsApprovalPolicy ?? 'any',
    domains: summary.domains,
    requiredKeyId: signingKeyId,
  });
  return { required: true, approved: evalFresh.approved, summary: evalFresh };
}
