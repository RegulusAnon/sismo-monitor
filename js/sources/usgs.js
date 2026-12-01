/**
 * sources/usgs.js — USGS Earthquake Hazards Program (feeds GeoJSON em tempo real).
 *
 * Documentação: https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php
 * Os feeds são estáticos, servidos por CDN e atualizados a cada minuto — por isso
 * são preferíveis à API de consulta (fdsnws) para monitoramento contínuo.
 */

import { CONFIG } from '../config.js';
import { fetchJson } from '../utils.js';

const CFG = CONFIG.sources.usgs;

/**
 * Escolhe o menor feed que cobre o filtro (economiza banda e respeita a USGS).
 * Feeds disponíveis: {all|1.0|2.5|4.5|significant}_{hour|day|week|month}.
 */
export function pickFeed(minMag, period) {
  let level = 'all';
  if (minMag >= 4.5) level = '4.5';
  else if (minMag >= 2.5) level = '2.5';
  else if (minMag >= 1) level = '1.0';
  return `${CFG.feedBase}${level}_${period}.geojson`;
}

/** Converte uma feature GeoJSON da USGS para o formato interno do app. */
export function normalizeUsgsFeature(f) {
  const p = f.properties || {};
  const [lon, lat, depth] = f.geometry?.coordinates || [];
  return {
    id: `USGS:${f.id}`,
    kind: 'quake',
    source: 'USGS',
    time: p.time,
    updated: p.updated,
    lat,
    lon,
    depth: Number.isFinite(depth) ? depth : null,
    mag: Number.isFinite(p.mag) ? p.mag : null,
    magType: p.magType || '',
    place: p.place || p.title || '',
    url: p.url,
    /** GeoJSON de detalhe (erros de localização, mecanismo focal, ShakeMap…), lido só ao abrir o evento. */
    usgsDetail: p.detail || null,
    status: p.status || null,
    eventType: p.type || 'earthquake',
    usgsTsunamiFlag: p.tsunami === 1,
    pager: p.alert || null,
    felt: Number.isFinite(p.felt) ? p.felt : null,
    links: [{ source: 'USGS', url: p.url }],
  };
}

/** Busca e normaliza os terremotos da USGS para os filtros dados. */
export async function fetchUsgs({ minMag, period }) {
  const url = pickFeed(minMag, period);
  const data = await fetchJson(url);
  const exclude = new Set(CFG.excludeTypes);
  return (data?.features || [])
    .map(normalizeUsgsFeature)
    .filter((e) => Number.isFinite(e.lat) && Number.isFinite(e.lon) && !exclude.has(e.eventType));
}
