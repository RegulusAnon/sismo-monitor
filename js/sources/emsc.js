/**
 * sources/emsc.js — EMSC-CSEM (Euro-Mediterranean Seismological Centre).
 *
 * - FDSN event (JSON): https://www.seismicportal.eu/fdsn-wsevent.html
 * - WebSocket de tempo quase real: https://www.seismicportal.eu/realtime.html
 *   Cada mensagem: { action: "create" | "update", data: <GeoJSON Feature> }
 */

import { CONFIG } from '../config.js';
import { fetchJson, PERIOD_MS } from '../utils.js';

const CFG = CONFIG.sources.emsc;
const EXCLUDED = new Set(CFG.excludeEvtypes);

export function emscEventUrl(unid) {
  return `https://www.seismicportal.eu/eventdetails.html?unid=${encodeURIComponent(unid)}`;
}

/** Converte uma feature do EMSC para o formato interno. */
export function normalizeEmscFeature(f) {
  const p = f.properties || {};
  const unid = p.unid || f.id;
  const time = Date.parse(p.time);
  return {
    id: `EMSC:${unid}`,
    kind: 'quake',
    source: 'EMSC',
    time,
    updated: Date.parse(p.lastupdate) || time,
    lat: Number(p.lat),
    lon: Number(p.lon),
    depth: Number.isFinite(Number(p.depth)) ? Math.abs(Number(p.depth)) : null,
    mag: Number.isFinite(Number(p.mag)) ? Number(p.mag) : null,
    magType: p.magtype || '',
    place: p.flynn_region || '',
    url: emscEventUrl(unid),
    status: null,
    evtype: (p.evtype || '').toLowerCase(),
    usgsTsunamiFlag: false,
    pager: null,
    felt: null,
    links: [{ source: 'EMSC', url: emscEventUrl(unid) }],
  };
}

const isValid = (e) => Number.isFinite(e.time) && Number.isFinite(e.lat) && Number.isFinite(e.lon)
  && !EXCLUDED.has(e.evtype);

/** Busca eventos no FDSN do EMSC. */
export async function fetchEmsc({ minMag, period }) {
  const start = new Date(Date.now() - PERIOD_MS[period]).toISOString().slice(0, 19);
  const params = new URLSearchParams({
    format: 'json',
    starttime: start,
    minmagnitude: String(minMag),
    orderby: 'time',
    limit: String(CFG.limit),
  });
  const data = await fetchJson(`${CFG.fdsnUrl}?${params}`);
  return (data?.features || []).map(normalizeEmscFeature).filter(isValid);
}

/**
 * Cliente WebSocket com reconexão automática (backoff exponencial).
 * onEvent(evento) é chamado para cada criação/atualização recebida.
 * onStatus('live' | 'connecting' | 'error' | 'off') informa o estado.
 */
export class EmscLive {
  constructor({ onEvent, onStatus }) {
    this.onEvent = onEvent;
    this.onStatus = onStatus;
    this.ws = null;
    this.retries = 0;
    this.stopped = true;
    this.retryTimer = null;
  }

  start() {
    if (!CFG.enabled || !CFG.useWebsocket || !('WebSocket' in window)) {
      this.onStatus('off');
      return;
    }
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    if (this.ws) this.ws.close();
    this.ws = null;
    this.onStatus('off');
  }

  connect() {
    this.onStatus('connecting');
    try {
      this.ws = new WebSocket(CFG.websocketUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws.onopen = () => {
      this.retries = 0;
      this.onStatus('live');
    };
    this.ws.onmessage = (msg) => {
      try {
        const payload = JSON.parse(msg.data);
        if (!payload?.data) return;
        const ev = normalizeEmscFeature(payload.data);
        if (isValid(ev)) this.onEvent(ev, payload.action);
      } catch {
        /* mensagem malformada: ignora */
      }
    };
    this.ws.onerror = () => this.onStatus('error');
    this.ws.onclose = () => {
      this.ws = null;
      if (!this.stopped) this.scheduleReconnect();
    };
  }

  scheduleReconnect() {
    this.onStatus('error');
    const delay = Math.min(CONFIG.refresh.maxBackoffMs, 2000 * 2 ** this.retries++);
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }
}
