/**
 * ui.js — Renderização da interface (lista, resumo, banner, status, detalhes).
 * Todo texto vindo das APIs passa por escapeHtml/safeUrl antes de ir para o HTML.
 */

import { CONFIG } from './config.js';
import { t } from './i18n.js';
import {
  escapeHtml as esc, safeUrl, formatMag, formatNumber, formatDateTime, formatAgo, formatCoords,
  formatDMS, plainCoords, compassPoint, magColor, magClass, tsunamiLevelInfo,
} from './utils.js';
import { depthClass, solarInfo, mmiRoman } from './location.js';

const $ = (sel) => document.querySelector(sel);

// ---------------------------------------------------------------------------
// Pequenos componentes
// ---------------------------------------------------------------------------

function tsunamiChip(tsu) {
  if (!tsu) return '';
  const info = tsunamiLevelInfo(tsu.level);
  return `<span class="chip chip-tsu lvl-${esc(tsu.level)}" style="--c:${info?.color}">🌊 ${esc(t(`tsu_${tsu.level}`))}</span>`;
}

function sourceChips(sources) {
  return [...new Set(sources)].map((s) => `<span class="chip chip-src">${esc(s)}</span>`).join('');
}

function itemTitle(it) {
  return it.kind === 'tsunami' ? `${t('tsunamiStandalone')} — ${it.title}` : (it.place || formatCoords(it.lat, it.lon));
}

// ---------------------------------------------------------------------------
// Lista
// ---------------------------------------------------------------------------

/** Renderiza a lista. Retorna true se ainda houver itens além do limite. */
export function renderList(items, { limit, reference, selectedId }) {
  const list = $('#event-list');
  const visible = items.slice(0, limit);
  const now = Date.now();

  if (!items.length) {
    list.innerHTML = `<li class="empty">${esc(t('noEvents'))}</li>`;
    return false;
  }

  list.innerHTML = visible.map((it) => {
    const cls = ['event-card', magClass(it.mag)];
    if (it.tsunami && it.tsunami.level !== 'heuristic') cls.push('has-tsunami');
    if (it.tsunamiActive) cls.push('tsunami-active');
    if (it.memberIds.includes(selectedId)) cls.push('selected');

    const badge = it.kind === 'tsunami'
      ? '<span class="mag-badge tsu" aria-hidden="true">🌊</span>'
      : `<span class="mag-badge" style="--c:${magColor(it.mag)}"><b>${esc(formatMag(it.mag))}</b><small>${esc(it.magType || 'M')}</small></span>`;

    const depth = Number.isFinite(it.depth) ? ` · ${esc(t('depthKm', { n: formatNumber(it.depth) }))} ${esc(t('depth').toLowerCase())}` : '';

    return `<li class="${cls.filter(Boolean).join(' ')}">
      <button type="button" class="card-btn" data-id="${esc(it.id)}">
        ${badge}
        <span class="card-main">
          <span class="place">${esc(itemTitle(it))}</span>
          <span class="meta">${esc(formatAgo(it.time, now))}${depth} · ${esc(t('distanceFrom', { km: formatNumber(it.distanceKm), name: reference.label }))}</span>
          <span class="meta small">${esc(formatDateTime(it.time, { utc: true }))} · ${esc(formatDateTime(it.time))}</span>
          <span class="chips">${tsunamiChip(it.tsunami)}${sourceChips(it.sources)}</span>
        </span>
      </button>
    </li>`;
  }).join('');

  return items.length > limit;
}

export function renderCount(n) {
  $('#event-count').textContent = n === 1 ? t('eventsCountOne') : t('eventsCount', { n: formatNumber(n) });
}

export function renderSummary(items) {
  const quakes = items.filter((i) => i.kind === 'quake');
  const max = quakes.reduce((m, q) => Math.max(m, q.mag ?? -Infinity), -Infinity);
  const strong = quakes.filter((q) => q.mag >= CONFIG.thresholds.strong).length;
  const tsu = items.filter((i) => i.tsunami && i.tsunami.level !== 'heuristic').length;
  $('#summary').innerHTML = items.length
    ? t('summaryLine', { max: esc(formatMag(max)), strong, tsu })
    : '';
}

export function showLoading() {
  $('#event-list').innerHTML = `<li class="empty loading">${esc(t('loading'))}</li>`;
}

// ---------------------------------------------------------------------------
// Banner de tsunami ativo
// ---------------------------------------------------------------------------

export function renderBanner(activeBulletins, onSelect) {
  const el = $('#tsunami-banner');
  if (!activeBulletins.length) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  const sorted = [...activeBulletins].sort((a, b) =>
    (tsunamiLevelInfo(b.level)?.severity ?? 0) - (tsunamiLevelInfo(a.level)?.severity ?? 0));
  const title = sorted.length === 1 ? t('activeTsunamiTitle') : t('activeTsunamiMany', { n: sorted.length });

  el.innerHTML = `<div class="banner-inner">
    <strong class="banner-title">${esc(title)}</strong>
    <ul>${sorted.map((b) => `<li>
      <span class="chip chip-tsu" style="--c:${tsunamiLevelInfo(b.level)?.color}">${esc(t(`tsu_${b.level}`))}</span>
      <span>${esc(b.title)}${Number.isFinite(b.mag) ? ` · M ${esc(formatMag(b.mag))}` : ''} · ${esc(t('issuedBy', { center: b.center }))} · ${esc(formatAgo(b.updated || b.time))}</span>
      <button type="button" class="btn btn-small" data-bulletin="${esc(b.id)}">${esc(t('seeDetails'))}</button>
      <a class="btn btn-small" href="${esc(safeUrl(b.bulletinUrl))}" target="_blank" rel="noopener">${esc(t('viewBulletin'))}</a>
    </li>`).join('')}</ul>
    <p>${esc(t('bannerFollow'))}</p>
  </div>`;
  el.hidden = false;
  el.querySelectorAll('[data-bulletin]').forEach((btn) => {
    btn.addEventListener('click', () => onSelect(btn.dataset.bulletin));
  });
}

// ---------------------------------------------------------------------------
// Status das fontes
// ---------------------------------------------------------------------------

/** health: { USGS: {state, count, at, extra}, ... } */
export function renderStatus(health) {
  $('#source-status').innerHTML = Object.entries(health).map(([name, h]) => {
    const label = t({ ok: 'sourceOk', error: 'sourceError', loading: 'sourceLoading', static: 'sourceStatic', off: 'sourceOff', live: 'wsLive' }[h.state] || 'sourceLoading');
    const extra = [h.count != null ? ` · ${h.count}` : '', h.extra ? ` · ${h.extra}` : ''].join('');
    const tip = t('sourceTooltip', { name, status: label, extra });
    return `<span class="src-dot state-${esc(h.state)}" title="${esc(tip)}"><i></i>${esc(name)}</span>`;
  }).join('');
}

export function renderLastUpdate(lastAt, nextAt) {
  const el = $('#last-update');
  if (!lastAt) { el.textContent = t('never'); return; }
  const s = Math.max(0, Math.round((nextAt - Date.now()) / 1000));
  el.textContent = `${t('updatedAgo', { ago: formatAgo(lastAt) })} · ${t('nextIn', { s })}`;
}

// ---------------------------------------------------------------------------
// Painel de detalhes
// ---------------------------------------------------------------------------

function row(label, valueHtml) {
  return `<div class="row"><dt>${esc(label)}</dt><dd>${valueHtml}</dd></div>`;
}

function linkLabel(source) {
  return { USGS: t('usgsPage'), EMSC: t('emscPage'), USP: t('uspPage') }[source] || source;
}

/** Contas do X mais relevantes para o evento. */
function relevantAccounts(it) {
  const scopes = new Set(['earthquake']);
  if (it.tsunami && it.tsunami.level !== 'heuristic') scopes.add('tsunami');
  if (it.lat < 13 && it.lon < -30 && it.lon > -92) scopes.add('south_america');
  return CONFIG.x.accounts.filter((a) => scopes.has(a.scope));
}

function xSection(it) {
  const accounts = relevantAccounts(it);
  const day = new Date(it.time);
  const since = day.toISOString().slice(0, 10);
  const until = new Date(day.getTime() + 2 * 86_400_000).toISOString().slice(0, 10);
  const fromQuery = accounts.map((a) => `from:${a.handle}`).join(' OR ');
  const officialSearch = `https://x.com/search?f=live&q=${encodeURIComponent(`(${fromQuery}) since:${since} until:${until}`)}`;

  const timelineButtons = CONFIG.x.allowEmbeds
    ? accounts.slice(0, 4).map((a) => `<button type="button" class="btn btn-small" data-timeline="${esc(a.handle)}">${esc(t('xLoadTimeline', { handle: a.handle }))}</button>`).join('')
    : '';

  return `<section class="details-section">
    <h3>${esc(t('onX'))}</h3>
    <p><a href="${esc(officialSearch)}" target="_blank" rel="noopener">🔎 ${esc(t('xSearch'))}</a></p>
    <p class="muted">${esc(t('xAccounts'))}:</p>
    <ul class="x-accounts">${accounts.map((a) => `<li><a href="https://x.com/${esc(a.handle)}" target="_blank" rel="noopener">@${esc(a.handle)}</a> <span class="muted">${esc(a.desc)}</span></li>`).join('')}</ul>
    ${timelineButtons ? `<div class="timeline-buttons">${timelineButtons}</div><p class="muted small">${esc(t('xEmbedNote'))}</p><div id="x-timeline"></div>` : ''}
  </section>`;
}

function tsunamiSection(it) {
  const tsu = it.tsunami;
  if (!tsu) return '';
  const info = tsunamiLevelInfo(tsu.level);
  let body = '';

  if (tsu.official) {
    body = tsu.bulletins.map((b) => `<div class="bulletin">
      <p><span class="chip chip-tsu" style="--c:${tsunamiLevelInfo(b.level)?.color}">${esc(t(`tsu_${b.level}`))}</span>
         ${esc(t('issuedBy', { center: b.center }))}</p>
      <dl class="grid">
        ${row(t('issuedAt'), `${esc(formatDateTime(b.time, { utc: true }))}<br><span class="muted">${esc(formatDateTime(b.time))}</span>`)}
        ${b.region ? row(t('affectedRegion'), esc(b.region)) : ''}
        ${b.messageTitle ? row('Msg', esc(b.messageTitle)) : ''}
      </dl>
      <p class="links">
        <a class="btn btn-small" href="${esc(safeUrl(b.bulletinUrl))}" target="_blank" rel="noopener">${esc(t('viewBulletin'))}</a>
        ${b.capUrl ? `<a class="btn btn-small" href="${esc(safeUrl(b.capUrl))}" target="_blank" rel="noopener">${esc(t('viewCap'))}</a>` : ''}
      </p>
    </div>`).join('');
  } else if (tsu.level === 'possible') {
    body = `<p>${esc(t('tsu_possible_help'))}</p>`;
  } else if (tsu.level === 'heuristic') {
    body = `<p>${esc(t('tsu_heuristic_help', { mag: CONFIG.tsunamiHeuristic.minMag }))}</p>`;
  }

  return `<section class="details-section tsunami-section" style="--c:${info?.color}">
    <h3>🌊 ${esc(t('tsunamiSection'))}: ${esc(t(`tsu_${tsu.level}`))}</h3>
    ${body}
    <p class="links"><a href="${esc(CONFIG.officialLinks.tsunamiGov)}" target="_blank" rel="noopener">tsunami.gov</a>
      · <a href="${esc(CONFIG.officialLinks.shoa)}" target="_blank" rel="noopener">SHOA (Chile)</a>
      · <a href="${esc(CONFIG.officialLinks.defesaCivil)}" target="_blank" rel="noopener">Defesa Civil</a></p>
  </section>`;
}

// ---------------------------------------------------------------------------
// Local do sismo: mini mapa-múndi, coordenadas e dados do lugar
// ---------------------------------------------------------------------------

const loadingHtml = () => `<span class="muted loading-dots">${esc(t('loadingShort'))}</span>`;

/**
 * Perfil de profundidade em SVG: superfície, camadas da Terra e o hipocentro.
 * Escala em raiz quadrada, para que sismos rasos (a maioria) não fiquem colados no topo.
 */
export function depthProfileSvg(depth) {
  const W = 320; const top = 24; const H = 132; const maxKm = 750;
  const y = (km) => top + H * Math.sqrt(Math.min(Math.max(km, 0), maxKm) / maxKm);
  const layers = CONFIG.location.earthLayers.map((l) => `
    <rect x="44" y="${y(l.top).toFixed(1)}" width="${W - 44}" height="${(y(l.bottom) - y(l.top)).toFixed(1)}" fill="${l.color}" opacity="0.55"/>
    <text x="${W - 6}" y="${((y(l.top) + y(l.bottom)) / 2 + 4).toFixed(1)}" text-anchor="end" class="svg-layer">${esc(t(`layer_${l.id}`))}</text>`).join('');
  const ticks = [0, 35, 100, 300, 700].map((km) => `
    <line x1="40" x2="44" y1="${y(km).toFixed(1)}" y2="${y(km).toFixed(1)}" stroke="currentColor"/>
    <text x="36" y="${(y(km) + 4).toFixed(1)}" text-anchor="end" class="svg-tick">${km}</text>`).join('');
  const hasDepth = Number.isFinite(depth);
  const hy = hasDepth ? y(depth) : 0;
  const hypo = hasDepth ? `
    <line x1="150" x2="150" y1="${top}" y2="${hy.toFixed(1)}" stroke="#dc2626" stroke-width="1.5" stroke-dasharray="3 3"/>
    <circle cx="150" cy="${hy.toFixed(1)}" r="7" fill="#dc2626" stroke="#fff" stroke-width="2"/>
    <text x="162" y="${(hy + 4).toFixed(1)}" class="svg-hypo">${esc(t('hypocenter'))} · ${esc(formatNumber(depth, 1))} km</text>` : '';
  return `<svg class="depth-svg" viewBox="0 0 ${W} ${top + H + 8}" role="img" aria-label="${esc(t('depthProfile'))}">
    <text x="44" y="12" class="svg-tick">km</text>
    ${layers}
    <line x1="44" x2="${W}" y1="${top}" y2="${top}" stroke="#16a34a" stroke-width="3"/>
    <polygon points="150,${top - 2} 144,${top - 12} 156,${top - 12}" fill="#dc2626"/>
    <text x="160" y="${top - 6}" class="svg-tick">${esc(t('epicenter'))}</text>
    ${ticks}
    ${hypo}
  </svg>`;
}

function locationSection(it, reference) {
  const dc = depthClass(it.depth);
  const sun = solarInfo(it.time, it.lat, it.lon);
  const sunIcon = { day: '☀️', twilight: '🌅', night: '🌙' }[sun.period];
  const osm = `https://www.openstreetmap.org/?mlat=${it.lat}&mlon=${it.lon}#map=7/${it.lat}/${it.lon}`;
  const gmaps = `https://www.google.com/maps/search/?api=1&query=${it.lat},${it.lon}`;

  return `<section class="details-section loc-section">
    <h3>📍 ${esc(t('whereTitle'))}</h3>
    <div class="locator-tabs" role="group" aria-label="${esc(t('whereTitle'))}">
      <button type="button" class="btn btn-small active" data-locmode="world">🌍 ${esc(t('locWorld'))}</button>
      <button type="button" class="btn btn-small" data-locmode="region">🔎 ${esc(t('locRegion'))}</button>
    </div>
    <div id="locator-map" class="locator-map" aria-label="${esc(t('whereTitle'))}"></div>

    <div class="coord-box">
      <div class="coord-main"><span class="muted">${esc(t('coordinates'))}</span><b>${esc(formatCoords(it.lat, it.lon, 4))}</b></div>
      <div class="muted small">${esc(t('dmsLabel'))}: ${esc(formatDMS(it.lat, it.lon))}</div>
      <div class="coord-actions">
        <button type="button" class="btn btn-small" data-copy="${esc(plainCoords(it.lat, it.lon))}">📋 ${esc(t('copyCoords'))}</button>
        <a class="btn btn-small" href="${esc(osm)}" target="_blank" rel="noopener">OpenStreetMap ↗</a>
        <a class="btn btn-small" href="${esc(gmaps)}" target="_blank" rel="noopener">Google Maps ↗</a>
      </div>
    </div>

    <div class="loc-cards">
      <div class="loc-card depth-card">
        <div class="loc-card-title">${esc(t('depth'))}</div>
        <div class="loc-big">${Number.isFinite(it.depth) ? `${esc(formatNumber(it.depth, 1))} km` : '—'}</div>
        ${dc ? `<span class="chip depth-chip depth-${dc}">${esc(t(`depth_${dc}`))}</span>` : ''}
        <div id="loc-depth-extra" class="small muted"></div>
        ${dc ? `<p class="small">${esc(t(`depth_${dc}_help`))}</p>` : ''}
        ${depthProfileSvg(it.depth)}
        <p class="small muted">${esc(t('depthProfileNote'))}</p>
      </div>
      <div class="loc-card">
        <div class="loc-card-title">${esc(t('terrain'))}</div>
        <div id="loc-terrain">${loadingHtml()}</div>
      </div>
      <div class="loc-card">
        <div class="loc-card-title">${esc(t('sunAtEpicenter'))}</div>
        <div class="loc-big">${sunIcon} ${esc(sun.solarTime)}</div>
        <div class="small">${esc(t(`sun_${sun.period}`, { alt: formatNumber(sun.altitude, 0) }))}</div>
        <div class="small muted">${esc(t('solarTimeNote'))}</div>
      </div>
      <div class="loc-card">
        <div class="loc-card-title">${esc(t('distance'))}</div>
        <div class="loc-big">${esc(formatNumber(it.distanceKm))} km</div>
        <div class="small">${esc(t('fromRef', { name: reference.label }))}</div>
      </div>
    </div>

    <dl class="grid">
      ${row(t('feRegion'), `<span id="loc-region">${loadingHtml()}</span>`)}
      ${row(t('tectonicPlate'), `<span id="loc-plate">${loadingHtml()}</span>`)}
      ${row(t('nearestBoundary'), `<span id="loc-boundary">${loadingHtml()}</span>`)}
    </dl>

    <h4>${esc(t('nearbyCities'))}</h4>
    <ol id="loc-cities" class="city-list"><li>${loadingHtml()}</li></ol>

    <details id="loc-tectonic" class="tectonic" hidden>
      <summary>${esc(t('tectonicContext'))}</summary>
      <div class="tectonic-body"></div>
    </details>
  </section>`;
}

const unavailable = () => `<span class="muted">${esc(t('unavailable'))}</span>`;
const setHtml = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };

/** Preenche um bloco que falhou ao carregar. */
export function fillUnavailable(ids) {
  ids.forEach((id) => setHtml(id, id === 'loc-cities' ? `<li>${unavailable()}</li>` : unavailable()));
}

export function fillPlaces(places) {
  if (!places.length) { setHtml('loc-cities', `<li>${esc(t('noCities'))}</li>`); return; }
  setHtml('loc-cities', places.map((p) => `<li>
    <b>${esc(p.name)}</b> <span class="muted">${esc([p.admin1, p.country].filter(Boolean).join(', '))}</span><br>
    <span class="small">${esc(formatNumber(p.distanceKm))} km
      ${Number.isFinite(p.azimuth) ? `· <span class="dir-arrow" style="--az:${p.azimuth}deg" aria-hidden="true">↑</span> ${esc(compassPoint(p.azimuth))}` : ''}
      ${p.population ? `· ${esc(t('population', { n: formatNumber(p.population) }))}` : ''}</span>
  </li>`).join(''));
}

export function fillRegions(r) {
  setHtml('loc-region', esc([r.feName, r.admin].filter(Boolean).join(' — ') || t('unavailable')));
  const box = document.getElementById('loc-tectonic');
  if (box && r.tectonicSummary.length) {
    box.querySelector('.tectonic-body').innerHTML = r.tectonicSummary
      .map((b) => (b.heading ? `<h5>${esc(b.text)}</h5>` : `<p>${esc(b.text)}</p>`)).join('')
      + `<p class="muted small">${esc(t('tectonicSource'))}</p>`;
    box.hidden = false;
  }
}

export function fillPlate(info) {
  setHtml('loc-plate', info.plate ? esc(t('plateName', { name: info.plate.name })) : unavailable());
  const b = info.boundary;
  if (!b) { setHtml('loc-boundary', unavailable()); return; }
  const kind = b.subduction ? 'boundarySubduction' : 'boundaryGeneric';
  const near = b.distanceKm < 50 ? ` <span class="chip">${esc(t('onBoundary'))}</span>` : '';
  setHtml('loc-boundary', `${esc(t(kind, { a: b.plateA, b: b.plateB }))} — ${esc(t('kmAway', { km: formatNumber(b.distanceKm) }))}${near}`);
}

export function fillElevation(e, item) {
  let html;
  const m = formatNumber(Math.abs(e.elevation));
  if (e.elevation < -10 && e.bathymetry) {
    html = `<div class="loc-big">🌊 ${esc(t('atSea'))}</div><div>${esc(t('seaDepth', { m }))}</div>`;
    if (Number.isFinite(item.depth) && item.depth < 70) html += `<p class="small warn-text">${esc(t('seaShallowNote'))}</p>`;
  } else if (e.elevation <= 0 && !e.bathymetry) {
    html = `<div class="loc-big">🌊 ${esc(t('probablySea'))}</div><div class="small">${esc(t('landOnlyNote'))}</div>`;
  } else if (Math.abs(e.elevation) <= 10) {
    html = `<div class="loc-big">🏖️ ${esc(t('atCoast'))}</div><div>${esc(t('seaLevel'))}</div>`;
  } else {
    html = `<div class="loc-big">⛰️ ${esc(t('onLand'))}</div><div>${esc(t('altitude', { m }))}</div>`;
  }
  setHtml('loc-terrain', `${html}<div class="small muted">${esc(t('dataFrom', { src: e.provider }))}</div>`);
}

/** "5.39E+20" → "5,39 × 10²⁰" */
function sciNotation(v) {
  if (!Number.isFinite(v) || v === 0) return '—';
  const exp = Math.floor(Math.log10(Math.abs(v)));
  const sup = String(exp).replace(/[-0-9]/g, (c) => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(c)]);
  return `${formatNumber(v / 10 ** exp, 2)} × 10${sup}`;
}

/** Dados técnicos da USGS (só para eventos que a USGS também publicou). */
export function fillTech(d, item) {
  const box = document.getElementById('loc-tech');
  if (!box) return;
  const rows = [];
  const o = d.origin;
  if (o) {
    if (Number.isFinite(o.horizontalErrorKm)) rows.push(row(t('hError'), `± ${esc(formatNumber(o.horizontalErrorKm, 1))} km`));
    if (Number.isFinite(o.verticalErrorKm)) rows.push(row(t('vError'), `± ${esc(formatNumber(o.verticalErrorKm, 1))} km`));
    if (o.depthType) {
      const key = `depthType_${o.depthType.replace(/\s+/g, '_')}`;
      const text = t(key);
      rows.push(row(t('depthType'), esc(text === key ? o.depthType : text))); // tipo desconhecido: mostra o original
    }
    if (Number.isFinite(o.stations)) rows.push(row(t('stations'), esc(formatNumber(o.stations))));
    if (Number.isFinite(o.azimuthalGap)) rows.push(row(t('azGap'), `${esc(formatNumber(o.azimuthalGap))}° <span class="muted small">${esc(t('azGapHelp'))}</span>`));
  }
  const mt = d.mechanism;
  if (mt) {
    if (mt.fault) rows.push(row(t('faultType'), `<b>${esc(t(`fault_${mt.fault}`))}</b>`));
    if (Number.isFinite(mt.strike)) {
      rows.push(row(t('nodalPlane'), esc(t('nodalPlaneValue', {
        strike: formatNumber(mt.strike), dip: formatNumber(mt.dip), rake: formatNumber(mt.rake),
      }))));
    }
    if (Number.isFinite(mt.scalarMoment)) rows.push(row(t('scalarMoment'), `${esc(sciNotation(mt.scalarMoment))} N·m`));
    if (Number.isFinite(mt.centroidDepth)) rows.push(row(t('centroidDepth'), `${esc(formatNumber(mt.centroidDepth, 1))} km`));
  }
  if (Number.isFinite(d.shakemapMmi)) rows.push(row(t('shakemapMax'), `<b>${esc(mmiRoman(d.shakemapMmi))}</b> <span class="muted small">(${esc(formatNumber(d.shakemapMmi, 1))})</span>`));
  if (d.dyfi && (d.dyfi.responses || d.dyfi.maxMmi)) {
    rows.push(row(t('dyfi'), esc(t('dyfiValue', { n: formatNumber(d.dyfi.responses ?? 0), mmi: mmiRoman(d.dyfi.maxMmi) || '—' }))));
  }
  if (!rows.length) return;

  const usgsUrl = safeUrl((item.links || []).find((l) => l.source === 'USGS')?.url || '');
  const extraLinks = usgsUrl ? `<p class="links">
      ${Number.isFinite(d.shakemapMmi) ? `<a class="btn btn-small" href="${esc(usgsUrl)}/shakemap" target="_blank" rel="noopener">ShakeMap ↗</a>` : ''}
      ${d.dyfi ? `<a class="btn btn-small" href="${esc(usgsUrl)}/dyfi" target="_blank" rel="noopener">${esc(t('dyfiLink'))} ↗</a>` : ''}
      ${mt ? `<a class="btn btn-small" href="${esc(usgsUrl)}/moment-tensor" target="_blank" rel="noopener">${esc(t('mechanismLink'))} ↗</a>` : ''}
    </p>` : '';

  box.innerHTML = `<h3>🔬 ${esc(t('techTitle'))}</h3><dl class="grid">${rows.join('')}</dl>${extraLinks}`;
  box.hidden = false;

  // Incerteza da profundidade também aparece no cartão de profundidade.
  const extra = [];
  if (o && Number.isFinite(o.verticalErrorKm)) extra.push(`± ${formatNumber(o.verticalErrorKm, 1)} km`);
  if (o?.depthType === 'operator assigned') extra.push(t('depthType_operator_assigned'));
  setHtml('loc-depth-extra', esc(extra.join(' · ')));
}

export function renderDetails(it, reference) {
  const body = $('#details-body');
  const isQuake = it.kind === 'quake';
  const title = isQuake ? `M ${formatMag(it.mag)} — ${itemTitle(it)}` : itemTitle(it);

  const otherMags = (it.magnitudes || []).length > 1
    ? it.magnitudes.map((m) => `${esc(m.source)}: ${esc(formatMag(m.mag))} ${esc(m.magType)}`).join(' · ')
    : '';

  const links = [];
  for (const l of it.links || []) {
    const url = safeUrl(l.url);
    if (url) links.push(`<li><a href="${esc(url)}" target="_blank" rel="noopener">${esc(linkLabel(l.source))} ↗</a></li>`);
  }
  if (it.sources?.includes('USP')) {
    links.push(`<li><a href="${esc(CONFIG.sources.usp.homepage)}" target="_blank" rel="noopener">${esc(t('uspHome'))} ↗</a></li>`);
  }

  body.innerHTML = `
    <header class="details-header" style="--c:${isQuake ? magColor(it.mag) : '#0891b2'}">
      <h2 id="details-title">${esc(title)}</h2>
      <p class="muted">${esc(formatAgo(it.time))}</p>
    </header>

    ${tsunamiSection(it)}

    ${locationSection(it, reference)}

    <section class="details-section">
      <h3>${esc(t('eventData'))}</h3>
      <dl class="grid">
        ${isQuake ? row(t('magnitude'), `<b>${esc(formatMag(it.mag))}</b> ${esc(it.magType)}`) : ''}
        ${otherMags ? row(t('otherMags'), otherMags) : ''}
        ${row(t('timeUtc'), esc(formatDateTime(it.time, { utc: true })))}
        ${row(t('timeLocal'), esc(formatDateTime(it.time)))}
        ${it.status ? row(t('status'), esc(t(it.status === 'reviewed' ? 'reviewed' : 'automatic'))) : ''}
        ${it.pager ? row(t('pager'), `<span class="pager pager-${esc(it.pager)}">${esc(t(`pager_${it.pager}`))}</span>`) : ''}
        ${Number.isFinite(it.felt) && it.felt > 0 ? row(t('felt'), esc(formatNumber(it.felt))) : ''}
        ${row(t('sources'), sourceChips(it.sources || []))}
      </dl>
    </section>

    <section class="details-section" id="loc-tech" hidden></section>

    ${links.length ? `<section class="details-section"><h3>${esc(t('officialPages'))}</h3><ul class="links-list">${links.join('')}</ul></section>` : ''}

    ${xSection(it)}

    <div class="details-actions">
      <button type="button" class="btn" id="btn-focus">📍 ${esc(t('focusMap'))}</button>
      <button type="button" class="btn" id="btn-copy">🔗 ${esc(t('copyLink'))}</button>
    </div>`;

  const panel = $('#details');
  panel.hidden = false;
  panel.scrollTop = 0;
}

/** Carrega a timeline embutida do X para uma conta (widgets.js oficial, só sob demanda). */
export function loadXTimeline(handle) {
  const box = document.getElementById('x-timeline');
  if (!box) return;
  box.innerHTML = `<a class="twitter-timeline" data-height="420" data-dnt="true" href="https://twitter.com/${esc(handle)}">@${esc(handle)}</a>`;
  if (window.twttr?.widgets) {
    window.twttr.widgets.load(box);
  } else if (!document.getElementById('x-widgets')) {
    const s = document.createElement('script');
    s.id = 'x-widgets';
    s.async = true;
    s.src = 'https://platform.twitter.com/widgets.js';
    document.body.appendChild(s);
  }
}

/** Preenche o <select> de regiões no idioma atual. */
export function populateRegions(selected) {
  const sel = $('#f-region');
  sel.innerHTML = CONFIG.regions.map((r) =>
    `<option value="${esc(r.id)}">${esc(t(`region_${r.id}`, { km: formatNumber(CONFIG.nearRadiusKm) }))}</option>`).join('');
  sel.value = selected;
}
