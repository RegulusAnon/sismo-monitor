/**
 * location.js — Dados específicos do local do sismo, carregados só quando o
 * usuário abre um evento (para poupar as APIs). Tudo tem cache em memória.
 *
 *  - Cidades próximas e região (USGS Geoserve) .......... qualquer coordenada
 *  - Altitude / profundidade do oceano (GEBCO, Copernicus) qualquer coordenada
 *  - Placa tectônica e limite de placas mais próximo ..... cálculo local (PB2002)
 *  - Dados técnicos da USGS (erros, estações, mecanismo focal, ShakeMap, DYFI)
 *  - Classe de profundidade, hora solar e dia/noite ...... cálculo local
 */

import { CONFIG } from './config.js';
import { fetchJson, pointInPolygon, proxied } from './utils.js';

const CFG = CONFIG.location;
const cache = new Map();

/** Memoiza uma promessa; se falhar, não guarda o erro (permite nova tentativa). */
function memo(key, fn) {
  if (!cache.has(key)) {
    cache.set(key, fn().catch((err) => { cache.delete(key); throw err; }));
  }
  return cache.get(key);
}

const keyOf = (lat, lon) => `${lat.toFixed(3)},${lon.toFixed(3)}`;
const num = (v) => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

// ---------------------------------------------------------------------------
// USGS Geoserve
// ---------------------------------------------------------------------------

/** Cidades próximas (GeoNames via USGS): nome, estado, país, distância, direção, população. */
export function fetchNearbyPlaces(lat, lon) {
  return memo(`places:${keyOf(lat, lon)}`, async () => {
    const url = `${CFG.placesUrl}?latitude=${lat}&longitude=${lon}&type=event`;
    const data = await fetchJson(url);
    return (data?.event?.features || []).slice(0, CFG.nearbyCities).map((f) => ({
      name: f.properties.name,
      admin1: f.properties.admin1_name || '',
      country: f.properties.country_name || '',
      distanceKm: num(f.properties.distance),
      azimuth: num(f.properties.azimuth), // do epicentro até a cidade
      population: num(f.properties.population),
      lat: f.geometry?.coordinates?.[1],
      lon: f.geometry?.coordinates?.[0],
    }));
  });
}

/** Converte o HTML do resumo tectônico da USGS em parágrafos de texto puro (sem confiar no HTML). */
function htmlToParagraphs(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const blocks = [...doc.body.querySelectorAll('h1,h2,h3,h4,h5,p,li')];
  const texts = (blocks.length ? blocks : [doc.body])
    .map((el) => ({ heading: /^H\d$/.test(el.tagName), text: el.textContent.replace(/\s+/g, ' ').trim() }))
    .filter((b) => b.text);
  return texts;
}

/** Região Flinn-Engdahl, região administrativa e resumo tectônico. */
export function fetchRegions(lat, lon) {
  return memo(`regions:${keyOf(lat, lon)}`, async () => {
    const data = await fetchJson(`${CFG.regionsUrl}?latitude=${lat}&longitude=${lon}`);
    const first = (k) => data?.[k]?.features?.[0]?.properties || null;
    const admin = first('admin');
    const tectonic = first('tectonic');
    return {
      feName: first('fe')?.name || '',
      admin: admin ? [admin.region, admin.country].filter(Boolean).join(', ') || admin.name || '' : '',
      tectonicName: tectonic?.name || '',
      tectonicSummary: tectonic?.summary ? htmlToParagraphs(tectonic.summary) : [],
    };
  });
}

// ---------------------------------------------------------------------------
// Altitude / batimetria
// ---------------------------------------------------------------------------

const providerFailedAt = new Map();

/**
 * Retorna { elevation (m, negativo = abaixo do nível do mar), provider, bathymetry }.
 * Tenta os provedores em ordem; um provedor que falhou (ex.: CORS) é pulado por 30 min.
 */
export function fetchElevation(lat, lon) {
  return memo(`elev:${keyOf(lat, lon)}`, async () => {
    for (const p of CFG.elevationProviders) {
      if (Date.now() - (providerFailedAt.get(p.id) || 0) < 30 * 60_000) continue;
      try {
        const raw = p.url.replace('{lat}', lat.toFixed(4)).replace('{lon}', lon.toFixed(4));
        const data = await fetchJson(p.id === 'gebco' ? await proxied(raw) : raw);
        const value = p.id === 'gebco' ? data?.results?.[0]?.elevation : data?.elevation?.[0];
        if (Number.isFinite(value)) return { elevation: value, provider: p.name, bathymetry: p.bathymetry };
      } catch {
        providerFailedAt.set(p.id, Date.now());
      }
    }
    throw new Error('sem provedor de altitude disponível');
  });
}

// ---------------------------------------------------------------------------
// Placas tectônicas (PB2002, arquivos locais)
// ---------------------------------------------------------------------------

export function loadPlateBoundaries() {
  return memo('plates:boundaries', () => fetchJson(CONFIG.map.platesUrl));
}

function loadPlatePolygons() {
  return memo('plates:polygons', () => fetchJson(CONFIG.map.platePolygonsUrl));
}

/** Distância aproximada (km) de um ponto a um segmento, numa projeção local equiretangular. */
function distToSegmentKm(lat, lon, a, b) {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  const ky = 110.57;
  const unwrap = (x) => { let d = x - lon; while (d > 180) d -= 360; while (d < -180) d += 360; return d; };
  const ax = unwrap(a[0]) * kx; const ay = (a[1] - lat) * ky;
  const bx = unwrap(b[0]) * kx; const by = (b[1] - lat) * ky;
  const dx = bx - ax; const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const tt = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  return Math.hypot(ax + tt * dx, ay + tt * dy);
}

/**
 * Placa em que está o epicentro e o limite de placas mais próximo.
 * Retorna { plate: {code, name}, boundary: {name, plateA, plateB, subduction, distanceKm} }.
 */
export function plateInfo(lat, lon) {
  return memo(`plate:${keyOf(lat, lon)}`, async () => {
    const [polys, bounds] = await Promise.all([loadPlatePolygons(), loadPlateBoundaries()]);
    const names = new Map(polys.features.map((f) => [f.properties.Code, f.properties.PlateName]));

    let plate = null;
    for (const f of polys.features) {
      const rings = f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates.map((p) => p[0]) : [f.geometry.coordinates[0]];
      if (rings.some((ring) => pointInPolygon(lon, lat, ring))) {
        plate = { code: f.properties.Code, name: f.properties.PlateName };
        break;
      }
    }

    let best = null;
    for (const f of bounds.features) {
      const lines = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
      for (const line of lines) {
        // Pré-filtro barato: ignora segmentos claramente longe (> ~20° de latitude).
        for (let i = 0; i < line.length - 1; i++) {
          if (Math.abs(line[i][1] - lat) > 20 && Math.abs(line[i + 1][1] - lat) > 20) continue;
          const d = distToSegmentKm(lat, lon, line[i], line[i + 1]);
          if (!best || d < best.distanceKm) {
            const p = f.properties;
            best = {
              name: p.Name,
              plateA: names.get(p.PlateA) || p.PlateA,
              plateB: names.get(p.PlateB) || p.PlateB,
              subduction: p.Type === 'subduction' || /[\\/]/.test(p.Name),
              distanceKm: d,
            };
          }
        }
      }
    }
    return { plate, boundary: best };
  });
}

// ---------------------------------------------------------------------------
// Dados técnicos da USGS (GeoJSON de detalhe do evento)
// ---------------------------------------------------------------------------

/** Tipo de falha a partir do ângulo "rake" do plano nodal. */
export function faultType(rake) {
  if (!Number.isFinite(rake)) return null;
  const r = ((rake + 180) % 360 + 360) % 360 - 180; // normaliza para [-180, 180)
  if (r >= 45 && r <= 135) return 'reverse';
  if (r <= -45 && r >= -135) return 'normal';
  if (Math.abs(r) <= 30 || Math.abs(r) >= 150) return 'strikeSlip';
  return 'oblique';
}

/** Resumo das partes úteis do detalhe da USGS. */
export function fetchUsgsDetail(detailUrl) {
  return memo(`usgs:${detailUrl}`, async () => {
    const data = await fetchJson(detailUrl);
    const products = data?.properties?.products || {};
    const pick = (type) => {
      const list = products[type] || [];
      // Prefere o produto "preferido" (maior preferredWeight).
      return [...list].sort((a, b) => (b.preferredWeight || 0) - (a.preferredWeight || 0))[0]?.properties || null;
    };
    const o = pick('origin');
    const mt = pick('moment-tensor');
    const sm = pick('shakemap');
    const dyfi = pick('dyfi');

    return {
      origin: o && {
        horizontalErrorKm: num(o['horizontal-error']),
        verticalErrorKm: num(o['vertical-error']),
        depthType: o['depth-type'] || '',
        stations: num(o['num-stations-used']),
        phases: num(o['num-phases-used']),
        azimuthalGap: num(o['azimuthal-gap']),
        minDistanceDeg: num(o['minimum-distance']),
        reviewStatus: o['review-status'] || '',
      },
      mechanism: mt && {
        strike: num(mt['nodal-plane-1-strike']),
        dip: num(mt['nodal-plane-1-dip']),
        rake: num(mt['nodal-plane-1-rake']),
        fault: faultType(num(mt['nodal-plane-1-rake'])),
        scalarMoment: num(mt['scalar-moment']),
        doubleCouple: num(mt['percent-double-couple']),
        centroidDepth: num(mt['derived-depth']),
      },
      shakemapMmi: num(sm?.maxmmi),
      dyfi: dyfi && { maxMmi: num(dyfi.maxmmi), responses: num(dyfi['num-responses'] ?? dyfi.numResp) },
    };
  });
}

// ---------------------------------------------------------------------------
// Cálculos locais
// ---------------------------------------------------------------------------

export function depthClass(depth) {
  if (!Number.isFinite(depth)) return null;
  return CFG.depthClasses.find((c) => depth < c.max).id;
}

/** Escala de Mercalli em algarismos romanos (para ShakeMap/DYFI). */
export function mmiRoman(mmi) {
  if (!Number.isFinite(mmi)) return '';
  return ['I', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'][Math.max(1, Math.min(12, Math.round(mmi)))];
}

/**
 * Posição do Sol no epicentro no horário do sismo (fórmulas da NOAA, precisão de ~1 min).
 * Retorna { solarTime: "HH:MM", altitude (graus), period: 'day' | 'twilight' | 'night' }.
 * Hora solar ≠ hora oficial (fuso), mas mostra bem se era dia ou noite no local.
 */
export function solarInfo(timeMs, lat, lon) {
  const d = new Date(timeMs);
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  const doy = Math.floor((timeMs - start) / 86_400_000) + 1;
  const hour = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  const g = ((2 * Math.PI) / 365) * (doy - 1 + (hour - 12) / 24);
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
    - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g)
    + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const tst = ((hour * 60 + eqTime + 4 * lon) % 1440 + 1440) % 1440; // minutos de tempo solar verdadeiro
  const ha = ((tst / 4 - 180) * Math.PI) / 180;
  const φ = (lat * Math.PI) / 180;
  const cosZ = Math.sin(φ) * Math.sin(decl) + Math.cos(φ) * Math.cos(decl) * Math.cos(ha);
  const altitude = 90 - (Math.acos(Math.max(-1, Math.min(1, cosZ))) * 180) / Math.PI;
  const hh = String(Math.floor(tst / 60)).padStart(2, '0');
  const mm = String(Math.floor(tst % 60)).padStart(2, '0');
  return {
    solarTime: `${hh}:${mm}`,
    altitude,
    period: altitude > -0.833 ? 'day' : altitude > -6 ? 'twilight' : 'night',
  };
}
