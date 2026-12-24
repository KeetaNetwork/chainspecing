import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatDnsTxtRecord, queryTxtRecordsViaDoh, verifyManifestDnsLive } from '../src/shared/dns';
import { bytesToBase64Url } from '../src/shared/pqc';
import type { ChainManifest } from '../src/shared/types';
import { getManifestDnsVerification, type DnsCacheEnv } from '../src/worker/dns-verify';

const CLOUDFLARE = 'cloudflare-dns.com';
const GOOGLE = 'dns.google';
const SERVFAIL = { Status: 2 };
const NXDOMAIN = { Status: 3 };

const publicKeyBase64Url = bytesToBase64Url(new Uint8Array(32).fill(7));
const txt = formatDnsTxtRecord({ slug: 'alpha', alg: 'SLH-DSA-SHA2-128s', publicKeyBase64Url });
const APPROVED = { Status: 0, Answer: [{ type: 16, data: `"${txt}"` }] };

function manifestFor(domain: string): ChainManifest {
  return {
    slug: 'alpha',
    dnsVerificationDomains: [domain],
    publisherKeys: [
      { id: 'k1', alg: 'SLH-DSA-SHA2-128s', publicKeyBase64Url, status: 'active', addedAt: '2026-12-14' },
    ],
  } as unknown as ChainManifest;
}

function dohFetch(replies: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL) => Response.json(replies[new URL(String(input)).host]));
}

function createKv() {
  const entries = new Map<string, { value: string; expiresAt: number }>();
  const KV = {
    get: async (key: string) => {
      const entry = entries.get(key);
      return entry && Date.now() < entry.expiresAt ? entry.value : null;
    },
    put: async (key: string, value: string, options: { expirationTtl: number }) => {
      entries.set(key, { value, expiresAt: Date.now() + options.expirationTtl * 1000 });
    },
  };
  return { KV } as unknown as DnsCacheEnv;
}

describe('DNS lookup failures', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('asks the secondary provider when the primary answers with SERVFAIL', async () => {
    const fetchFn = dohFetch({ [CLOUDFLARE]: SERVFAIL, [GOOGLE]: APPROVED });
    expect(await queryTxtRecordsViaDoh('_chainspecing.example.com', fetchFn)).toEqual([`"${txt}"`]);
  });

  it('tells a failed lookup apart from a missing record, and approves neither', async () => {
    const failed = await verifyManifestDnsLive(
      manifestFor('example.com'),
      dohFetch({ [CLOUDFLARE]: SERVFAIL, [GOOGLE]: SERVFAIL }),
    );
    expect(failed?.approved).toBe(false);
    expect(failed?.domains[0].lookupFailed).toBe(true);

    const missing = await verifyManifestDnsLive(manifestFor('example.com'), dohFetch({ [CLOUDFLARE]: NXDOMAIN }));
    expect(missing?.approved).toBe(false);
    expect(missing?.domains[0].lookupFailed).toBeUndefined();
  });

  it('checks again a minute after a failed lookup', async () => {
    const env = createKv();
    const manifest = manifestFor('failed.example.com');

    vi.stubGlobal('fetch', dohFetch({ [CLOUDFLARE]: SERVFAIL, [GOOGLE]: SERVFAIL }));
    expect((await getManifestDnsVerification(env, manifest))?.approved).toBe(false);

    vi.stubGlobal('fetch', dohFetch({ [CLOUDFLARE]: APPROVED }));
    vi.advanceTimersByTime(61_000);
    expect((await getManifestDnsVerification(env, manifest))?.approved).toBe(true);
  });

  it('still keeps a real "no record" answer for the full hour', async () => {
    const env = createKv();
    const manifest = manifestFor('missing.example.com');
    const fetchFn = dohFetch({ [CLOUDFLARE]: NXDOMAIN });
    vi.stubGlobal('fetch', fetchFn);

    await getManifestDnsVerification(env, manifest);
    const callsAfterFirst = fetchFn.mock.calls.length;
    vi.advanceTimersByTime(59 * 60_000);
    await getManifestDnsVerification(env, manifest);
    expect(fetchFn.mock.calls.length).toBe(callsAfterFirst);
  });
});
