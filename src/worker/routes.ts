import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { CHAIN_MAP } from '../generated/registry';
import { SELF_REPORTED_DISCLAIMER } from '../shared/disclaimer';
import { verifySignedEnvelope } from '../shared/pqc';
import type { SignedIngestEnvelope } from '../shared/types';
import { getManifestDnsVerification, verifySigningKeyDnsApproval } from './dns-verify';
import {
  checkIngestThrottle,
  consumeNonce,
  getChainHistory,
  getChainProof,
  getChainSummaries,
  isChainBlocked,
  markIngestAccepted,
  pollAllKeetaNetworks,
  recordSample,
  refreshChainsSnapshot,
  validateIngestPayload,
  type Env,
} from './storage';

// Free, unlimited Cloudflare PoP Edge Cache (caches.default): 0 KV reads & 0 D1 reads on HIT
const EDGE_CACHE_VERSION = 'v8';

async function withEdgeCache(
  c: Context<{ Bindings: Env }>,
  edgeTtlSec: number,
  swrSec: number,
  buildResponse: () => Promise<Response>,
): Promise<Response> {
  const edgeCache = (caches as unknown as { default?: Cache }).default;
  const keyUrl = new URL(c.req.url);
  keyUrl.searchParams.set('__cv', EDGE_CACHE_VERSION);
  const cacheKey = new Request(keyUrl.toString(), { method: 'GET' });
  if (edgeCache) {
    const hit = await edgeCache.match(cacheKey);
    if (hit) {
      const cloned = new Response(hit.body, hit);
      cloned.headers.set('X-Cache', 'HIT');
      return cloned;
    }
  }

  const res = await buildResponse();
  if (res.status === 200) {
    const cachedRes = new Response(res.body, res);
    cachedRes.headers.set(
      'Cache-Control',
      `public, max-age=${Math.min(30, edgeTtlSec)}, s-maxage=${edgeTtlSec}, stale-while-revalidate=${swrSec}`,
    );
    cachedRes.headers.set('X-Cache', 'MISS');
    if (edgeCache) {
      c.executionCtx.waitUntil(edgeCache.put(cacheKey, cachedRes.clone()));
    }
    return cachedRes;
  }
  return res;
}

export function createApiRouter() {
  const app = new Hono<{ Bindings: Env }>();

  app.use('/api/*', cors());

  app.get('/api/v1/health', (c) =>
    c.json({
      ok: true,
      service: 'chainspecing.xyz',
      pqc: 'SLH-DSA-SHA2-128s / SLH-DSA-SHAKE-128s (NIST FIPS 205)',
      timestamp: Date.now(),
    }),
  );

  app.get('/api/v1/chains', async (c) =>
    withEdgeCache(c, 60, 120, async () => {
      const chains = await getChainSummaries(c.env);
      return c.json({
        disclaimer: SELF_REPORTED_DISCLAIMER,
        updatedAt: Date.now(),
        count: chains.length,
        chains,
      });
    }),
  );

  app.get('/api/v1/chains/:slug', async (c) =>
    withEdgeCache(c, 60, 120, async () => {
      const slug = c.req.param('slug');
      const manifest = CHAIN_MAP[slug];
      if (!manifest || (await isChainBlocked(c.env, manifest))) {
        return c.json({ error: 'Network not found' }, 404);
      }
      const chains = await getChainSummaries(c.env);
      const chain = chains.find((item) => item.manifest.slug === slug);
      if (!chain) {
        return c.json({ error: 'Network not found' }, 404);
      }
      return c.json({
        disclaimer: SELF_REPORTED_DISCLAIMER,
        chain,
      });
    }),
  );

  app.get('/api/v1/chains/:slug/history', async (c) => {
    const range = c.req.query('range') ?? '24h';
    const edgeTtl = range === '1h' || range === '24h' ? 60 : 300;
    return withEdgeCache(c, edgeTtl, edgeTtl * 2, async () => {
      const slug = c.req.param('slug');
      const manifest = CHAIN_MAP[slug];
      if (!manifest || (await isChainBlocked(c.env, manifest))) {
        return c.json({ error: 'Network not found' }, 404);
      }
      const points = await getChainHistory(c.env, slug, range);
      return c.json({
        disclaimer: SELF_REPORTED_DISCLAIMER,
        slug,
        range,
        points,
      });
    });
  });

  app.get('/api/v1/chains/:slug/proof', async (c) =>
    withEdgeCache(c, 60, 120, async () => {
      const slug = c.req.param('slug');
      const manifest = CHAIN_MAP[slug];
      if (!manifest || (await isChainBlocked(c.env, manifest))) {
        return c.json({ error: 'Network not found' }, 404);
      }
      const [proof, dnsVerification] = await Promise.all([
        getChainProof(c.env, slug),
        getManifestDnsVerification(c.env, manifest),
      ]);
      return c.json({
        disclaimer: SELF_REPORTED_DISCLAIMER,
        slug,
        ingestionMode: manifest.ingestionMode,
        activeKeys: manifest.publisherKeys.filter((k) => k.status === 'active'),
        dnsVerification,
        latestProof: proof,
      });
    }),
  );

  // Admin-only manual Keeta SDK refresh (public cron polls automatically; prevents spam)
  app.post('/api/v1/refresh/keeta', async (c) => {
    const token = c.env.ADMIN_TOKEN;
    const auth = c.req.header('Authorization');
    if (!token || auth !== `Bearer ${token}`) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    await pollAllKeetaNetworks(c.env);
    const chains = await getChainSummaries(c.env);
    return c.json({
      ok: true,
      refreshedAt: Date.now(),
      keetaChains: chains.filter((ch) => ch.manifest.ingestionMode === 'keeta-sdk-live'),
    });
  });

  // Post-Quantum SLH-DSA-128s Authenticated Push Endpoint (Scoped strictly to :slug)
  app.post('/api/v1/ingest/:slug', async (c) => {
    const slug = c.req.param('slug');
    const manifest = CHAIN_MAP[slug];
    if (!manifest) {
      return c.json({ error: `Unknown network "${slug}". Submit a PR to chains/${slug}/manifest.json first.` }, 404);
    }
    if (await isChainBlocked(c.env, manifest)) {
      return c.json({ error: 'Listing is suspended or removed under chainspecing.xyz Terms.' }, 403);
    }

    const nowMs = Date.now();
    const throttle = await checkIngestThrottle(c.env, slug, nowMs);
    if (!throttle.allowed) {
      c.header('Retry-After', String(throttle.retryAfterSec));
      return c.json(
        {
          error: 'Rate limit exceeded: networks may publish at most once every 30 seconds.',
          retryAfterSeconds: throttle.retryAfterSec,
        },
        429,
      );
    }

    let envelope: SignedIngestEnvelope;
    try {
      envelope = (await c.req.json()) as SignedIngestEnvelope;
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const activeKey = manifest.publisherKeys.find(
      (k) => k.id === envelope.keyId && k.status === 'active' && k.alg === envelope.alg,
    );
    if (!activeKey) {
      return c.json(
        {
          error: `Key "${envelope.keyId}" with alg "${envelope.alg}" is not an active publisher key for "${slug}".`,
        },
        403,
      );
    }

    const verification = await verifySignedEnvelope({
      routeSlug: slug,
      envelope,
      publicKeyBase64Url: activeKey.publicKeyBase64Url,
    });
    if (!verification.ok) {
      return c.json({ error: `SLH-DSA-128s verification failed: ${verification.reason}` }, 401);
    }

    const dnsCheck = await verifySigningKeyDnsApproval(c.env, manifest, activeKey.id);
    if (dnsCheck.required && !dnsCheck.approved) {
      return c.json(
        {
          error: `DNS TXT approval failed for key "${activeKey.id}" (policy: ${manifest.dnsApprovalPolicy ?? 'any'}). Publish v=chainspecing1 TXT record at _chainspecing.<domain>.`,
          dnsVerification: dnsCheck.summary,
        },
        403,
      );
    }

    const payloadError = validateIngestPayload(envelope.payload);
    if (payloadError) {
      return c.json({ error: payloadError }, 400);
    }

    const nonceAccepted = await consumeNonce(c.env, slug, envelope.nonce);
    if (!nonceAccepted) {
      return c.json({ error: 'Replay detected: nonce already used' }, 409);
    }

    const result = await recordSample({
      env: c.env,
      manifest,
      ts: nowMs,
      windowSeconds: envelope.payload.windowSeconds,
      tps: envelope.payload.tps,
      txCountWindow: envelope.payload.txCountWindow,
      bps: envelope.payload.bps ?? null,
      opsPerBlock: envelope.payload.opsPerBlock ?? null,
      rawTotalTx: envelope.payload.totalTransactions ?? null,
      rawBlockCount: envelope.payload.blockCount ?? null,
      blockTimeMs: envelope.payload.blockTimeMs ?? null,
      finalityMs: envelope.payload.finalityMs ?? null,
      settlementP50Ms: envelope.payload.settlementP50Ms ?? null,
      settlementP95Ms: envelope.payload.settlementP95Ms ?? null,
      maxTpsSustained: envelope.payload.maxTpsSustained ?? null,
      maxTpsBurst: envelope.payload.maxTpsBurst ?? null,
      representativeCount: envelope.payload.representativeCount ?? null,
      repsHealthy: envelope.payload.repsHealthy ?? null,
      repsTotal: envelope.payload.repsTotal ?? null,
      repTxSkew: envelope.payload.repTxSkew ?? null,
      source: 'pqc-push',
      proof: {
        mode: 'pqc-signed',
        alg: envelope.alg,
        keyId: envelope.keyId,
        timestamp: envelope.timestamp,
        nonce: envelope.nonce,
        payloadHash: verification.payloadHash,
        signature: envelope.signature,
        payload: envelope.payload,
      },
    });

    if (result.rateLimited) {
      const retry = result.retryAfterSec ?? 30;
      c.header('Retry-After', String(retry));
      return c.json(
        {
          error: 'Rate limit exceeded: networks may publish at most once every 30 seconds.',
          retryAfterSeconds: retry,
        },
        429,
      );
    }

    await markIngestAccepted(c.env, slug, nowMs);
    c.executionCtx.waitUntil(refreshChainsSnapshot(c.env));

    return c.json(
      {
        accepted: true,
        slug,
        alg: envelope.alg,
        keyId: envelope.keyId,
        payloadHash: verification.payloadHash,
        disclaimer: SELF_REPORTED_DISCLAIMER,
      },
      202,
    );
  });

  // Admin Kill-Switch (instant suspend/remove under /terms without waiting for a PR deploy)
  app.post('/api/v1/admin/status/:slug', async (c) => {
    const token = c.env.ADMIN_TOKEN;
    const auth = c.req.header('Authorization');
    if (!token || auth !== `Bearer ${token}`) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const slug = c.req.param('slug');
    const body = (await c.req.json()) as { status?: 'active' | 'under_review' | 'suspended' | 'removed' };
    if (!body.status || !['active', 'under_review', 'suspended', 'removed'].includes(body.status)) {
      return c.json({ error: 'Invalid status' }, 400);
    }
    if (body.status === 'active') {
      await c.env.KV.delete(`status:${slug}`);
    } else {
      await c.env.KV.put(`status:${slug}`, body.status);
    }
    c.executionCtx.waitUntil(refreshChainsSnapshot(c.env));
    return c.json({ ok: true, slug, status: body.status });
  });

  // Embeddable live SVG badge for READMEs & docs (5-minute edge cache)
  app.get('/badge/:file', async (c) =>
    withEdgeCache(c, 300, 600, async () => {
      const file = c.req.param('file') ?? '';
      const slug = file.replace(/\.svg$/i, '');
      const chains = await getChainSummaries(c.env);
      const chain = chains.find((item) => item.manifest.slug === slug);
      const label = chain ? chain.manifest.name : slug;
      const value = chain ? `${formatCompactTps(chain.realtimeTps)} · peak ${formatCompactTps(chain.maxTpsSustained)}` : 'unlisted';

      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="24" role="img" aria-label="${label}: ${value}">
  <rect width="320" height="24" rx="6" fill="#2c2a2a"/>
  <rect x="136" width="184" height="24" rx="6" fill="#ff886d"/>
  <rect x="136" width="8" height="24" fill="#ff886d"/>
  <g fill="#ffffff" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" font-weight="600">
    <text x="10" y="16">${escapeXml(label)}</text>
    <text x="146" y="16" fill="#2c2a2a">${escapeXml(value)}</text>
  </g>
</svg>`;

      return new Response(svg, {
        status: 200,
        headers: { 'Content-Type': 'image/svg+xml' },
      });
    }),
  );

  return app;
}

function formatCompactTps(v: number): string {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M TPS`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K TPS`;
  return `${v.toFixed(v < 10 ? 2 : 1)} TPS`;
}

function escapeXml(str: string): string {
  return str.replace(/[<>&'"]/g, (ch) => {
    switch (ch) {
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '&':
        return '&amp;';
      case "'":
        return '&apos;';
      case '"':
        return '&quot;';
      default:
        return ch;
    }
  });
}
