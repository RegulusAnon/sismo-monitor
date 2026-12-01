/**
 * app.js — Ponto de entrada: estado, ciclo de atualização, eventos da interface.
 *
 * Fluxo:
 *   fontes (usgs/emsc/usp/tsunami) → mergeSources → attachTsunami → filterItems/sortItems
 *   → ui (lista, banner, resumo) + map (marcadores) + notificações de eventos novos.
 */

import { CONFIG } from './config.js';
import { t, setLang, getLang, applyStaticTranslations } from './i18n.js';
import { loadPref, savePref, debounce, PERIOD_MS, formatMag, formatAgo } from './utils.js';
import { fetchUsgs } from './sources/usgs.js';
import { fetchEmsc, EmscLive } from './sources/emsc.js';
import { fetchUsp } from './sources/usp.js';
import { fetchTsunami } from './sources/tsunami.js';
import { mergeSources, attachTsunami, filterItems, sortItems, isActiveBulletin } from './store.js';
import { QuakeMap, LocatorMap } from './map.js';
import {
  fetchNearbyPlaces, fetchRegions, fetchElevation, fetchUsgsDetail, plateInfo, loadPlateBoundaries,
} from './location.js';
import * as ui from './ui.js';
import { unlockAudio, playAlert, requestBrowserPermission, browserNotify, toast, bumpTitle } from './notify.js';

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------

const state = {
  filters: { ...CONFIG.defaultFilters, ...loadPref('filters', {}) },
  notify: { ...CONFIG.notifyDefaults, ...loadPref('notify', {}) },
  reference: null,
  raw: { USGS: [], EMSC: [], USP: [] },
  emscLive: new Map(),        // eventos recebidos pelo WebSocket
  bulletins: [],
  items: [],                  // todos os itens já fundidos
  activeBulletins: [],
  view: [],                   // itens filtrados e ordenados
  limit: CONFIG.listPageSize,
  selectedId: null,
  health: {},
  failures: {},               // falhas seguidas por fonte (para backoff)
  nextAllowed: {},
  lastUpdate: 0,
  nextUpdate: 0,
  timer: null,
  seenQuakes: new Set(),
  seenBulletins: new Set(),
  baselineDone: false,        // primeira carga não dispara alertas
  pendingHash: decodeURIComponent(location.hash.replace(/^#ev=/, '')) || null,
  locator: null,              // mini mapa-múndi do painel de detalhes
  detailToken: 0,             // descarta respostas de um evento que já foi fechado
};

let map;
let emscLive;

// ---------------------------------------------------------------------------
// Referência para distâncias (localização do usuário ou cidade padrão)
// ---------------------------------------------------------------------------

function loadReference() {
  const saved = loadPref('reference', null);
  const ref = saved && Number.isFinite(saved.lat) ? saved : { ...CONFIG.defaultReference, isUser: false };
  ref.label = ref.isUser ? t('myLocation') : ref.name;
  state.reference = ref;
}

function updateReferenceHint() {
  document.getElementById('reference-hint').textContent = t('referenceIs', { name: state.reference.label });
}

function useMyLocation() {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      // Arredonda (~1 km) por privacidade; o valor fica só no seu navegador.
      const ref = {
        name: t('myLocation'),
        lat: Math.round(pos.coords.latitude * 100) / 100,
        lon: Math.round(pos.coords.longitude * 100) / 100,
        isUser: true,
      };
      savePref('reference', ref);
      loadReference();
      map.setReference(state.reference);
      updateReferenceHint();
      recompute();
    },
    () => toast(t('geoDenied', { name: CONFIG.defaultReference.name }), { level: 'warn' }),
    { enableHighAccuracy: false, timeout: 10_000, maximumAge: 600_000 },
  );
}

// ---------------------------------------------------------------------------
// Saúde das fontes + backoff
// ---------------------------------------------------------------------------

function setHealth(name, patch) {
  state.health[name] = { ...(state.health[name] || {}), ...patch };
  ui.renderStatus(state.health);
}

function canFetch(name) {
  return Date.now() >= (state.nextAllowed[name] || 0);
}

function markSuccess(name) {
  state.failures[name] = 0;
  state.nextAllowed[name] = 0;
}

function markFailure(name, err) {
  const n = (state.failures[name] || 0) + 1;
  state.failures[name] = n;
  const delay = Math.min(CONFIG.refresh.maxBackoffMs, CONFIG.refresh.earthquakesMs * 2 ** (n - 1));
  state.nextAllowed[name] = Date.now() + delay;
  setHealth(name, { state: 'error', extra: err?.message?.slice(0, 80) });
  if (n === 1) toast(t('fetchFailed', { name }), { level: 'warn' });
  console.warn(`[${name}]`, err);
}

// ---------------------------------------------------------------------------
// Busca de dados
// ---------------------------------------------------------------------------

/** Atualiza uma fonte de terremotos, mantendo os dados anteriores se falhar. */
async function updateQuakeSource(name, fn) {
  if (!canFetch(name)) return;
  setHealth(name, { state: state.raw[name].length ? state.health[name]?.state : 'loading' });
  try {
    const result = await fn();
    const events = Array.isArray(result) ? result : result.events;
    state.raw[name] = events;
    markSuccess(name);
    setHealth(name, { state: result.mode === 'static' ? 'static' : 'ok', count: events.length, extra: '' });
  } catch (err) {
    markFailure(name, err);
  }
}

async function updateTsunami() {
  const name = 'Tsunami';
  if (!canFetch(name)) return;
  try {
    const { bulletins, mode, generatedAt } = await fetchTsunami();
    state.bulletins = bulletins;
    markSuccess(name);
    const ageMin = generatedAt ? Math.round((Date.now() - generatedAt) / 60_000) : null;
    setHealth(name, {
      state: mode === 'static' ? 'static' : 'ok',
      count: bulletins.length,
      extra: mode === 'static' && ageMin != null ? t('staleTsunami', { min: ageMin }) : '',
    });
  } catch (err) {
    markFailure(name, err);
  }
}

async function refreshAll() {
  clearTimeout(state.timer);
  const params = { minMag: Number(state.filters.minMag), period: state.filters.period };
  const { usgs, emsc, usp, tsunami } = CONFIG.sources;

  await Promise.all([
    usgs.enabled && updateQuakeSource('USGS', () => fetchUsgs(params)),
    emsc.enabled && updateQuakeSource('EMSC', () => fetchEmsc(params)),
    usp.enabled && updateQuakeSource('USP', () => fetchUsp(params)),
    tsunami.enabled && updateTsunami(),
  ]);

  state.lastUpdate = Date.now();
  recompute();
  scheduleNext();
}

function scheduleNext() {
  const slow = document.hidden && !state.notify.sound && !state.notify.browser;
  const interval = slow ? CONFIG.refresh.hiddenTabMs : Math.min(CONFIG.refresh.earthquakesMs, CONFIG.refresh.tsunamiMs);
  state.nextUpdate = Date.now() + interval;
  state.timer = setTimeout(refreshAll, interval);
}

// ---------------------------------------------------------------------------
// WebSocket do EMSC (eventos chegam entre um polling e outro)
// ---------------------------------------------------------------------------

function onLiveEvent(ev) {
  if ((ev.mag ?? -Infinity) < Number(state.filters.minMag)) return;
  state.emscLive.set(ev.id, ev);
  recomputeSoon();
}

/** Junta FDSN + WebSocket do EMSC (o WebSocket pode trazer versões mais novas). */
function emscCombined() {
  const cutoff = Date.now() - PERIOD_MS[state.filters.period];
  const byId = new Map(state.raw.EMSC.map((e) => [e.id, e]));
  for (const [id, ev] of state.emscLive) {
    if (ev.time < cutoff) { state.emscLive.delete(id); continue; }
    const old = byId.get(id);
    if (!old || (ev.updated || 0) >= (old.updated || 0)) byId.set(id, ev);
  }
  return [...byId.values()];
}

// ---------------------------------------------------------------------------
// Recalcular visão
// ---------------------------------------------------------------------------

function recompute() {
  const quakes = mergeSources([state.raw.USGS, emscCombined(), state.raw.USP]);
  const { items, activeBulletins } = attachTsunami(quakes, state.bulletins);
  state.items = items;
  state.activeBulletins = activeBulletins;
  render();
  detectNew();
  openPendingHash();
}

const recomputeSoon = debounce(recompute, 600);

function render() {
  state.view = sortItems(filterItems(state.items, state.filters, state.reference), state.filters.sort);
  renderListOnly();
  ui.renderCount(state.view.length);
  ui.renderSummary(state.view);
  ui.renderBanner(state.activeBulletins, selectById);
  map.render(state.view);
}

/** Só a lista (usado para atualizar os tempos relativos sem redesenhar o mapa). */
function renderListOnly() {
  const hasMore = ui.renderList(state.view, { limit: state.limit, reference: state.reference, selectedId: state.selectedId });
  document.getElementById('btn-more').hidden = !hasMore;
}

// ---------------------------------------------------------------------------
// Alertas de eventos novos
// ---------------------------------------------------------------------------

function detectNew() {
  const now = Date.now();
  const maxAge = state.notify.maxAgeMinutes * 60_000;
  const newQuakes = [];

  // Terremotos: respeitam os filtros atuais (região, tipo, magnitude) + limite do alerta.
  for (const it of state.view) {
    if (it.kind !== 'quake') continue;
    const isNew = !it.memberIds.some((id) => state.seenQuakes.has(id));
    it.memberIds.forEach((id) => state.seenQuakes.add(id));
    if (isNew && state.baselineDone && now - it.time <= maxAge && it.mag >= state.notify.threshold) {
      newQuakes.push(it);
    }
  }

  // Tsunami: sempre global; dispara quando surge um boletim novo/atualizado de nível ativo.
  const newBulletins = [];
  for (const b of state.bulletins) {
    const key = `${b.id}|${b.level}|${b.updated}`;
    if (state.seenBulletins.has(key)) continue;
    state.seenBulletins.add(key);
    if (state.baselineDone && (isActiveBulletin(b, now) || b.level === 'cancelled')) newBulletins.push(b);
  }

  state.baselineDone = true;

  for (const q of newQuakes.slice(0, 3)) {
    const title = t('newQuake', { mag: formatMag(q.mag) });
    alertUser(title, `${q.place} · ${formatAgo(q.time)}`, 'quake', q.id);
  }
  if (newQuakes.length > 3) bumpTitle(newQuakes.length - 3);

  for (const b of newBulletins) {
    const title = t('newTsunami', { level: t(`tsu_${b.level}`) });
    const body = `${b.title} · ${b.center}`;
    if (b.level === 'cancelled') {
      toast(`${title} — ${body}`, { level: 'info', onClick: () => selectById(b.id) });
    } else if (state.notify.tsunami) {
      alertUser(title, body, 'tsunami', b.id);
    }
  }
}

function alertUser(title, body, kind, id) {
  bumpTitle();
  toast(`${title} — ${body}`, { level: kind === 'tsunami' ? 'danger' : 'warn', timeoutMs: 15_000, onClick: () => selectById(id) });
  if (state.notify.sound) playAlert(kind);
  if (state.notify.browser) browserNotify(title, body, { tag: id, onClick: () => selectById(id) });
}

// ---------------------------------------------------------------------------
// Seleção / detalhes
// ---------------------------------------------------------------------------

function findItem(id) {
  return state.view.find((i) => i.memberIds.includes(id))
    || state.items.find((i) => i.memberIds.includes(id) || i.tsunami?.bulletins?.some((b) => b.id === id));
}

function selectById(id) {
  const it = findItem(id);
  if (!it) return;
  state.selectedId = it.id;
  const withDistance = it.distanceKm != null ? it : filterItems([it], { ...state.filters, period: 'week', minMag: -10, region: 'global', type: 'all' }, state.reference)[0] || it;
  ui.renderDetails(withDistance, state.reference);
  initLocationPanel(withDistance);
  map.focus(it, state.reference);
  history.replaceState(null, '', `#ev=${encodeURIComponent(it.id)}`);
  document.querySelectorAll('.event-card.selected').forEach((el) => el.classList.remove('selected'));
  document.querySelector(`.card-btn[data-id="${CSS.escape(it.id)}"]`)?.parentElement.classList.add('selected');
}

/**
 * Painel "Onde foi o sismo": cria o mini mapa-múndi e carrega, em paralelo,
 * os dados do local. Cada bloco é preenchido assim que chega; se o usuário
 * abrir outro evento no meio do caminho, as respostas antigas são descartadas.
 */
function initLocationPanel(item) {
  const token = ++state.detailToken;
  const alive = () => token === state.detailToken;
  const { lat, lon } = item;

  state.locator?.destroy();
  state.locator = null;
  const el = document.getElementById('locator-map');
  try {
    if (el) state.locator = new LocatorMap(el, item, state.reference);
  } catch (err) {
    console.warn('[mini mapa]', err); // os demais dados do local carregam mesmo sem o mapa
  }
  setTimeout(() => alive() && state.locator?.invalidateSize(), 80);

  fetchNearbyPlaces(lat, lon)
    .then((places) => { if (!alive()) return; ui.fillPlaces(places); state.locator?.addPlaces(places); })
    .catch(() => alive() && ui.fillUnavailable(['loc-cities']));

  fetchRegions(lat, lon)
    .then((r) => alive() && ui.fillRegions(r))
    .catch(() => alive() && ui.fillUnavailable(['loc-region']));

  plateInfo(lat, lon)
    .then((p) => alive() && ui.fillPlate(p))
    .catch(() => alive() && ui.fillUnavailable(['loc-plate', 'loc-boundary']));

  loadPlateBoundaries()
    .then((geo) => alive() && state.locator?.addBoundaries(geo))
    .catch(() => { /* mapa segue sem as placas */ });

  fetchElevation(lat, lon)
    .then((e) => alive() && ui.fillElevation(e, item))
    .catch(() => alive() && ui.fillUnavailable(['loc-terrain']));

  if (item.usgsDetail) {
    fetchUsgsDetail(item.usgsDetail)
      .then((d) => alive() && ui.fillTech(d, item))
      .catch(() => { /* sem dados técnicos: a seção continua oculta */ });
  }
}

function closeDetails() {
  document.getElementById('details').hidden = true;
  state.selectedId = null;
  state.detailToken++;
  state.locator?.destroy();
  state.locator = null;
  map.clearSelection();
  history.replaceState(null, '', location.pathname + location.search);
}

function openPendingHash() {
  if (!state.pendingHash) return;
  if (findItem(state.pendingHash)) {
    selectById(state.pendingHash);
    state.pendingHash = null;
  }
}

// ---------------------------------------------------------------------------
// Ligação com a interface
// ---------------------------------------------------------------------------

function syncFilterInputs() {
  const f = state.filters;
  document.getElementById('f-minmag').value = f.minMag;
  ui.populateRegions(f.region);
  document.getElementById('f-period').value = f.period;
  document.getElementById('f-type').value = f.type;
  document.getElementById('f-sort').value = f.sort;
  document.getElementById('f-plates').checked = Boolean(f.plates);
  document.getElementById('f-grid').checked = f.grid !== false;
}

function syncNotifyInputs() {
  const n = state.notify;
  document.getElementById('opt-sound').checked = n.sound;
  document.getElementById('opt-browser').checked = n.browser && ('Notification' in window) && Notification.permission === 'granted';
  document.getElementById('opt-tsunami').checked = n.tsunami;
  document.getElementById('opt-threshold').value = n.threshold;
}

function bindFilters() {
  const refetchKeys = new Set(['minMag', 'period']);
  const map2key = { 'f-minmag': 'minMag', 'f-region': 'region', 'f-period': 'period', 'f-type': 'type', 'f-sort': 'sort' };

  Object.entries(map2key).forEach(([elId, key]) => {
    document.getElementById(elId).addEventListener('change', (e) => {
      state.filters[key] = e.target.value;
      savePref('filters', state.filters);
      state.limit = CONFIG.listPageSize;
      if (refetchKeys.has(key)) {
        state.baselineDone = false; // não alertar o "histórico" que aparece ao mudar o filtro
        state.nextAllowed = {};
        ui.showLoading();
        refreshAll();
      } else {
        state.baselineDone = false;
        render();
        detectNew();
      }
    });
  });

  document.getElementById('f-plates').addEventListener('change', (e) => {
    state.filters.plates = e.target.checked;
    savePref('filters', state.filters);
    map.togglePlates(e.target.checked, loadPlateBoundaries);
  });

  document.getElementById('f-grid').addEventListener('change', (e) => {
    state.filters.grid = e.target.checked;
    savePref('filters', state.filters);
    map.toggleGrid(e.target.checked);
  });

  document.getElementById('filters').addEventListener('submit', (e) => e.preventDefault());
}

function bindNotifySettings() {
  const save = () => savePref('notify', state.notify);

  document.getElementById('btn-settings').addEventListener('click', (e) => {
    const panel = document.getElementById('settings-panel');
    panel.hidden = !panel.hidden;
    e.currentTarget.setAttribute('aria-expanded', String(!panel.hidden));
  });

  document.getElementById('opt-sound').addEventListener('change', (e) => {
    state.notify.sound = e.target.checked;
    if (e.target.checked) unlockAudio();
    save();
  });

  document.getElementById('opt-browser').addEventListener('change', async (e) => {
    if (e.target.checked) {
      const ok = await requestBrowserPermission();
      if (!ok) {
        e.target.checked = false;
        toast(t('notifDenied'), { level: 'warn' });
      }
    }
    state.notify.browser = e.target.checked;
    save();
  });

  document.getElementById('opt-tsunami').addEventListener('change', (e) => {
    state.notify.tsunami = e.target.checked;
    save();
  });

  document.getElementById('opt-threshold').addEventListener('change', (e) => {
    const v = Number(e.target.value);
    state.notify.threshold = Number.isFinite(v) ? Math.min(9, Math.max(0, v)) : CONFIG.notifyDefaults.threshold;
    e.target.value = state.notify.threshold;
    save();
  });

  document.getElementById('btn-test-alert').addEventListener('click', () => {
    unlockAudio();
    playAlert('quake');
    toast(`${t('testTitle')} — ${t('testBody')}`, { level: 'info' });
    if (state.notify.browser) browserNotify(t('testTitle'), t('testBody'));
  });

  document.getElementById('btn-geolocate').addEventListener('click', useMyLocation);
}

function bindGeneral() {
  document.getElementById('btn-refresh').addEventListener('click', () => {
    state.nextAllowed = {};
    refreshAll();
  });

  document.getElementById('event-list').addEventListener('click', (e) => {
    const btn = e.target.closest('.card-btn');
    if (btn) selectById(btn.dataset.id);
  });

  document.getElementById('btn-more').addEventListener('click', () => {
    state.limit += CONFIG.listPageSize;
    renderListOnly();
  });

  document.getElementById('details-close').addEventListener('click', closeDetails);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDetails(); });

  // Ações dentro do painel de detalhes (delegação, pois o conteúdo é recriado).
  document.getElementById('details-body').addEventListener('click', async (e) => {
    const timelineBtn = e.target.closest('[data-timeline]');
    if (timelineBtn) ui.loadXTimeline(timelineBtn.dataset.timeline);

    const modeBtn = e.target.closest('[data-locmode]');
    if (modeBtn && state.locator) {
      state.locator.setMode(modeBtn.dataset.locmode);
      modeBtn.parentElement.querySelectorAll('[data-locmode]').forEach((b) => b.classList.toggle('active', b === modeBtn));
    }

    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn) {
      try {
        await navigator.clipboard.writeText(copyBtn.dataset.copy);
        toast(t('coordsCopied'));
      } catch {
        /* área de transferência indisponível */
      }
    }

    if (e.target.closest('#btn-focus')) {
      setView('map');
      const it = findItem(state.selectedId);
      if (it) setTimeout(() => map.focus(it, state.reference), 50);
    }
    if (e.target.closest('#btn-copy')) {
      try {
        await navigator.clipboard.writeText(location.href);
        toast(t('linkCopied'));
      } catch {
        /* área de transferência indisponível */
      }
    }
  });

  // Abas (celular)
  document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => setView(tab.dataset.view)));

  // Idioma
  document.getElementById('btn-lang').addEventListener('click', () => {
    const lang = getLang() === 'pt' ? 'en' : 'pt';
    savePref('lang', lang);
    applyLanguage(lang);
    render();
    if (state.selectedId) selectById(state.selectedId);
  });

  // Aba em segundo plano: reprograma o próximo polling com o intervalo adequado.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() > state.nextUpdate) refreshAll();
    else { clearTimeout(state.timer); scheduleNext(); }
  });

  window.addEventListener('online', () => { state.nextAllowed = {}; refreshAll(); });

  // Contador "atualizado há…" e tempos relativos na lista
  setInterval(() => ui.renderLastUpdate(state.lastUpdate, state.nextUpdate), 1000);
  setInterval(() => { if (!document.hidden) renderListOnly(); }, 30_000);
}

function setView(view) {
  document.querySelector('.layout').dataset.activeView = view;
  document.querySelectorAll('.tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.view === view));
  if (view === 'map') setTimeout(() => map.invalidateSize(), 50);
}

function applyLanguage(lang) {
  setLang(lang);
  applyStaticTranslations();
  document.getElementById('btn-lang').textContent = lang === 'pt' ? 'EN' : 'PT';
  loadReference();
  syncFilterInputs();
  updateReferenceHint();
  map?.updateLegend();
  ui.renderStatus(state.health);
}

// ---------------------------------------------------------------------------
// Inicialização
// ---------------------------------------------------------------------------

function init() {
  const browserLang = (navigator.language || 'pt').toLowerCase().startsWith('pt') ? 'pt' : 'en';
  map = new QuakeMap(document.getElementById('map'), { onSelect: (it) => selectById(it.id) });
  applyLanguage(loadPref('lang', browserLang));
  document.getElementById('repo-link').href = CONFIG.repoUrl;

  syncNotifyInputs();
  map.setReference(state.reference);
  if (state.filters.plates) map.togglePlates(true, loadPlateBoundaries);
  map.toggleGrid(state.filters.grid !== false);

  bindFilters();
  bindNotifySettings();
  bindGeneral();

  // Estado inicial dos indicadores
  if (CONFIG.sources.usgs.enabled) setHealth('USGS', { state: 'loading' });
  if (CONFIG.sources.emsc.enabled) setHealth('EMSC', { state: 'loading' });
  if (CONFIG.sources.usp.enabled) setHealth('USP', { state: 'loading' });
  if (CONFIG.sources.tsunami.enabled) setHealth('Tsunami', { state: 'loading' });

  emscLive = new EmscLive({
    onEvent: onLiveEvent,
    onStatus: (s) => {
      if (s === 'off') { delete state.health['EMSC live']; ui.renderStatus(state.health); return; }
      setHealth('EMSC live', { state: s === 'live' ? 'live' : s === 'connecting' ? 'loading' : 'error' });
    },
  });
  emscLive.start();

  ui.showLoading();
  refreshAll();
}

init();
