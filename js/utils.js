/**
 * utils.js — Funções puras e auxiliares compartilhadas (geo, formatação, rede, storage).
 */

import { CONFIG } from './config.js';
import { t, locale } from './i18n.js';

// ---------------------------------------------------------------------------
// Geografia
// ---------------------------------------------------------------------------

const EARTH_RADIUS_KM = 6371;
const toRad = (d) => (d * Math.PI) / 180;

/** Distância em km entre dois pontos (fórmula de haversine). */
export function haversineKm(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Ponto dentro de polígono (ray casting). polygon = [[lon, lat], ...]. */
export function pointInPolygon(lon, lat, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const intersects = (yi > lat) !== (yj > lat)
      && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function inBbox(lon, lat, [minLon, minLat, maxLon, maxLat]) {
  return lon >= minLon && lon <= maxLon && lat >= minLat && lat <= maxLat;
}

/** Indica se o evento pertence à região do filtro. */
export function inRegion(ev, regionId, reference) {
  const region = CONFIG.regions.find((r) => r.id === regionId);
  if (!region || region.id === 'global') return true;
  if (region.id === 'near_reference') {
    return haversineKm(ev.lat, ev.lon, reference.lat, reference.lon) <= CONFIG.nearRadiusKm;
  }
  if (region.polygon) return pointInPolygon(ev.lon, ev.lat, region.polygon);
  if (region.bbox) {
    return inBbox(ev.lon, ev.lat, region.bbox) || (region.wrapBbox ? inBbox(ev.lon, ev.lat, region.wrapBbox) : false);
  }
  return true;
}

const BRAZIL = CONFIG.regions.find((r) => r.id === 'brazil');
export const isInBrazil = (lat, lon) => (BRAZIL ? pointInPolygon(lon, lat, BRAZIL.polygon) : false);

// ---------------------------------------------------------------------------
// Magnitude / níveis
// ---------------------------------------------------------------------------

export function magColor(mag) {
  const m = Number.isFinite(mag) ? mag : -1;
  return CONFIG.magScale.find((s) => m >= s.min).color;
}

/** Raio do marcador no mapa (px), cresce de forma não-linear com a magnitude. */
export function magRadius(mag) {
  const m = Number.isFinite(mag) ? Math.max(mag, 0) : 0;
  return Math.max(3, Math.min(40, 2 + m ** 1.75));
}

/** Classe CSS de destaque: '', 'strong' (≥5) ou 'major' (≥6). */
export function magClass(mag) {
  if (!Number.isFinite(mag)) return '';
  if (mag >= CONFIG.thresholds.major) return 'major';
  if (mag >= CONFIG.thresholds.strong) return 'strong';
  return '';
}

export function tsunamiLevelInfo(level) {
  return CONFIG.tsunamiLevels[level] || null;
}

// ---------------------------------------------------------------------------
// Formatação
// ---------------------------------------------------------------------------

export function formatMag(mag) {
  if (!Number.isFinite(mag)) return '?';
  return mag.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function formatNumber(n, digits = 0) {
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString(locale(), { maximumFractionDigits: digits });
}

export function formatDateTime(ms, { utc = false } = {}) {
  if (!Number.isFinite(ms)) return '—';
  return new Intl.DateTimeFormat(locale(), {
    dateStyle: 'short',
    timeStyle: 'medium',
    timeZone: utc ? 'UTC' : undefined,
  }).format(new Date(ms)) + (utc ? ' UTC' : '');
}

/** "há 5 min", "há 2 h"… */
export function formatAgo(ms, now = Date.now()) {
  if (!Number.isFinite(ms)) return '—';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 10) return t('justNow');
  if (s < 60) return t('secondsAgo', { n: s });
  const m = Math.floor(s / 60);
  if (m < 60) return t('minutesAgo', { n: m });
  const h = Math.floor(m / 60);
  if (h < 48) return t('hoursAgo', { n: h });
  return t('daysAgo', { n: Math.floor(h / 24) });
}

/** Letras dos hemisférios no idioma atual (em português: L = leste, O = oeste). */
function hemis(lat, lon) {
  const pt = locale() === 'pt-BR';
  return [lat >= 0 ? 'N' : 'S', lon >= 0 ? (pt ? 'L' : 'E') : (pt ? 'O' : 'W')];
}

/** "20,420° S, 71,200° O" */
export function formatCoords(lat, lon, digits = 3) {
  const [ns, ew] = hemis(lat, lon);
  const f = (v) => Math.abs(v).toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${f(lat)}° ${ns}, ${f(lon)}° ${ew}`;
}

/** Graus decimais → graus, minutos e segundos: "20° 25′ 12″ S, 71° 12′ 00″ O" */
export function formatDMS(lat, lon) {
  const [ns, ew] = hemis(lat, lon);
  const dms = (v) => {
    const abs = Math.abs(v);
    let d = Math.floor(abs);
    let m = Math.floor((abs - d) * 60);
    let s = Math.round(((abs - d) * 60 - m) * 60);
    if (s === 60) { s = 0; m += 1; }
    if (m === 60) { m = 0; d += 1; }
    return `${d}° ${String(m).padStart(2, '0')}′ ${String(s).padStart(2, '0')}″`;
  };
  return `${dms(lat)} ${ns}, ${dms(lon)} ${ew}`;
}

/** Coordenadas em decimal "puro" (para copiar/colar em outros sistemas). */
export const plainCoords = (lat, lon) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;

/** Azimute (graus) → ponto cardeal de 16 direções no idioma atual. */
export function compassPoint(azimuth) {
  const pt = ['N', 'NNE', 'NE', 'ENE', 'L', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
  const en = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const i = Math.round((((azimuth % 360) + 360) % 360) / 22.5) % 16;
  return (locale() === 'pt-BR' ? pt : en)[i];
}

/**
 * Pontos de um arco de círculo máximo (a rota mais curta sobre a esfera), para desenhar
 * a linha "referência → epicentro". As longitudes saem "desembrulhadas" (contínuas),
 * para a linha não atravessar o mapa inteiro ao cruzar o antimeridiano.
 */
export function greatCirclePoints(lat1, lon1, lat2, lon2, n = 64) {
  const φ1 = toRad(lat1); const λ1 = toRad(lon1);
  const φ2 = toRad(lat2); const λ2 = toRad(lon2);
  const d = haversineKm(lat1, lon1, lat2, lon2) / EARTH_RADIUS_KM;
  if (d < 1e-9) return [[lat1, lon1]];
  const pts = [];
  let prevLon = lon1;
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(φ1) * Math.cos(λ1) + B * Math.cos(φ2) * Math.cos(λ2);
    const y = A * Math.cos(φ1) * Math.sin(λ1) + B * Math.cos(φ2) * Math.sin(λ2);
    const z = A * Math.sin(φ1) + B * Math.sin(φ2);
    const lat = (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI;
    let lon = (Math.atan2(y, x) * 180) / Math.PI;
    while (lon - prevLon > 180) lon -= 360;
    while (lon - prevLon < -180) lon += 360;
    prevLon = lon;
    pts.push([lat, lon]);
  }
  return pts;
}

/** Escapa texto externo antes de inserir em HTML (proteção contra XSS). */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

/** Só aceita URLs http(s) vindas de dados externos. */
export function safeUrl(url) {
  try {
    const u = new URL(url, location.href);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Tempo
// ---------------------------------------------------------------------------

export const PERIOD_MS = { hour: 3_600_000, day: 86_400_000, week: 604_800_000 };

// ---------------------------------------------------------------------------
// Rede
// ---------------------------------------------------------------------------

export class HttpError extends Error {
  constructor(status, url) {
    super(`HTTP ${status} em ${url}`);
    this.status = status;
  }
}

/**
 * fetch com timeout. Retorna o Response (já validado) ou lança erro.
 * 204 (FDSN "sem dados") é considerado sucesso.
 */
export async function fetchWithTimeout(url, { timeoutMs = CONFIG.requestTimeoutMs, ...opts } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    if (!res.ok && res.status !== 204) throw new HttpError(res.status, url);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJson(url, opts) {
  const res = await fetchWithTimeout(url, opts);
  if (res.status === 204) return null;
  return res.json();
}

export async function fetchText(url, opts) {
  const res = await fetchWithTimeout(url, opts);
  if (res.status === 204) return '';
  return res.text();
}

// ---------------------------------------------------------------------------
// Proxy CORS (ver CONFIG.corsProxy)
// ---------------------------------------------------------------------------

let proxyPromise = null;

/**
 * Resolve o prefixo do proxy CORS uma única vez.
 * Em 'auto', pergunta ao servidor que entregou a página se ele é o server.py
 * (rota proxy/ping). No GitHub Pages isso dá 404 e o proxy fica desligado.
 */
export function getCorsProxy() {
  proxyPromise ??= (async () => {
    const cfg = CONFIG.corsProxy;
    if (!cfg) return '';
    if (cfg !== 'auto') return cfg;
    if (/\.github\.io$/.test(location.hostname)) return ''; // GitHub Pages nunca tem o server.py
    try {
      const res = await fetchWithTimeout('proxy/ping', { timeoutMs: 3000, cache: 'no-store' });
      return (await res.text()).trim() === 'sismo-proxy' ? new URL('proxy?url=', location.href).href : '';
    } catch {
      return '';
    }
  })();
  return proxyPromise;
}

/** Monta a URL passando pelo proxy (se houver). */
export async function proxied(url) {
  const proxy = await getCorsProxy();
  return proxy ? proxy + encodeURIComponent(url) : url;
}

// ---------------------------------------------------------------------------
// Armazenamento local (pode falhar em modo privado / iframes — sempre com try/catch)
// ---------------------------------------------------------------------------

const STORAGE_PREFIX = 'sismo-monitor:';

export function loadPref(key, fallback) {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function savePref(key, value) {
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
  } catch {
    /* armazenamento indisponível: preferência vale só para esta sessão */
  }
}

/** Debounce simples. */
export function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}
