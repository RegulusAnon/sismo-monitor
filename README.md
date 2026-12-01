# 🌎 Sismo Monitor

Monitor **open-source** de terremotos, tremores e **alertas de tsunami** em tempo quase real.
É um site estático (HTML + CSS + JavaScript puro, sem build) que roda direto no **GitHub Pages**.
Tem também um servidor Python opcional e uma imagem Docker para quem quiser alertas de tsunami com menos atraso.

> ⚠️ **Este não é um sistema oficial de alerta.** Em caso de terremoto ou tsunami, siga sempre a
> Defesa Civil (199) e as autoridades locais. Os dados vêm de agências oficiais, mas podem ter atraso,
> erro ou ficar fora do ar.

---

## ✨ Funcionalidades

- **Lista unificada** de terremotos e boletins de tsunami com magnitude, local, profundidade, horário em UTC e no seu fuso,
  tempo relativo ("há 5 min") e distância até você (ou até São Paulo, por padrão).
- **Fusão de fontes**: o mesmo terremoto reportado por USGS, EMSC e USP vira **um único evento**, com links para todas
  as agências e as várias estimativas de magnitude. Dentro do Brasil, a USP é a fonte principal.
- **Tsunami em três níveis de confiança**:
  1. **Boletim oficial** (PTWC/NTWC via tsunami.gov): Alerta (*Warning*), Ameaça (*Threat*), Aviso (*Advisory*),
     Atenção/Vigilância (*Watch*), Informativo e Cancelado. O boletim é associado automaticamente ao terremoto que o originou.
  2. **Possível**: a USGS marcou o evento com `tsunami=1` (grande evento em região oceânica). Isso **não** quer dizer que houve tsunami.
  3. **Potencial (estimativa)**: heurística deste site (M ≥ 6,5, raso, nome de região oceânica). Fica bem claro na tela que não é oficial.
- **Banner vermelho** no topo sempre que houver alerta de tsunami ativo (Watch ou acima, emitido nas últimas 24 h).
- **Mapa-múndi interativo (Leaflet)** que abre com o planeta inteiro. Cor e tamanho indicam a magnitude, e eventos com tsunami
  têm ícone 🌊 (pulsando se o alerta estiver ativo). O mapa traz:
  - **grade de latitude/longitude** com rótulos, Equador e trópicos (fica mais fina, de 10°, ao aproximar);
  - **coordenadas sob o cursor** (ou do centro do mapa, no celular) e escala em km;
  - atalhos **🌍 Mundo / AS / BR** e camada opcional de **placas tectônicas** (zonas de subducção em vermelho);
  - ao selecionar um evento: **mira nas coordenadas**, anéis de 100 e 300 km e a **rota mais curta até você**, com a distância.
- **Painel "Onde foi o sismo"** em cada evento:
  - **mini mapa-múndi** com modos *Mundo* (onde fica no planeta) e *Região* (cidades próximas, anéis de distância, placas);
  - **coordenadas** em decimal e em graus, minutos e segundos, com botão de copiar e links para OpenStreetMap e Google Maps;
  - **profundidade explicada**: classe (raso, intermediário ou profundo), o que isso significa na prática, incerteza (USGS)
    e um **perfil em corte** da crosta e do manto mostrando onde ficou o hipocentro;
  - **superfície no epicentro**: em terra (altitude) ou **no mar (profundidade do oceano, via batimetria GEBCO)**, com aviso
    quando um sismo raso acontece sob o mar;
  - **hora solar e dia/noite** no epicentro no momento do sismo;
  - **região sísmica** (Flinn-Engdahl), **placa tectônica**, **limite de placas mais próximo** (e se é zona de subducção)
    e **cidades mais próximas**, com distância, direção e população;
  - **contexto tectônico** da região (texto da USGS);
  - **dados técnicos da USGS**: incerteza horizontal e vertical, estações, lacuna azimutal, **tipo de falha** (mecanismo focal),
    momento sísmico, intensidade máxima estimada (ShakeMap) e relatos "Você sentiu?".
- **Destaques visuais** para M ≥ 5,0 e M ≥ 6,0.
- **Filtros**: magnitude mínima, região (Global, América do Sul, Brasil, Américas, Europa/Mediterrâneo, Ásia/Oceania, até 1.500 km de você),
  período (1 h / 24 h / 7 dias), tipo (todos / só terremotos / só com tsunami) e ordenação (recentes / maior / mais próximos).
- **Atualização automática** a cada 60 s, mais o **WebSocket do EMSC**, que traz eventos novos em segundos.
  Fica mais lenta (5 min) quando a aba está em segundo plano e os alertas estão desligados.
- **Alertas opcionais**: som (gerado na hora, sem arquivos), notificação do navegador, toast na tela e contador no título da aba.
  Você escolhe a magnitude mínima, e os boletins de tsunami podem sempre gerar alerta.
- **Detalhes ao clicar**: links oficiais (USGS, EMSC, USP, boletim e CAP do tsunami.gov, SHOA, Defesa Civil), uma busca no X
  pelos posts das contas oficiais naquele dia e a timeline embutida sob demanda.
- **Link direto para um evento** (`#ev=USGS:us7000...`), que você pode copiar e compartilhar.
- **Português e inglês** (botão PT/EN), **tema claro/escuro** automático, layout responsivo (abas Lista/Mapa no celular)
  e uso por teclado.
- **Tolerância a falhas**: se uma fonte cair, o app mantém os últimos dados, mostra o status (🟢 ok, 🟡 cache, 🔴 erro)
  e tenta de novo com *backoff* exponencial.

---

## 📁 Estrutura

```
sismo-monitor/
├── index.html                 # página única
├── css/style.css              # estilos (mobile-first, claro/escuro)
├── js/
│   ├── config.js              # ⚙️ TUDO configurável: fontes, intervalos, cores, regiões, contas do X
│   ├── i18n.js                # textos PT/EN
│   ├── utils.js               # geo (haversine, polígonos), formatação, fetch com timeout, storage
│   ├── store.js               # fusão de fontes, associação de tsunami, filtros e ordenação
│   ├── map.js                 # mapa-múndi principal + mini mapa do painel de detalhes
│   ├── location.js            # dados do local: cidades, região, altitude/batimetria, placas, dados técnicos USGS
│   ├── ui.js                  # lista, banner, status, painel de detalhes
│   ├── notify.js              # som, notificações e toasts
│   ├── app.js                 # estado, ciclo de atualização, eventos da interface
│   └── sources/
│       ├── usgs.js            # USGS GeoJSON feeds
│       ├── emsc.js            # EMSC FDSN + WebSocket
│       ├── usp.js             # USP / Rede Sismográfica Brasileira
│       └── tsunami.js         # tsunami.gov (PTWC + NTWC)
├── data/                      # JSON gerado automaticamente (tsunami.json, usp.json)
│   └── plates/                # placas tectônicas PB2002 (cópia local, ver ATTRIBUTION.md)
├── scripts/fetch_feeds.py     # baixa as fontes sem CORS → data/*.json (só biblioteca padrão)
├── server.py                  # servidor local opcional que mantém data/ sempre fresco
├── extras/cors-proxy-worker.js# proxy CORS (Cloudflare Workers) para tsunami em tempo real
├── .github/workflows/deploy.yml  # GitHub Pages + atualização agendada dos feeds
├── Dockerfile, docker-compose.yml
├── tests/                     # testes do parser (python -m unittest discover tests)
└── LICENSE                    # MIT
```

---

## 🚀 Rodar localmente

Requisito: **Python 3.9+**. Não precisa instalar nada.

```bash
git clone https://github.com/SEU-USUARIO/sismo-monitor.git
cd sismo-monitor
python server.py
# abra http://localhost:8080
```

O `server.py` serve o site e, a cada pedido de `data/tsunami.json` ou `data/usp.json` com mais de 60 s,
baixa as fontes de novo. Assim os boletins de tsunami chegam em cerca de 1 minuto.
Ele também oferece um **proxy CORS restrito** (`/proxy?url=…`, só para tsunami.gov, USP e OpenTopoData).
O site o detecta sozinho (`corsProxy: 'auto'`) e passa a ler os boletins e a batimetria GEBCO ao vivo.

**Alternativa sem o servidor Python** (só para testar a interface):

```bash
python -m http.server 8080
```

Nesse modo, USGS e EMSC funcionam normalmente, mas tsunami e USP usam o que estiver em `data/`.
Rode `python scripts/fetch_feeds.py` para atualizar esses arquivos.

> Abrir o `index.html` com duplo clique (`file://`) **não funciona**, porque o navegador bloqueia módulos JavaScript fora de um servidor.

### Docker

```bash
docker compose up --build        # ou: docker build -t sismo-monitor . && docker run -p 8080:8080 sismo-monitor
```

Variáveis de ambiente: `PORT` (8080), `HOST` (0.0.0.0 no container) e `REFRESH_SECONDS` (60).

---

## 🌐 Hospedar no GitHub Pages

1. Crie um repositório (público) e envie os arquivos para a branch `main`.
2. Vá em **Settings → Pages → Build and deployment → Source** e escolha **GitHub Actions**.
3. Em **Actions**, rode o workflow **"Deploy (GitHub Pages + feeds)"** (ou faça qualquer push).
4. O site fica em `https://SEU-USUARIO.github.io/sismo-monitor/`.
5. Opcional: troque `repoUrl` em `js/config.js` e o `USER_AGENT` em `scripts/fetch_feeds.py` pelo endereço do seu repositório.

O workflow roda **a cada 10 minutos**: baixa os boletins de tsunami e os dados da USP, grava em `data/` e republica
o site, sem criar commits. Dá para reduzir para `*/5` no `deploy.yml`, mas o GitHub pode atrasar execuções agendadas
em horários de pico.

> ⏱️ **Atraso do tsunami no GitHub Pages**: no site estático, os boletins de tsunami podem chegar com 5 a 15 min de atraso
> (os terremotos da USGS e do EMSC continuam praticamente em tempo real). Para reduzir esse atraso:
> - publique o proxy de `extras/cors-proxy-worker.js` no **Cloudflare Workers** (plano grátis) e coloque a URL em
>   `CONFIG.corsProxy` (ex.: `'https://meu-proxy.workers.dev/?url='`); ou
> - hospede com `server.py` ou Docker (Render, Fly.io, Railway, uma VPS ou um Raspberry Pi).
>
> Em repositórios públicos, o GitHub desativa workflows agendados depois de **60 dias sem commits**.
> Basta um commit ou clicar em *Enable workflow* para reativar.

---

## 📡 Fontes de dados

### Terremotos

| Fonte | Endpoint | Como é usado | Atualização |
|---|---|---|---|
| **USGS** (EUA) | `earthquake.usgs.gov/earthquakes/feed/v1.0/summary/{nível}_{período}.geojson` | Direto do navegador (CORS liberado). O app escolhe o menor feed que atende o filtro (`all`, `1.0`, `2.5`, `4.5` × `hour`, `day`, `week`). | ~1 min |
| **EMSC-CSEM** (Europa, cobertura global) | `seismicportal.eu/fdsnws/event/1/query?format=json` e `wss://www.seismicportal.eu/standing_order/websocket` | FDSN no polling + **WebSocket** para eventos novos em segundos. | segundos a minutos |
| **Centro de Sismologia da USP** (Rede Sismográfica Brasileira) | `moho.iag.usp.br/fdsnws/event/1/query?format=text` | O app tenta direto; se o CORS bloquear, usa `data/usp.json`, gerado pela Action ou pelo `server.py`. | depende do modo |

**Por que não a IRIS?** O serviço de eventos `fdsnws-event` da IRIS/EarthScope foi **aposentado em 1º de junho de 2026**.
A própria EarthScope indica a USGS (NEIC) e o ISC como substitutos. O ISC é voltado a catálogos revisados, não a tempo real. No lugar, a USP entrou como fonte complementar, com foco no Brasil.

### Tsunamis

| Fonte | Feed | Cobertura |
|---|---|---|
| **PTWC**, Pacific Tsunami Warning Center (NOAA) | `https://www.tsunami.gov/events/xml/PHEBAtom.xml` | Havaí, territórios dos EUA no Pacífico e no Caribe, e mensagens **internacionais** (incluindo a costa do Pacífico da América do Sul) |
| **NTWC**, National Tsunami Warning Center (NOAA) | `https://www.tsunami.gov/events/xml/PAAQAtom.xml` | EUA continental, Alasca e Canadá |
| **USGS**, campo `tsunami` | (vem no feed de terremotos) | Sinaliza grandes eventos oceânicos; não confirma que houve tsunami |

Os feeds Atom do tsunami.gov normalmente **não liberam CORS**. Por isso são lidos pelo `scripts/fetch_feeds.py`
(na Action ou no `server.py`) ou pelo seu proxy. O parser lê os campos *Category*, *Bulletin Issue Time*,
*Preliminary Magnitude*, *Lat/Lon* e *Affected Region*, além dos links do boletim (.txt) e do arquivo CAP.

> 🇨🇱🇧🇷 Para o Chile, o órgão oficial de alerta de tsunami é o **SHOA**. No Brasil, as orientações vêm da **Defesa Civil**.
> Nenhum dos dois tem API pública de alertas, então o app mostra links para eles nos detalhes de eventos com tsunami.

### Dados do local do sismo (painel de detalhes)

Essas fontes só são consultadas quando alguém **abre** um evento, e as respostas ficam em cache na memória.

| Dado | Fonte | Observações |
|---|---|---|
| Cidades próximas (distância, direção, população) | **USGS Geoserve** `earthquake.usgs.gov/ws/geoserve/places.json?type=event` | Funciona para qualquer coordenada, inclusive eventos só do EMSC ou da USP |
| Região sísmica (Flinn-Engdahl) e contexto tectônico | **USGS Geoserve** `…/geoserve/regions.json` | O resumo tectônico vem em HTML e em inglês. O app o converte em texto puro, sem executar nada |
| Profundidade do oceano / altitude | **GEBCO 2020** via [OpenTopoData](https://www.opentopodata.org/) (~450 m, inclui o fundo do mar) | API pública limitada a 1 req/s e 1.000 req/dia por IP. Se o navegador bloquear (CORS), usa o proxy |
| Altitude (reserva) | **Copernicus DEM GLO-90** via [Open-Meteo](https://open-meteo.com/en/docs/elevation-api) | Só terra firme. Valores ≤ 0 aparecem como "provavelmente no mar" |
| Placa tectônica e limite mais próximo | **PB2002** (Bird, 2003), arquivos locais em `data/plates/` | Calculado no navegador, sem rede |
| Incertezas, estações, mecanismo focal, ShakeMap, DYFI | **USGS**, GeoJSON de detalhe do evento | Só para eventos que a USGS também publicou |
| Hora solar e dia/noite no epicentro | Cálculo local (fórmulas da NOAA) | É a hora pelo Sol, não pelo fuso oficial |

### X (Twitter)

A API do X é paga e restrita, e não há RSS oficial. O app **não depende dela**. Nos detalhes de cada evento, ele oferece:

- uma **busca pronta** no X pelos posts das contas oficiais relevantes entre o dia do evento e 2 dias depois
  (`from:USGS_Quakes OR from:NWS_PTWC ... since:… until:…`);
- links para as contas oficiais: **@USGS_Quakes**, **@USGS**, **@USGSVolcanoes**, **@EMSC**, **@LastQuake**,
  **@NWS_PTWC**, **@NWS_NTWC**, **@NOAA**, **@NWS** e **@Senapred** (Chile, para eventos na América do Sul);
- **timeline embutida** pelo `widgets.js` oficial, carregada só quando você clica. Ela pode exigir login no X para aparecer.

> Não existe uma conta oficial **@PTWC**. A conta do Pacific Tsunami Warning Center é **@NWS_PTWC**.
> Para mudar as contas, edite `CONFIG.x.accounts` em `js/config.js`.

---

## ⚙️ Configuração

Tudo fica em **`js/config.js`**, com comentários. Os ajustes mais comuns:

| O quê | Onde |
|---|---|
| Intervalo de atualização | `refresh.earthquakesMs`, `refresh.tsunamiMs` |
| Ligar/desligar fontes | `sources.usgs.enabled`, `sources.emsc.useWebsocket`… |
| Proxy CORS (tsunami e batimetria) | `corsProxy` (`'auto'` detecta o `server.py`) |
| Limites de destaque (5,0 / 6,0) | `thresholds` |
| Cidade de referência padrão | `defaultReference` |
| Regiões do filtro (polígonos) | `regions` |
| Regras de fusão de duplicatas | `dedupe` |
| Heurística de tsunami | `tsunamiHeuristic` |
| Provedor de mapas | `map.tileUrl` (respeite a [política de uso do OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/)) |
| Contas do X | `x.accounts` |

As preferências do usuário (filtros, alertas, idioma e localização arredondada a ~1 km) ficam só no `localStorage` do navegador.

---

## 🤝 Boas práticas com as APIs

- **USGS**: usa os feeds estáticos (servidos por CDN), que a própria USGS recomenda para aplicações automáticas,
  e escolhe o menor feed possível para o filtro.
- **EMSC**: o WebSocket evita polling agressivo. O FDSN é consultado a cada 60 s.
- Com a aba em segundo plano e sem alertas, o polling cai para 5 min.
- Quando uma fonte falha, as novas tentativas seguem *backoff* exponencial (até 10 min).
- O `fetch_feeds.py` se identifica com um `User-Agent`. Coloque nele a URL do seu repositório.
- No GitHub Pages, cada visitante **não** consulta o tsunami.gov. Só a Action consulta. O proxy do Cloudflare
  também tem cache de 30 s na borda.

---

## 🧪 Testes

```bash
python -m unittest discover tests
```

Os testes cobrem o parser dos boletins de tsunami (com uma amostra fictícia na mesma estrutura do feed real)
e o formato texto do FDSN.

---

## 🔮 Melhorias futuras

- **Service Worker / PWA**: instalar no celular, funcionar offline e receber notificações *push* com a aba fechada.
- **Web Push** a partir da GitHub Action ou de um Worker, para alertar sem o site aberto.
- **Mais fontes de tsunami**: GDACS, JMA (Japão), BMKG (Indonésia), SHOA (se publicar feed) e os centros regionais da UNESCO/IOC.
- **Mais fontes sísmicas**: CSN (Chile), IGP (Peru), GFZ/GEOFON e INGV, via FDSN.
- **Mapa do ShakeMap** sobreposto ao mini mapa e **mecanismo focal** também para eventos do EMSC.
- **Fuso horário oficial** do epicentro (hoje o app mostra a hora solar).
- **Gráfico de atividade** (eventos por hora e magnitude) e sequência de réplicas.
- **Polígonos de regiões mais precisos** (GeoJSON de países) e filtro por país.
- Testes automatizados de interface (Playwright) no CI.
- Mais idiomas (espanhol é o próximo candidato natural).

---

## 📄 Licença

[MIT](LICENSE). Use, modifique e distribua à vontade.

Os **dados** pertencem às suas agências. USGS e NOAA publicam dados de domínio público (governo dos EUA).
EMSC e USP pedem citação da fonte, e o rodapé do app já faz isso. Mapas © colaboradores do OpenStreetMap / CARTO.
Placas tectônicas: Peter Bird (2003), conversão de Hugo Ahlenius/Nordpil ([fraxen/tectonicplates](https://github.com/fraxen/tectonicplates)), licença ODC-By 1.0 (ver `data/plates/ATTRIBUTION.md`).
Batimetria: GEBCO Compilation Group (GEBCO 2020), via OpenTopoData. Altitude: Copernicus DEM, via Open-Meteo.
