/**
 * store.js — Une as fontes, remove duplicatas, associa boletins de tsunami
 * aos terremotos e aplica filtros/ordenação. Funções puras (fáceis de testar).
 */

import { CONFIG } from './config.js';
import { haversineKm, isInBrazil, inRegion, PERIOD_MS, tsunamiLevelInfo } from './utils.js';

const { dedupe: D, tsunamiMatch: TM, tsunamiHeuristic: TH } = CONFIG;

/** Ordem de prioridade de fonte para um evento (dentro do Brasil, USP primeiro). */
function priorityOf(ev) {
  const order = isInBrazil(ev.lat, ev.lon) ? ['USP', ...D.priority.filter((s) => s !== 'USP')] : D.priority;
  const i = order.indexOf(ev.source);
  return i < 0 ? 99 : i;
}

const PRIMARY_FIELDS = ['source', 'time', 'lat', 'lon', 'depth', 'mag', 'magType', 'place', 'url', 'status'];

/** Cria um "grupo" a partir de um evento de uma única fonte. */
function startGroup(ev) {
  return {
    ...ev,
    id: ev.id,
    memberIds: [ev.id],
    sources: [ev.source],
    links: [...ev.links],
    magnitudes: [{ source: ev.source, mag: ev.mag, magType: ev.magType }],
  };
}

/** Acrescenta ao grupo um evento de outra fonte. */
function addToGroup(group, ev) {
  group.memberIds.push(ev.id);
  group.sources.push(ev.source);
  group.links.push(...ev.links);
  group.magnitudes.push({ source: ev.source, mag: ev.mag, magType: ev.magType });
  // Informações exclusivas da USGS são preservadas, qualquer que seja a fonte principal.
  group.usgsTsunamiFlag ||= ev.usgsTsunamiFlag;
  group.pager ||= ev.pager;
  group.usgsDetail ||= ev.usgsDetail;
  group.felt ??= ev.felt;
  group.updated = Math.max(group.updated || 0, ev.updated || 0);
  // Troca a fonte principal se o novo evento tiver prioridade maior.
  if (priorityOf(ev) < priorityOf(group)) {
    PRIMARY_FIELDS.forEach((k) => { group[k] = ev[k]; });
    group.id = ev.id;
  }
}

function sameQuake(a, b) {
  if (a.sources.includes(b.source)) return false; // mesma agência = eventos distintos
  if (Math.abs(a.time - b.time) > D.maxSeconds * 1000) return false;
  if (Number.isFinite(a.mag) && Number.isFinite(b.mag) && Math.abs(a.mag - b.mag) > D.maxMagDiff) return false;
  return haversineKm(a.lat, a.lon, b.lat, b.lon) <= D.maxKm;
}

/**
 * Une listas de várias fontes num único array sem duplicatas.
 * Complexidade ~O(n·k): só compara eventos dentro da janela de tempo.
 */
export function mergeSources(lists) {
  const all = lists.flat().sort((a, b) => a.time - b.time);
  const groups = [];
  for (const ev of all) {
    let match = null;
    for (let j = groups.length - 1; j >= 0; j--) {
      const g = groups[j];
      if (ev.time - g.time > D.maxSeconds * 1000 * 2) break; // fora da janela
      if (sameQuake(g, ev)) { match = g; break; }
    }
    if (match) addToGroup(match, ev);
    else groups.push(startGroup(ev));
  }
  return groups;
}

/** Um boletim está "ativo" se o nível for de alerta e for recente. */
export function isActiveBulletin(b, now = Date.now()) {
  const info = tsunamiLevelInfo(b.level);
  const ageH = (now - (b.updated || b.time)) / 3_600_000;
  return Boolean(info?.active) && ageH <= CONFIG.sources.tsunami.activeMaxAgeHours;
}

/** Nível de tsunami "efetivo" de um terremoto (sem boletim oficial). */
function inferredTsunami(q) {
  if (q.usgsTsunamiFlag) return { level: 'possible', official: false, bulletins: [] };
  const offshore = TH.offshorePattern.test(q.place || '');
  if (Number.isFinite(q.mag) && q.mag >= TH.minMag && (q.depth ?? 0) <= TH.maxDepthKm && offshore) {
    return { level: 'heuristic', official: false, bulletins: [] };
  }
  return null;
}

/**
 * Associa boletins aos terremotos. Retorna { items, activeBulletins }:
 *  - items: terremotos (com .tsunami quando houver) + boletins não associados (kind 'tsunami');
 *  - activeBulletins: boletins de alerta recentes, para o banner.
 */
export function attachTsunami(quakes, bulletins, now = Date.now()) {
  const items = quakes.map((q) => ({ ...q, tsunami: null }));
  const standalone = [];

  for (const b of bulletins) {
    let best = null;
    let bestKm = Infinity;
    for (const q of items) {
      const dt = b.time - q.time;
      if (dt < -TM.minutesBefore * 60_000 || dt > TM.hoursAfter * 3_600_000) continue;
      if (Number.isFinite(b.mag) && Number.isFinite(q.mag) && Math.abs(b.mag - q.mag) > TM.maxMagDiff) continue;
      const km = haversineKm(b.lat, b.lon, q.lat, q.lon);
      if (km <= TM.maxKm && km < bestKm) { best = q; bestKm = km; }
    }
    if (best) {
      best.tsunami ??= { level: b.level, official: true, bulletins: [] };
      best.tsunami.bulletins.push(b);
    } else {
      standalone.push({ ...b, memberIds: [b.id], sources: [b.center], tsunami: { level: b.level, official: true, bulletins: [b] } });
    }
  }

  for (const q of items) {
    if (q.tsunami?.official) {
      // Nível efetivo = boletim mais recente (um cancelamento substitui o alerta anterior).
      q.tsunami.bulletins.sort((a, b) => (b.updated || b.time) - (a.updated || a.time));
      q.tsunami.level = q.tsunami.bulletins[0].level;
    } else {
      q.tsunami = inferredTsunami(q);
    }
  }

  const all = [...items, ...standalone];
  const activeBulletins = bulletins.filter((b) => isActiveBulletin(b, now));
  // Marca itens ligados a boletins ativos (para destaque visual).
  for (const it of all) {
    it.tsunamiActive = Boolean(it.tsunami?.official && it.tsunami.bulletins.some((b) => isActiveBulletin(b, now)));
  }
  return { items: all, activeBulletins };
}

/** Aplica filtros e calcula a distância até a referência. */
export function filterItems(items, filters, reference, now = Date.now()) {
  const cutoff = now - PERIOD_MS[filters.period];
  const minMag = Number(filters.minMag);

  return items
    .filter((it) => {
      const t = it.kind === 'tsunami' ? (it.updated || it.time) : it.time;
      if (!(t >= cutoff)) return false;
      if (it.kind === 'quake' && !((it.mag ?? -Infinity) >= minMag)) return false;
      if (filters.type === 'quake' && it.kind !== 'quake') return false;
      if (filters.type === 'tsunami' && !(it.tsunami && it.tsunami.level !== 'heuristic')) return false;
      return inRegion(it, filters.region, reference);
    })
    .map((it) => ({ ...it, distanceKm: haversineKm(reference.lat, reference.lon, it.lat, it.lon) }));
}

export function sortItems(items, sort) {
  const arr = [...items];
  if (sort === 'mag') arr.sort((a, b) => (b.mag ?? -9) - (a.mag ?? -9) || b.time - a.time);
  else if (sort === 'dist') arr.sort((a, b) => a.distanceKm - b.distanceKm);
  else arr.sort((a, b) => b.time - a.time);
  return arr;
}
