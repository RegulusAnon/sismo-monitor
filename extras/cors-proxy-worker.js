/**
 * extras/cors-proxy-worker.js — Proxy CORS mínimo para Cloudflare Workers (plano gratuito).
 *
 * Permite que o site estático leia os feeds de tsunami (e da USP) em tempo real,
 * sem esperar a GitHub Action. SÓ repassa hosts da lista abaixo (não é um proxy aberto).
 *
 * Como publicar:
 *   1. https://dash.cloudflare.com → Workers & Pages → Create → Worker
 *   2. Cole este arquivo e clique em Deploy
 *   3. Em js/config.js:  corsProxy: 'https://SEU-WORKER.workers.dev/?url='
 *   4. (Opcional) Restrinja ALLOWED_ORIGINS ao endereço do seu site.
 */

const ALLOWED_HOSTS = ['www.tsunami.gov', 'tsunami.gov', 'moho.iag.usp.br', 'api.opentopodata.org'];
const ALLOWED_ORIGINS = ['*']; // ex.: ['https://seu-usuario.github.io']
const CACHE_SECONDS = 30;

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    const allowOrigin = ALLOWED_ORIGINS.includes('*') ? '*' : (ALLOWED_ORIGINS.includes(origin) ? origin : '');
    const cors = {
      'Access-Control-Allow-Origin': allowOrigin,
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      Vary: 'Origin',
    };

    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors });

    const target = new URL(request.url).searchParams.get('url');
    let url;
    try {
      url = new URL(target);
    } catch {
      return new Response('Parâmetro ?url= inválido', { status: 400, headers: cors });
    }
    if (url.protocol !== 'https:' || !ALLOWED_HOSTS.includes(url.hostname)) {
      return new Response('Host não permitido', { status: 403, headers: cors });
    }

    // Cache curto na borda: muitos visitantes = poucas requisições às agências.
    const cache = caches.default;
    const cacheKey = new Request(url.toString());
    let upstream = await cache.match(cacheKey);
    if (!upstream) {
      upstream = await fetch(url.toString(), { headers: { 'User-Agent': 'SismoMonitor-proxy/1.0' } });
      upstream = new Response(upstream.body, upstream);
      upstream.headers.set('Cache-Control', `public, max-age=${CACHE_SECONDS}`);
      ctx.waitUntil(cache.put(cacheKey, upstream.clone()));
    }

    const response = new Response(upstream.body, upstream);
    Object.entries(cors).forEach(([k, v]) => response.headers.set(k, v));
    return response;
  },
};
