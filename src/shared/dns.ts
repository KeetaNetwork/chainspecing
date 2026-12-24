import type {
  ChainManifest,
  DnsApprovalPolicy,
  DnsDomainVerification,
  DnsVerificationSummary,
  PqcAlgorithm,
  PublisherKey,
} from './types';
import { isSupportedPqcAlg, validateSlhDsaPublicKey } from './pqc';

export const DNS_TXT_PREFIX = '_chainspecing';
export const DNS_TXT_VERSION = 'chainspecing1';

export interface ParsedDnsApprovalRecord {
  version: string;
  slug: string;
  alg: PqcAlgorithm;
  publicKeyBase64Url: string;
}

export function normalizeDomain(input: string): string {
  return input.trim().toLowerCase().replace(/\.+$/, '');
}

export function isValidDnsDomain(domain: string): boolean {
  const norm = normalizeDomain(domain);
  if (norm.length < 3 || norm.length > 253) return false;
  if (norm.includes('://') || norm.includes('/')) return false;
  const labels = norm.split('.');
  if (labels.length < 2) return false;
  return labels.every((l) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l));
}

export function getDnsRecordName(domain: string): string {
  const norm = normalizeDomain(domain);
  return norm.startsWith(`${DNS_TXT_PREFIX}.`) ? norm : `${DNS_TXT_PREFIX}.${norm}`;
}

export function formatDnsTxtRecord(params: {
  slug: string;
  alg: PqcAlgorithm;
  publicKeyBase64Url: string;
}): string {
  return `v=${DNS_TXT_VERSION}; slug=${params.slug}; alg=${params.alg}; pk=${params.publicKeyBase64Url}`;
}

/**
 * Unquote DNS TXT RDATA strings returned by DoH JSON APIs (handles multi-segment `"part1" "part2"`).
 */
export function unquoteDnsTxtData(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('"')) return trimmed;
  const parts: string[] = [];
  const regex = /"((?:\\.|[^"\\])*)"/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(trimmed)) !== null) {
    parts.push(match[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\'));
  }
  return parts.length > 0 ? parts.join('') : trimmed.replace(/^"|"$/g, '');
}

export function parseDnsTxtApproval(rawTxt: string): ParsedDnsApprovalRecord | null {
  const clean = unquoteDnsTxtData(rawTxt).trim();
  const fields: Record<string, string> = {};
  for (const segment of clean.split(';')) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
    const val = trimmed.slice(eqIdx + 1).trim();
    fields[key] = val;
  }

  if (fields.v !== DNS_TXT_VERSION) return null;
  if (!fields.slug || !fields.alg || !fields.pk) return null;
  if (!isSupportedPqcAlg(fields.alg)) return null;
  if (!validateSlhDsaPublicKey(fields.pk)) return null;

  return {
    version: fields.v,
    slug: fields.slug.toLowerCase(),
    alg: fields.alg,
    publicKeyBase64Url: fields.pk,
  };
}

export function matchTxtRecordsAgainstKeys(params: {
  slug: string;
  txtRecords: string[];
  activeKeys: PublisherKey[];
}): string[] {
  const matched = new Set<string>();
  const targetSlug = params.slug.toLowerCase();

  for (const raw of params.txtRecords) {
    const parsed = parseDnsTxtApproval(raw);
    if (!parsed || parsed.slug !== targetSlug) continue;
    for (const key of params.activeKeys) {
      if (
        key.status === 'active' &&
        key.alg === parsed.alg &&
        key.publicKeyBase64Url === parsed.publicKeyBase64Url
      ) {
        matched.add(key.id);
      }
    }
  }
  return Array.from(matched);
}

export function evaluateDnsSummary(params: {
  policy: DnsApprovalPolicy;
  domains: DnsDomainVerification[];
  requiredKeyId?: string;
}): DnsVerificationSummary {
  const verifiedDomains = params.domains.filter((d) =>
    params.requiredKeyId ? d.matchedKeyIds.includes(params.requiredKeyId) : d.verified,
  );
  const verifiedCount = verifiedDomains.length;
  const totalCount = params.domains.length;
  const approved =
    totalCount === 0
      ? false
      : params.policy === 'all'
        ? verifiedCount === totalCount
        : verifiedCount > 0;

  return {
    policy: params.policy,
    approved,
    verifiedCount,
    totalCount,
    domains: params.domains,
  };
}

interface DohJsonResponse {
  Status?: number;
  Answer?: Array<{ type?: number; data?: string }>;
}

const DOH_PROVIDERS = [
  'https://cloudflare-dns.com/dns-query',
  'https://dns.google/resolve',
];

/**
 * Returns the TXT records of `recordName` (empty when it has none), or null when no provider could answer.
 */
export async function queryTxtRecordsViaDoh(
  recordName: string,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): Promise<string[] | null> {
  for (const base of DOH_PROVIDERS) {
    try {
      const url = `${base}?name=${encodeURIComponent(recordName)}&type=TXT`;
      const res = await fetchFn(url, {
        headers: { Accept: 'application/dns-json' },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as DohJsonResponse;
      if (json.Status === 3) {
        // NXDOMAIN — record genuinely does not exist
        return [];
      }
      // SERVFAIL, REFUSED, etc. arrive as HTTP 200 but are not an answer; try the secondary provider
      if (json.Status !== 0) continue;
      const answers = (json.Answer ?? [])
        .filter((a) => a.type === 16 && typeof a.data === 'string')
        .map((a) => a.data!);
      return answers;
    } catch {
      // Fall through to secondary DoH provider
    }
  }
  return null;
}

export async function verifyManifestDnsLive(
  manifest: ChainManifest,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): Promise<DnsVerificationSummary | null> {
  const rawDomains = manifest.dnsVerificationDomains ?? [];
  if (rawDomains.length === 0) return null;

  const activeKeys = manifest.publisherKeys.filter((k) => k.status === 'active');
  const policy: DnsApprovalPolicy = manifest.dnsApprovalPolicy ?? 'any';
  const now = Date.now();

  const domains = await Promise.all(
    rawDomains.map(async (rawDomain): Promise<DnsDomainVerification> => {
      const domain = normalizeDomain(rawDomain);
      const recordName = getDnsRecordName(domain);
      const txtRecords = await queryTxtRecordsViaDoh(recordName, fetchFn);
      let lookupFailed = txtRecords === null;
      let matchedKeyIds = matchTxtRecordsAgainstKeys({
        slug: manifest.slug,
        txtRecords: txtRecords ?? [],
        activeKeys,
      });

      // Convenience fallback: also check apex <domain> TXT if _chainspecing.<domain> had no match
      if (matchedKeyIds.length === 0 && recordName !== domain) {
        const apexTxt = await queryTxtRecordsViaDoh(domain, fetchFn);
        lookupFailed ||= apexTxt === null;
        matchedKeyIds = matchTxtRecordsAgainstKeys({
          slug: manifest.slug,
          txtRecords: apexTxt ?? [],
          activeKeys,
        });
      }

      return {
        domain,
        recordName,
        verified: matchedKeyIds.length > 0,
        matchedKeyIds,
        checkedAt: now,
        ...(lookupFailed && matchedKeyIds.length === 0 ? { lookupFailed } : {}),
      };
    }),
  );

  return evaluateDnsSummary({ policy, domains });
}
