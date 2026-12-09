import { createApiRouter } from './routes';
import {
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildOpenApiSpec,
  buildRobotsTxt,
  buildSitemapXml,
  rewriteHtmlWithSeo,
} from './seo';
import { getChainSummaries, pollAllKeetaNetworks, type Env } from './storage';

const api = createApiRouter();

function resolveOrigin(url: URL, env: Env): string {
  if (env.SITE_DOMAIN) {
    return `https://${env.SITE_DOMAIN.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
  }
  return url.origin;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname.startsWith('/api/') || pathname.startsWith('/badge/')) {
      return api.fetch(request, env, ctx);
    }

    const origin = resolveOrigin(url, env);

    // Search engine & AI-agent machine-readable discovery files
    if (pathname === '/robots.txt') {
      return new Response(buildRobotsTxt(origin), {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=3600, s-maxage=3600',
        },
      });
    }

    if (pathname === '/sitemap.xml') {
      return new Response(buildSitemapXml(origin), {
        headers: {
          'Content-Type': 'application/xml; charset=utf-8',
          'Cache-Control': 'public, max-age=3600, s-maxage=3600',
        },
      });
    }

    if (pathname === '/llms.txt') {
      return new Response(buildLlmsTxt(origin), {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=300, s-maxage=600',
        },
      });
    }

    if (pathname === '/llms-full.txt') {
      const chains = await getChainSummaries(env);
      return new Response(buildLlmsFullTxt(origin, chains), {
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Cache-Control': 'public, max-age=60, s-maxage=120, stale-while-revalidate=300',
        },
      });
    }

    if (pathname === '/openapi.json') {
      return new Response(JSON.stringify(buildOpenApiSpec(origin), null, 2), {
        headers: {
          'Content-Type': 'application/openapi+json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=3600, s-maxage=3600',
        },
      });
    }

    // Content negotiation: if an AI agent explicitly asks for text/markdown on a page route
    const accept = request.headers.get('Accept') ?? '';
    if (
      request.method === 'GET' &&
      accept.includes('text/markdown') &&
      !accept.includes('text/html') &&
      (pathname === '/' || pathname.startsWith('/chain/'))
    ) {
      const chains = await getChainSummaries(env);
      const chainMatch = pathname.match(/^\/chain\/([a-z0-9-]+)$/);
      const filtered = chainMatch ? chains.filter((c) => c.manifest.slug === chainMatch[1]) : chains;
      return new Response(buildLlmsFullTxt(origin, filtered.length ? filtered : chains), {
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Cache-Control': 'public, max-age=60, s-maxage=120',
          Vary: 'Accept',
        },
      });
    }

    // Serve static assets directly; rewrite SPA HTML responses with dynamic per-route OG/Twitter/JSON-LD tags
    const assetRes = await env.ASSETS.fetch(request);
    const contentType = assetRes.headers.get('Content-Type') ?? '';
    if (request.method === 'GET' && contentType.includes('text/html')) {
      return rewriteHtmlWithSeo(assetRes, url, env);
    }
    return assetRes;
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(pollAllKeetaNetworks(env));
  },
};
