/**
 * sources/tsunami.js — Boletins oficiais de tsunami (NOAA / tsunami.gov).
 *
 * Feeds Atom oficiais:
 *   PTWC (Pacífico, Havaí, Caribe, internacional): https://www.tsunami.gov/events/xml/PHEBAtom.xml
 *   NTWC (EUA continental, Alasca, Canadá):        https://www.tsunami.gov/events/xml/PAAQAtom.xml
 *
 * Cada <entry> traz o último boletim de um evento: título (local), <updated>,
 * <geo:lat>/<geo:long> e um <summary> em XHTML com rótulos:
 *   Category, Bulletin Issue Time, Preliminary Magnitude, Lat/Lon, Affected Region, Note, Definition
 *
 * Ordem de tentativa: proxy CORS (se configurado) → direto (se tryDirect) → data/tsunami.json.
 */

import { CONFIG } from '../config.js';
import { fetchText, fetchJson, getCorsProxy } from '../utils.js';

const CFG = CONFIG.sources.tsunami;
const GEO_NS = 'http://www.w3.org/2003/01/geo/wgs84_pos#';
const LABELS = ['Category:', 'Bulletin Issue Time:', 'Preliminary Magnitude:', 'Lat/Lon:',
  'Affected Region:', 'Note:', 'Definition:'];

/**
 * Converte a categoria oficial num nível interno.
 * Atenção: o texto "Definition" dos boletins menciona "canceled" genericamente,
 * por isso o cancelamento só é detectado na categoria e nos títulos.
 */
export function classifyTsunami(category = '', titles = '') {
  const c = category.toLowerCase();
  if (/cancel/.test(c) || /cancel/i.test(titles)) return 'cancelled';
  if (c.includes('warning')) return 'warning';
  if (c.includes('threat')) return 'threat';
  if (c.includes('advisory')) return 'advisory';
  if (c.includes('watch')) return 'watch';
  return 'info';
}

/** Recorta o valor de cada rótulo no texto corrido do summary. */
export function sliceLabels(text) {
  const found = LABELS
    .map((label) => ({ label, pos: text.indexOf(label) }))
    .filter((x) => x.pos >= 0)
    .sort((a, b) => a.pos - b.pos);
  const out = {};
  found.forEach((x, i) => {
    const end = i + 1 < found.length ? found[i + 1].pos : text.length;
    out[x.label.replace(':', '')] = text.slice(x.pos + x.label.length, end).replace(/\s+/g, ' ').trim();
  });
  return out;
}

/** "2026.11.30 03:14:19 UTC" -> epoch ms */
function parseIssueTime(s) {
  const m = /(\d{4})[.-](\d{2})[.-](\d{2})\s+(\d{2}):(\d{2}):(\d{2})/.exec(s || '');
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
}

/** "7.5(Mwp)" -> { mag: 7.5, magType: 'Mwp' } */
function parseMagnitude(s) {
  const m = /(\d+(?:\.\d+)?)\s*(?:\(([^)]+)\))?/.exec(s || '');
  return m ? { mag: Number(m[1]), magType: m[2] || '' } : { mag: null, magType: '' };
}

/** Extrai texto do summary XHTML preservando quebras (<br/> vira espaço). */
function nodeText(node) {
  let out = '';
  node.childNodes.forEach((n) => {
    if (n.nodeType === 3) out += n.nodeValue;
    else if (n.nodeType === 1) out += (n.localName === 'br' ? ' ' : '') + nodeText(n) + ' ';
  });
  return out;
}

/** Faz o parse de um feed Atom do tsunami.gov (no navegador). */
export function parseTsunamiAtom(xmlText, center) {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('XML inválido');
  const feedTitle = doc.querySelector('feed > title')?.textContent?.trim() || '';

  return [...doc.getElementsByTagName('entry')].map((entry) => {
    const get = (tag) => entry.getElementsByTagName(tag)[0]?.textContent?.trim() || '';
    const summaryEl = entry.getElementsByTagName('summary')[0];
    const text = summaryEl ? nodeText(summaryEl) : '';
    const fields = sliceLabels(text);

    let lat = Number(entry.getElementsByTagNameNS(GEO_NS, 'lat')[0]?.textContent);
    let lon = Number(entry.getElementsByTagNameNS(GEO_NS, 'long')[0]?.textContent);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      const ll = /(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)/.exec(fields['Lat/Lon'] || '');
      if (ll) { lat = Number(ll[1]); lon = Number(ll[2]); }
    }

    const bulletinAnchor = summaryEl
      ? [...summaryEl.getElementsByTagName('a')].find((a) => /bulletin/i.test(a.textContent))
      : null;
    const links = [...entry.getElementsByTagName('link')];
    const linkBy = (re) => links.find((l) => re.test(l.getAttribute('title') || ''))?.getAttribute('href') || '';

    const title = get('title');
    const updated = Date.parse(get('updated'));
    const issue = parseIssueTime(fields['Bulletin Issue Time']);
    const { mag, magType } = parseMagnitude(fields['Preliminary Magnitude']);

    return {
      id: `TSU:${center}:${get('id') || title}`,
      kind: 'tsunami',
      center,
      category: fields.Category || '',
      level: classifyTsunami(fields.Category, `${title} ${feedTitle}`),
      title,
      messageTitle: feedTitle,
      time: Number.isFinite(issue) ? issue : updated,
      updated,
      lat, lon, mag, magType,
      region: fields['Affected Region'] || '',
      note: fields.Note || '',
      bulletinUrl: bulletinAnchor?.getAttribute('href') || linkBy(/bulletin/i) || CONFIG.officialLinks.tsunamiGov,
      capUrl: linkBy(/cap/i),
    };
  }).filter((b) => Number.isFinite(b.lat) && Number.isFinite(b.lon));
}

/** Normaliza um boletim vindo do JSON estático (gerado em Python). */
function fromStatic(b) {
  return {
    ...b,
    id: b.id.startsWith('TSU:') ? b.id : `TSU:${b.center}:${b.id}`,
    kind: 'tsunami',
    time: Date.parse(b.issueTime || b.updated),
    updated: Date.parse(b.updated),
  };
}

let directFailedAt = 0;

/**
 * Retorna { bulletins, mode, generatedAt }.
 * mode: 'proxy' | 'direct' | 'static'
 */
export async function fetchTsunami() {
  // 1) Proxy CORS (server.py ou Cloudflare) ou acesso direto: dados ao vivo
  const proxy = await getCorsProxy();
  const live = proxy || (CFG.tryDirect && Date.now() - directFailedAt > 30 * 60_000);
  if (live) {
    try {
      const results = await Promise.all(CFG.feeds.map(async (feed) => {
        const url = proxy ? proxy + encodeURIComponent(feed.url) : feed.url;
        return parseTsunamiAtom(await fetchText(url), feed.center);
      }));
      return { bulletins: results.flat(), mode: proxy ? 'proxy' : 'direct', generatedAt: Date.now() };
    } catch {
      if (!proxy) directFailedAt = Date.now();
    }
  }
  // 2) JSON gerado pela GitHub Action / server.py
  const data = await fetchJson(`${CFG.staticJson}?t=${Date.now()}`, { cache: 'no-store' });
  return {
    bulletins: (data?.bulletins || []).map(fromStatic).filter((b) => Number.isFinite(b.lat)),
    mode: 'static',
    generatedAt: Date.parse(data?.generated) || null,
  };
}
