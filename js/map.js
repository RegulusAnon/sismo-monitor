/**
 * map.js — Mapas com Leaflet.
 *
 * QuakeMap (mapa principal, mapa-múndi):
 *   - Terremotos: círculos em canvas (leve mesmo com milhares de pontos), cor/tamanho pela magnitude.
 *   - Tsunami: ícone 🌊, com anel pulsante quando o alerta está ativo.
 *   - Grade de latitude/longitude com rótulos, Equador e trópicos.
 *   - Coordenadas sob o cursor, escala em km e atalhos (Mundo / América do Sul / Brasil).
 *   - Evento selecionado: mira nas coordenadas, anéis de distância e linha até você.
 *
 * LocatorMap (mini mapa-múndi no painel de detalhes):
 *   - Modo "Mundo" (onde fica no planeta) e modo "Região" (cidades próximas, placas).
 */

import { CONFIG } from './config.js';
import { t } from './i18n.js';
import {
  magColor, magRadius, formatMag, formatNumber, formatCoords, escapeHtml, tsunamiLevelInfo,
  greatCirclePoints, haversineKm,
} from './utils.js';

const TROPIC = 23.44;

// ---------------------------------------------------------------------------
// Peças compartilhadas pelos dois mapas
// ---------------------------------------------------------------------------

function addBaseTiles(map) {
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  L.tileLayer(dark ? CONFIG.map.tileUrlDark : CONFIG.map.tileUrl, {
    attribution: dark ? CONFIG.map.tileAttributionDark : CONFIG.map.tileAttribution,
    maxZoom: 12,
    subdomains: dark ? 'abcd' : 'abc',
  }).addTo(map);
}

/** Linhas da grade (as longitudes cobrem 3 "cópias" do mundo para acompanhar o arraste). */
function graticuleLines(step) {
  const group = L.layerGroup();
  const style = { color: '#64748b', weight: 0.6, opacity: 0.45, interactive: false };
  for (let lat = -90 + step; lat < 90; lat += step) {
    group.addLayer(L.polyline([[lat, -540], [lat, 540]], lat === 0 ? { ...style, weight: 1.4, opacity: 0.7 } : style));
  }
  for (let lon = -540; lon <= 540; lon += step) {
    group.addLayer(L.polyline([[-85, lon], [85, lon]], lon % 360 === 0 ? { ...style, weight: 1.2, opacity: 0.6 } : style));
  }
  // Trópicos de Câncer e Capricórnio (tracejados)
  for (const lat of [TROPIC, -TROPIC]) {
    group.addLayer(L.polyline([[lat, -540], [lat, 540]], { ...style, dashArray: '6 6', opacity: 0.55 }));
  }
  return group;
}

/** Marca do epicentro (alvo pulsante). */
function epicenterIcon(color) {
  return L.divIcon({
    className: 'epi-icon',
    html: `<div class="epi-pin" style="--c:${color}"><i></i></div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

/** Mira: linhas da latitude e da longitude do epicentro. */
function crosshair(item, color) {
  const style = { color, weight: 1.2, opacity: 0.8, dashArray: '4 6', interactive: false };
  return L.layerGroup([
    L.polyline([[item.lat, item.lon - 360], [item.lat, item.lon + 360]], style),
    L.polyline([[-85, item.lon], [85, item.lon]], style),
  ]);
}

/** Anéis de distância em volta do epicentro, com o rótulo na borda norte de cada anel. */
function distanceRings(item, color) {
  const group = L.layerGroup();
  for (const km of CONFIG.map.selectionRingsKm) {
    group.addLayer(L.circle([item.lat, item.lon], {
      radius: km * 1000, color, weight: 1, opacity: 0.6, fill: false, dashArray: '3 5', interactive: false,
    }));
    const north = Math.min(89, item.lat + km / 111.2);
    group.addLayer(L.tooltip({ permanent: true, direction: 'center', className: 'ring-label', interactive: false })
      .setLatLng([north, item.lon])
      .setContent(`${km} km`));
  }
  return group;
}

/** Linha de círculo máximo entre a referência e o epicentro, com a distância no meio. */
function referenceLine(item, reference) {
  const pts = greatCirclePoints(reference.lat, reference.lon, item.lat, item.lon);
  // Ajusta para a "cópia" do mundo em que está o epicentro.
  const shift = item.lon - pts[pts.length - 1][1];
  const shifted = pts.map(([la, lo]) => [la, lo + shift]);
  const km = haversineKm(reference.lat, reference.lon, item.lat, item.lon);
  const line = L.polyline(shifted, { color: '#2563eb', weight: 2, opacity: 0.85, dashArray: '2 6', interactive: false });
  const mid = shifted[Math.floor(shifted.length / 2)];
  const label = L.tooltip({ permanent: true, direction: 'center', className: 'dist-label', interactive: false })
    .setLatLng(mid)
    .setContent(`${escapeHtml(formatNumber(km))} km`);
  return L.layerGroup([line, label]);
}

// ---------------------------------------------------------------------------
// Mapa principal
// ---------------------------------------------------------------------------

export class QuakeMap {
  /**
   * @param {HTMLElement} el
   * @param {{ onSelect: (item) => void }} handlers
   */
  constructor(el, { onSelect }) {
    this.onSelect = onSelect;
    this.markersById = new Map();
    this.platesLayer = null;

    if (!window.L) {
      el.innerHTML = '<p class="map-error">Leaflet não carregou (sem internet ou CDN bloqueado).</p>';
      this.disabled = true;
      return;
    }

    this.map = L.map(el, {
      preferCanvas: true,
      worldCopyJump: true,
      zoomControl: true,
      minZoom: CONFIG.map.minZoom,
    }).setView(CONFIG.map.center, CONFIG.map.zoom);

    addBaseTiles(this.map);
    L.control.scale({ metric: true, imperial: false, position: 'bottomleft' }).addTo(this.map);

    this.gridLayer = graticuleLines(CONFIG.map.graticuleStep);
    this.gridLabels = L.layerGroup();
    this.quakeLayer = L.layerGroup().addTo(this.map);
    this.tsunamiLayer = L.layerGroup().addTo(this.map); // sempre por cima
    this.referenceLayer = L.layerGroup().addTo(this.map);
    this.selectionLayer = L.layerGroup().addTo(this.map);

    this.addQuickViews();
    this.addCoordinateReadout();
    this.addLegend();
    this.map.on('moveend zoomend', () => this.updateGridLabels());
  }

  // ----- Marcadores -----

  /** Redesenha todos os marcadores. */
  render(items) {
    if (this.disabled) return;
    this.quakeLayer.clearLayers();
    this.tsunamiLayer.clearLayers();
    this.markersById.clear();

    // Menores primeiro, para que os maiores fiquem por cima.
    const ordered = [...items].sort((a, b) => (a.mag ?? 0) - (b.mag ?? 0));
    for (const it of ordered) {
      const hasTsunami = it.tsunami && it.tsunami.level !== 'heuristic';
      const marker = hasTsunami ? this.tsunamiMarker(it) : this.quakeMarker(it);
      marker.on('click', () => this.onSelect(it));
      marker.bindTooltip(this.tooltipHtml(it), { direction: 'top', opacity: 0.95 });
      (hasTsunami ? this.tsunamiLayer : this.quakeLayer).addLayer(marker);
      it.memberIds.forEach((id) => this.markersById.set(id, marker));
    }
  }

  quakeMarker(it) {
    const color = magColor(it.mag);
    return L.circleMarker([it.lat, it.lon], {
      radius: magRadius(it.mag),
      color: it.mag >= CONFIG.thresholds.strong ? '#111827' : color,
      weight: it.mag >= CONFIG.thresholds.major ? 2.5 : 1,
      fillColor: color,
      fillOpacity: 0.75,
    });
  }

  tsunamiMarker(it) {
    const info = tsunamiLevelInfo(it.tsunami.level);
    const size = Math.round(Math.max(26, magRadius(it.mag) * 1.6));
    const html = `<div class="tsu-pin ${it.tsunamiActive ? 'pulse' : ''}" style="--c:${info?.color || '#0891b2'};--s:${size}px">`
      + `<span>🌊</span>${Number.isFinite(it.mag) ? `<b>${escapeHtml(formatMag(it.mag))}</b>` : ''}</div>`;
    return L.marker([it.lat, it.lon], {
      icon: L.divIcon({ html, className: 'tsu-icon', iconSize: [size, size], iconAnchor: [size / 2, size / 2] }),
      zIndexOffset: it.tsunamiActive ? 2000 : 1000,
      keyboard: true,
      title: it.place || it.title || '',
    });
  }

  tooltipHtml(it) {
    const name = escapeHtml(it.kind === 'tsunami' ? it.title : it.place);
    const mag = Number.isFinite(it.mag) ? `M ${escapeHtml(formatMag(it.mag))} · ` : '';
    const depth = Number.isFinite(it.depth) ? ` · ${escapeHtml(formatNumber(it.depth))} km ${escapeHtml(t('depth').toLowerCase())}` : '';
    const tsu = it.tsunami && it.tsunami.level !== 'heuristic' ? `<br>🌊 ${escapeHtml(t(`tsu_${it.tsunami.level}`))}` : '';
    return `<strong>${mag}${name}</strong><br><span class="tt-coords">${escapeHtml(formatCoords(it.lat, it.lon, 2))}${depth}</span>${tsu}`;
  }

  // ----- Evento selecionado -----

  /** Centraliza e destaca um evento: mira, anéis de distância e linha até a referência. */
  focus(item, reference) {
    if (this.disabled) return;
    if (reference) this.lastReference = reference;
    // Mapa escondido (aba "Lista" no celular): guarda para quando ele aparecer.
    const el = this.map.getContainer();
    if (!el.clientWidth || !el.clientHeight) {
      this.pendingFocus = item;
      return;
    }
    this.highlight(item);
    const zoom = Math.max(this.map.getZoom(), 5);
    this.map.flyTo([item.lat, item.lon], zoom, { duration: 0.6 });
    const marker = item.memberIds?.map((id) => this.markersById.get(id)).find(Boolean);
    marker?.openTooltip();
  }

  highlight(item) {
    this.selectionLayer.clearLayers();
    const color = item.kind === 'tsunami' ? '#0891b2' : '#dc2626';
    this.selectionLayer.addLayer(crosshair(item, color));
    this.selectionLayer.addLayer(distanceRings(item, color));
    if (this.lastReference) this.selectionLayer.addLayer(referenceLine(item, this.lastReference));
    this.selectionLayer.addLayer(L.marker([item.lat, item.lon], {
      icon: epicenterIcon(color), interactive: false, zIndexOffset: 3000,
    }));
  }

  clearSelection() {
    if (!this.disabled) this.selectionLayer.clearLayers();
  }

  /** Mostra o ponto de referência (sua localização ou a cidade padrão). */
  setReference(ref) {
    if (this.disabled) return;
    this.lastReference = ref;
    this.referenceLayer.clearLayers();
    L.circleMarker([ref.lat, ref.lon], {
      radius: 6, color: '#2563eb', weight: 3, fillColor: '#fff', fillOpacity: 1,
    }).bindTooltip(escapeHtml(ref.label || ref.name)).addTo(this.referenceLayer);
  }

  // ----- Camadas opcionais -----

  /** Liga/desliga os limites de placas tectônicas (carrega sob demanda). */
  async togglePlates(show, loadBoundaries) {
    if (this.disabled) return;
    if (!show) {
      if (this.platesLayer) this.map.removeLayer(this.platesLayer);
      return;
    }
    if (!this.platesLayer) {
      try {
        this.platesLayer = L.geoJSON(await loadBoundaries(), {
          style: (f) => ({ color: f.properties.Type === 'subduction' ? '#dc2626' : '#f97316', weight: 1.4, opacity: 0.75 }),
          interactive: false,
        });
      } catch {
        return; // sem placas: o mapa continua funcionando
      }
    }
    this.platesLayer.addTo(this.map);
    this.platesLayer.bringToBack();
  }

  /** Liga/desliga a grade de latitude/longitude. */
  toggleGrid(show) {
    if (this.disabled) return;
    if (show) {
      this.gridLayer.addTo(this.map);
      this.gridLabels.addTo(this.map);
      this.updateGridLabels();
    } else {
      this.map.removeLayer(this.gridLayer);
      this.map.removeLayer(this.gridLabels);
    }
  }

  /** Rótulos da grade presos às bordas visíveis do mapa (latitudes à esquerda, longitudes embaixo). */
  updateGridLabels() {
    if (!this.map.hasLayer(this.gridLabels)) return;
    this.gridLabels.clearLayers();
    const b = this.map.getBounds();
    const step = this.map.getZoom() >= 4 ? 10 : CONFIG.map.graticuleStep;
    const label = (latlng, text, cls) => L.marker(latlng, {
      interactive: false,
      icon: L.divIcon({ className: `grid-label ${cls}`, html: `<span>${escapeHtml(text)}</span>`, iconSize: null }),
    });
    const west = b.getWest() + (b.getEast() - b.getWest()) * 0.01;
    const south = b.getSouth() + (b.getNorth() - b.getSouth()) * 0.03;
    for (let lat = Math.ceil(b.getSouth() / step) * step; lat <= b.getNorth(); lat += step) {
      if (Math.abs(lat) >= 85) continue;
      const text = lat === 0 ? `0° ${t('equator')}` : `${Math.abs(lat)}°${lat > 0 ? 'N' : 'S'}`;
      this.gridLabels.addLayer(label([lat, west], text, 'lat'));
    }
    for (let lon = Math.ceil(b.getWest() / step) * step; lon <= b.getEast(); lon += step) {
      const wrapped = ((lon + 540) % 360) - 180;
      const ew = wrapped === 0 || Math.abs(wrapped) === 180 ? '' : (wrapped > 0 ? t('east1') : t('west1'));
      this.gridLabels.addLayer(label([south, lon], `${Math.abs(wrapped)}°${ew}`, 'lon'));
    }
    // A grade fina (10°) aparece só com zoom; o desenho base é de 30°.
    if (step !== this.gridStep) {
      this.gridStep = step;
      this.map.removeLayer(this.gridLayer);
      this.gridLayer = graticuleLines(step);
      this.gridLayer.addTo(this.map);
    }
  }

  // ----- Controles -----

  /** Botões de enquadramento rápido: Mundo, América do Sul, Brasil. */
  addQuickViews() {
    const ctl = L.control({ position: 'topleft' });
    ctl.onAdd = () => {
      const div = L.DomUtil.create('div', 'leaflet-bar quick-views');
      this.quickViewsEl = div;
      this.updateQuickViews();
      L.DomEvent.disableClickPropagation(div);
      div.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-view]');
        const view = CONFIG.map.quickViews.find((v) => v.id === btn?.dataset.view);
        if (view) this.map.flyToBounds(view.bounds, { duration: 0.6 });
      });
      return div;
    };
    ctl.addTo(this.map);
  }

  updateQuickViews() {
    if (!this.quickViewsEl) return;
    this.quickViewsEl.innerHTML = CONFIG.map.quickViews.map((v) =>
      `<a href="#" role="button" data-view="${escapeHtml(v.id)}" title="${escapeHtml(t(`view_${v.id}`))}" aria-label="${escapeHtml(t(`view_${v.id}`))}">${escapeHtml(v.label)}</a>`).join('');
    this.quickViewsEl.querySelectorAll('a').forEach((a) => a.addEventListener('click', (e) => e.preventDefault()));
  }

  /** Mostra latitude/longitude sob o cursor (ou do centro do mapa, no toque). */
  addCoordinateReadout() {
    const ctl = L.control({ position: 'bottomleft' });
    ctl.onAdd = () => {
      const div = L.DomUtil.create('div', 'coord-readout');
      this.coordEl = div;
      return div;
    };
    ctl.addTo(this.map);
    const show = (ll, prefix) => {
      const lon = ((ll.lng + 540) % 360) - 180;
      this.coordEl.textContent = `${prefix} ${formatCoords(ll.lat, lon, 3)}`;
    };
    this.map.on('mousemove', (e) => show(e.latlng, '⌖'));
    this.map.on('mouseout moveend', () => show(this.map.getCenter(), '✛'));
    show(this.map.getCenter(), '✛');
  }

  addLegend() {
    const legend = L.control({ position: 'bottomright' });
    legend.onAdd = () => {
      const div = L.DomUtil.create('div', 'map-legend');
      this.legendEl = div;
      this.updateLegend();
      return div;
    };
    legend.addTo(this.map);
  }

  /** Textos que dependem do idioma. */
  updateLegend() {
    this.updateQuickViews();
    if (!this.legendEl) return;
    const rows = [7, 6, 5, 4, 3, 2].map((m) => `<li><i style="background:${magColor(m)}"></i>${m}+</li>`).join('');
    this.legendEl.innerHTML = `<strong>${escapeHtml(t('legendTitle'))}</strong><ul>${rows}`
      + `<li><i class="leg-tsu">🌊</i>${escapeHtml(t('legendTsunami'))}</li></ul>`;
    this.updateGridLabels();
  }

  invalidateSize() {
    if (this.disabled) return;
    this.map.invalidateSize();
    if (this.pendingFocus) {
      const item = this.pendingFocus;
      this.pendingFocus = null;
      this.focus(item);
    }
  }
}

// ---------------------------------------------------------------------------
// Mini mapa-múndi do painel de detalhes
// ---------------------------------------------------------------------------

export class LocatorMap {
  /**
   * @param {HTMLElement} el
   * @param {object} item evento selecionado
   * @param {object} reference ponto de referência do usuário
   */
  constructor(el, item, reference) {
    this.item = item;
    if (!window.L) { this.disabled = true; return; }
    const color = item.kind === 'tsunami' ? '#0891b2' : magColor(item.mag);

    this.map = L.map(el, {
      worldCopyJump: true,
      scrollWheelZoom: false,
      attributionControl: true,
      zoomControl: true,
      minZoom: 0,
    }).setView([item.lat, item.lon], 0); // a vista precisa existir antes de adicionar linhas
    addBaseTiles(this.map);
    L.control.scale({ metric: true, imperial: false, position: 'bottomleft' }).addTo(this.map);

    graticuleLines(30).addTo(this.map);
    crosshair(item, '#dc2626').addTo(this.map);
    if (reference) {
      referenceLine(item, reference).addTo(this.map);
      L.circleMarker([reference.lat, reference.lon], { radius: 5, color: '#2563eb', weight: 3, fillColor: '#fff', fillOpacity: 1 })
        .bindTooltip(escapeHtml(reference.label || reference.name)).addTo(this.map);
    }
    this.regionLayer = L.layerGroup().addTo(this.map);
    distanceRings(item, '#dc2626').addTo(this.regionLayer);
    L.marker([item.lat, item.lon], { icon: epicenterIcon(color), zIndexOffset: 3000 })
      .bindTooltip(escapeHtml(formatCoords(item.lat, item.lon)), { direction: 'top' })
      .addTo(this.map);

    this.setMode('world');
  }

  /** 'world' = planeta inteiro; 'region' = ~500 km em volta do epicentro. */
  setMode(mode) {
    if (this.disabled) return;
    this.mode = mode;
    if (mode === 'world') {
      // Zoom 1 = planeta inteiro em ~512 px de largura (cabe no painel).
      this.map.setView([Math.max(-35, Math.min(45, this.item.lat)), this.item.lon], 1, { animate: false });
      this.map.removeLayer(this.regionLayer);
    } else {
      this.regionLayer.addTo(this.map);
      this.map.setView([this.item.lat, this.item.lon], 6, { animate: false });
    }
  }

  /** Cidades próximas (aparecem no modo Região). */
  addPlaces(places) {
    if (this.disabled) return;
    for (const p of places) {
      if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
      L.circleMarker([p.lat, p.lon], { radius: 4, color: '#0f172a', weight: 1, fillColor: '#fff', fillOpacity: 1 })
        .bindTooltip(escapeHtml(p.name), { permanent: true, direction: 'right', className: 'city-label', offset: [4, 0] })
        .addTo(this.regionLayer);
    }
  }

  /** Limites de placas tectônicas. */
  addBoundaries(geojson) {
    if (this.disabled || !geojson) return;
    L.geoJSON(geojson, {
      style: (f) => ({ color: f.properties.Type === 'subduction' ? '#dc2626' : '#f97316', weight: 1.5, opacity: 0.8 }),
      interactive: false,
    }).addTo(this.map).bringToBack();
  }

  invalidateSize() {
    if (!this.disabled) this.map.invalidateSize();
  }

  destroy() {
    if (!this.disabled) this.map.remove();
  }
}
