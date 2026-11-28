#!/usr/bin/env node
/**
 * Real-data GRID Open Access fetcher for rito.
 * Reads process.env.GRID_API_KEY (from env or .env/.env.local; never exposed to browser)
 * and queries ONLY real data from:
 *   1. GRID Central Data Feed (GraphQL) — titles, tournaments, series, teams, format, startTimeScheduled
 *   2. GRID Series State API (GraphQL) — live & post-match game states, segments, objectives, players
 *   3. GRID File Download API (REST) — optional end-state, Riot match-history & events JSONL when ready
 *
 * Strictly zero invented/mock data: missing telemetry remains null/empty cleanly.
 */

import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'public', 'data');
const MATCHES_DIR = path.join(DATA_DIR, 'matches');
const CACHE_DIR = path.join(ROOT_DIR, '.cache');
const RATE_STATE_PATH = path.join(CACHE_DIR, 'grid-sync-state.json');

const MIN_SYNC_INTERVAL_MS = 60 * 1000; // Regla estricta: nunca actualizar en menos de 1 minuto
const HOURLY_API_CALL_LIMIT = 115; // Margen de seguridad bajo el límite de 120 llamadas/hora
const META_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12h para esquemas GraphQL y títulos

const GRID_CENTRAL_ENDPOINT = 'https://api-op.grid.gg/central-data/graphql';
const GRID_SERIES_STATE_ENDPOINT = 'https://api-op.grid.gg/live-data-feed/series-state/graphql';
const GRID_FILE_DOWNLOAD_BASES = [
  'https://api.grid.gg/file-download',
  'https://api-op.grid.gg/file-download',
];

function loadRateState() {
  try {
    if (!fs.existsSync(RATE_STATE_PATH)) {
      return { callTimestamps: [], lastSyncAtMs: 0, metaCache: null, artifactCheckedIds: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(RATE_STATE_PATH, 'utf-8'));
    const now = Date.now();
    const callTimestamps = Array.isArray(parsed?.callTimestamps)
      ? parsed.callTimestamps.filter((ts) => typeof ts === 'number' && now - ts < 3600 * 1000)
      : [];
    return {
      callTimestamps,
      lastSyncAtMs: Number(parsed?.lastSyncAtMs || 0),
      metaCache: parsed?.metaCache || null,
      artifactCheckedIds: parsed?.artifactCheckedIds && typeof parsed.artifactCheckedIds === 'object'
        ? parsed.artifactCheckedIds
        : {},
    };
  } catch {
    return { callTimestamps: [], lastSyncAtMs: 0, metaCache: null, artifactCheckedIds: {} };
  }
}

let rateState = loadRateState();

function saveRateState() {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const now = Date.now();
    rateState.callTimestamps = rateState.callTimestamps.filter((ts) => now - ts < 3600 * 1000);
    fs.writeFileSync(RATE_STATE_PATH, JSON.stringify(rateState, null, 2), 'utf-8');
  } catch {
    // Ignore cache write errors
  }
}

function getCallsLastHour() {
  const now = Date.now();
  rateState.callTimestamps = rateState.callTimestamps.filter((ts) => now - ts < 3600 * 1000);
  return rateState.callTimestamps.length;
}

function getRemainingHourlyBudget() {
  return Math.max(0, HOURLY_API_CALL_LIMIT - getCallsLastHour());
}

function consumeApiBudget(priority = 'normal') {
  const used = getCallsLastHour();
  const reserve = priority === 'critical' ? 0 : 8;
  if (used >= HOURLY_API_CALL_LIMIT - reserve) {
    return false;
  }
  rateState.callTimestamps.push(Date.now());
  return true;
}

function loadLocalEnvFiles() {
  for (const fileName of ['.env', '.env.local']) {
    const filePath = path.join(ROOT_DIR, fileName);
    if (!fs.existsSync(filePath)) continue;
    try {
      const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        if (!(key in process.env) || !process.env[key]) {
          process.env[key] = val;
        }
      }
    } catch {
      // Ignore unreadable env file
    }
  }
}

loadLocalEnvFiles();

const KNOWN_VENUES = [
  {
    id: 'seoul',
    city: 'Seúl',
    country: 'Corea del Sur',
    arena: 'LoL Park · Sangam Colosseum',
    lat: 37.5665,
    lng: 126.978,
    timezone: 'Asia/Seoul',
    leagues: ['LCK', 'VCT Pacific'],
    description: 'Sede principal de la LCK y competiciones de Riot en Corea del Sur.',
  },
  {
    id: 'berlin',
    city: 'Berlín',
    country: 'Alemania',
    arena: 'Riot Games Arena EMEA',
    lat: 52.52,
    lng: 13.405,
    timezone: 'Europe/Berlin',
    leagues: ['LEC', 'VCT EMEA', 'EMEA Masters'],
    description: 'Estudio europeo oficial en Adlershof para LEC y VCT EMEA.',
  },
  {
    id: 'los-angeles',
    city: 'Los Ángeles',
    country: 'Estados Unidos',
    arena: 'Riot Games Arena LA',
    lat: 34.0522,
    lng: -118.2437,
    timezone: 'America/Los_Angeles',
    leagues: ['LCS', 'LTA', 'VCT Americas'],
    description: 'Sede oficial norteamericana para LTA/LCS y VCT Americas.',
  },
  {
    id: 'sao-paulo',
    city: 'São Paulo',
    country: 'Brasil',
    arena: 'Arena CBLOL',
    lat: -23.5505,
    lng: -46.6333,
    timezone: 'America/Sao_Paulo',
    leagues: ['LTA South', 'CBLOL', 'VCT Americas'],
    description: 'Estudio brasileño de League of Legends y circuitos regionales.',
  },
  {
    id: 'shanghai',
    city: 'Shanghái',
    country: 'China',
    arena: 'VCT CN / LPL Arena',
    lat: 31.1897,
    lng: 121.491,
    timezone: 'Asia/Shanghai',
    leagues: ['LPL', 'VCT CN', 'Masters'],
    description: 'Sede principal de LPL y VCT China en Shanghái.',
  },
  {
    id: 'taipei',
    city: 'Taipéi',
    country: 'Taiwán',
    arena: 'LCP Arena',
    lat: 25.033,
    lng: 121.5654,
    timezone: 'Asia/Taipei',
    leagues: ['LCP', 'PCS'],
    description: 'Sede de League of Legends Championship Pacific (LCP).',
  },
  {
    id: 'tokyo',
    city: 'Tokio',
    country: 'Japón',
    arena: 'Tokio Esports Venue',
    lat: 35.6762,
    lng: 139.6503,
    timezone: 'Asia/Tokyo',
    leagues: ['VCT Pacific', 'LJL', 'Challengers JP'],
    description: 'Sede de torneos japoneses y citas regionales de VCT Pacific.',
  },
  {
    id: 'london',
    city: 'Londres',
    country: 'Reino Unido',
    arena: 'The O2 Arena',
    lat: 51.503,
    lng: 0.0032,
    timezone: 'Europe/London',
    leagues: ['Worlds', 'NLC'],
    description: 'Sede europea internacional en Londres.',
  },
  {
    id: 'paris',
    city: 'París',
    country: 'Francia',
    arena: 'Adidas Arena · París',
    lat: 48.8994,
    lng: 2.3608,
    timezone: 'Europe/Paris',
    leagues: ['Champions', 'LFL'],
    description: 'Sede francesa de competiciones VALORANT Champions y LFL.',
  },
  {
    id: 'madrid',
    city: 'Madrid',
    country: 'España',
    arena: 'Madrid Arena',
    lat: 40.4138,
    lng: -3.7385,
    timezone: 'Europe/Madrid',
    leagues: ['Masters', 'Superliga', 'VCT Challengers Spain'],
    description: 'Sede española destacada de ligas regionales e internacionales.',
  },
  {
    id: 'bangkok',
    city: 'Bangkok',
    country: 'Tailandia',
    arena: 'UOB Live Bangkok',
    lat: 13.7563,
    lng: 100.5018,
    timezone: 'Asia/Bangkok',
    leagues: ['Masters', 'VCT Pacific'],
    description: 'Sede del sudeste asiático para eventos internacionales de VALORANT.',
  },
  {
    id: 'toronto',
    city: 'Toronto',
    country: 'Canadá',
    arena: 'Enercare Centre',
    lat: 43.6335,
    lng: -79.415,
    timezone: 'America/Toronto',
    leagues: ['Masters', 'VCT Americas'],
    description: 'Sede canadiense de eventos internacionales de VALORANT.',
  },
  {
    id: 'santiago',
    city: 'Santiago',
    country: 'Chile',
    arena: 'Santiago Esports',
    lat: -33.4489,
    lng: -70.6693,
    timezone: 'America/Santiago',
    leagues: ['Masters', 'VCT Americas', 'LLA'],
    description: 'Sede sudamericana de circuitos competitivos de Riot Games.',
  },
];

const VENUE_BY_ID = new Map(KNOWN_VENUES.map((v) => [v.id, v]));

async function queryGridGraphQL(endpoint, apiKey, query, variables = {}, timeoutMs = 15000, priority = 'critical') {
  if (!consumeApiBudget(priority)) {
    throw new Error(`Hourly GRID call budget reached (${getCallsLastHour()}/${HOURLY_API_CALL_LIMIT})`);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw new Error(`GRID HTTP ${res.status}${bodyText ? `: ${bodyText.slice(0, 140)}` : ''}`);
    }
    const json = await res.json();
    if (json.errors?.length && !json.data) {
      throw new Error(json.errors[0].message || 'GRID GraphQL error');
    }
    if (json.errors?.length) {
      // Partial data returned with field errors
      throw new Error(json.errors[0].message || 'GRID GraphQL partial error');
    }
    return json.data;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchJsonWithKey(url, apiKey, timeoutMs = 10000, priority = 'normal') {
  if (!consumeApiBudget(priority)) {
    return null;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'x-api-key': apiKey,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchBufferWithKey(url, apiKey, timeoutMs = 12000, maxBytes = 12 * 1024 * 1024, priority = 'normal') {
  if (!consumeApiBudget(priority)) {
    return null;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'x-api-key': apiKey },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const len = Number(res.headers.get('content-length') || 0);
    if (len > maxBytes) return null;
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) return null;
    return Buffer.from(ab);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Minimal pure-Node ZIP single-entry text extractor for GRID .jsonl.zip event archives.
 */
function extractFirstZipText(buf) {
  if (!buf || buf.length < 30 || buf.readUInt32LE(0) !== 0x04034b50) return null;
  try {
    const compressionMethod = buf.readUInt16LE(8);
    const fileNameLen = buf.readUInt16LE(26);
    const extraLen = buf.readUInt16LE(28);
    const dataStart = 30 + fileNameLen + extraLen;

    // Locate Central Directory or next PK header to determine compressed length reliably when bit 3 (data descriptor) is set
    let compressedSize = buf.readUInt32LE(18);
    if (compressedSize === 0) {
      // Scan End of Central Directory (0x06054b50) from end
      for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) {
          const cdOffset = buf.readUInt32LE(i + 16);
          if (cdOffset < buf.length && buf.readUInt32LE(cdOffset) === 0x02014b50) {
            compressedSize = buf.readUInt32LE(cdOffset + 20);
          }
          break;
        }
      }
    }
    if (!compressedSize || dataStart + compressedSize > buf.length) {
      // Fallback: inflate until next PK signature or end
      const rawSlice = buf.subarray(dataStart);
      if (compressionMethod === 0) return rawSlice.toString('utf-8');
      if (compressionMethod === 8) return zlib.inflateRawSync(rawSlice).toString('utf-8');
      return null;
    }

    const payload = buf.subarray(dataStart, dataStart + compressedSize);
    if (compressionMethod === 0) return payload.toString('utf-8');
    if (compressionMethod === 8) return zlib.inflateRawSync(payload).toString('utf-8');
    return null;
  } catch {
    return null;
  }
}

function unwrapTypeInfo(typeObj) {
  let cur = typeObj;
  let guard = 0;
  while (cur && guard < 8) {
    if (cur.name) {
      return { name: cur.name, kind: cur.kind || null };
    }
    cur = cur.ofType;
    guard++;
  }
  return { name: null, kind: null };
}

function unwrapTypeName(typeObj) {
  return unwrapTypeInfo(typeObj).name;
}

async function introspectTypes(endpoint, apiKey, typeNames) {
  const unique = Array.from(new Set(typeNames.filter(Boolean)));
  if (!unique.length) return {};
  const typeFrag = `
        name
        kind
        fields {
          name
          type {
            name
            kind
            ofType { name kind ofType { name kind ofType { name kind } } }
          }
        }
        inputFields {
          name
          type {
            name
            kind
            ofType { name kind ofType { name kind } }
          }
        }`;
  const aliases = unique
    .map(
      (name, idx) => `
      t${idx}: __type(name: "${name}") {
        ${typeFrag}
        possibleTypes {
          ${typeFrag}
        }
      }
    `
    )
    .join('\n');

  try {
    const data = await queryGridGraphQL(endpoint, apiKey, `query Introspect { ${aliases} }`, {}, 10000);
    const out = {};
    unique.forEach((name, idx) => {
      const t = data?.[`t${idx}`];
      if (t) out[name] = t;
    });
    return out;
  } catch {
    return {};
  }
}

function fieldSetOf(typeMeta) {
  const fields = typeMeta?.fields || typeMeta?.inputFields || [];
  return new Map(fields.map((f) => [f.name, unwrapTypeName(f.type)]));
}

function scalarFieldSetOf(typeMeta) {
  const fields = typeMeta?.fields || typeMeta?.inputFields || [];
  const set = new Set();
  for (const f of fields) {
    const info = unwrapTypeInfo(f.type);
    if (!info.kind || info.kind === 'SCALAR' || info.kind === 'ENUM') {
      set.add(f.name);
    }
  }
  return set;
}

async function discoverRiotTitles(apiKey) {
  const titlesQuery = `
    query DiscoverTitles {
      titles {
        id
        name
      }
    }
  `;
  try {
    const data = await queryGridGraphQL(GRID_CENTRAL_ENDPOINT, apiKey, titlesQuery, {}, 10000);
    const list = Array.isArray(data?.titles) ? data.titles : [];
    const lolIds = [];
    const valIds = [];
    for (const t of list) {
      const n = String(t.name || '').toLowerCase();
      if (n.includes('league of legends') || n === 'lol') lolIds.push(String(t.id));
      else if (n.includes('valorant') || n === 'val') valIds.push(String(t.id));
    }
    if (lolIds.length || valIds.length) {
      console.log(
        `[fetch-data] Discovered Riot titles from GRID: LoL=[${lolIds.join(',')}], VALORANT=[${valIds.join(',')}]`
      );
      return { lolIds, valIds, discovered: true };
    }
  } catch (err) {
    console.warn(`[fetch-data] titles query unavailable (${err.message}); using standard Riot IDs.`);
  }
  return { lolIds: ['3', '1'], valIds: ['6'], discovered: false };
}

function buildDynamicCentralSeriesSelection(centralMeta) {
  const seriesFields = fieldSetOf(centralMeta.Series);
  const tourneyFields = fieldSetOf(centralMeta.Tournament);
  const teamPartFields = fieldSetOf(centralMeta.TeamParticipant);
  const formatFields = fieldSetOf(centralMeta.SeriesFormat);

  const hasIntrospection = seriesFields.size > 0;

  const tourneyParts = ['id', 'name'];
  if (!hasIntrospection || tourneyFields.has('nameShortened')) tourneyParts.push('nameShortened');
  if (hasIntrospection && tourneyFields.has('startDate')) tourneyParts.push('startDate');
  if (hasIntrospection && tourneyFields.has('endDate')) tourneyParts.push('endDate');
  if (!hasIntrospection || tourneyFields.has('parent')) {
    tourneyParts.push('parent { id name nameShortened }');
  }

  const formatParts = ['name'];
  if (!hasIntrospection || formatFields.has('nameShortened')) formatParts.push('nameShortened');

  const baseInfoParts = ['id', 'name', 'nameShortened'];
  const teamParts = [`baseInfo { ${baseInfoParts.join(' ')} }`];
  if (!hasIntrospection || teamPartFields.has('scoreAdvantage')) teamParts.push('scoreAdvantage');

  const nodeParts = [
    'id',
    'startTimeScheduled',
    'title { id name nameShortened }',
    `format { ${formatParts.join(' ')} }`,
    `tournament { ${tourneyParts.join(' ')} }`,
    `teams { ${teamParts.join(' ')} }`,
  ];

  if (hasIntrospection && seriesFields.has('type')) nodeParts.push('type');
  if (hasIntrospection && seriesFields.has('productServiceLevels')) {
    nodeParts.push('productServiceLevels { productName serviceLevel }');
  }
  if (hasIntrospection && seriesFields.has('streams')) {
    nodeParts.push('streams { url }');
  }

  const filterFields = fieldSetOf(centralMeta.SeriesFilter);
  const titleFilterKey =
    !filterFields.size || filterFields.has('titleIds')
      ? 'titleIds'
      : filterFields.has('titleId')
        ? 'titleId'
        : 'titleIds';
  const supportsTypesFilter = filterFields.has('types');

  return {
    nodeSelection: nodeParts.join('\n              '),
    titleFilterKey,
    supportsTypesFilter,
  };
}

async function fetchAllSeriesForTitleGroup(apiKey, titleIds, label, centralCfg) {
  if (!titleIds.length) return [];

  const now = Date.now();
  const pastStart = new Date(now - 21 * 24 * 3600 * 1000).toISOString();
  const pastEnd = new Date(now + 4 * 3600 * 1000).toISOString();
  const futureStart = new Date(now - 1 * 3600 * 1000).toISOString();
  const futureEnd = new Date(now + 30 * 24 * 3600 * 1000).toISOString();

  const titleFilterExpr =
    centralCfg.titleFilterKey === 'titleIds'
      ? `titleIds: { in: [${titleIds.map((id) => `"${id}"`).join(', ')}] }`
      : `titleId: { in: [${titleIds.map((id) => `"${id}"`).join(', ')}] }`;
  const typeFilterExpr = centralCfg.supportsTypesFilter ? 'types: ESPORTS' : '';

  const minimalSelection = `
              id
              startTimeScheduled
              title { id name }
              format { name }
              tournament { id name }
              teams { baseInfo { id name nameShortened } }`;

  const runWindow = async (first, direction, windowClause, selection = centralCfg.nodeSelection, useTypeFilter = true) => {
    const query = `
      query FetchSeriesWindow {
        allSeries(
          first: ${first}
          filter: {
            ${titleFilterExpr}
            ${useTypeFilter ? typeFilterExpr : ''}
            ${windowClause}
          }
          orderBy: StartTimeScheduled
          orderDirection: ${direction}
        ) {
          edges {
            node {
              ${selection}
            }
          }
        }
      }
    `;
    const data = await queryGridGraphQL(GRID_CENTRAL_ENDPOINT, apiKey, query, {}, 15000);
    return (data?.allSeries?.edges || []).map((e) => e?.node).filter(Boolean);
  };

  const map = new Map();
  try {
    const recentNodes = await runWindow(
      45,
      'DESC',
      `startTimeScheduled: { gte: "${pastStart}", lte: "${pastEnd}" }`
    );
    for (const n of recentNodes) map.set(String(n.id), n);
  } catch (err) {
    console.warn(`[fetch-data] ${label} recent window failed (${err.message})`);
  }

  try {
    const upcomingNodes = await runWindow(
      35,
      'ASC',
      `startTimeScheduled: { gte: "${futureStart}", lte: "${futureEnd}" }`
    );
    for (const n of upcomingNodes) map.set(String(n.id), n);
  } catch (err) {
    console.warn(`[fetch-data] ${label} upcoming window failed (${err.message})`);
  }

  if (map.size < 10) {
    try {
      const broadNodes = await runWindow(45, 'DESC', '');
      for (const n of broadNodes) map.set(String(n.id), n);
    } catch (err) {
      console.warn(`[fetch-data] ${label} broad query failed (${err.message}); retrying minimal selection.`);
      try {
        const bareNodes = await runWindow(45, 'DESC', '', minimalSelection, false);
        for (const n of bareNodes) map.set(String(n.id), n);
      } catch (err2) {
        console.warn(`[fetch-data] ${label} minimal query failed (${err2.message})`);
      }
    }
  }

  console.log(`[fetch-data] ${label}: fetched ${map.size} unique series.`);
  return Array.from(map.values());
}

/**
 * Inspect SeriesState GraphQL schema once so we request every real field available
 * without risking a GraphQL validation error that silently drops fields.
 */
async function buildSeriesStateQuery(apiKey) {
  const topMeta = await introspectTypes(GRID_SERIES_STATE_ENDPOINT, apiKey, ['SeriesState']);
  const ssFields = fieldSetOf(topMeta.SeriesState);
  const ssScalars = scalarFieldSetOf(topMeta.SeriesState);

  if (ssFields.size > 0) {
    const gameTypeName = ssFields.get('games') || 'GameState';
    const ssTeamTypeName = ssFields.get('teams') || 'SeriesTeamState';
    const childMeta = await introspectTypes(GRID_SERIES_STATE_ENDPOINT, apiKey, [
      gameTypeName,
      ssTeamTypeName,
    ]);
    const gameMeta = childMeta[gameTypeName];
    const ssTeamMeta = childMeta[ssTeamTypeName];
    const gameFields = fieldSetOf(gameMeta);
    const gameScalars = scalarFieldSetOf(gameMeta);
    const ssTeamScalars = scalarFieldSetOf(ssTeamMeta);

    const gameTeamTypeName = gameFields.get('teams') || 'GameTeamState';
    const segmentTypeName = gameFields.get('segments') || 'SegmentState';
    const clockTypeName = gameFields.get('clock') || 'ClockState';
    const deepMeta = await introspectTypes(GRID_SERIES_STATE_ENDPOINT, apiKey, [
      gameTeamTypeName,
      segmentTypeName,
      clockTypeName,
    ]);

    const gTeamMeta = deepMeta[gameTeamTypeName];
    const segMeta = deepMeta[segmentTypeName];
    const clockMeta = deepMeta[clockTypeName];
    const gTeamFields = fieldSetOf(gTeamMeta);
    const gTeamScalars = scalarFieldSetOf(gTeamMeta);
    const segFields = fieldSetOf(segMeta);
    const segScalars = scalarFieldSetOf(segMeta);
    const clockScalars = scalarFieldSetOf(clockMeta);

    const gPlayerTypeName = gTeamFields.get('players') || 'GamePlayerState';
    const segTeamTypeName = segFields.get('teams') || 'SegmentTeamState';
    const gObjTypeName = gTeamFields.get('objectives') || 'ObjectiveState';
    const playerMeta = await introspectTypes(GRID_SERIES_STATE_ENDPOINT, apiKey, [
      gPlayerTypeName,
      segTeamTypeName,
      gObjTypeName,
    ]);
    const gPlayerMeta = playerMeta[gPlayerTypeName];
    const segTeamMeta = playerMeta[segTeamTypeName];
    const objMeta = playerMeta[gObjTypeName];
    const gPlayerFields = fieldSetOf(gPlayerMeta);
    const gPlayerScalars = scalarFieldSetOf(gPlayerMeta);
    const segTeamFields = fieldSetOf(segTeamMeta);
    const segTeamScalars = scalarFieldSetOf(segTeamMeta);
    const objScalars = scalarFieldSetOf(objMeta);

    const pickScalars = (scalarSet, candidates) => candidates.filter((c) => scalarSet.has(c));

    const ssTop = pickScalars(ssScalars, ['id', 'valid', 'started', 'finished', 'updatedAt']);
    if (ssFields.has('format') && !ssScalars.has('format')) {
      ssTop.push('format'); // skip if object unless we select subfields; actually skip format here since Central Data has it
      ssTop.pop();
    }
    const ssTeamSel = pickScalars(ssTeamScalars, [
      'id',
      'name',
      'score',
      'won',
      'kills',
      'deaths',
      'killAssistsGiven',
    ]);

    const playerScalarCandidates = [
      'id',
      'name',
      'kills',
      'deaths',
      'killAssistsGiven',
      'netWorth',
      'money',
      'loadoutValue',
      'damageDealt',
      'damageTaken',
      'score',
    ];

    const buildPlayerSelection = (metaObj, excludeSet = new Set()) => {
      const fMap = fieldSetOf(metaObj);
      const sSet = scalarFieldSetOf(metaObj);
      const parts = playerScalarCandidates.filter((c) => sSet.has(c) && !excludeSet.has(c));
      if (fMap.has('character') && !excludeSet.has('character')) parts.push('character { id name }');
      if (fMap.has('roles') && !excludeSet.has('roles')) parts.push('roles { name }');
      else if (fMap.has('role') && sSet.has('role') && !excludeSet.has('role')) parts.push('role');
      if (fMap.has('unitKills') && !excludeSet.has('unitKills')) parts.push('unitKills { unitName count }');
      return parts;
    };

    const basePlayerParts = buildPlayerSelection(gPlayerMeta);
    const basePlayerKeySet = new Set(basePlayerParts.map((p) => p.split(' ')[0]));
    const playerFragments = [];
    for (const sub of gPlayerMeta?.possibleTypes || []) {
      const subParts = buildPlayerSelection(sub, basePlayerKeySet);
      if (subParts.length > 0) {
        playerFragments.push(`... on ${sub.name} { ${subParts.join(' ')} }`);
      }
    }
    const gPlayerSel = [...basePlayerParts, ...playerFragments];

    const objSel = pickScalars(objScalars, ['id', 'type', 'completionCount', 'completedFirst']);

    const teamScalarCandidates = [
      'id',
      'name',
      'side',
      'score',
      'won',
      'kills',
      'deaths',
      'killAssistsGiven',
      'netWorth',
      'money',
      'loadoutValue',
      'damageDealt',
    ];
    const buildTeamSelection = (metaObj, excludeSet = new Set()) => {
      const fMap = fieldSetOf(metaObj);
      const sSet = scalarFieldSetOf(metaObj);
      const parts = teamScalarCandidates.filter((c) => sSet.has(c) && !excludeSet.has(c));
      if (fMap.has('objectives') && objSel.length && !excludeSet.has('objectives')) {
        parts.push(`objectives { ${objSel.join(' ')} }`);
      }
      return parts;
    };

    const baseTeamParts = buildTeamSelection(gTeamMeta);
    const baseTeamKeySet = new Set(baseTeamParts.map((p) => p.split(' ')[0]));
    const teamFragments = [];
    for (const sub of gTeamMeta?.possibleTypes || []) {
      const subParts = buildTeamSelection(sub, baseTeamKeySet);
      if (subParts.length > 0) {
        teamFragments.push(`... on ${sub.name} { ${subParts.join(' ')} }`);
      }
    }
    const gTeamSel = [...baseTeamParts, ...teamFragments];
    if (gPlayerSel.length) {
      gTeamSel.push(`players { ${gPlayerSel.join(' ')} }`);
    }

    const clockSel = pickScalars(clockScalars, ['currentSeconds', 'duration', 'ticking', 'type']);
    const segTeamSel = pickScalars(segTeamScalars, [
      'id',
      'name',
      'side',
      'won',
      'score',
      'kills',
      'deaths',
      'netWorth',
      'money',
      'loadoutValue',
    ]);
    if (segTeamFields.has('objectives') && objSel.length) {
      segTeamSel.push(`objectives { ${objSel.join(' ')} }`);
    }

    const segSel = pickScalars(segScalars, ['id', 'sequenceNumber', 'type', 'started', 'finished']);
    if (segTeamSel.length) segSel.push(`teams { ${segTeamSel.join(' ')} }`);

    const gameSel = pickScalars(gameScalars, ['id', 'sequenceNumber', 'started', 'finished']);
    if (gameFields.has('map')) gameSel.push('map { name }');
    if (clockSel.length) gameSel.push(`clock { ${clockSel.join(' ')} }`);
    if (gTeamSel.length) gameSel.push(`teams { ${gTeamSel.join(' ')} }`);
    if (segSel.length && segFields.size > 0) gameSel.push(`segments { ${segSel.join(' ')} }`);

    const dynamicQuery = `
      query SeriesStateDynamic($id: ID!) {
        seriesState(id: $id) {
          ${ssTop.join('\n          ')}
          teams { ${ssTeamSel.join(' ')} }
          games {
            ${gameSel.join('\n            ')}
          }
        }
      }
    `;
    console.log(
      `[fetch-data] SeriesState schema introspected (${gPlayerScalars.size} base player fields, ${
        (gPlayerMeta?.possibleTypes || []).length
      } player subtypes, segments=${segFields.size > 0}).`
    );
    return dynamicQuery;
  }

  return null;
}

const FALLBACK_STATE_EXTENDED = `
  query SeriesStateExt($id: ID!) {
    seriesState(id: $id) {
      id
      valid
      started
      finished
      teams { id name score won }
      games {
        sequenceNumber
        started
        finished
        map { name }
        clock { currentSeconds }
        teams {
          id
          name
          side
          score
          won
          netWorth
          money
          objectives { type completionCount }
          players {
            id
            name
            kills
            deaths
            killAssistsGiven
            netWorth
            money
            character { name }
          }
        }
      }
    }
  }
`;

const FALLBACK_STATE_CORE = `
  query SeriesStateCore($id: ID!) {
    seriesState(id: $id) {
      id
      valid
      started
      finished
      teams { id name score won }
      games {
        sequenceNumber
        started
        finished
        map { name }
        teams {
          id
          name
          score
          won
          players {
            id
            name
            kills
            deaths
            killAssistsGiven
          }
        }
      }
    }
  }
`;

async function fetchSeriesStateSafe(apiKey, seriesId, dynamicQuery, statsTracker) {
  if (dynamicQuery) {
    try {
      const dyn = await queryGridGraphQL(
        GRID_SERIES_STATE_ENDPOINT,
        apiKey,
        dynamicQuery,
        { id: seriesId },
        12000
      );
      if (dyn?.seriesState) {
        if (statsTracker) statsTracker.dynamic++;
        return dyn.seriesState;
      }
    } catch (err) {
      if (statsTracker && !statsTracker.firstDynError) {
        statsTracker.firstDynError = err.message;
      }
    }
  }
  try {
    const ext = await queryGridGraphQL(
      GRID_SERIES_STATE_ENDPOINT,
      apiKey,
      FALLBACK_STATE_EXTENDED,
      { id: seriesId },
      12000
    );
    if (ext?.seriesState) {
      if (statsTracker) statsTracker.extended++;
      return ext.seriesState;
    }
  } catch (err) {
    if (statsTracker && !statsTracker.firstExtError) {
      statsTracker.firstExtError = err.message;
    }
  }
  try {
    const core = await queryGridGraphQL(
      GRID_SERIES_STATE_ENDPOINT,
      apiKey,
      FALLBACK_STATE_CORE,
      { id: seriesId },
      12000
    );
    if (core?.seriesState && statsTracker) statsTracker.core++;
    return core?.seriesState || null;
  } catch {
    return null;
  }
}

async function fetchFileDownloadArtifacts(apiKey, seriesId, fdTracker) {
  let listPayload = null;
  for (const base of GRID_FILE_DOWNLOAD_BASES) {
    const res = await fetchJsonWithKey(`${base}/list/${encodeURIComponent(seriesId)}`, apiKey, 8000);
    if (res && Array.isArray(res.files)) {
      listPayload = res.files;
      break;
    }
  }
  if (!listPayload || !listPayload.length) return null;

  const readyFiles = listPayload.filter((f) => f.status === 'ready' && f.fullURL);
  if (!readyFiles.length) return null;

  if (fdTracker && !fdTracker.loggedSample) {
    fdTracker.loggedSample = true;
    console.log(
      `[fetch-data] Sample File Download list for series ${seriesId}: ${readyFiles
        .map((f) => `${f.id}(${f.fileName || ''})`)
        .join(', ')}`
    );
  }

  const stateFile = readyFiles.find(
    (f) => String(f.id || '').includes('state-grid') || String(f.fileName || '').includes('end_state')
  );
  const riotFile = readyFiles.find(
    (f) =>
      String(f.id || '').includes('riot') ||
      String(f.fileName || '').toLowerCase().includes('riot') ||
      String(f.description || '').toLowerCase().includes('riot')
  );
  const eventsFile = readyFiles.find(
    (f) => String(f.id || '').includes('events-grid') || String(f.fileName || '').endsWith('.jsonl.zip')
  );

  const artifacts = {};
  if (stateFile) {
    const isZip = String(stateFile.fileName || '').endsWith('.zip');
    if (isZip) {
      const buf = await fetchBufferWithKey(stateFile.fullURL, apiKey, 10000, 12 * 1024 * 1024);
      const txt = buf ? extractFirstZipText(buf) : null;
      if (txt) {
        try {
          const json = JSON.parse(txt);
          if (json?.seriesState || json?.games) artifacts.gridEndState = json.seriesState || json;
        } catch {
          // Ignore malformed zip json
        }
      }
    } else {
      const json = await fetchJsonWithKey(stateFile.fullURL, apiKey, 10000);
      if (json?.seriesState || json?.games) {
        artifacts.gridEndState = json.seriesState || json;
      }
    }
  }
  if (riotFile) {
    const isZip = String(riotFile.fileName || '').endsWith('.zip');
    if (isZip) {
      const buf = await fetchBufferWithKey(riotFile.fullURL, apiKey, 10000, 12 * 1024 * 1024);
      const txt = buf ? extractFirstZipText(buf) : null;
      if (txt) {
        try {
          artifacts.riotData = JSON.parse(txt);
        } catch {
          // Ignore non-json riot archive
        }
      }
    } else {
      const json = await fetchJsonWithKey(riotFile.fullURL, apiKey, 10000);
      if (json) artifacts.riotData = json;
    }
  }
  if (eventsFile) {
    const buf = await fetchBufferWithKey(eventsFile.fullURL, apiKey, 12000, 10 * 1024 * 1024);
    if (buf) {
      const text = extractFirstZipText(buf);
      if (text) artifacts.eventsJsonl = text;
    }
  }
  return Object.keys(artifacts).length ? artifacts : null;
}

const EXCLUDED_TOURNAMENT_RE = /\b(test|testing|prueba|pruebas)\b/i;

function isExcludedTestTournament(...parts) {
  return parts.some((p) => typeof p === 'string' && EXCLUDED_TOURNAMENT_RE.test(p));
}

function classifyTournament(node) {
  const titleId = String(node.title?.id || '');
  const titleName = `${node.title?.name || ''} ${node.title?.nameShortened || ''}`.toLowerCase();
  const tName = `${node.tournament?.name || ''} ${node.tournament?.nameShortened || ''} ${
    node.tournament?.parent?.name || ''
  }`.toLowerCase();

  const isVal =
    titleId === '6' ||
    titleName.includes('valorant') ||
    titleName === 'val' ||
    tName.includes('vct') ||
    tName.includes('valorant') ||
    tName.includes('masters') ||
    tName.includes('champions') ||
    tName.includes('challengers') ||
    tName.includes('game changers');

  const game = isVal ? 'valorant' : 'lol';

  let leagueId = game === 'lol' ? 'lol-esports' : 'vct';
  let leagueName = node.tournament?.parent?.nameShortened || node.tournament?.nameShortened || (game === 'lol' ? 'LoL Esports' : 'VCT');
  if (leagueName.toUpperCase() === 'GRID-TEST') {
    leagueName = game === 'lol' ? 'GRID-TEST (LoL)' : 'GRID-TEST (VAL)';
  }
  let venueId = 'berlin';
  let city = '';

  if (tName.includes('lec')) {
    leagueId = 'lec'; leagueName = 'LEC'; venueId = 'berlin'; city = 'Berlín';
  } else if (tName.includes('lck')) {
    leagueId = 'lck'; leagueName = 'LCK'; venueId = 'seoul'; city = 'Seúl';
  } else if (tName.includes('lta south') || tName.includes('cblol')) {
    leagueId = 'lta-south'; leagueName = tName.includes('cblol') ? 'CBLOL' : 'LTA South'; venueId = 'sao-paulo'; city = 'São Paulo';
  } else if (tName.includes('lcs') || tName.includes('lta')) {
    leagueId = 'lcs'; leagueName = tName.includes('lta') ? 'LTA' : 'LCS'; venueId = 'los-angeles'; city = 'Los Ángeles';
  } else if (tName.includes('lpl')) {
    leagueId = 'lpl'; leagueName = 'LPL'; venueId = 'shanghai'; city = 'Shanghái';
  } else if (tName.includes('lcp') || tName.includes('pcs')) {
    leagueId = 'lcp'; leagueName = tName.includes('lcp') ? 'LCP' : 'PCS'; venueId = 'taipei'; city = 'Taipéi';
  } else if (tName.includes('worlds') || tName.includes('world championship')) {
    leagueId = 'worlds'; leagueName = 'Worlds'; venueId = 'london'; city = 'Londres';
  } else if (tName.includes('msi') || tName.includes('first stand')) {
    leagueId = 'worlds'; leagueName = tName.includes('first stand') ? 'First Stand' : 'MSI'; venueId = 'seoul'; city = 'Seúl';
  } else if (tName.includes('game changers')) {
    leagueId = 'game-changers'; leagueName = 'Game Changers'; venueId = 'seoul'; city = 'Seúl';
  } else if (tName.includes('emea')) {
    leagueId = 'vct-emea'; leagueName = 'VCT EMEA'; venueId = 'berlin'; city = 'Berlín';
  } else if (tName.includes('americas')) {
    leagueId = 'vct-americas'; leagueName = 'VCT Americas'; venueId = 'los-angeles'; city = 'Los Ángeles';
  } else if (tName.includes('pacific') || tName.includes('japan') || tName.includes('korea')) {
    leagueId = 'vct-pacific'; leagueName = 'VCT Pacific'; venueId = 'tokyo'; city = 'Tokio';
  } else if (tName.includes('cn') || tName.includes('china')) {
    leagueId = 'vct-cn'; leagueName = 'VCT CN'; venueId = 'shanghai'; city = 'Shanghái';
  } else if (tName.includes('masters')) {
    leagueId = 'masters'; leagueName = 'Masters';
    if (tName.includes('bangkok')) { venueId = 'bangkok'; city = 'Bangkok'; }
    else if (tName.includes('toronto')) { venueId = 'toronto'; city = 'Toronto'; }
    else if (tName.includes('madrid')) { venueId = 'madrid'; city = 'Madrid'; }
    else if (tName.includes('santiago')) { venueId = 'santiago'; city = 'Santiago'; }
    else { venueId = 'shanghai'; city = 'Shanghái'; }
  } else if (tName.includes('champions')) {
    leagueId = 'champions'; leagueName = 'Champions';
    if (tName.includes('seoul')) { venueId = 'seoul'; city = 'Seúl'; }
    else if (tName.includes('shanghai')) { venueId = 'shanghai'; city = 'Shanghái'; }
    else { venueId = 'paris'; city = 'París'; }
  } else if (tName.includes('spain') || tName.includes('superliga')) {
    venueId = 'madrid'; city = 'Madrid';
  } else if (tName.includes('lfl') || tName.includes('france')) {
    venueId = 'paris'; city = 'París';
  } else if (tName.includes('nlc')) {
    venueId = 'london'; city = 'Londres';
  } else {
    venueId = game === 'lol' ? 'berlin' : 'los-angeles';
    city = VENUE_BY_ID.get(venueId)?.city || 'Sede oficial';
  }

  return { game, leagueId, leagueName, venueId, city };
}

function formatClockDuration(clockObj, fallbackSeconds = null, minSeconds = 1) {
  const sec = Number(clockObj?.currentSeconds ?? clockObj?.duration ?? fallbackSeconds);
  if (!Number.isFinite(sec) || sec < minSeconds) return null;
  const mins = Math.floor(sec / 60);
  const rem = Math.floor(sec % 60);
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function capitalizeCharacterName(raw) {
  if (!raw) return null;
  const clean = String(raw).trim();
  if (!clean) return null;
  if (clean.toLowerCase() === 'kay/o' || clean.toLowerCase() === 'kayo') return 'KAY/O';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function translateObjectiveLabel(rawType) {
  const t = String(rawType || '').toLowerCase();
  if (t.includes('increaselevel') || t.includes('reachlevel') || t.includes('beginplant')) return null;
  if (t.includes('dragon') || t.includes('drake')) return 'Dragones';
  if (t.includes('baron')) return 'Barones';
  if (t.includes('herald')) return 'Heraldos';
  if (t.includes('grub') || t.includes('void')) return 'Larvas del Vacío';
  if (t.includes('scuttler')) return 'Cangrejos';
  if (t.includes('atakhan')) return 'Atakhan';
  if (t.includes('tower') || t.includes('turret')) return 'Torres';
  if (t.includes('fortifier')) return 'Fortificaciones';
  if (t.includes('nexus')) return 'Nexo';
  if (t.includes('inhib')) return 'Inhibidores';
  if (t.includes('explodebomb')) return 'Spikes detonadas';
  if (t.includes('plant')) return 'Spikes plantadas';
  if (t.includes('defuse')) return 'Desactivaciones';
  if (t.includes('ultimateorb')) return 'Orbes ulti';
  if (t.includes('firstkill')) return 'Primera sangre';
  return rawType;
}

function extractObjectivesSummary(gTeamA, gTeamB) {
  const aggregated = new Map();
  const collect = (teamObj, side) => {
    const list = Array.isArray(teamObj?.objectives) ? teamObj.objectives : [];
    for (const obj of list) {
      const count = Number(obj.completionCount ?? 0);
      if (count > 0 && obj.type) {
        const label = translateObjectiveLabel(obj.type);
        if (!label) continue;
        const key = `${side}:${label}`;
        const prev = aggregated.get(key);
        if (prev) prev.count += count;
        else aggregated.set(key, { teamSide: side, label, count });
      }
    }
  };
  collect(gTeamA, 'A');
  collect(gTeamB, 'B');
  return Array.from(aggregated.values());
}

function parseEventsJsonlByGame(jsonlText, series) {
  const bySeq = new Map();
  const lines = jsonlText.split('\n');

  let curGameSeq = 1;
  let lastEconStep = -1;

  const ensureBucket = (seq) => {
    if (!bySeq.has(seq)) {
      bySeq.set(seq, { economyCurve: [], events: [] });
    }
    return bySeq.get(seq);
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    let frame;
    try {
      frame = JSON.parse(trimmed);
    } catch {
      continue;
    }

    const events = Array.isArray(frame.events) ? frame.events : [frame];
    for (const ev of events) {
      if (!ev || !ev.type) continue;
      const evType = String(ev.type);
      const actorSide =
        ev.actor?.state?.teamId === series.teamA.id ||
        ev.actor?.id === series.teamA.id
          ? 'A'
          : ev.actor?.state?.teamId === series.teamB.id ||
              ev.actor?.id === series.teamB.id
            ? 'B'
            : null;

      if (evType.includes('started-game') || evType.includes('game-started')) {
        const seq = Number(ev.target?.state?.sequenceNumber || ev.actor?.state?.sequenceNumber || curGameSeq);
        if (seq > 0) curGameSeq = seq;
        lastEconStep = -1;
      }

      const bucket = ensureBucket(curGameSeq);
      const ssSource = ev.seriesState || frame.seriesState;
      const gState =
        ssSource?.games?.find((g) => Number(g?.sequenceNumber) === curGameSeq) ||
        ssSource?.games?.[curGameSeq - 1];
      const clockSec = Number(gState?.clock?.currentSeconds ?? 0);
      const minute = Math.floor(clockSec / 60);
      const timeLabel =
        clockSec > 0
          ? `${minute}:${String(Math.floor(clockSec % 60)).padStart(2, '0')}`
          : `Ev ${bucket.events.length + 1}`;

      // Record economy snapshots every >=2 minutes when real netWorth/money exists
      if (gState && Array.isArray(gState.teams) && gState.teams.length >= 2 && minute > lastEconStep + 1) {
        const tA = gState.teams.find((t) => String(t.id) === series.teamA.id) || gState.teams[0];
        const tB = gState.teams.find((t) => t !== tA) || gState.teams[1];
        const valA = Number(tA?.netWorth ?? tA?.money ?? 0);
        const valB = Number(tB?.netWorth ?? tB?.money ?? 0);
        if (valA > 0 || valB > 0) {
          bucket.economyCurve.push({
            step: minute,
            label: `${minute}'`,
            diff: Math.round(valA - valB),
          });
          lastEconStep = minute;
        }
      }

      if (bucket.events.length >= 25) continue;

      if (evType === 'player-killed-player' && bucket.events.every((e) => e.type !== 'first_blood')) {
        bucket.events.push({
          id: `${series.id}-g${curGameSeq}-fb`,
          timeLabel,
          step: minute,
          teamSide: actorSide || 'A',
          type: 'first_blood',
          title: `Primera Sangre · ${ev.actor?.state?.name || 'Jugador'}`,
          detail: `Elimina a ${ev.target?.state?.name || 'rival'}.`,
        });
      } else if (evType.includes('slayDragon') || evType.includes('slayDrake')) {
        bucket.events.push({
          id: `${series.id}-g${curGameSeq}-ev-${bucket.events.length}`,
          timeLabel,
          step: minute,
          teamSide: actorSide || 'A',
          type: 'dragon',
          title: 'Dragón asegurado',
          detail: ev.target?.state?.name || 'Objetivo elemental neutral.',
        });
      } else if (evType.includes('slayBaron')) {
        bucket.events.push({
          id: `${series.id}-g${curGameSeq}-ev-${bucket.events.length}`,
          timeLabel,
          step: minute,
          teamSide: actorSide || 'A',
          type: 'baron',
          title: 'Barón Nashor asegurado',
          detail: 'Bonificación mayor asegurada en la fosa.',
        });
      } else if (evType.includes('destroyed-tower') || evType.includes('destroyTower')) {
        bucket.events.push({
          id: `${series.id}-g${curGameSeq}-ev-${bucket.events.length}`,
          timeLabel,
          step: minute,
          teamSide: actorSide || 'A',
          type: 'tower',
          title: 'Torre destruida',
          detail: ev.target?.state?.name || 'Estructura enemiga derribada.',
        });
      } else if (evType.includes('planted-bomb') || evType.includes('plantBomb')) {
        bucket.events.push({
          id: `${series.id}-g${curGameSeq}-ev-${bucket.events.length}`,
          timeLabel,
          step: bucket.events.length + 1,
          teamSide: actorSide || 'A',
          type: 'spike_plant',
          title: 'Spike plantada',
          detail: ev.actor?.state?.name ? `Por ${ev.actor.state.name}` : 'Planta ejecutada.',
        });
      } else if (evType.includes('defused-bomb') || evType.includes('defuseBomb')) {
        bucket.events.push({
          id: `${series.id}-g${curGameSeq}-ev-${bucket.events.length}`,
          timeLabel,
          step: bucket.events.length + 1,
          teamSide: actorSide || 'A',
          type: 'spike_defuse',
          title: 'Spike desactivada',
          detail: ev.actor?.state?.name ? `Por ${ev.actor.state.name}` : 'Desactivación completada.',
        });
      }
    }
  }
  return bySeq;
}

function enrichFromRiotData(series, detail, riotData) {
  if (!riotData) return detail;
  const games = Array.isArray(riotData) ? riotData : Array.isArray(riotData.games) ? riotData.games : [riotData];
  const isLol = series.game === 'lol';

  if (detail.maps.length === 0) {
    const maps = [];
    games.forEach((raw, idx) => {
      const info = raw?.info || raw;
      if (!info) return;
      if (isLol && Array.isArray(info.participants) && info.participants.length > 0) {
        const blue = info.participants.filter((p) => p.teamId === 100);
        const red = info.participants.filter((p) => p.teamId === 200);
        const toPlayer = (p, side, i) => ({
          id: `${series.id}-riot-${idx + 1}-${side}-${i}`,
          name: p.riotIdGameName || p.summonerName || `Jugador ${i + 1}`,
          teamSide: side,
          role: p.teamPosition || p.individualPosition || null,
          championOrAgent: p.championName || null,
          kills: Number(p.kills ?? 0),
          deaths: Number(p.deaths ?? 0),
          assists: Number(p.assists ?? 0),
          primaryStat: p.goldEarned != null ? Number(p.goldEarned) : null,
          damage: p.totalDamageDealtToChampions != null ? Number(p.totalDamageDealtToChampions) : null,
          secondaryStat:
            p.totalMinionsKilled != null || p.neutralMinionsKilled != null
              ? Number(p.totalMinionsKilled ?? 0) + Number(p.neutralMinionsKilled ?? 0)
              : null,
        });
        const blueWon = blue.some((p) => p.win);
        const redWon = red.some((p) => p.win);
        maps.push({
          mapNumber: idx + 1,
          mapName: `Grieta del Invocador · Partida ${idx + 1}`,
          durationLabel: formatClockDuration(null, info.gameDuration),
          status: 'finished',
          winnerSide: blueWon ? 'A' : redWon ? 'B' : undefined,
          scoreA: blue.reduce((s, p) => s + Number(p.kills ?? 0), 0),
          scoreB: red.reduce((s, p) => s + Number(p.kills ?? 0), 0),
          playersA: blue.map((p, i) => toPlayer(p, 'A', i)),
          playersB: red.map((p, i) => toPlayer(p, 'B', i)),
          economyCurve: [],
          events: [],
        });
      } else if (!isLol && Array.isArray(info.players) && Array.isArray(info.teams)) {
        const teamIds = info.teams.map((t) => t.teamId);
        const tA = info.teams[0];
        const tB = info.teams[1];
        const toValPlayer = (p, side, i) => {
          const rounds = Math.max(1, Number(p.stats?.roundsPlayed ?? 1));
          return {
            id: `${series.id}-riot-${idx + 1}-${side}-${i}`,
            name: p.gameName || p.name || `Jugador ${i + 1}`,
            teamSide: side,
            role: null,
            championOrAgent: p.characterName || null,
            kills: Number(p.stats?.kills ?? 0),
            deaths: Number(p.stats?.deaths ?? 0),
            assists: Number(p.stats?.assists ?? 0),
            primaryStat: p.stats?.score != null ? Math.round(Number(p.stats.score) / rounds) : null,
            damage: null,
            secondaryStat: null,
          };
        };
        maps.push({
          mapNumber: idx + 1,
          mapName: info.matchInfo?.mapName || `Mapa ${idx + 1}`,
          durationLabel: formatClockDuration(null, info.matchInfo?.gameLengthMillis ? info.matchInfo.gameLengthMillis / 1000 : null),
          status: 'finished',
          winnerSide: tA?.won ? 'A' : tB?.won ? 'B' : undefined,
          scoreA: Number(tA?.roundsWon ?? 0),
          scoreB: Number(tB?.roundsWon ?? 0),
          playersA: info.players.filter((p) => p.teamId === teamIds[0]).map((p, i) => toValPlayer(p, 'A', i)),
          playersB: info.players.filter((p) => p.teamId === teamIds[1]).map((p, i) => toValPlayer(p, 'B', i)),
          economyCurve: [],
          events: [],
        });
      }
    });
    if (maps.length > 0) {
      return { ...detail, maps };
    }
    return detail;
  }

  // Enrich missing damage/cs/role/duration on existing maps when Riot Match data matches by player name
  detail.maps.forEach((m, idx) => {
    const raw = games[idx];
    const info = raw?.info || raw;
    if (!info) return;
    if (!m.durationLabel) {
      m.durationLabel = formatClockDuration(
        null,
        info.gameDuration ?? (info.matchInfo?.gameLengthMillis ? info.matchInfo.gameLengthMillis / 1000 : null)
      );
    }
    if (isLol && Array.isArray(info.participants)) {
      const byName = new Map(
        info.participants.map((p) => [String(p.riotIdGameName || p.summonerName || '').toLowerCase(), p])
      );
      for (const pl of [...m.playersA, ...m.playersB]) {
        const cleanName = pl.name.toLowerCase();
        const rp = byName.get(cleanName) || Array.from(byName.values()).find((x) => String(x.summonerName || '').toLowerCase().endsWith(` ${cleanName}`));
        if (!rp) continue;
        if (pl.damage == null && rp.totalDamageDealtToChampions != null) pl.damage = Number(rp.totalDamageDealtToChampions);
        if (pl.primaryStat == null && rp.goldEarned != null) pl.primaryStat = Number(rp.goldEarned);
        if (pl.secondaryStat == null && (rp.totalMinionsKilled != null || rp.neutralMinionsKilled != null)) {
          pl.secondaryStat = Number(rp.totalMinionsKilled ?? 0) + Number(rp.neutralMinionsKilled ?? 0);
        }
        if (!pl.role && rp.teamPosition) pl.role = rp.teamPosition;
        if (!pl.championOrAgent && rp.championName) pl.championOrAgent = rp.championName;
      }
    }
  });
  return detail;
}

function mapGridStateToDetail(series, state, artifacts) {
  const effectiveState = state?.games?.length ? state : artifacts?.gridEndState || state;
  const parsedEventsByGame = artifacts?.eventsJsonl
    ? parseEventsJsonlByGame(artifacts.eventsJsonl, series)
    : new Map();

  if (!effectiveState || !Array.isArray(effectiveState.games) || effectiveState.games.length === 0) {
    const emptyDetail = {
      seriesId: series.id,
      updatedAt: new Date().toISOString(),
      maps: [],
    };
    return artifacts?.riotData ? enrichFromRiotData(series, emptyDetail, artifacts.riotData) : emptyDetail;
  }

  const isLol = series.game === 'lol';
  const teamAId = series.teamA.id;
  const maps = [];

  for (let i = 0; i < effectiveState.games.length; i++) {
    const g = effectiveState.games[i];
    const mapNumber = g.sequenceNumber || i + 1;
    const gTeams = Array.isArray(g.teams) ? g.teams : [];
    const gTeamA = gTeams.find((t) => String(t.id) === String(teamAId)) || gTeams[0];
    const gTeamB = gTeams.find((t) => t !== gTeamA) || gTeams[1];

    const mapStatus = g.finished ? 'finished' : g.started ? 'live' : 'upcoming';
    const winnerSide = gTeamA?.won ? 'A' : gTeamB?.won ? 'B' : undefined;

    const mapPlayers = (teamObj, side) => {
      const plist = Array.isArray(teamObj?.players) ? teamObj.players : [];
      return plist.map((p, idx) => {
        const kills = Number(p.kills ?? 0);
        const deaths = Number(p.deaths ?? 0);
        const assists = Number(p.killAssistsGiven ?? p.assists ?? 0);

        const rawPrimary = isLol
          ? (p.netWorth ?? p.money ?? null)
          : (p.score ?? p.loadoutValue ?? null);
        const rawDamage = p.damageDealt ?? null;
        let rawSecondary = null;
        if (isLol && Array.isArray(p.unitKills)) {
          const csTotal = p.unitKills.reduce((sum, u) => sum + Number(u.count ?? 0), 0);
          if (csTotal > 0) rawSecondary = csTotal;
        } else if (!isLol && p.loadoutValue != null && p.score != null) {
          rawSecondary = Number(p.loadoutValue);
        }

        const roleText = Array.isArray(p.roles)
          ? p.roles.map((r) => r.name).filter(Boolean).join('/') || null
          : p.role || null;

        return {
          id: `${series.id}-m${mapNumber}-${side}-${p.id || idx}`,
          name: p.name || `Jugador ${idx + 1}`,
          teamSide: side,
          role: roleText,
          championOrAgent: capitalizeCharacterName(p.character?.name),
          kills,
          deaths,
          assists,
          primaryStat: rawPrimary != null ? Number(rawPrimary) : null,
          damage: rawDamage != null ? Number(rawDamage) : null,
          secondaryStat: rawSecondary != null ? Number(rawSecondary) : null,
        };
      });
    };

    const playersA = mapPlayers(gTeamA, 'A');
    const playersB = mapPlayers(gTeamB, 'B');
    const scoreA = Number(gTeamA?.score ?? 0);
    const scoreB = Number(gTeamB?.score ?? 0);

    // Real economyCurve & events ONLY from real segments (VALORANT rounds) or real GRID events JSONL
    let economyCurve = [];
    let events = [];

    const parsedEv = parsedEventsByGame.get(mapNumber);
    if (parsedEv) {
      economyCurve = parsedEv.economyCurve;
      events = parsedEv.events;
    }

    if (Array.isArray(g.segments) && g.segments.length > 0) {
      const sortedSegs = [...g.segments].sort(
        (a, b) => Number(a.sequenceNumber ?? 0) - Number(b.sequenceNumber ?? 0)
      );
      if (economyCurve.length < 2) {
        for (const seg of sortedSegs) {
          const sTeams = Array.isArray(seg.teams) ? seg.teams : [];
          const sA = sTeams.find((t) => String(t.id) === String(teamAId)) || sTeams[0];
          const sB = sTeams.find((t) => t !== sA) || sTeams[1];
          const eA = Number(sA?.loadoutValue ?? sA?.netWorth ?? sA?.money ?? 0);
          const eB = Number(sB?.loadoutValue ?? sB?.netWorth ?? sB?.money ?? 0);
          if (eA > 0 || eB > 0) {
            const seq = Number(seg.sequenceNumber ?? economyCurve.length + 1);
            economyCurve.push({
              step: seq,
              label: `R${seq}`,
              diff: Math.round(eA - eB),
            });
          }
        }
      }
      if (events.length === 0) {
        for (const seg of sortedSegs) {
          if (!seg.finished) continue;
          const seq = Number(seg.sequenceNumber ?? 0);
          const sTeams = Array.isArray(seg.teams) ? seg.teams : [];
          const sA = sTeams.find((t) => String(t.id) === String(teamAId)) || sTeams[0];
          const sB = sTeams.find((t) => t !== sA) || sTeams[1];
          const winSide = sA?.won ? 'A' : sB?.won ? 'B' : null;
          if (!winSide) continue;
          const winTeam = winSide === 'A' ? series.teamA.shortName : series.teamB.shortName;
          const objs = Array.isArray((winSide === 'A' ? sA : sB)?.objectives)
            ? (winSide === 'A' ? sA : sB).objectives
            : [];
          const planted = objs.some((o) => String(o.type || '').toLowerCase().includes('plant') && Number(o.completionCount ?? 0) > 0);
          const defused = objs.some((o) => String(o.type || '').toLowerCase().includes('defuse') && Number(o.completionCount ?? 0) > 0);
          events.push({
            id: `${series.id}-m${mapNumber}-seg-${seq}`,
            timeLabel: `Ronda ${seq}`,
            step: seq,
            teamSide: winSide,
            type: defused ? 'spike_defuse' : planted ? 'spike_plant' : 'round_win',
            title: defused
              ? `Ronda ${seq} · Desactivación (${winTeam})`
              : planted
                ? `Ronda ${seq} · Spike plantada (${winTeam})`
                : `Ronda ${seq} ganada por ${winTeam}`,
            detail: `${sA?.score ?? ''}${sA?.score != null && sB?.score != null ? ` - ${sB.score}` : ''}`.trim() || `Marcador parcial en ronda ${seq}`,
          });
        }
      }
    }

    const objectivesSummary = extractObjectivesSummary(gTeamA, gTeamB);
    const mapDisplayName =
      g.map?.name || (isLol ? `Grieta del Invocador · Partida ${mapNumber}` : `Mapa ${mapNumber}`);

    maps.push({
      mapNumber,
      mapName: mapDisplayName,
      durationLabel: formatClockDuration(g.clock, null, isLol ? 60 : 300),
      status: mapStatus,
      winnerSide,
      scoreA,
      scoreB,
      playersA,
      playersB,
      economyCurve,
      events,
      ...(objectivesSummary.length ? { objectivesSummary } : {}),
    });
  }

  const baseDetail = {
    seriesId: series.id,
    updatedAt: new Date().toISOString(),
    maps,
  };
  return artifacts?.riotData ? enrichFromRiotData(series, baseDetail, artifacts.riotData) : baseDetail;
}

function pickMvpFromDetail(series, detail) {
  const allPlayers = detail.maps.flatMap((m) => [
    ...m.playersA.map((p) => ({ ...p, teamShort: series.teamA.shortName })),
    ...m.playersB.map((p) => ({ ...p, teamShort: series.teamB.shortName })),
  ]);
  if (!allPlayers.length) return undefined;

  const best = allPlayers.reduce((acc, p) => {
    const score = (p.kills * 2 + p.assists) / Math.max(1, p.deaths);
    const accScore = (acc.kills * 2 + acc.assists) / Math.max(1, acc.deaths);
    return score > accScore ? p : acc;
  }, allPlayers[0]);

  const kdaRatio = ((best.kills + best.assists) / Math.max(1, best.deaths)).toFixed(1);
  const hasPrimary = best.primaryStat != null && best.primaryStat > 0;
  return {
    playerName: best.name,
    teamShort: best.teamShort,
    championOrAgent: best.championOrAgent || (series.game === 'lol' ? 'LoL' : 'VALORANT'),
    kda: `${kdaRatio} KDA`,
    metricLabel: hasPrimary ? (series.game === 'lol' ? 'Oro' : 'ACS') : 'K/D/A',
    metricValue: hasPrimary
      ? series.game === 'lol'
        ? `${(best.primaryStat / 1000).toFixed(1)}k`
        : String(Math.round(best.primaryStat))
      : `${best.kills}/${best.deaths}/${best.assists}`,
  };
}

function buildTournamentsFromSeries(seriesList) {
  const tournamentMap = new Map();

  // Group series per tournament, then assign clean chronological day/round columns
  for (const s of seriesList) {
    if (!tournamentMap.has(s.tournamentId)) {
      tournamentMap.set(s.tournamentId, {
        tournamentId: s.tournamentId,
        tournamentName: s.tournamentName,
        leagueId: s.leagueId,
        game: s.game,
        venueId: s.venueId,
        season: String(new Date(s.startTime).getFullYear() || new Date().getFullYear()),
        series: [],
      });
    }
    tournamentMap.get(s.tournamentId).series.push(s);
  }

  return Array.from(tournamentMap.values()).map((t) => {
    const sorted = [...t.series].sort(
      (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
    );

    const dayBuckets = new Map();
    for (const s of sorted) {
      const d = new Date(s.startTime);
      const dayKey = Number.isNaN(d.getTime())
        ? 'por-confirmar'
        : `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
            d.getUTCDate()
          ).padStart(2, '0')}`;
      if (!dayBuckets.has(dayKey)) {
        const label = Number.isNaN(d.getTime())
          ? 'Por confirmar'
          : new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' }).format(d);
        dayBuckets.set(dayKey, { key: dayKey, label, series: [] });
      }
      dayBuckets.get(dayKey).series.push(s);
    }

    const rounds = Array.from(dayBuckets.values()).map((bucket, idx) => {
      bucket.series.forEach((s, slotIdx) => {
        s.roundLabel = bucket.label;
        s.bracketGroup = 'upper';
        s.bracketRoundOrder = idx + 1;
        s.bracketSlot = slotIdx;
      });
      return {
        id: `${t.tournamentId}-r${idx + 1}`,
        label: bucket.label,
        group: 'upper',
        order: idx + 1,
        seriesIds: bucket.series.map((s) => s.id),
      };
    });

    return {
      tournamentId: t.tournamentId,
      tournamentName: t.tournamentName,
      leagueId: t.leagueId,
      game: t.game,
      venueId: t.venueId,
      season: t.season,
      rounds,
    };
  });
}

async function runBatch(items, batchSize, worker) {
  const results = new Array(items.length);
  for (let i = 0; i < items.length; i += batchSize) {
    const slice = items.slice(i, i + batchSize);
    const batchOut = await Promise.all(slice.map((item, j) => worker(item, i + j)));
    for (let j = 0; j < batchOut.length; j++) {
      results[i + j] = batchOut[j];
    }
  }
  return results;
}

async function fetchCombinedIncrementalSeries(apiKey, titleIds, centralCfg) {
  if (!titleIds.length) return [];
  const now = Date.now();
  const windowStart = new Date(now - 48 * 3600 * 1000).toISOString();
  const windowEnd = new Date(now + 30 * 24 * 3600 * 1000).toISOString();

  const titleFilterExpr =
    centralCfg.titleFilterKey === 'titleIds'
      ? `titleIds: { in: [${titleIds.map((id) => `"${id}"`).join(', ')}] }`
      : `titleId: { in: [${titleIds.map((id) => `"${id}"`).join(', ')}] }`;
  const typeFilterExpr = centralCfg.supportsTypesFilter ? 'types: ESPORTS' : '';

  const query = `
    query FetchIncrementalWindow {
      allSeries(
        first: 50
        filter: {
          ${titleFilterExpr}
          ${typeFilterExpr}
          startTimeScheduled: { gte: "${windowStart}", lte: "${windowEnd}" }
        }
        orderBy: StartTimeScheduled
        orderDirection: DESC
      ) {
        edges {
          node {
            ${centralCfg.nodeSelection}
          }
        }
      }
    }
  `;
  const data = await queryGridGraphQL(GRID_CENTRAL_ENDPOINT, apiKey, query, {}, 15000, 'critical');
  return (data?.allSeries?.edges || []).map((e) => e?.node).filter(Boolean);
}

function readExistingMatchDetail(seriesId) {
  try {
    const p = path.join(MATCHES_DIR, `${seriesId}.json`);
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf-8'));
  } catch {
    return null;
  }
}

function readExistingSchedule() {
  try {
    const p = path.join(DATA_DIR, 'schedule.json');
    if (!fs.existsSync(p)) return null;
    const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
    if (parsed?.sourceMode === 'live-feed' && Array.isArray(parsed?.series) && parsed.series.length > 0) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

async function getCachedOrDiscoverMeta(apiKey) {
  const cached = rateState.metaCache;
  if (
    cached &&
    Date.now() - Number(cached.cachedAt || 0) < META_CACHE_TTL_MS &&
    cached.centralCfg &&
    Array.isArray(cached.lolIds) &&
    Array.isArray(cached.valIds)
  ) {
    return cached;
  }

  const centralMeta = await introspectTypes(GRID_CENTRAL_ENDPOINT, apiKey, [
    'SeriesFilter',
    'Series',
    'Tournament',
    'TeamParticipant',
    'SeriesFormat',
  ]);
  const centralCfg = buildDynamicCentralSeriesSelection(centralMeta);
  const { lolIds, valIds } = await discoverRiotTitles(apiKey);
  const dynamicStateQuery = await buildSeriesStateQuery(apiKey);

  const meta = {
    cachedAt: Date.now(),
    centralCfg,
    lolIds,
    valIds,
    dynamicStateQuery,
  };
  rateState.metaCache = meta;
  return meta;
}

async function fetchFromGridIfConfigured(existingSchedule = null) {
  const apiKey = (process.env.GRID_API_KEY || '').trim();
  if (!apiKey) {
    console.warn('[fetch-data] GRID_API_KEY is not defined. Writing empty dataset (no mock data).');
    return null;
  }

  const isIncremental = Boolean(existingSchedule && existingSchedule.series.length > 0);

  try {
    const metaInfo = await getCachedOrDiscoverMeta(apiKey);
    const { centralCfg, lolIds, valIds, dynamicStateQuery } = metaInfo;

    let rawNodes = [];
    if (isIncremental) {
      const combinedIds = Array.from(new Set([...lolIds, ...valIds]));
      rawNodes = await fetchCombinedIncrementalSeries(apiKey, combinedIds, centralCfg);
      console.log(
        `[fetch-data] Incremental sync: fetched ${rawNodes.length} active/upcoming nodes (1 Central call, ${getCallsLastHour()}/${HOURLY_API_CALL_LIMIT} calls/h).`
      );
    } else {
      const [lolNodes, valNodes] = await Promise.all([
        fetchAllSeriesForTitleGroup(apiKey, lolIds, 'League of Legends', centralCfg),
        fetchAllSeriesForTitleGroup(apiKey, valIds, 'VALORANT', centralCfg),
      ]);
      rawNodes = [...lolNodes, ...valNodes];
    }

    const dedup = new Map();
    for (const n of rawNodes) {
      if (!n?.id) continue;
      if (n.type && String(n.type).toUpperCase() === 'SCRIM') continue;
      if (!Array.isArray(n.teams) || n.teams.length < 2) continue;
      if (
        isExcludedTestTournament(
          n.tournament?.name,
          n.tournament?.nameShortened,
          n.tournament?.parent?.name,
          n.tournament?.parent?.nameShortened
        )
      ) {
        continue;
      }
      dedup.set(String(n.id), n);
    }

    const allNodes = Array.from(dedup.values());
    if (!isIncremental) {
      console.log(`[fetch-data] Total unique real ESPORTS series after dedup: ${allNodes.length}`);
    }
    if (!allNodes.length && !isIncremental) {
      return null;
    }

    const existingBySeriesId = new Map(
      (existingSchedule?.series || [])
        .filter((s) => !isExcludedTestTournament(s.tournamentName, s.leagueName, s.stage))
        .map((s) => [s.id, s])
    );
    const now = Date.now();

    // Determine SeriesState targets carefully to protect the 120 calls/hour limit
    let stateTargets = allNodes.filter((n) => {
      const ms = Date.parse(n.startTimeScheduled || '');
      if (Number.isNaN(ms) || ms > now + 3 * 3600 * 1000) return false;
      if (!isIncremental) return true;

      const sid = `grid-${n.id}`;
      const prev = existingBySeriesId.get(sid);
      const prevDetail = prev ? readExistingMatchDetail(sid) : null;
      if (!prev) return true;
      if (prev.status === 'live') return true;
      if (prev.status === 'upcoming' && ms <= now + 30 * 60 * 1000) return true;
      if (ms >= now - 8 * 3600 * 1000 && (!prevDetail || !prevDetail.maps?.length)) return true;
      return false;
    });

    // Prioritize live matches first, then most recent
    stateTargets.sort((a, b) => {
      const prevA = existingBySeriesId.get(`grid-${a.id}`);
      const prevB = existingBySeriesId.get(`grid-${b.id}`);
      const liveA = prevA?.status === 'live' ? 0 : 1;
      const liveB = prevB?.status === 'live' ? 0 : 1;
      if (liveA !== liveB) return liveA - liveB;
      return Date.parse(b.startTimeScheduled || 0) - Date.parse(a.startTimeScheduled || 0);
    });

    const maxStateCalls = isIncremental
      ? Math.min(stateTargets.length, Math.max(0, getRemainingHourlyBudget() - 12), 8)
      : Math.min(stateTargets.length, Math.max(0, getRemainingHourlyBudget() - 18));
    stateTargets = stateTargets.slice(0, maxStateCalls);

    const stateTracker = { dynamic: 0, extended: 0, core: 0, firstDynError: null, firstExtError: null };
    const stateById = new Map();
    if (stateTargets.length > 0) {
      const stateResults = await runBatch(stateTargets, 5, async (n) => {
        const st = await fetchSeriesStateSafe(apiKey, n.id, dynamicStateQuery, stateTracker);
        return [String(n.id), st];
      });
      for (const [id, st] of stateResults) {
        if (st) stateById.set(id, st);
      }
      console.log(
        `[fetch-data] Retrieved SeriesState for ${stateById.size}/${stateTargets.length} (dynamic=${stateTracker.dynamic}, ext=${stateTracker.extended}, core=${stateTracker.core}).`
      );
    }

    // Check File Download API only for un-checked recent started/finished series when hourly budget allows
    const candidateArtifactIds = [...allNodes]
      .filter((n) => {
        const ms = Date.parse(n.startTimeScheduled || '');
        if (Number.isNaN(ms) || ms > now) return false;
        return !isIncremental || !rateState.artifactCheckedIds[String(n.id)];
      })
      .sort((a, b) => Date.parse(b.startTimeScheduled || 0) - Date.parse(a.startTimeScheduled || 0))
      .slice(0, isIncremental ? 4 : 35)
      .map((n) => String(n.id));

    const artifactsById = new Map();
    if (candidateArtifactIds.length > 0 && getRemainingHourlyBudget() > 20) {
      const fdTracker = { loggedSample: false };
      const artifactResults = await runBatch(candidateArtifactIds, 4, async (id) => {
        const art = getRemainingHourlyBudget() > 15
          ? await fetchFileDownloadArtifacts(apiKey, id, fdTracker)
          : null;
        rateState.artifactCheckedIds[id] = now;
        return [id, art];
      });
      for (const [id, art] of artifactResults) {
        if (art) artifactsById.set(id, art);
      }
      console.log(`[fetch-data] Retrieved File Download artifacts for ${artifactsById.size}/${candidateArtifactIds.length} series.`);
    }

    const detailsBySeriesId = {};
    const mergedSeriesMap = new Map(existingBySeriesId);

    for (let i = 0; i < allNodes.length; i++) {
      const node = allNodes[i];
      const meta = classifyTournament(node);
      const rawStart = node.startTimeScheduled;
      const startTime =
        rawStart && !Number.isNaN(Date.parse(rawStart))
          ? new Date(rawStart).toISOString()
          : '';
      const startMs = startTime ? Date.parse(startTime) : now;

      const state = stateById.get(String(node.id)) || null;
      const artifacts = artifactsById.get(String(node.id)) || null;
      const effectiveState = state || artifacts?.gridEndState || null;

      const seriesId = `grid-${node.id}`;
      const prevEntry = existingBySeriesId.get(seriesId) || null;
      const prevDetail = prevEntry ? readExistingMatchDetail(seriesId) : null;

      const teamAInfo = node.teams[0]?.baseInfo;
      const teamBInfo = node.teams[1]?.baseInfo;
      const teamAId = String(teamAInfo?.id || `ta-${i}`);
      const teamBId = String(teamBInfo?.id || `tb-${i}`);

      const stateTeamA =
        effectiveState?.teams?.find((t) => String(t.id) === teamAId) || effectiveState?.teams?.[0];
      const stateTeamB =
        effectiveState?.teams?.find((t) => String(t.id) === teamBId) || effectiveState?.teams?.[1];

      let scoreA = Number(
        stateTeamA?.score ?? node.teams[0]?.scoreAdvantage ?? (effectiveState ? 0 : prevEntry?.scoreA ?? 0)
      );
      let scoreB = Number(
        stateTeamB?.score ?? node.teams[1]?.scoreAdvantage ?? (effectiveState ? 0 : prevEntry?.scoreB ?? 0)
      );
      if (scoreA === 0 && scoreB === 0 && Array.isArray(effectiveState?.games) && effectiveState.games.length > 0) {
        scoreA = effectiveState.games.filter((g) => {
          const tA = g.teams?.find((t) => String(t.id) === teamAId) || g.teams?.[0];
          return Boolean(tA?.won);
        }).length;
        scoreB = effectiveState.games.filter((g) => {
          const tB = g.teams?.find((t) => String(t.id) === teamBId) || g.teams?.[1];
          return Boolean(tB?.won);
        }).length;
      }

      const formatRaw = String(node.format?.nameShortened || node.format?.name || '').toLowerCase();
      const format = formatRaw.includes('5')
        ? 'Bo5'
        : formatRaw.includes('2')
          ? 'Bo2'
          : formatRaw.includes('1')
            ? 'Bo1'
            : 'Bo3';
      const winsNeeded = format === 'Bo5' ? 3 : format === 'Bo2' ? 2 : format === 'Bo1' ? 1 : 2;

      let status = 'upcoming';
      if (
        effectiveState?.finished ||
        stateTeamA?.won ||
        stateTeamB?.won ||
        scoreA >= winsNeeded ||
        scoreB >= winsNeeded
      ) {
        status = 'finished';
      } else if (
        effectiveState?.started ||
        (Array.isArray(effectiveState?.games) && effectiveState.games.some((g) => g.started && !g.finished))
      ) {
        status = 'live';
      } else if (!effectiveState && prevEntry && prevEntry.status !== 'upcoming') {
        status = prevEntry.status;
      } else if (startMs < now - 6 * 3600 * 1000) {
        status = 'finished';
      }

      const winnerId =
        status === 'finished'
          ? stateTeamA?.won
            ? teamAId
            : stateTeamB?.won
              ? teamBId
              : scoreA > scoreB
                ? teamAId
                : scoreB > scoreA
                  ? teamBId
                  : prevEntry?.winnerId
          : undefined;

      const tParentName = (node.tournament?.parent?.name || '').trim();
      const tOwnName = (node.tournament?.name || meta.leagueName).trim();
      let tournamentName = tOwnName;
      if (tOwnName.includes(':')) {
        const [left, right] = tOwnName.split(':').map((p) => p.trim());
        const cleanLeft = left.replace(/\s*\([^)]*$/, '').trim();
        const cleanRight = right.replace(/\)$/, '').trim();
        tournamentName = cleanRight && !cleanLeft.includes(cleanRight) ? `${cleanLeft} · ${cleanRight}` : cleanLeft || tOwnName;
      } else if (tParentName && tOwnName && !tOwnName.includes(tParentName)) {
        tournamentName = `${tParentName} · ${tOwnName}`;
      }

      const seriesEntry = {
        id: seriesId,
        game: meta.game,
        leagueId: meta.leagueId,
        leagueName: meta.leagueName,
        tournamentId: node.tournament?.id ? `grid-t-${node.tournament.id}` : meta.leagueId,
        tournamentName,
        stage: node.tournament?.nameShortened || 'Torneo',
        roundLabel: prevEntry?.roundLabel || 'Serie',
        bracketGroup: 'upper',
        bracketRoundOrder: prevEntry?.bracketRoundOrder || 1,
        bracketSlot: prevEntry?.bracketSlot || 0,
        format,
        status,
        startTime,
        venueId: meta.venueId,
        city: meta.city,
        teamA: {
          id: teamAId,
          name: teamAInfo?.name || 'Por definir',
          shortName: (teamAInfo?.nameShortened || teamAInfo?.name || 'TBA').slice(0, 4).toUpperCase(),
          region: meta.leagueName,
        },
        teamB: {
          id: teamBId,
          name: teamBInfo?.name || 'Por definir',
          shortName: (teamBInfo?.nameShortened || teamBInfo?.name || 'TBB').slice(0, 4).toUpperCase(),
          region: meta.leagueName,
        },
        scoreA,
        scoreB,
        ...(winnerId ? { winnerId } : {}),
      };

      const freshDetail = effectiveState
        ? mapGridStateToDetail(seriesEntry, effectiveState, artifacts)
        : prevDetail && prevDetail.maps?.length
          ? prevDetail
          : mapGridStateToDetail(seriesEntry, null, null);

      const mvp =
        status !== 'upcoming'
          ? pickMvpFromDetail(seriesEntry, freshDetail) || prevEntry?.mvp
          : undefined;
      if (mvp) {
        seriesEntry.mvp = mvp;
      }

      mergedSeriesMap.set(seriesEntry.id, seriesEntry);
      if (effectiveState || !prevDetail) {
        detailsBySeriesId[seriesEntry.id] = freshDetail;
      }
    }

    const gridSeries = Array.from(mergedSeriesMap.values());
    const leagueMap = new Map();
    const usedVenueIds = new Set();
    for (const s of gridSeries) {
      usedVenueIds.add(s.venueId);
      if (!leagueMap.has(s.leagueId)) {
        leagueMap.set(s.leagueId, {
          id: s.leagueId,
          name: s.leagueName,
          game: s.game,
          region: VENUE_BY_ID.get(s.venueId)?.country || s.city || 'Global',
          venueId: s.venueId,
        });
      }
    }

    const tournaments = buildTournamentsFromSeries(gridSeries);
    const venues = KNOWN_VENUES.filter((v) => usedVenueIds.has(v.id));

    return {
      isIncremental,
      schedule: {
        updatedAt: new Date().toISOString(),
        sourceMode: 'live-feed',
        venues,
        leagues: Array.from(leagueMap.values()),
        tournaments,
        series: gridSeries,
      },
      detailsBySeriesId,
    };
  } catch (err) {
    console.error(`[fetch-data] GRID fetch error: ${err.message}`);
    return null;
  }
}

function cleanStaleMatchFiles(validIdsSet = null) {
  if (!fs.existsSync(MATCHES_DIR)) return;
  for (const name of fs.readdirSync(MATCHES_DIR)) {
    if (!name.endsWith('.json')) continue;
    const sid = name.slice(0, -5);
    if (validIdsSet && validIdsSet.has(sid)) continue;
    try {
      fs.unlinkSync(path.join(MATCHES_DIR, name));
    } catch {
      // Ignore cleanup failure
    }
  }
}

export async function syncGridData() {
  loadLocalEnvFiles();
  fs.mkdirSync(MATCHES_DIR, { recursive: true });
  rateState = loadRateState();

  const existingSchedule = readExistingSchedule();
  const now = Date.now();
  const lastUpdatedMs = existingSchedule ? Date.parse(existingSchedule.updatedAt || '') || 0 : 0;
  const elapsed = Math.min(
    now - (rateState.lastSyncAtMs || 0),
    lastUpdatedMs ? now - lastUpdatedMs : Infinity
  );

  if (existingSchedule && elapsed < MIN_SYNC_INTERVAL_MS) {
    console.log(
      `[fetch-data] Skipping sync: minimum 60s rule active (${Math.round(elapsed / 1000)}s elapsed, ${getCallsLastHour()}/${HOURLY_API_CALL_LIMIT} calls/h).`
    );
    return existingSchedule;
  }

  rateState.lastSyncAtMs = now;
  const liveResult = await fetchFromGridIfConfigured(existingSchedule);
  saveRateState();

  if (!liveResult && existingSchedule) {
    // Keep existing real data if hourly cap or transient failure hit
    return existingSchedule;
  }

  const result = liveResult || {
    isIncremental: false,
    schedule: {
      updatedAt: new Date().toISOString(),
      sourceMode: 'no-data',
      venues: [],
      leagues: [],
      tournaments: [],
      series: [],
    },
    detailsBySeriesId: {},
  };

  if (!result.isIncremental) {
    const validIds = new Set(result.schedule.series.map((s) => s.id));
    cleanStaleMatchFiles(validIds);
  }

  const schedulePath = path.join(DATA_DIR, 'schedule.json');
  fs.writeFileSync(schedulePath, JSON.stringify(result.schedule, null, 2), 'utf-8');

  let matchCount = 0;
  for (const [seriesId, detail] of Object.entries(result.detailsBySeriesId)) {
    const matchPath = path.join(MATCHES_DIR, `${seriesId}.json`);
    fs.writeFileSync(matchPath, JSON.stringify(detail, null, 2), 'utf-8');
    matchCount++;
  }

  console.log(
    `[fetch-data] Synced ${result.schedule.series.length} series, ${result.schedule.tournaments.length} tournaments, updated ${matchCount} match files (${result.schedule.sourceMode}, ${getCallsLastHour()}/${HOURLY_API_CALL_LIMIT} calls/h).`
  );
  return result.schedule;
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  syncGridData().catch((err) => {
    console.error('[fetch-data] Fatal error:', err);
    process.exit(1);
  });
}
