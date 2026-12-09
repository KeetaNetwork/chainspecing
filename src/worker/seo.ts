import { CHAIN_MANIFESTS, CHAIN_MAP } from '../generated/registry';
import { SELF_REPORTED_DISCLAIMER } from '../shared/disclaimer';
import type { ChainSummary } from '../shared/types';
import { getChainSummaries, type Env } from './storage';

const DEFAULT_ORIGIN = 'https://chainspecing.xyz';

function getOrigin(url: URL, env: Env): string {
  if (env.SITE_DOMAIN) {
    return `https://${env.SITE_DOMAIN.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
  }
  return url.origin || DEFAULT_ORIGIN;
}

function fmtCompact(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(val)) return '—';
  if (val >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
  return val >= 10 ? val.toFixed(1) : val.toFixed(2);
}

function escapeAttr(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function buildRobotsTxt(origin: string): string {
  return [
    '# chainspecing.xyz — Search engines, social crawlers, and AI agents are welcome.',
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/v1/admin/',
    '',
    'User-agent: GPTBot',
    'Allow: /',
    '',
    'User-agent: ClaudeBot',
    'Allow: /',
    '',
    'User-agent: PerplexityBot',
    'Allow: /',
    '',
    'User-agent: Google-Extended',
    'Allow: /',
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    `# AI Agent Index: ${origin}/llms.txt`,
    `# OpenAPI Spec: ${origin}/openapi.json`,
    '',
  ].join('\n');
}

export function buildSitemapXml(origin: string): string {
  const today = new Date().toISOString().slice(0, 10);
  const staticUrls = [
    { loc: `${origin}/`, changefreq: 'hourly', priority: '1.0' },
    { loc: `${origin}/compare`, changefreq: 'daily', priority: '0.8' },
    { loc: `${origin}/submit`, changefreq: 'weekly', priority: '0.8' },
    { loc: `${origin}/terms`, changefreq: 'monthly', priority: '0.5' },
    { loc: `${origin}/llms.txt`, changefreq: 'daily', priority: '0.7' },
    { loc: `${origin}/openapi.json`, changefreq: 'weekly', priority: '0.6' },
  ];

  const chainUrls = CHAIN_MANIFESTS.filter((m) => m.listingStatus === 'active').map((m) => ({
    loc: `${origin}/chain/${m.slug}`,
    changefreq: 'hourly',
    priority: '0.9',
  }));

  const entries = [...staticUrls, ...chainUrls]
    .map(
      (u) =>
        `  <url>\n    <loc>${u.loc}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}

export function buildLlmsTxt(origin: string): string {
  const active = CHAIN_MANIFESTS.filter((m) => m.listingStatus === 'active');
  const chainLines = active
    .map(
      (m) =>
        `- [${m.name}](${origin}/chain/${m.slug}): ${m.category} ${m.architecture} (${m.network}) — API: ${origin}/api/v1/chains/${m.slug}`,
    )
    .join('\n');

  return `# chainspecing.xyz

> Open-source, unbiased, free-to-list blockchain performance tracker operated by keeta.com. Teams register via GitHub PR with a post-quantum SLH-DSA-128s (NIST FIPS 205) public key, declare their reporting methodology, and push live throughput and finality metrics.

## Machine-Readable Endpoints
- [Live Markdown Snapshot (all networks)](${origin}/llms-full.txt): Current TPS, Max TPS, finality, transaction totals, token prices, and methodologies in clean Markdown.
- [OpenAPI 3.1 Specification](${origin}/openapi.json): Complete schema for public read APIs and SLH-DSA-128s authenticated push ingest.
- [All Networks JSON](${origin}/api/v1/chains): Cached live JSON summaries for every active network.
- [Network History JSON](${origin}/api/v1/chains/{slug}/history?range=1h|24h|7d|30d): Rolling 30-day time-series points (TPS, BPS, ops/block, settlement latency).
- [Provenance & Signature Proof JSON](${origin}/api/v1/chains/{slug}/proof): Latest SLH-DSA-128s signed envelope or representative endpoints.
- [Embeddable SVG Badge](${origin}/badge/{slug}.svg): Live TPS & peak SVG badge.

## Active Networks
${chainLines}

## Pages
- [Leaderboard](${origin}/)
- [Compare Networks](${origin}/compare)
- [Submit Your Chain (Free via PR)](${origin}/submit)
- [Terms & Listing Policy](${origin}/terms)

## Disclaimer
${SELF_REPORTED_DISCLAIMER}
`;
}

export function buildLlmsFullTxt(origin: string, chains: ChainSummary[]): string {
  const rows = chains
    .map((c) => {
      const m = c.manifest;
      const cap = m.theoreticalTps != null ? `${fmtCompact(m.theoreticalTps)} tx/s` : (m.theoreticalTpsLabel ?? 'Uncapped');
      const price = c.market?.priceUsd != null ? `$${c.market.priceUsd.toFixed(4)}` : '—';
      const mcap = c.market?.marketCapUsd != null ? `$${fmtCompact(c.market.marketCapUsd)}` : '—';
      return `| ${m.name} (\`${m.slug}\`) | ${m.category} · ${m.architecture} · ${m.network} | ${fmtCompact(c.realtimeTps)} tx/s | ${fmtCompact(c.maxTpsSustained)} tx/s | ${cap} | ${m.finalityLabel} | ${fmtCompact(c.totalTransactions)} | ${price} (${mcap}) |`;
    })
    .join('\n');

  const details = chains
    .map((c) => {
      const m = c.manifest;
      const rm = m.reportingMethodology;
      return [
        `### ${m.name} (\`${m.slug}\`)`,
        `- URL: ${origin}/chain/${m.slug}`,
        `- JSON API: ${origin}/api/v1/chains/${m.slug}`,
        `- History API: ${origin}/api/v1/chains/${m.slug}/history?range=24h`,
        `- Category / Architecture: ${m.category} / ${m.architecture} (${m.network})`,
        `- Real-Time TPS: ${c.realtimeTps} tx/s (1H avg: ${c.realtimeTps1h} tx/s)`,
        `- Max Recorded TPS: ${c.maxTpsSustained} tx/s sustained / ${c.maxTpsBurst} tx/s burst`,
        `- Theoretical Capacity: ${m.theoreticalTps ?? m.theoreticalTpsLabel ?? 'Uncapped'}`,
        `- Finality: ${m.finalityLabel}${c.settlementP50Ms != null ? ` (P50 ${Math.round(c.settlementP50Ms)}ms, P95 ${c.settlementP95Ms != null ? Math.round(c.settlementP95Ms) : '—'}ms)` : ''}`,
        `- Total Transactions: ${c.totalTransactions.toLocaleString('en-US')}${c.totalBlocks != null ? ` across ${c.totalBlocks.toLocaleString('en-US')} blocks` : ''}`,
        c.opsPerBlock != null ? `- Parallel Ops / Block: ${c.opsPerBlock}` : null,
        c.market?.priceUsd != null
          ? `- Token (${m.symbol}): $${c.market.priceUsd} | MCap: $${c.market.marketCapUsd ?? '—'} | CoinGecko: ${c.market.coingeckoUrl}`
          : null,
        rm
          ? `- Methodology: ${rm.summary} (unit=${rm.tpsUnit}, failedTx=${rm.includesFailedTx}, voteTx=${rm.includesVoteTx}, finality=${rm.finalityModel}, source=${rm.dataSource})`
          : `- Methodology: ${m.methodologyNotes}`,
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n');

  return `# chainspecing.xyz — Live Blockchain Performance Snapshot

Updated: ${new Date().toISOString()}
Source: ${origin}/api/v1/chains

## Summary Table

| Network | Type | Real-Time TPS | Max TPS | Theoretical | Finality | Total Txns | Token (MCap) |
| :--- | :--- | ---: | ---: | ---: | :--- | ---: | ---: |
${rows}

## Network Details

${details}

## Disclaimer
${SELF_REPORTED_DISCLAIMER}
`;
}

export function buildOpenApiSpec(origin: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'chainspecing.xyz API',
      version: '1.0.0',
      description:
        'Free, open-source blockchain performance telemetry API. Public read endpoints require no authentication; network teams push SLH-DSA-128s (NIST FIPS 205) signed updates scoped to their registered slug.',
      license: { name: 'MIT', url: 'https://github.com/KeetaNetwork/chainspecing/blob/main/LICENSE' },
    },
    servers: [{ url: origin }],
    paths: {
      '/api/v1/chains': {
        get: {
          summary: 'List all active networks and live performance summaries',
          responses: { '200': { description: 'Array of ChainSummary objects' } },
        },
      },
      '/api/v1/chains/{slug}': {
        get: {
          summary: 'Get live performance summary for a single network',
          parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'ChainSummary object' }, '404': { description: 'Network not found' } },
        },
      },
      '/api/v1/chains/{slug}/history': {
        get: {
          summary: 'Get rolling time-series chart data (up to 30 days)',
          parameters: [
            { name: 'slug', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'range', in: 'query', schema: { type: 'string', enum: ['1h', '24h', '7d', '30d'], default: '24h' } },
          ],
          responses: { '200': { description: 'Array of HistoryPoint objects' } },
        },
      },
      '/api/v1/chains/{slug}/proof': {
        get: {
          summary: 'Get latest cryptographic signature or live representative proof',
          parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Latest provenance record and active SLH-DSA-128s keys' } },
        },
      },
      '/api/v1/ingest/{slug}': {
        post: {
          summary: 'Publish SLH-DSA-128s signed metrics for a registered network (throttled to 1 push / 30s)',
          parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['alg', 'keyId', 'timestamp', 'nonce', 'signature', 'payload'],
                  properties: {
                    alg: { type: 'string', enum: ['SLH-DSA-SHA2-128s', 'SLH-DSA-SHAKE-128s'] },
                    keyId: { type: 'string' },
                    timestamp: { type: 'integer', description: 'Unix ms within ±120s of server UTC' },
                    nonce: { type: 'string' },
                    signature: { type: 'string', description: 'Base64url-encoded 7,856-byte SLH-DSA-128s signature' },
                    payload: {
                      type: 'object',
                      required: ['schemaVersion', 'slug', 'windowSeconds', 'tps', 'txCountWindow'],
                    },
                  },
                },
              },
            },
          },
          responses: {
            '202': { description: 'Accepted' },
            '401': { description: 'Invalid SLH-DSA-128s signature' },
            '403': { description: 'Unauthorized key or suspended listing' },
            '429': { description: 'Throttled (max 1 push per 30 seconds)' },
          },
        },
      },
      '/badge/{slug}.svg': {
        get: {
          summary: 'Embeddable live TPS & peak SVG badge',
          parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'SVG image' } },
        },
      },
    },
  };
}

interface PageMeta {
  title: string;
  description: string;
  canonicalUrl: string;
  ogType: string;
  ogImage: string;
  jsonLd: Record<string, unknown>;
}

async function resolvePageMeta(url: URL, env: Env): Promise<PageMeta> {
  const origin = getOrigin(url, env);
  const path = url.pathname || '/';
  const ogImage = `${origin}/og-card.png`;

  const chainMatch = path.match(/^\/chain\/([a-z0-9-]+)$/);
  if (chainMatch) {
    const slug = chainMatch[1];
    const manifest = CHAIN_MAP[slug];
    if (manifest) {
      let summary: ChainSummary | undefined;
      try {
        const all = await getChainSummaries(env);
        summary = all.find((c) => c.manifest.slug === slug);
      } catch {
        // Fallback to manifest-only metadata
      }
      const peakStr = summary ? `${fmtCompact(summary.maxTpsSustained)} max TPS` : 'live TPS';
      const txStr = summary ? `${fmtCompact(summary.totalTransactions)} total txns` : '';
      const priceStr = summary?.market?.priceUsd != null ? ` · ${manifest.symbol} $${summary.market.priceUsd.toFixed(4)}` : '';
      const title = `${manifest.name} — Live TPS, Finality & Performance | chainspecing.xyz`;
      const description = `${manifest.name} (${manifest.category} · ${manifest.architecture}): ${peakStr}, ${manifest.finalityLabel} finality${txStr ? `, ${txStr}` : ''}${priceStr}. Open-source performance stats on chainspecing.xyz.`;

      return {
        title,
        description,
        canonicalUrl: `${origin}/chain/${slug}`,
        ogType: 'article',
        ogImage,
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'Dataset',
          name: `${manifest.name} Live Performance Metrics`,
          description,
          url: `${origin}/chain/${slug}`,
          license: 'https://github.com/KeetaNetwork/chainspecing/blob/main/LICENSE',
          creator: { '@type': 'Organization', name: 'chainspecing.xyz', url: origin },
          distribution: [
            {
              '@type': 'DataDownload',
              encodingFormat: 'application/json',
              contentUrl: `${origin}/api/v1/chains/${slug}`,
            },
          ],
        },
      };
    }
  }

  if (path.startsWith('/compare')) {
    return {
      title: 'Compare Blockchains Side-by-Side | chainspecing.xyz',
      description:
        'Compare live TPS, max recorded TPS, finality, parallel ops/block, and reporting methodologies across open-registry blockchains.',
      canonicalUrl: `${origin}/compare`,
      ogType: 'website',
      ogImage,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'Compare Blockchains | chainspecing.xyz',
        url: `${origin}/compare`,
      },
    };
  }

  if (path.startsWith('/submit')) {
    return {
      title: 'List Your Blockchain for Free | chainspecing.xyz',
      description:
        'Open a GitHub PR with a post-quantum SLH-DSA-128s public key and your reporting methodology to publish live throughput and finality stats for free.',
      canonicalUrl: `${origin}/submit`,
      ogType: 'website',
      ogImage,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'Submit Your Chain | chainspecing.xyz',
        url: `${origin}/submit`,
      },
    };
  }

  if (path.startsWith('/terms')) {
    return {
      title: 'Terms & Listing Policy | chainspecing.xyz',
      description:
        'Accurate reporting requirements, self-reported stats disclaimer, proof-of-stats audit rights, and listing policy for chainspecing.xyz.',
      canonicalUrl: `${origin}/terms`,
      ogType: 'website',
      ogImage,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'Terms & Listing Policy | chainspecing.xyz',
        url: `${origin}/terms`,
      },
    };
  }

  return {
    title: 'chainspecing.xyz — Open Blockchain Performance Tracker',
    description:
      'Open-source, unbiased, free-to-list blockchain throughput and finality tracker. Teams publish post-quantum SLH-DSA-128s signed stats via GitHub PR. Starting with Keeta.',
    canonicalUrl: `${origin}/`,
    ogType: 'website',
    ogImage,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'chainspecing.xyz',
      url: `${origin}/`,
      description: 'Open-source, unbiased, free-to-list blockchain performance tracker operated by keeta.com.',
      publisher: { '@type': 'Organization', name: 'Keeta', url: 'https://keeta.com' },
    },
  };
}

export async function rewriteHtmlWithSeo(assetResponse: Response, url: URL, env: Env): Promise<Response> {
  const meta = await resolvePageMeta(url, env);
  const origin = getOrigin(url, env);

  const headTags = [
    `<link rel="canonical" href="${escapeAttr(meta.canonicalUrl)}" />`,
    `<meta property="og:site_name" content="chainspecing.xyz" />`,
    `<meta property="og:type" content="${escapeAttr(meta.ogType)}" />`,
    `<meta property="og:title" content="${escapeAttr(meta.title)}" />`,
    `<meta property="og:description" content="${escapeAttr(meta.description)}" />`,
    `<meta property="og:url" content="${escapeAttr(meta.canonicalUrl)}" />`,
    `<meta property="og:image" content="${escapeAttr(meta.ogImage)}" />`,
    `<meta property="og:image:type" content="image/png" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="chainspecing.xyz — Open Blockchain Performance Tracker" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeAttr(meta.title)}" />`,
    `<meta name="twitter:description" content="${escapeAttr(meta.description)}" />`,
    `<meta name="twitter:image" content="${escapeAttr(meta.ogImage)}" />`,
    `<script type="application/ld+json">${JSON.stringify(meta.jsonLd)}</script>`,
  ].join('\n    ');

  const rewritten = new HTMLRewriter()
    .on('title', {
      element(el) {
        el.setInnerContent(meta.title);
      },
    })
    .on('meta[name="description"]', {
      element(el) {
        el.setAttribute('content', meta.description);
      },
    })
    .on('head', {
      element(el) {
        el.append(`\n    ${headTags}\n  `, { html: true });
      },
    })
    .transform(assetResponse);

  const out = new Response(rewritten.body, rewritten);
  out.headers.set('Content-Type', 'text/html; charset=utf-8');
  out.headers.set('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=120');
  out.headers.set(
    'Link',
    `<${origin}/llms.txt>; rel="alternate"; type="text/plain", <${origin}/openapi.json>; rel="describedby"; type="application/openapi+json"`,
  );
  return out;
}
