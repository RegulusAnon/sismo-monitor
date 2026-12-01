/**
 * sources/usp.js — Centro de Sismologia da USP / Rede Sismográfica Brasileira (RSBR).
 *
 * Serviço SeisComP FDSNWS em formato texto (pipe-separated):
 *   https://moho.iag.usp.br/fdsnws/event/1/query?format=text&...
 *
 * Como o servidor pode não liberar CORS, a estratégia é:
 *   1. tentar direto (se tryDirect = true e não falhou nos últimos 30 min);
 *   2. senão, usar data/usp.json gerado pela GitHub Action ou pelo server.py.
 */

import { CONFIG } from '../config.js';
import { fetchText, fetchJson, PERIOD_MS } from '../utils.js';

const CFG = CONFIG.sources.usp;
const DIRECT_RETRY_MS = 30 * 60_000;
let directFailedAt = 0;

export function uspEventUrl(eventId) {
  return `${CFG.fdsnUrl}?eventid=${encodeURIComponent(eventId)}&format=text`;
}

/** Converte um registro (já com chaves normalizadas) para o formato interno. */
function toEvent(r) {
  const time = Date.parse(r.time);
  const mag = Number(r.mag);
  const depth = Number(r.depth);
  return {
    id: `USP:${r.id}`,
    kind: 'quake',
    source: 'USP',
    time,
    updated: time,
    lat: Number(r.lat),
    lon: Number(r.lon),
    depth: Number.isFinite(depth) ? depth : null,
    mag: Number.isFinite(mag) ? mag : null,
    magType: r.magType || '',
    place: r.place || '',
    url: uspEventUrl(r.id),
    status: null,
    usgsTsunamiFlag: false,
    pager: null,
    felt: null,
    links: [{ source: 'USP', url: uspEventUrl(r.id) }],
  };
}

/**
 * Faz o parse do formato texto do FDSN:
 * #EventID|Time|Latitude|Longitude|Depth/km|Author|Catalog|Contributor|ContributorID|MagType|Magnitude|MagAuthor|EventLocationName|EventType
 * As colunas são lidas pelo cabeçalho, então mudanças de ordem não quebram o parser.
 */
export function parseFdsnText(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const header = lines[0].replace(/^#/, '').split('|').map((h) => h.trim().toLowerCase());
  const col = (name) => header.findIndex((h) => h.startsWith(name));
  const idx = {
    id: col('eventid'), time: col('time'), lat: col('latitude'), lon: col('longitude'),
    depth: col('depth'), magType: col('magtype'), mag: col('magnitude'), place: col('eventlocationname'),
    type: col('eventtype'),
  };
  return lines.slice(1).map((line) => {
    const f = line.split('|');
    const time = f[idx.time]?.trim() || '';
    return {
      id: f[idx.id]?.trim(),
      time: /Z|[+-]\d\d:?\d\d$/.test(time) ? time : `${time}Z`, // FDSN usa UTC sem sufixo
      lat: f[idx.lat], lon: f[idx.lon], depth: f[idx.depth],
      magType: f[idx.magType]?.trim(), mag: f[idx.mag], place: f[idx.place]?.trim(),
      type: idx.type >= 0 ? (f[idx.type] || '').trim().toLowerCase() : '',
    };
  }).filter((r) => r.id && !/explosion|quarry|blast/.test(r.type));
}

async function fetchDirect({ minMag, period }) {
  const params = new URLSearchParams({
    format: 'text',
    starttime: new Date(Date.now() - PERIOD_MS[period]).toISOString().slice(0, 19),
    minmagnitude: String(minMag),
    orderby: 'time',
  });
  return parseFdsnText(await fetchText(`${CFG.fdsnUrl}?${params}`)).map(toEvent);
}

async function fetchStatic() {
  const data = await fetchJson(`${CFG.staticJson}?t=${Date.now()}`, { cache: 'no-store' });
  return (data?.events || []).map(toEvent);
}

/**
 * Retorna { events, mode } onde mode = 'direct' | 'static'.
 * Filtra localmente período/magnitude (o JSON estático cobre 7 dias, M ≥ 0).
 */
export async function fetchUsp({ minMag, period }) {
  const cutoff = Date.now() - PERIOD_MS[period];
  const keep = (e) => Number.isFinite(e.time) && e.time >= cutoff
    && Number.isFinite(e.lat) && Number.isFinite(e.lon) && (e.mag ?? 0) >= minMag;

  if (CFG.tryDirect && Date.now() - directFailedAt > DIRECT_RETRY_MS) {
    try {
      return { events: (await fetchDirect({ minMag, period })).filter(keep), mode: 'direct' };
    } catch {
      directFailedAt = Date.now(); // provável bloqueio de CORS: usa o cache por 30 min
    }
  }
  return { events: (await fetchStatic()).filter(keep), mode: 'static' };
}
