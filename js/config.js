/**
 * config.js — Configuração central do Sismo Monitor.
 *
 * Quase tudo que você pode querer ajustar (fontes, intervalos, cores,
 * regiões, contas oficiais no X) está aqui. Os demais módulos só leem
 * este objeto.
 */

export const CONFIG = {
  appName: 'Sismo Monitor',
  version: '1.1.0',

  /** Link do repositório exibido no rodapé (troque pelo seu fork). */
  repoUrl: 'https://github.com/SEU-USUARIO/sismo-monitor',

  // ---------------------------------------------------------------------------
  // Atualização automática
  // ---------------------------------------------------------------------------
  refresh: {
    /** Intervalo de polling das fontes de terremotos. Os feeds da USGS mudam a cada ~1 min. */
    earthquakesMs: 60_000,
    /** Intervalo de polling das fontes de tsunami. */
    tsunamiMs: 60_000,
    /** Com a aba em segundo plano e sem notificações ativas, desacelera para poupar as APIs. */
    hiddenTabMs: 300_000,
    /** Teto do backoff exponencial quando uma fonte falha seguidamente. */
    maxBackoffMs: 600_000,
  },

  /** Tempo máximo de espera de cada requisição HTTP. */
  requestTimeoutMs: 15_000,

  /**
   * Proxy CORS para fontes que não liberam acesso direto do navegador
   * (boletins de tsunami e batimetria GEBCO).
   *   'auto' → usa o proxy embutido do server.py/Docker quando existir; no GitHub Pages fica desligado.
   *   'https://SEU-WORKER.workers.dev/?url=' → proxy do Cloudflare (extras/cors-proxy-worker.js).
   *   ''     → nunca usar proxy.
   */
  corsProxy: 'auto',

  // ---------------------------------------------------------------------------
  // Fontes de dados
  // ---------------------------------------------------------------------------
  sources: {
    /** USGS — feeds GeoJSON em tempo real (com CORS liberado). */
    usgs: {
      enabled: true,
      feedBase: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/',
      /** Tipos de evento ignorados (explosões de pedreira etc.). */
      excludeTypes: ['quarry blast', 'explosion', 'mining explosion', 'chemical explosion',
        'nuclear explosion', 'rock burst', 'sonic boom', 'acoustic noise', 'other event'],
    },

    /** EMSC-CSEM — FDSN (JSON) + WebSocket de tempo quase real. */
    emsc: {
      enabled: true,
      fdsnUrl: 'https://www.seismicportal.eu/fdsnws/event/1/query',
      websocketUrl: 'wss://www.seismicportal.eu/standing_order/websocket',
      useWebsocket: true,
      limit: 3000,
      /** Códigos evtype do EMSC tratados como não-sísmicos (explosões, pedreiras). */
      excludeEvtypes: ['qb', 'kx', 'sx', 'ex'],
    },

    /**
     * Centro de Sismologia da USP (Rede Sismográfica Brasileira) — SeisComP FDSNWS.
     * Pode não liberar CORS: o app tenta direto e, se falhar, usa o JSON gerado
     * pela GitHub Action / servidor local em data/usp.json.
     */
    usp: {
      enabled: true,
      fdsnUrl: 'https://moho.iag.usp.br/fdsnws/event/1/query',
      staticJson: 'data/usp.json',
      tryDirect: true,
      homepage: 'https://www.sismo.iag.usp.br/',
    },

    /**
     * Boletins de tsunami (NOAA / tsunami.gov). Os feeds Atom oficiais normalmente
     * NÃO liberam CORS, então o caminho principal é data/tsunami.json, gerado pela
     * GitHub Action (scripts/fetch_feeds.py) ou pelo servidor local (server.py).
     *
     * Para tempo real de verdade num site estático, publique o proxy em
     * extras/cors-proxy-worker.js (Cloudflare Workers, grátis) e coloque a URL
     * em CONFIG.corsProxy (acima), ex.: 'https://meu-proxy.workers.dev/?url='
     */
    tsunami: {
      enabled: true,
      staticJson: 'data/tsunami.json',
      tryDirect: false,
      feeds: [
        { center: 'PTWC', url: 'https://www.tsunami.gov/events/xml/PHEBAtom.xml' },
        { center: 'NTWC', url: 'https://www.tsunami.gov/events/xml/PAAQAtom.xml' },
      ],
      /** Boletins mais antigos que isso nunca contam como "ativos". */
      activeMaxAgeHours: 24,
    },
  },

  // ---------------------------------------------------------------------------
  // Regras de fusão (mesmo terremoto reportado por várias agências)
  // ---------------------------------------------------------------------------
  dedupe: {
    maxSeconds: 90,     // diferença máxima de horário de origem
    maxKm: 150,         // distância máxima entre epicentros
    maxMagDiff: 0.8,    // diferença máxima de magnitude
    /** Prioridade da fonte "principal" (a primeira vence). Dentro do Brasil, a USP vence. */
    priority: ['USGS', 'EMSC', 'USP'],
  },

  /** Associação de boletim de tsunami ao terremoto que o originou. */
  tsunamiMatch: {
    maxKm: 350,
    minutesBefore: 30,  // boletim pode trazer horário ligeiramente anterior
    hoursAfter: 48,     // mensagens de acompanhamento chegam horas depois
    maxMagDiff: 1.0,
  },

  /** Heurística (NÃO oficial) para sinalizar potencial de tsunami sem boletim. */
  tsunamiHeuristic: {
    minMag: 6.5,
    maxDepthKm: 100,
    /** Palavras que sugerem epicentro no mar (nomes de região do EMSC/USGS). */
    offshorePattern: /\b(off|coast|sea|ocean|island|islands|ridge|trench|rise|basin|gulf|strait|bay|mar|costa)\b/i,
  },

  // ---------------------------------------------------------------------------
  // Destaques e alertas
  // ---------------------------------------------------------------------------
  thresholds: {
    strong: 5.0, // destaque forte
    major: 6.0,  // destaque máximo
  },

  /** Padrões do painel de alertas (o usuário pode mudar; fica salvo no navegador). */
  notifyDefaults: {
    sound: false,
    browser: false,
    tsunami: true,
    threshold: 5.0,
    /** Só alerta eventos ocorridos há no máximo X minutos (evita alertar histórico). */
    maxAgeMinutes: 120,
  },

  /** Filtros iniciais. */
  defaultFilters: {
    minMag: '2.5',
    region: 'global',
    period: 'day',
    type: 'all',
    sort: 'time',
    plates: false,
    grid: true,
  },

  /** Ponto de referência para "distância" quando o usuário não compartilha a localização. */
  defaultReference: { name: 'São Paulo', lat: -23.5505, lon: -46.6333 },

  /** Raio da região "Perto de mim / referência". */
  nearRadiusKm: 1500,

  /** Quantos itens a lista mostra por vez (o resto via "Mostrar mais"). */
  listPageSize: 150,

  // ---------------------------------------------------------------------------
  // Mapa
  // ---------------------------------------------------------------------------
  map: {
    // OpenStreetMap: respeite a política de uso (https://operations.osmfoundation.org/policies/tiles/).
    // Para muito tráfego, troque por um provedor próprio.
    tileUrl: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    tileAttribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    tileUrlDark: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    tileAttributionDark: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
    /** Visão inicial: o mundo inteiro (mapa-múndi). */
    center: [10, -30],
    zoom: 2,
    minZoom: 1,
    /** Atalhos de enquadramento (botões no canto do mapa): [[sul, oeste], [norte, leste]]. */
    quickViews: [
      { id: 'world', label: '🌍', bounds: [[-60, -180], [75, 180]] },
      { id: 'south_america', label: 'AS', bounds: [[-56, -82], [13, -34]] },
      { id: 'brazil', label: 'BR', bounds: [[-34, -74], [5.5, -34]] },
    ],
    /** Grade de latitude/longitude (graus entre linhas). */
    graticuleStep: 30,
    /** Anéis de distância em torno do evento selecionado (km). */
    selectionRingsKm: [100, 300],
    /** Limites e polígonos de placas tectônicas (Bird, 2003) — cópia local, ver data/plates/ATTRIBUTION.md. */
    platesUrl: 'data/plates/PB2002_boundaries.json',
    platePolygonsUrl: 'data/plates/PB2002_plates.json',
  },

  // ---------------------------------------------------------------------------
  // Dados do local do sismo (painel de detalhes)
  // ---------------------------------------------------------------------------
  location: {
    /** USGS Geoserve: cidades próximas e regiões (Flinn-Engdahl, contexto tectônico). Funciona para qualquer coordenada. */
    placesUrl: 'https://earthquake.usgs.gov/ws/geoserve/places.json',
    regionsUrl: 'https://earthquake.usgs.gov/ws/geoserve/regions.json',
    nearbyCities: 5,
    /**
     * Altitude/batimetria no epicentro, tentadas em ordem.
     * O GEBCO (via OpenTopoData: máx. 1 req/s e 1.000/dia por IP) inclui o fundo do mar; pode exigir o proxy.
     * O Copernicus (via Open-Meteo) cobre só terra firme e serve de reserva.
     */
    elevationProviders: [
      { id: 'gebco', name: 'GEBCO 2020 (OpenTopoData)', url: 'https://api.opentopodata.org/v1/gebco2020?locations={lat},{lon}', bathymetry: true },
      { id: 'copernicus', name: 'Copernicus DEM GLO-90 (Open-Meteo)', url: 'https://api.open-meteo.com/v1/elevation?latitude={lat}&longitude={lon}', bathymetry: false },
    ],
    /** Classes de profundidade usadas em sismologia (km). */
    depthClasses: [
      { id: 'shallow', max: 70 },
      { id: 'intermediate', max: 300 },
      { id: 'deep', max: Infinity },
    ],
    /** Camadas da Terra no perfil de profundidade (km, valores médios). */
    earthLayers: [
      { id: 'crust', top: 0, bottom: 35, color: '#c08a5b' },
      { id: 'upperMantle', top: 35, bottom: 410, color: '#e2a35a' },
      { id: 'transition', top: 410, bottom: 660, color: '#e7884a' },
      { id: 'lowerMantle', top: 660, bottom: 750, color: '#d1663b' },
    ],
  },

  /** Escala de cores por magnitude (a primeira faixa com mag >= min vence). */
  magScale: [
    { min: 7, color: '#7e22ce' },
    { min: 6, color: '#dc2626' },
    { min: 5, color: '#ea580c' },
    { min: 4, color: '#f59e0b' },
    { min: 3, color: '#eab308' },
    { min: 2, color: '#84cc16' },
    { min: -Infinity, color: '#94a3b8' },
  ],

  /** Níveis de tsunami, do mais grave ao menos grave. */
  tsunamiLevels: {
    warning:   { severity: 5, color: '#b91c1c', active: true },
    threat:    { severity: 4, color: '#dc2626', active: true },
    advisory:  { severity: 3, color: '#ea580c', active: true },
    watch:     { severity: 2, color: '#d97706', active: true },
    info:      { severity: 1, color: '#2563eb', active: false },
    possible:  { severity: 1, color: '#0891b2', active: false }, // flag da USGS
    heuristic: { severity: 0, color: '#64748b', active: false }, // estimativa local
    cancelled: { severity: 0, color: '#16a34a', active: false },
  },

  // ---------------------------------------------------------------------------
  // Regiões do filtro. Polígonos aproximados [lon, lat], com margem no oceano
  // para incluir eventos na fossa/costa. "bbox" = [minLon, minLat, maxLon, maxLat].
  // ---------------------------------------------------------------------------
  regions: [
    { id: 'global' },
    {
      id: 'south_america',
      polygon: [[-83, -5], [-82, 3], [-79, 7.5], [-77, 9.2], [-71.5, 13], [-60, 11.5], [-50, 7],
        [-33, -4], [-36, -15], [-44, -26], [-54, -37], [-61, -41], [-63, -56], [-68, -57.5],
        [-77, -53], [-77.5, -40], [-74.5, -30], [-73, -19], [-78, -14], [-83, -5]],
    },
    {
      id: 'brazil',
      // Contorno simplificado do Brasil (precisão de dezenas de km).
      polygon: [[-60.7, 5.2], [-56.5, 1.9], [-54.0, 2.2], [-51.6, 4.2], [-49.9, 1.0], [-48.5, -1.2],
        [-44.0, -2.5], [-38.5, -3.7], [-35.2, -5.4], [-34.7, -7.1], [-35.2, -9.5], [-38.5, -13.0],
        [-39.0, -17.9], [-40.9, -21.9], [-43.2, -23.1], [-46.3, -24.1], [-48.5, -26.0], [-48.6, -28.5],
        [-50.2, -30.5], [-52.1, -32.2], [-53.4, -33.8], [-53.5, -32.5], [-55.6, -30.9], [-57.6, -30.2],
        [-55.7, -27.4], [-53.8, -27.2], [-53.6, -26.0], [-54.6, -25.6], [-54.3, -24.0], [-55.4, -24.0],
        [-55.8, -22.3], [-57.9, -22.1], [-58.2, -20.1], [-57.5, -18.2], [-58.4, -16.3], [-60.2, -16.3],
        [-60.5, -13.8], [-61.9, -13.5], [-65.3, -11.0], [-65.4, -9.8], [-68.0, -10.7], [-69.6, -11.0],
        [-70.6, -9.5], [-72.2, -10.0], [-73.2, -9.4], [-74.0, -7.5], [-73.0, -5.6], [-70.0, -4.2],
        [-69.4, -1.1], [-69.8, 1.7], [-66.9, 1.2], [-64.0, 2.0], [-63.4, 3.9], [-62.8, 4.0],
        [-61.0, 4.5], [-60.7, 5.2]],
    },
    { id: 'americas', bbox: [-180, -60, -25, 75] },
    { id: 'europe_med', bbox: [-30, 27, 45, 72] },
    { id: 'asia_oceania', bbox: [45, -50, 180, 75], wrapBbox: [-180, -50, -150, 75] },
    { id: 'near_reference' }, // raio nearRadiusKm em torno da referência
  ],

  // ---------------------------------------------------------------------------
  // Contas oficiais no X (sem API paga: links, busca e embed opcional)
  // ---------------------------------------------------------------------------
  x: {
    /** Carregar timelines embutidas (widgets.js do X) — só sob demanda, ao clicar. */
    allowEmbeds: true,
    accounts: [
      { handle: 'USGS_Quakes', scope: 'earthquake', desc: 'USGS Earthquakes' },
      { handle: 'USGS', scope: 'earthquake', desc: 'U.S. Geological Survey' },
      { handle: 'USGSVolcanoes', scope: 'volcano', desc: 'USGS Volcanoes' },
      { handle: 'EMSC', scope: 'earthquake', desc: 'EMSC-CSEM' },
      { handle: 'LastQuake', scope: 'earthquake', desc: 'EMSC LastQuake' },
      { handle: 'NWS_PTWC', scope: 'tsunami', desc: 'Pacific Tsunami Warning Center' },
      { handle: 'NWS_NTWC', scope: 'tsunami', desc: 'NWS Tsunami Alerts (NTWC)' },
      { handle: 'NOAA', scope: 'tsunami', desc: 'NOAA' },
      { handle: 'NWS', scope: 'tsunami', desc: 'National Weather Service' },
      { handle: 'Senapred', scope: 'south_america', desc: 'Senapred (Chile)' },
    ],
  },

  /** Links oficiais extras exibidos nos detalhes. */
  officialLinks: {
    tsunamiGov: 'https://www.tsunami.gov/',
    shoa: 'https://www.shoa.cl/',
    defesaCivil: 'https://www.gov.br/mdr/pt-br/assuntos/protecao-e-defesa-civil',
  },
};
