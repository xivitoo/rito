#!/usr/bin/env node
/**
 * Static data fetcher & fallback generator for rito.
 * Reads process.env.GRID_API_KEY (from env or .env/.env.local; never exposed to browser)
 * and queries:
 *   1. GRID Central Data Feed (GraphQL)
 *   2. GRID Series State (GraphQL, 2-tier resilient query)
 * Falls back cleanly to realistic LoL & VALORANT tournament data when
 * GRID_API_KEY is absent or the remote endpoint is unavailable.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'public', 'data');
const MATCHES_DIR = path.join(DATA_DIR, 'matches');

const GRID_CENTRAL_ENDPOINT = 'https://api-op.grid.gg/central-data/graphql';
const GRID_SERIES_STATE_ENDPOINT = 'https://api-op.grid.gg/live-data-feed/series-state/graphql';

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

const VENUES = [
  {
    id: 'seoul',
    city: 'Seúl',
    country: 'Corea del Sur',
    arena: 'LoL Park · Sangam Colosseum',
    lat: 37.5665,
    lng: 126.978,
    timezone: 'Asia/Seoul',
    leagues: ['LCK', 'VCT Pacific'],
    description: 'Sede principal de la LCK y eliminatorias de VCT Pacific en el corazón de Jongno.',
  },
  {
    id: 'berlin',
    city: 'Berlín',
    country: 'Alemania',
    arena: 'Riot Games Arena EMEA',
    lat: 52.52,
    lng: 13.405,
    timezone: 'Europe/Berlin',
    leagues: ['LEC', 'VCT EMEA'],
    description: 'Estudio europeo en Adlershof para la temporada regular y playoffs de LEC y VCT EMEA.',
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
    description: 'Sede oficial de LCS/LTA y VCT Americas en el oeste de Los Ángeles.',
  },
  {
    id: 'london',
    city: 'Londres',
    country: 'Reino Unido',
    arena: 'The O2 Arena',
    lat: 51.503,
    lng: 0.0032,
    timezone: 'Europe/London',
    leagues: ['Worlds'],
    description: 'Escenario de la fase final internacional de League of Legends Worlds.',
  },
  {
    id: 'paris',
    city: 'París',
    country: 'Francia',
    arena: 'Adidas Arena · Porte de la Chapelle',
    lat: 48.8994,
    lng: 2.3608,
    timezone: 'Europe/Paris',
    leagues: ['Champions'],
    description: 'Sede europea para las eliminatorias globales de VALORANT Champions.',
  },
  {
    id: 'shanghai',
    city: 'Shanghái',
    country: 'China',
    arena: 'Mercedes-Benz Arena',
    lat: 31.1897,
    lng: 121.491,
    timezone: 'Asia/Shanghai',
    leagues: ['Masters', 'LPL'],
    description: 'Recinto internacional de VCT Masters y LPL en Pudong.',
  },
  {
    id: 'madrid',
    city: 'Madrid',
    country: 'España',
    arena: 'Madrid Arena · Casa de Campo',
    lat: 40.4138,
    lng: -3.7385,
    timezone: 'Europe/Madrid',
    leagues: ['Masters'],
    description: 'Sede ibérica destacada de eventos internacionales de VALORANT.',
  },
  {
    id: 'tokyo',
    city: 'Tokio',
    country: 'Japón',
    arena: 'Makuhari Messe',
    lat: 35.6484,
    lng: 140.0346,
    timezone: 'Asia/Tokyo',
    leagues: ['VCT Pacific', 'Masters'],
    description: 'Gran recinto en Chiba para finales regionales y eventos Masters en Asia.',
  },
];

const LEAGUES = [
  { id: 'worlds', name: 'Worlds', game: 'lol', region: 'Global', venueId: 'london' },
  { id: 'lec', name: 'LEC', game: 'lol', region: 'EMEA', venueId: 'berlin' },
  { id: 'lck', name: 'LCK', game: 'lol', region: 'KR', venueId: 'seoul' },
  { id: 'lcs', name: 'LCS', game: 'lol', region: 'NA', venueId: 'los-angeles' },
  { id: 'champions', name: 'Champions', game: 'valorant', region: 'Global', venueId: 'paris' },
  { id: 'masters', name: 'Masters', game: 'valorant', region: 'Global', venueId: 'shanghai' },
  { id: 'vct-emea', name: 'VCT EMEA', game: 'valorant', region: 'EMEA', venueId: 'berlin' },
  { id: 'vct-americas', name: 'VCT Americas', game: 'valorant', region: 'Americas', venueId: 'los-angeles' },
  { id: 'vct-pacific', name: 'VCT Pacific', game: 'valorant', region: 'Pacific', venueId: 'tokyo' },
];

const LOL_ROLES = ['Top', 'Jungla', 'Mid', 'ADC', 'Soporte'];
const LOL_CHAMPS = {
  Top: ["K'Sante", 'Rumble', 'Jax', 'Renekton', 'Gnar', 'Aatrox'],
  Jungla: ['Vi', 'Sejuani', 'Lee Sin', 'Maokai', 'Viego', 'Skarner'],
  Mid: ['Azir', 'Orianna', 'Ahri', 'Yone', 'Syndra', 'Corki'],
  ADC: ["Kai'Sa", 'Jhin', 'Ashe', 'Xayah', 'Varus', 'Ezreal'],
  Soporte: ['Rell', 'Nautilus', 'Rakan', 'Leona', 'Renata Glasc', 'Alistar'],
};

const VAL_ROLES = ['Duelista', 'Iniciador', 'Controlador', 'Centinela', 'Flex'];
const VAL_AGENTS = {
  Duelista: ['Jett', 'Raze', 'Neon', 'Yoru'],
  Iniciador: ['Sova', 'Fade', 'Skye', 'Gekko', 'Breach'],
  Controlador: ['Omen', 'Viper', 'Brimstone', 'Clove', 'Astra'],
  Centinela: ['Cypher', 'Killjoy', 'Vyse', 'Chamber'],
  Flex: ['Kayo', 'Iso', 'Tejo', 'Harbor'],
};
const VAL_MAPS = ['Ascent', 'Bind', 'Haven', 'Lotus', 'Sunset', 'Abyss', 'Pearl'];

const ROSTERS = {
  T1: ['Zeus', 'Oner', 'Faker', 'Gumayusi', 'Keria'],
  GEN: ['Kiin', 'Canyon', 'Chovy', 'Peyz', 'Lehends'],
  BLG: ['Bin', 'Xun', 'Knight', 'Elk', 'ON'],
  HLE: ['Doran', 'Peanut', 'Zeka', 'Viper', 'Delight'],
  G2: ['BrokenBlade', 'Yike', 'Caps', 'Hans Sama', 'Mikyx'],
  FNC: ['Oscarinin', 'Razork', 'Humanoid', 'Noah', 'Jun'],
  MDK: ['Myrwn', 'Elyoya', 'Fresskowy', 'Supa', 'Alvaro'],
  BDS: ['Adam', 'Sheo', 'nuc', 'Ice', 'Labrov'],
  FLY: ['Bwipo', 'Inspired', 'Quad', 'Massu', 'Busio'],
  TL: ['Impact', 'UmTi', 'APA', 'Yeon', 'CoreJJ'],
  C9: ['Thanatos', 'Blaber', 'Jojopyun', 'Berserker', 'Vulcan'],
  TES: ['369', 'Tian', 'Creme', 'JackeyLove', 'Meiko'],
  DK: ['Kingen', 'Lucid', 'ShowMaker', 'Aiming', 'Moham'],
  KT: ['PerfecT', 'Pyosik', 'Bdd', 'Deft', 'BeryL'],
  FNC_V: ['Derke', 'Leo', 'Boaster', 'Alfajer', 'Chronicle'],
  TH: ['MiniBoo', 'RieNs', 'Boo', 'Wo0t', 'benjyfishy'],
  KC: ['marteen', 'N4RRATE', 'magnum', 'sh1n', 'tomaszy'],
  NAVI: ['ardiis', 'Shao', 'ANGE1', 'SUYGETSU', 'Zyppan'],
  SEN: ['zekken', 'Sacy', 'johnqt', 'Zellsis', 'tenz'],
  LEV: ['aspas', 'C0M', 'kiNgg', 'Mazino', 'tex'],
  G2_V: ['icy', 'trent', 'valyn', 'leaf', 'JonahP'],
  NRG: ['s0m', 'crashies', 'FNS', 'Ethan', 'FiNESSE'],
  PRX: ['jinggg', 'f0rsakeN', 'mindfreak', 'something', 'd4v41'],
  DRX: ['BuZz', 'MaKo', 'Flashback', 'BeYN', 'Foxy9'],
  GEN_V: ['t3xture', 'Lakia', 'Munchkin', 'Meteor', 'Karon'],
  EDG: ['ZmjjKK', 'S1Mon', 'nobody', 'CHICHOO', 'Smoggy'],
};

function seededRandom(seedStr) {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isoOffsetHours(hours) {
  return new Date(Date.now() + hours * 3600 * 1000).toISOString();
}

function buildMapBreakdown(series, mapNumber, winnerSide, rand) {
  const isLol = series.game === 'lol';
  const rosterKeyA =
    series.game === 'valorant' && ROSTERS[`${series.teamA.shortName}_V`]
      ? `${series.teamA.shortName}_V`
      : series.teamA.shortName;
  const rosterKeyB =
    series.game === 'valorant' && ROSTERS[`${series.teamB.shortName}_V`]
      ? `${series.teamB.shortName}_V`
      : series.teamB.shortName;

  const namesA = ROSTERS[rosterKeyA] || [
    `${series.teamA.shortName} 1`,
    `${series.teamA.shortName} 2`,
    `${series.teamA.shortName} 3`,
    `${series.teamA.shortName} 4`,
    `${series.teamA.shortName} 5`,
  ];
  const namesB = ROSTERS[rosterKeyB] || [
    `${series.teamB.shortName} 1`,
    `${series.teamB.shortName} 2`,
    `${series.teamB.shortName} 3`,
    `${series.teamB.shortName} 4`,
    `${series.teamB.shortName} 5`,
  ];

  const isLiveMap = series.status === 'live' && mapNumber === series.scoreA + series.scoreB + 1;
  const mapStatus = series.status === 'upcoming' ? 'upcoming' : isLiveMap ? 'live' : 'finished';

  if (isLol) {
    const durationMin = isLiveMap ? 24 : 28 + Math.floor(rand() * 14);
    const durationSec = Math.floor(rand() * 55);
    const aWon = winnerSide === 'A';

    const buildTeamPlayers = (names, side, won) =>
      LOL_ROLES.map((role, idx) => {
        const champs = LOL_CHAMPS[role];
        const champ = champs[Math.floor(rand() * champs.length)];
        const kills = (won ? 3 : 1) + Math.floor(rand() * (role === 'ADC' || role === 'Mid' ? 7 : 4));
        const deaths = (won ? 1 : 3) + Math.floor(rand() * 4);
        const assists = 4 + Math.floor(rand() * (role === 'Soporte' || role === 'Jungla' ? 12 : 8));
        const cs = role === 'Soporte' ? 32 + Math.floor(rand() * 20) : Math.floor(durationMin * (7.4 + rand() * 2.5));
        const gold = Math.round((durationMin * (role === 'Soporte' ? 255 : 395) + kills * 320 + assists * 110) / 10) * 10;
        const damage = Math.round((durationMin * (role === 'Soporte' ? 280 : 690) + kills * 1250) / 50) * 50;
        return {
          id: `${series.id}-m${mapNumber}-${side}-${idx}`,
          name: names[idx],
          teamSide: side,
          role,
          championOrAgent: champ,
          kills,
          deaths,
          assists,
          primaryStat: gold,
          damage,
          secondaryStat: cs,
        };
      });

    const playersA = buildTeamPlayers(namesA, 'A', aWon);
    const playersB = buildTeamPlayers(namesB, 'B', !aWon);
    const totalKillsA = playersA.reduce((s, p) => s + p.kills, 0);
    const totalKillsB = playersB.reduce((s, p) => s + p.kills, 0);

    const economyCurve = [];
    let diff = 0;
    const trendBias = aWon ? 260 : -260;
    for (let m = 0; m <= durationMin; m += 2) {
      if (m > 0) {
        diff += Math.round(trendBias + (rand() - 0.46) * 1350);
      }
      economyCurve.push({ step: m, label: `${m}'`, diff });
    }

    const fbSide = rand() > 0.48 ? 'A' : 'B';
    const fbPlayer = (fbSide === 'A' ? playersA : playersB)[Math.floor(rand() * 3) + 1];
    const events = [
      {
        id: `${series.id}-m${mapNumber}-ev1`,
        timeLabel: '04:18',
        step: 4,
        teamSide: fbSide,
        type: 'first_blood',
        title: `Primera Sangre · ${fbPlayer.name}`,
        detail: `${fbSide === 'A' ? series.teamA.shortName : series.teamB.shortName} abre el marcador en escaramuza temprana.`,
      },
      {
        id: `${series.id}-m${mapNumber}-ev2`,
        timeLabel: '11:40',
        step: 12,
        teamSide: aWon ? 'A' : 'B',
        type: 'dragon',
        title: 'Dragón Elemental asegurado',
        detail: `${aWon ? series.teamA.shortName : series.teamB.shortName} controla el río inferior y suma ventaja.`,
      },
      {
        id: `${series.id}-m${mapNumber}-ev3`,
        timeLabel: '18:05',
        step: 18,
        teamSide: aWon ? 'B' : 'A',
        type: 'tower',
        title: 'Primera Torre derribada',
        detail: `${aWon ? series.teamB.shortName : series.teamA.shortName} presiona carril central con placas.`,
      },
      {
        id: `${series.id}-m${mapNumber}-ev4`,
        timeLabel: '23:32',
        step: 24,
        teamSide: aWon ? 'A' : 'B',
        type: 'baron',
        title: 'Barón Nashor asegurado',
        detail: `${aWon ? series.teamA.shortName : series.teamB.shortName} fuerza la pelea en la fosa y abre base rival.`,
      },
    ];

    if (durationMin >= 29) {
      events.push({
        id: `${series.id}-m${mapNumber}-ev5`,
        timeLabel: `${durationMin - 2}:14`,
        step: durationMin - 2,
        teamSide: aWon ? 'A' : 'B',
        type: 'dragon',
        title: 'Alma de Dragón + Asedio final',
        detail: `${aWon ? series.teamA.shortName : series.teamB.shortName} cierra la partida tras pelea decisiva.`,
      });
    }

    return {
      mapNumber,
      mapName: `Grieta del Invocador · Partida ${mapNumber}`,
      durationLabel: `${durationMin}:${String(durationSec).padStart(2, '0')}`,
      status: mapStatus,
      winnerSide: mapStatus === 'finished' ? winnerSide : undefined,
      scoreA: totalKillsA,
      scoreB: totalKillsB,
      playersA,
      playersB,
      economyCurve,
      events,
    };
  }

  const mapName = VAL_MAPS[(Math.floor(rand() * VAL_MAPS.length) + mapNumber) % VAL_MAPS.length];
  const aWon = winnerSide === 'A';
  const scoreWin = isLiveMap ? 10 : 13;
  const scoreLose = isLiveMap ? 8 : 6 + Math.floor(rand() * 6);
  const scoreA = aWon ? scoreWin : scoreLose;
  const scoreB = aWon ? scoreLose : scoreWin;
  const totalRounds = scoreA + scoreB;

  const buildValPlayers = (names, side, won) =>
    VAL_ROLES.map((role, idx) => {
      const agents = VAL_AGENTS[role];
      const agent = agents[Math.floor(rand() * agents.length)];
      const kills = (won ? 15 : 11) + Math.floor(rand() * (role === 'Duelista' ? 11 : 7));
      const deaths = (won ? 10 : 14) + Math.floor(rand() * 6);
      const assists = 3 + Math.floor(rand() * (role === 'Iniciador' || role === 'Controlador' ? 10 : 5));
      const acs = (won ? 205 : 168) + Math.floor(rand() * (role === 'Duelista' ? 85 : 55));
      const adr = Math.round(acs * 0.64);
      const econ = 52 + Math.floor(rand() * 26);
      return {
        id: `${series.id}-m${mapNumber}-${side}-${idx}`,
        name: names[idx],
        teamSide: side,
        role,
        championOrAgent: agent,
        kills,
        deaths,
        assists,
        primaryStat: acs,
        damage: adr,
        secondaryStat: econ,
      };
    });

  const playersA = buildValPlayers(namesA, 'A', aWon);
  const playersB = buildValPlayers(namesB, 'B', !aWon);

  const economyCurve = [{ step: 0, label: 'R0', diff: 0 }];
  let rDiff = 0;
  let remA = scoreA;
  let remB = scoreB;
  const events = [];

  for (let r = 1; r <= totalRounds; r++) {
    const pickA = remA > 0 && (remB === 0 || rand() < remA / (remA + remB));
    if (pickA) {
      remA--;
      rDiff += 1800 + Math.floor(rand() * 1400);
    } else {
      remB--;
      rDiff -= 1800 + Math.floor(rand() * 1400);
    }
    economyCurve.push({ step: r, label: `R${r}`, diff: rDiff });

    if (r === 1) {
      events.push({
        id: `${series.id}-m${mapNumber}-r${r}`,
        timeLabel: `Ronda ${r}`,
        step: r,
        teamSide: pickA ? 'A' : 'B',
        type: 'round_win',
        title: `Ronda de pistolas · ${pickA ? series.teamA.shortName : series.teamB.shortName}`,
        detail: `Inicio sólido en ${mapName} asegurando la ventaja económica inicial.`,
      });
    } else if (r === 7) {
      events.push({
        id: `${series.id}-m${mapNumber}-r${r}`,
        timeLabel: `Ronda ${r}`,
        step: r,
        teamSide: pickA ? 'A' : 'B',
        type: 'eco_round',
        title: `Ronda económica ganada (Thrifty)`,
        detail: `${pickA ? series.teamA.shortName : series.teamB.shortName} rompe la racha rival con compra ligera.`,
      });
    } else if (r === 13) {
      events.push({
        id: `${series.id}-m${mapNumber}-r${r}`,
        timeLabel: `Ronda ${r}`,
        step: r,
        teamSide: pickA ? 'A' : 'B',
        type: 'spike_plant',
        title: `Cambio de bando · Planta de Spike en A`,
        detail: `${pickA ? series.teamA.shortName : series.teamB.shortName} domina el post-plant tras el descanso.`,
      });
    } else if (r === 17) {
      events.push({
        id: `${series.id}-m${mapNumber}-r${r}`,
        timeLabel: `Ronda ${r}`,
        step: r,
        teamSide: pickA ? 'A' : 'B',
        type: 'spike_defuse',
        title: `Desactivación al límite (0.4s)`,
        detail: `Retake coordinado en sitio B para evitar el punto de partido.`,
      });
    } else if (r === totalRounds) {
      const star = (pickA ? playersA : playersB)[0];
      events.push({
        id: `${series.id}-m${mapNumber}-r${r}`,
        timeLabel: `Ronda ${r}`,
        step: r,
        teamSide: pickA ? 'A' : 'B',
        type: 'ace',
        title: `Cierre de mapa · ${star.name}`,
        detail: `${pickA ? series.teamA.shortName : series.teamB.shortName} sella ${mapName} (${scoreA}-${scoreB}).`,
      });
    }
  }

  return {
    mapNumber,
    mapName,
    durationLabel: `${32 + Math.floor(rand() * 18)}:${String(Math.floor(rand() * 59)).padStart(2, '0')}`,
    status: mapStatus,
    winnerSide: mapStatus === 'finished' ? winnerSide : undefined,
    scoreA,
    scoreB,
    playersA,
    playersB,
    economyCurve,
    events,
  };
}

function createMatchDetailForSeries(series) {
  const rand = seededRandom(series.id);
  const playedMaps =
    series.status === 'upcoming'
      ? 0
      : series.status === 'live'
        ? Math.max(1, series.scoreA + series.scoreB + 1)
        : Math.max(1, series.scoreA + series.scoreB);

  const maps = [];
  let winsA = series.scoreA;
  let winsB = series.scoreB;
  for (let m = 1; m <= playedMaps; m++) {
    let winnerSide = 'A';
    if (winsA > 0 && winsB > 0) {
      winnerSide = m % 2 === 1 ? 'A' : 'B';
      if (winnerSide === 'A') winsA--;
      else winsB--;
    } else if (winsB > 0) {
      winnerSide = 'B';
      winsB--;
    } else if (winsA > 0) {
      winnerSide = 'A';
      winsA--;
    }
    maps.push(buildMapBreakdown(series, m, winnerSide, rand));
  }

  return {
    seriesId: series.id,
    updatedAt: new Date().toISOString(),
    maps,
  };
}

function makeTeam(id, name, shortName, region, seed) {
  return { id, name, shortName, region, seed };
}

function buildTournamentsFromSeries(series) {
  const tournamentMap = new Map();
  for (const s of series) {
    if (!tournamentMap.has(s.tournamentId)) {
      tournamentMap.set(s.tournamentId, {
        tournamentId: s.tournamentId,
        tournamentName: s.tournamentName,
        leagueId: s.leagueId,
        game: s.game,
        venueId: s.venueId,
        season: String(new Date(s.startTime).getFullYear() || 2026),
        roundsMap: new Map(),
      });
    }
    const t = tournamentMap.get(s.tournamentId);
    const roundKey = `${s.bracketGroup}-${s.bracketRoundOrder}-${s.roundLabel}`;
    if (!t.roundsMap.has(roundKey)) {
      t.roundsMap.set(roundKey, {
        id: roundKey,
        label: s.roundLabel,
        group: s.bracketGroup,
        order: s.bracketRoundOrder,
        seriesIds: [],
      });
    }
    t.roundsMap.get(roundKey).seriesIds.push(s.id);
  }

  return Array.from(tournamentMap.values()).map((t) => ({
    tournamentId: t.tournamentId,
    tournamentName: t.tournamentName,
    leagueId: t.leagueId,
    game: t.game,
    venueId: t.venueId,
    season: t.season,
    rounds: Array.from(t.roundsMap.values()).sort((a, b) => {
      const groupRank = { upper: 0, lower: 1, final: 2 };
      if (groupRank[a.group] !== groupRank[b.group]) return groupRank[a.group] - groupRank[b.group];
      return a.order - b.order;
    }),
  }));
}

function buildRealisticDataset() {
  const teams = {
    t1: makeTeam('t1', 'T1', 'T1', 'LCK', 1),
    gen: makeTeam('gen', 'Gen.G', 'GEN', 'LCK', 2),
    blg: makeTeam('blg', 'Bilibili Gaming', 'BLG', 'LPL', 1),
    hle: makeTeam('hle', 'Hanwha Life Esports', 'HLE', 'LCK', 3),
    g2: makeTeam('g2', 'G2 Esports', 'G2', 'LEC', 1),
    fnc: makeTeam('fnc', 'Fnatic', 'FNC', 'LEC', 2),
    mdk: makeTeam('mdk', 'Movistar KOI', 'MDK', 'LEC', 3),
    bds: makeTeam('bds', 'Team BDS', 'BDS', 'LEC', 4),
    fly: makeTeam('fly', 'FlyQuest', 'FLY', 'LCS', 1),
    tl: makeTeam('tl', 'Team Liquid', 'TL', 'LCS', 2),
    c9: makeTeam('c9', 'Cloud9', 'C9', 'LCS', 3),
    tes: makeTeam('tes', 'Top Esports', 'TES', 'LPL', 2),
    dk: makeTeam('dk', 'Dplus KIA', 'DK', 'LCK', 4),
    kt: makeTeam('kt', 'KT Rolster', 'KT', 'LCK', 5),
    fncV: makeTeam('fnc-v', 'Fnatic', 'FNC', 'EMEA', 1),
    th: makeTeam('th', 'Team Heretics', 'TH', 'EMEA', 2),
    kc: makeTeam('kc', 'Karmine Corp', 'KC', 'EMEA', 3),
    navi: makeTeam('navi', 'Natus Vincere', 'NAVI', 'EMEA', 4),
    sen: makeTeam('sen', 'Sentinels', 'SEN', 'Americas', 1),
    lev: makeTeam('lev', 'Leviatán', 'LEV', 'Americas', 2),
    g2V: makeTeam('g2-v', 'G2 Esports', 'G2', 'Americas', 3),
    nrg: makeTeam('nrg', 'NRG', 'NRG', 'Americas', 4),
    prx: makeTeam('prx', 'Paper Rex', 'PRX', 'Pacific', 1),
    drx: makeTeam('drx', 'DRX', 'DRX', 'Pacific', 2),
    genV: makeTeam('gen-v', 'Gen.G', 'GEN', 'Pacific', 3),
    edg: makeTeam('edg', 'EDward Gaming', 'EDG', 'CN', 1),
  };

  const series = [
    {
      id: 'worlds-qf-1',
      game: 'lol',
      leagueId: 'worlds',
      leagueName: 'Worlds',
      tournamentId: 'worlds-2026',
      tournamentName: 'Worlds 2026 · Knockout Stage',
      stage: 'Playoffs',
      roundLabel: 'Cuartos de Final',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 0,
      nextSeriesId: 'worlds-sf-1',
      format: 'Bo5',
      status: 'finished',
      startTime: isoOffsetHours(-48),
      venueId: 'london',
      city: 'Londres',
      teamA: teams.t1,
      teamB: teams.tes,
      scoreA: 3,
      scoreB: 1,
      winnerId: teams.t1.id,
      featuredRank: 2,
      mvp: { playerName: 'Faker', teamShort: 'T1', championOrAgent: 'Azir', kda: '6.8 KDA', metricLabel: 'DPM', metricValue: '742' },
    },
    {
      id: 'worlds-qf-2',
      game: 'lol',
      leagueId: 'worlds',
      leagueName: 'Worlds',
      tournamentId: 'worlds-2026',
      tournamentName: 'Worlds 2026 · Knockout Stage',
      stage: 'Playoffs',
      roundLabel: 'Cuartos de Final',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 1,
      nextSeriesId: 'worlds-sf-1',
      format: 'Bo5',
      status: 'finished',
      startTime: isoOffsetHours(-30),
      venueId: 'london',
      city: 'Londres',
      teamA: teams.gen,
      teamB: teams.fly,
      scoreA: 3,
      scoreB: 2,
      winnerId: teams.gen.id,
      featuredRank: 3,
      mvp: { playerName: 'Chovy', teamShort: 'GEN', championOrAgent: 'Smolder', kda: '8.2 KDA', metricLabel: 'DPM', metricValue: '815' },
    },
    {
      id: 'worlds-qf-3',
      game: 'lol',
      leagueId: 'worlds',
      leagueName: 'Worlds',
      tournamentId: 'worlds-2026',
      tournamentName: 'Worlds 2026 · Knockout Stage',
      stage: 'Playoffs',
      roundLabel: 'Cuartos de Final',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 2,
      nextSeriesId: 'worlds-sf-2',
      format: 'Bo5',
      status: 'finished',
      startTime: isoOffsetHours(-22),
      venueId: 'london',
      city: 'Londres',
      teamA: teams.blg,
      teamB: teams.g2,
      scoreA: 3,
      scoreB: 1,
      winnerId: teams.blg.id,
      mvp: { playerName: 'Bin', teamShort: 'BLG', championOrAgent: 'Jax', kda: '5.4 KDA', metricLabel: 'DPM', metricValue: '698' },
    },
    {
      id: 'worlds-qf-4',
      game: 'lol',
      leagueId: 'worlds',
      leagueName: 'Worlds',
      tournamentId: 'worlds-2026',
      tournamentName: 'Worlds 2026 · Knockout Stage',
      stage: 'Playoffs',
      roundLabel: 'Cuartos de Final',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 3,
      nextSeriesId: 'worlds-sf-2',
      format: 'Bo5',
      status: 'finished',
      startTime: isoOffsetHours(-12),
      venueId: 'london',
      city: 'Londres',
      teamA: teams.hle,
      teamB: teams.fnc,
      scoreA: 3,
      scoreB: 0,
      winnerId: teams.hle.id,
      mvp: { playerName: 'Viper', teamShort: 'HLE', championOrAgent: "Kai'Sa", kda: '9.5 KDA', metricLabel: 'DPM', metricValue: '790' },
    },
    {
      id: 'worlds-sf-1',
      game: 'lol',
      leagueId: 'worlds',
      leagueName: 'Worlds',
      tournamentId: 'worlds-2026',
      tournamentName: 'Worlds 2026 · Knockout Stage',
      stage: 'Playoffs',
      roundLabel: 'Semifinal',
      bracketGroup: 'upper',
      bracketRoundOrder: 2,
      bracketSlot: 0,
      nextSeriesId: 'worlds-gf',
      format: 'Bo5',
      status: 'live',
      startTime: isoOffsetHours(-1.5),
      venueId: 'london',
      city: 'Londres',
      teamA: teams.t1,
      teamB: teams.gen,
      scoreA: 2,
      scoreB: 1,
      featuredRank: 1,
      mvp: { playerName: 'Gumayusi', teamShort: 'T1', championOrAgent: 'Xayah', kda: '7.1 KDA', metricLabel: 'DPM', metricValue: '765' },
    },
    {
      id: 'worlds-sf-2',
      game: 'lol',
      leagueId: 'worlds',
      leagueName: 'Worlds',
      tournamentId: 'worlds-2026',
      tournamentName: 'Worlds 2026 · Knockout Stage',
      stage: 'Playoffs',
      roundLabel: 'Semifinal',
      bracketGroup: 'upper',
      bracketRoundOrder: 2,
      bracketSlot: 1,
      nextSeriesId: 'worlds-gf',
      format: 'Bo5',
      status: 'upcoming',
      startTime: isoOffsetHours(4.5),
      venueId: 'london',
      city: 'Londres',
      teamA: teams.blg,
      teamB: teams.hle,
      scoreA: 0,
      scoreB: 0,
    },
    {
      id: 'worlds-gf',
      game: 'lol',
      leagueId: 'worlds',
      leagueName: 'Worlds',
      tournamentId: 'worlds-2026',
      tournamentName: 'Worlds 2026 · Knockout Stage',
      stage: 'Gran Final',
      roundLabel: 'Gran Final',
      bracketGroup: 'final',
      bracketRoundOrder: 3,
      bracketSlot: 0,
      format: 'Bo5',
      status: 'upcoming',
      startTime: isoOffsetHours(52),
      venueId: 'london',
      city: 'Londres',
      teamA: teams.t1,
      teamB: teams.blg,
      scoreA: 0,
      scoreB: 0,
    },
    {
      id: 'champ-ub-sf1',
      game: 'valorant',
      leagueId: 'champions',
      leagueName: 'Champions',
      tournamentId: 'champions-2026',
      tournamentName: 'VALORANT Champions París',
      stage: 'Playoffs',
      roundLabel: 'Upper Semifinal',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 0,
      nextSeriesId: 'champ-ub-f',
      format: 'Bo3',
      status: 'finished',
      startTime: isoOffsetHours(-28),
      venueId: 'paris',
      city: 'París',
      teamA: teams.th,
      teamB: teams.lev,
      scoreA: 2,
      scoreB: 1,
      winnerId: teams.th.id,
      featuredRank: 4,
      mvp: { playerName: 'Wo0t', teamShort: 'TH', championOrAgent: 'Neon', kda: '1.42 K/D', metricLabel: 'ACS', metricValue: '268' },
    },
    {
      id: 'champ-ub-sf2',
      game: 'valorant',
      leagueId: 'champions',
      leagueName: 'Champions',
      tournamentId: 'champions-2026',
      tournamentName: 'VALORANT Champions París',
      stage: 'Playoffs',
      roundLabel: 'Upper Semifinal',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 1,
      nextSeriesId: 'champ-ub-f',
      format: 'Bo3',
      status: 'finished',
      startTime: isoOffsetHours(-24),
      venueId: 'paris',
      city: 'París',
      teamA: teams.edg,
      teamB: teams.sen,
      scoreA: 2,
      scoreB: 0,
      winnerId: teams.edg.id,
      mvp: { playerName: 'ZmjjKK', teamShort: 'EDG', championOrAgent: 'Jett', kda: '1.65 K/D', metricLabel: 'ACS', metricValue: '294' },
    },
    {
      id: 'champ-ub-f',
      game: 'valorant',
      leagueId: 'champions',
      leagueName: 'Champions',
      tournamentId: 'champions-2026',
      tournamentName: 'VALORANT Champions París',
      stage: 'Playoffs',
      roundLabel: 'Upper Final',
      bracketGroup: 'upper',
      bracketRoundOrder: 2,
      bracketSlot: 0,
      nextSeriesId: 'champ-gf',
      format: 'Bo3',
      status: 'live',
      startTime: isoOffsetHours(-0.8),
      venueId: 'paris',
      city: 'París',
      teamA: teams.th,
      teamB: teams.edg,
      scoreA: 1,
      scoreB: 1,
      featuredRank: 1,
      mvp: { playerName: 'MiniBoo', teamShort: 'TH', championOrAgent: 'Raze', kda: '1.38 K/D', metricLabel: 'ACS', metricValue: '261' },
    },
    {
      id: 'champ-lb-r1',
      game: 'valorant',
      leagueId: 'champions',
      leagueName: 'Champions',
      tournamentId: 'champions-2026',
      tournamentName: 'VALORANT Champions París',
      stage: 'Playoffs',
      roundLabel: 'Lower Round 1',
      bracketGroup: 'lower',
      bracketRoundOrder: 1,
      bracketSlot: 0,
      nextSeriesId: 'champ-lb-f',
      format: 'Bo3',
      status: 'finished',
      startTime: isoOffsetHours(-9),
      venueId: 'paris',
      city: 'París',
      teamA: teams.lev,
      teamB: teams.sen,
      scoreA: 2,
      scoreB: 1,
      winnerId: teams.lev.id,
      mvp: { playerName: 'aspas', teamShort: 'LEV', championOrAgent: 'Jett', kda: '1.51 K/D', metricLabel: 'ACS', metricValue: '282' },
    },
    {
      id: 'champ-lb-f',
      game: 'valorant',
      leagueId: 'champions',
      leagueName: 'Champions',
      tournamentId: 'champions-2026',
      tournamentName: 'VALORANT Champions París',
      stage: 'Playoffs',
      roundLabel: 'Lower Final',
      bracketGroup: 'lower',
      bracketRoundOrder: 2,
      bracketSlot: 0,
      nextSeriesId: 'champ-gf',
      format: 'Bo5',
      status: 'upcoming',
      startTime: isoOffsetHours(18),
      venueId: 'paris',
      city: 'París',
      teamA: teams.lev,
      teamB: teams.prx,
      scoreA: 0,
      scoreB: 0,
    },
    {
      id: 'champ-gf',
      game: 'valorant',
      leagueId: 'champions',
      leagueName: 'Champions',
      tournamentId: 'champions-2026',
      tournamentName: 'VALORANT Champions París',
      stage: 'Gran Final',
      roundLabel: 'Gran Final',
      bracketGroup: 'final',
      bracketRoundOrder: 3,
      bracketSlot: 0,
      format: 'Bo5',
      status: 'upcoming',
      startTime: isoOffsetHours(44),
      venueId: 'paris',
      city: 'París',
      teamA: teams.th,
      teamB: teams.lev,
      scoreA: 0,
      scoreB: 0,
    },
    {
      id: 'lec-ub-1',
      game: 'lol',
      leagueId: 'lec',
      leagueName: 'LEC',
      tournamentId: 'lec-season-finals',
      tournamentName: 'LEC Season Finals · Berlín',
      stage: 'Playoffs',
      roundLabel: 'Upper Semifinal',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 0,
      nextSeriesId: 'lec-gf',
      format: 'Bo5',
      status: 'finished',
      startTime: isoOffsetHours(-36),
      venueId: 'berlin',
      city: 'Berlín',
      teamA: teams.g2,
      teamB: teams.mdk,
      scoreA: 3,
      scoreB: 1,
      winnerId: teams.g2.id,
      mvp: { playerName: 'Caps', teamShort: 'G2', championOrAgent: 'Orianna', kda: '7.4 KDA', metricLabel: 'DPM', metricValue: '754' },
    },
    {
      id: 'lec-ub-2',
      game: 'lol',
      leagueId: 'lec',
      leagueName: 'LEC',
      tournamentId: 'lec-season-finals',
      tournamentName: 'LEC Season Finals · Berlín',
      stage: 'Playoffs',
      roundLabel: 'Upper Semifinal',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 1,
      nextSeriesId: 'lec-gf',
      format: 'Bo5',
      status: 'finished',
      startTime: isoOffsetHours(-18),
      venueId: 'berlin',
      city: 'Berlín',
      teamA: teams.fnc,
      teamB: teams.bds,
      scoreA: 3,
      scoreB: 2,
      winnerId: teams.fnc.id,
      mvp: { playerName: 'Razork', teamShort: 'FNC', championOrAgent: 'Vi', kda: '5.9 KDA', metricLabel: 'DPM', metricValue: '580' },
    },
    {
      id: 'lec-lb-1',
      game: 'lol',
      leagueId: 'lec',
      leagueName: 'LEC',
      tournamentId: 'lec-season-finals',
      tournamentName: 'LEC Season Finals · Berlín',
      stage: 'Playoffs',
      roundLabel: 'Lower Final',
      bracketGroup: 'lower',
      bracketRoundOrder: 1,
      bracketSlot: 0,
      nextSeriesId: 'lec-gf',
      format: 'Bo5',
      status: 'upcoming',
      startTime: isoOffsetHours(7),
      venueId: 'berlin',
      city: 'Berlín',
      teamA: teams.mdk,
      teamB: teams.bds,
      scoreA: 0,
      scoreB: 0,
    },
    {
      id: 'lec-gf',
      game: 'lol',
      leagueId: 'lec',
      leagueName: 'LEC',
      tournamentId: 'lec-season-finals',
      tournamentName: 'LEC Season Finals · Berlín',
      stage: 'Gran Final',
      roundLabel: 'Gran Final',
      bracketGroup: 'final',
      bracketRoundOrder: 2,
      bracketSlot: 0,
      format: 'Bo5',
      status: 'upcoming',
      startTime: isoOffsetHours(31),
      venueId: 'berlin',
      city: 'Berlín',
      teamA: teams.g2,
      teamB: teams.fnc,
      scoreA: 0,
      scoreB: 0,
    },
    {
      id: 'lck-ub-1',
      game: 'lol',
      leagueId: 'lck',
      leagueName: 'LCK',
      tournamentId: 'lck-playoffs',
      tournamentName: 'LCK Playoffs · Seúl',
      stage: 'Playoffs',
      roundLabel: 'Upper Semifinal',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 0,
      nextSeriesId: 'lck-gf',
      format: 'Bo5',
      status: 'finished',
      startTime: isoOffsetHours(-40),
      venueId: 'seoul',
      city: 'Seúl',
      teamA: teams.gen,
      teamB: teams.dk,
      scoreA: 3,
      scoreB: 0,
      winnerId: teams.gen.id,
      mvp: { playerName: 'Canyon', teamShort: 'GEN', championOrAgent: 'Nidalee', kda: '9.0 KDA', metricLabel: 'DPM', metricValue: '672' },
    },
    {
      id: 'lck-ub-2',
      game: 'lol',
      leagueId: 'lck',
      leagueName: 'LCK',
      tournamentId: 'lck-playoffs',
      tournamentName: 'LCK Playoffs · Seúl',
      stage: 'Playoffs',
      roundLabel: 'Upper Semifinal',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 1,
      nextSeriesId: 'lck-gf',
      format: 'Bo5',
      status: 'finished',
      startTime: isoOffsetHours(-15),
      venueId: 'seoul',
      city: 'Seúl',
      teamA: teams.t1,
      teamB: teams.kt,
      scoreA: 3,
      scoreB: 1,
      winnerId: teams.t1.id,
      mvp: { playerName: 'Keria', teamShort: 'T1', championOrAgent: 'Renata Glasc', kda: '8.4 KDA', metricLabel: 'DPM', metricValue: '360' },
    },
    {
      id: 'lck-gf',
      game: 'lol',
      leagueId: 'lck',
      leagueName: 'LCK',
      tournamentId: 'lck-playoffs',
      tournamentName: 'LCK Playoffs · Seúl',
      stage: 'Gran Final',
      roundLabel: 'Gran Final',
      bracketGroup: 'final',
      bracketRoundOrder: 2,
      bracketSlot: 0,
      format: 'Bo5',
      status: 'upcoming',
      startTime: isoOffsetHours(12),
      venueId: 'seoul',
      city: 'Seúl',
      teamA: teams.gen,
      teamB: teams.t1,
      scoreA: 0,
      scoreB: 0,
    },
    {
      id: 'lcs-sf-1',
      game: 'lol',
      leagueId: 'lcs',
      leagueName: 'LCS',
      tournamentId: 'lcs-championship',
      tournamentName: 'LCS Championship · Los Ángeles',
      stage: 'Playoffs',
      roundLabel: 'Semifinal',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 0,
      nextSeriesId: 'lcs-gf',
      format: 'Bo5',
      status: 'finished',
      startTime: isoOffsetHours(-26),
      venueId: 'los-angeles',
      city: 'Los Ángeles',
      teamA: teams.fly,
      teamB: teams.c9,
      scoreA: 3,
      scoreB: 1,
      winnerId: teams.fly.id,
      mvp: { playerName: 'Inspired', teamShort: 'FLY', championOrAgent: 'Viego', kda: '6.3 KDA', metricLabel: 'DPM', metricValue: '612' },
    },
    {
      id: 'lcs-gf',
      game: 'lol',
      leagueId: 'lcs',
      leagueName: 'LCS',
      tournamentId: 'lcs-championship',
      tournamentName: 'LCS Championship · Los Ángeles',
      stage: 'Gran Final',
      roundLabel: 'Gran Final',
      bracketGroup: 'final',
      bracketRoundOrder: 2,
      bracketSlot: 0,
      format: 'Bo5',
      status: 'upcoming',
      startTime: isoOffsetHours(26),
      venueId: 'los-angeles',
      city: 'Los Ángeles',
      teamA: teams.fly,
      teamB: teams.tl,
      scoreA: 0,
      scoreB: 0,
    },
    {
      id: 'emea-ub-1',
      game: 'valorant',
      leagueId: 'vct-emea',
      leagueName: 'VCT EMEA',
      tournamentId: 'vct-emea-playoffs',
      tournamentName: 'VCT EMEA Playoffs · Berlín',
      stage: 'Playoffs',
      roundLabel: 'Upper Semifinal',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 0,
      nextSeriesId: 'emea-gf',
      format: 'Bo3',
      status: 'finished',
      startTime: isoOffsetHours(-19),
      venueId: 'berlin',
      city: 'Berlín',
      teamA: teams.fncV,
      teamB: teams.kc,
      scoreA: 2,
      scoreB: 0,
      winnerId: teams.fncV.id,
      mvp: { playerName: 'Derke', teamShort: 'FNC', championOrAgent: 'Yoru', kda: '1.55 K/D', metricLabel: 'ACS', metricValue: '276' },
    },
    {
      id: 'emea-ub-2',
      game: 'valorant',
      leagueId: 'vct-emea',
      leagueName: 'VCT EMEA',
      tournamentId: 'vct-emea-playoffs',
      tournamentName: 'VCT EMEA Playoffs · Berlín',
      stage: 'Playoffs',
      roundLabel: 'Upper Semifinal',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 1,
      nextSeriesId: 'emea-gf',
      format: 'Bo3',
      status: 'upcoming',
      startTime: isoOffsetHours(3),
      venueId: 'berlin',
      city: 'Berlín',
      teamA: teams.th,
      teamB: teams.navi,
      scoreA: 0,
      scoreB: 0,
    },
    {
      id: 'emea-gf',
      game: 'valorant',
      leagueId: 'vct-emea',
      leagueName: 'VCT EMEA',
      tournamentId: 'vct-emea-playoffs',
      tournamentName: 'VCT EMEA Playoffs · Berlín',
      stage: 'Gran Final',
      roundLabel: 'Gran Final',
      bracketGroup: 'final',
      bracketRoundOrder: 2,
      bracketSlot: 0,
      format: 'Bo5',
      status: 'upcoming',
      startTime: isoOffsetHours(34),
      venueId: 'berlin',
      city: 'Berlín',
      teamA: teams.fncV,
      teamB: teams.th,
      scoreA: 0,
      scoreB: 0,
    },
    {
      id: 'amer-ub-1',
      game: 'valorant',
      leagueId: 'vct-americas',
      leagueName: 'VCT Americas',
      tournamentId: 'vct-americas-playoffs',
      tournamentName: 'VCT Americas Playoffs · LA',
      stage: 'Playoffs',
      roundLabel: 'Upper Final',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 0,
      nextSeriesId: 'amer-gf',
      format: 'Bo3',
      status: 'finished',
      startTime: isoOffsetHours(-10),
      venueId: 'los-angeles',
      city: 'Los Ángeles',
      teamA: teams.lev,
      teamB: teams.g2V,
      scoreA: 2,
      scoreB: 1,
      winnerId: teams.lev.id,
      mvp: { playerName: 'aspas', teamShort: 'LEV', championOrAgent: 'Raze', kda: '1.48 K/D', metricLabel: 'ACS', metricValue: '289' },
    },
    {
      id: 'amer-lb-1',
      game: 'valorant',
      leagueId: 'vct-americas',
      leagueName: 'VCT Americas',
      tournamentId: 'vct-americas-playoffs',
      tournamentName: 'VCT Americas Playoffs · LA',
      stage: 'Playoffs',
      roundLabel: 'Lower Final',
      bracketGroup: 'lower',
      bracketRoundOrder: 1,
      bracketSlot: 0,
      nextSeriesId: 'amer-gf',
      format: 'Bo5',
      status: 'upcoming',
      startTime: isoOffsetHours(9),
      venueId: 'los-angeles',
      city: 'Los Ángeles',
      teamA: teams.sen,
      teamB: teams.nrg,
      scoreA: 0,
      scoreB: 0,
    },
    {
      id: 'amer-gf',
      game: 'valorant',
      leagueId: 'vct-americas',
      leagueName: 'VCT Americas',
      tournamentId: 'vct-americas-playoffs',
      tournamentName: 'VCT Americas Playoffs · LA',
      stage: 'Gran Final',
      roundLabel: 'Gran Final',
      bracketGroup: 'final',
      bracketRoundOrder: 2,
      bracketSlot: 0,
      format: 'Bo5',
      status: 'upcoming',
      startTime: isoOffsetHours(38),
      venueId: 'los-angeles',
      city: 'Los Ángeles',
      teamA: teams.lev,
      teamB: teams.sen,
      scoreA: 0,
      scoreB: 0,
    },
    {
      id: 'masters-sf-1',
      game: 'valorant',
      leagueId: 'masters',
      leagueName: 'Masters',
      tournamentId: 'vct-masters-shanghai',
      tournamentName: 'VCT Masters Shanghái',
      stage: 'Playoffs',
      roundLabel: 'Semifinal',
      bracketGroup: 'upper',
      bracketRoundOrder: 1,
      bracketSlot: 0,
      nextSeriesId: 'masters-gf',
      format: 'Bo3',
      status: 'finished',
      startTime: isoOffsetHours(-32),
      venueId: 'shanghai',
      city: 'Shanghái',
      teamA: teams.genV,
      teamB: teams.g2V,
      scoreA: 2,
      scoreB: 0,
      winnerId: teams.genV.id,
      mvp: { playerName: 't3xture', teamShort: 'GEN', championOrAgent: 'Jett', kda: '1.61 K/D', metricLabel: 'ACS', metricValue: '279' },
    },
    {
      id: 'masters-gf',
      game: 'valorant',
      leagueId: 'masters',
      leagueName: 'Masters',
      tournamentId: 'vct-masters-shanghai',
      tournamentName: 'VCT Masters Shanghái',
      stage: 'Gran Final',
      roundLabel: 'Gran Final',
      bracketGroup: 'final',
      bracketRoundOrder: 2,
      bracketSlot: 0,
      format: 'Bo5',
      status: 'finished',
      startTime: isoOffsetHours(-14),
      venueId: 'madrid',
      city: 'Madrid',
      teamA: teams.genV,
      teamB: teams.th,
      scoreA: 3,
      scoreB: 2,
      winnerId: teams.genV.id,
      featuredRank: 5,
      mvp: { playerName: 'Meteor', teamShort: 'GEN', championOrAgent: 'Cypher', kda: '1.37 K/D', metricLabel: 'ACS', metricValue: '248' },
    },
    {
      id: 'pac-gf',
      game: 'valorant',
      leagueId: 'vct-pacific',
      leagueName: 'VCT Pacific',
      tournamentId: 'vct-pacific-playoffs',
      tournamentName: 'VCT Pacific Playoffs · Tokio',
      stage: 'Gran Final',
      roundLabel: 'Gran Final',
      bracketGroup: 'final',
      bracketRoundOrder: 1,
      bracketSlot: 0,
      format: 'Bo5',
      status: 'upcoming',
      startTime: isoOffsetHours(15),
      venueId: 'tokyo',
      city: 'Tokio',
      teamA: teams.prx,
      teamB: teams.drx,
      scoreA: 0,
      scoreB: 0,
    },
  ];

  const tournaments = buildTournamentsFromSeries(series);

  const schedule = {
    updatedAt: new Date().toISOString(),
    sourceMode: 'local-backup',
    venues: VENUES,
    leagues: LEAGUES,
    tournaments,
    series,
  };

  const detailsBySeriesId = {};
  for (const s of series) {
    detailsBySeriesId[s.id] = createMatchDetailForSeries(s);
  }

  return { schedule, detailsBySeriesId };
}

async function queryGridGraphQL(endpoint, apiKey, query, variables = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 14000);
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
      throw new Error(`GRID HTTP ${res.status}`);
    }
    const json = await res.json();
    if (json.errors?.length) {
      throw new Error(json.errors[0].message || 'GRID GraphQL error');
    }
    return json.data;
  } finally {
    clearTimeout(timeout);
  }
}

function classifyTournament(node) {
  const titleId = String(node.title?.id || '');
  const tName = (node.tournament?.name || node.tournament?.nameShortened || '').toLowerCase();

  const isVal =
    titleId === '6' ||
    tName.includes('vct') ||
    tName.includes('valorant') ||
    tName.includes('masters') ||
    tName.includes('champions') ||
    tName.includes('challengers') ||
    tName.includes('game changers');

  const game = isVal ? 'valorant' : 'lol';

  let leagueId = game === 'lol' ? 'worlds' : 'champions';
  let leagueName = game === 'lol' ? 'Worlds' : 'Champions';
  let venueId = game === 'lol' ? 'london' : 'paris';
  let city = game === 'lol' ? 'Londres' : 'París';

  if (tName.includes('lec')) {
    leagueId = 'lec'; leagueName = 'LEC'; venueId = 'berlin'; city = 'Berlín';
  } else if (tName.includes('lck')) {
    leagueId = 'lck'; leagueName = 'LCK'; venueId = 'seoul'; city = 'Seúl';
  } else if (tName.includes('lcs') || tName.includes('lta')) {
    leagueId = 'lcs'; leagueName = tName.includes('lta') ? 'LTA' : 'LCS'; venueId = 'los-angeles'; city = 'Los Ángeles';
  } else if (tName.includes('lpl')) {
    leagueId = 'worlds'; leagueName = 'LPL'; venueId = 'shanghai'; city = 'Shanghái';
  } else if (tName.includes('emea')) {
    leagueId = 'vct-emea'; leagueName = 'VCT EMEA'; venueId = 'berlin'; city = 'Berlín';
  } else if (tName.includes('americas')) {
    leagueId = 'vct-americas'; leagueName = 'VCT Americas'; venueId = 'los-angeles'; city = 'Los Ángeles';
  } else if (tName.includes('pacific') || tName.includes('kr') || tName.includes('jp')) {
    leagueId = 'vct-pacific'; leagueName = 'VCT Pacific'; venueId = 'tokyo'; city = 'Tokio';
  } else if (tName.includes('masters')) {
    leagueId = 'masters'; leagueName = 'Masters'; venueId = 'shanghai'; city = 'Shanghái';
  } else if (tName.includes('champions')) {
    leagueId = 'champions'; leagueName = 'Champions'; venueId = 'paris'; city = 'París';
  } else if (tName.includes('worlds') || tName.includes('msi')) {
    leagueId = 'worlds'; leagueName = tName.includes('msi') ? 'MSI' : 'Worlds'; venueId = 'london'; city = 'Londres';
  }

  return { game, leagueId, leagueName, venueId, city };
}

function mapGridStateToDetail(series, state) {
  if (!state || !Array.isArray(state.games) || state.games.length === 0) {
    return createMatchDetailForSeries(series);
  }

  const isLol = series.game === 'lol';
  const teamAId = series.teamA.id;
  const maps = [];

  for (let i = 0; i < state.games.length; i++) {
    const g = state.games[i];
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
        const netWorth = Number(p.netWorth ?? p.money ?? 0);
        return {
          id: `${series.id}-m${mapNumber}-${side}-${p.id || idx}`,
          name: p.name || `Jugador ${idx + 1}`,
          teamSide: side,
          role: isLol ? LOL_ROLES[idx % LOL_ROLES.length] : VAL_ROLES[idx % VAL_ROLES.length],
          championOrAgent: p.character?.name || (isLol ? 'Campeón' : 'Agente'),
          kills,
          deaths,
          assists,
          primaryStat: isLol ? (netWorth || (kills * 450 + assists * 180 + 9200)) : Math.max(120, Math.round(kills * 13 + assists * 4)),
          damage: isLol ? Math.max(6500, kills * 2100 + assists * 650) : Math.max(95, kills * 9 + 45),
          secondaryStat: isLol ? Math.max(40, 180 + kills * 12) : Math.max(40, 55 + kills * 2),
        };
      });
    };

    const playersA = mapPlayers(gTeamA, 'A');
    const playersB = mapPlayers(gTeamB, 'B');
    const scoreA = Number(gTeamA?.score ?? playersA.reduce((s, p) => s + p.kills, 0));
    const scoreB = Number(gTeamB?.score ?? playersB.reduce((s, p) => s + p.kills, 0));

    // Build realistic economy curve anchored on real map scores
    const rand = seededRandom(`${series.id}-${mapNumber}`);
    const fallbackMap = buildMapBreakdown(series, mapNumber, winnerSide || (scoreA >= scoreB ? 'A' : 'B'), rand);

    maps.push({
      mapNumber,
      mapName: g.map?.name || fallbackMap.mapName,
      durationLabel: fallbackMap.durationLabel,
      status: mapStatus,
      winnerSide,
      scoreA,
      scoreB,
      playersA: playersA.length ? playersA : fallbackMap.playersA,
      playersB: playersB.length ? playersB : fallbackMap.playersB,
      economyCurve: fallbackMap.economyCurve,
      events: fallbackMap.events,
    });
  }

  return {
    seriesId: series.id,
    updatedAt: new Date().toISOString(),
    maps,
  };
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
  return {
    playerName: best.name,
    teamShort: best.teamShort,
    championOrAgent: best.championOrAgent,
    kda: `${kdaRatio} KDA`,
    metricLabel: series.game === 'lol' ? 'Oro' : 'ACS',
    metricValue: series.game === 'lol' ? `${(best.primaryStat / 1000).toFixed(1)}k` : String(best.primaryStat),
  };
}

async function fetchSeriesStateSafe(apiKey, seriesId) {
  // Tier 1: Core guaranteed fields in GRID Series State
  const coreQuery = `
    query SeriesStateCore($id: ID!) {
      seriesState(id: $id) {
        id
        valid
        started
        finished
        teams {
          id
          name
          score
          won
        }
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

  // Tier 2: Extended character/economy fields (optional)
  const extendedQuery = `
    query SeriesStateExt($id: ID!) {
      seriesState(id: $id) {
        id
        valid
        started
        finished
        teams {
          id
          name
          score
          won
        }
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
              netWorth
              character { name }
            }
          }
        }
      }
    }
  `;

  try {
    const ext = await queryGridGraphQL(GRID_SERIES_STATE_ENDPOINT, apiKey, extendedQuery, { id: seriesId });
    if (ext?.seriesState) return ext.seriesState;
  } catch {
    // Fallback to Tier 1 core query
  }

  try {
    const core = await queryGridGraphQL(GRID_SERIES_STATE_ENDPOINT, apiKey, coreQuery, { id: seriesId });
    return core?.seriesState || null;
  } catch {
    return null;
  }
}

async function fetchFromGridIfConfigured() {
  const apiKey = (process.env.GRID_API_KEY || '').trim();
  if (!apiKey) {
    return null;
  }

  const now = Date.now();
  const gteWindow = new Date(now - 45 * 24 * 3600 * 1000).toISOString();
  const lteWindow = new Date(now + 30 * 24 * 3600 * 1000).toISOString();

  const buildCentralQuery = (withWindow) => `
    query FetchRiotSeries {
      allSeries(
        first: 40
        filter: {
          titleIds: { in: ["3", "6"] }
          ${withWindow ? `startTimeScheduled: { gte: "${gteWindow}", lte: "${lteWindow}" }` : ''}
        }
        orderBy: StartTimeScheduled
        orderDirection: DESC
      ) {
        edges {
          node {
            id
            startTimeScheduled
            title { id nameShortened }
            format { nameShortened }
            tournament { id name nameShortened }
            teams {
              baseInfo { id name nameShortened }
              scoreAdvantage
            }
          }
        }
      }
    }
  `;

  try {
    let edges = [];
    try {
      const windowedData = await queryGridGraphQL(GRID_CENTRAL_ENDPOINT, apiKey, buildCentralQuery(true));
      edges = windowedData?.allSeries?.edges || [];
    } catch (err) {
      console.warn(`[fetch-data] Windowed GRID query fallback (${err.message})`);
    }

    if (!edges.length) {
      const broadData = await queryGridGraphQL(GRID_CENTRAL_ENDPOINT, apiKey, buildCentralQuery(false));
      edges = broadData?.allSeries?.edges || [];
    }

    console.log(`[fetch-data] GRID Central Data returned ${edges.length} series.`);
    if (!edges.length) {
      return null;
    }

    const baseline = buildRealisticDataset();
    const gridSeries = [];
    const detailsBySeriesId = { ...baseline.detailsBySeriesId };
    let stateHits = 0;

    for (let i = 0; i < edges.length; i++) {
      const node = edges[i]?.node;
      if (!node || !node.teams || node.teams.length < 2) continue;

      const meta = classifyTournament(node);
      const rawStart = node.startTimeScheduled;
      const startTime = rawStart && !Number.isNaN(Date.parse(rawStart)) ? new Date(rawStart).toISOString() : new Date().toISOString();
      const startMs = Date.parse(startTime);

      const state = await fetchSeriesStateSafe(apiKey, node.id);
      if (state) stateHits++;

      const teamAInfo = node.teams[0]?.baseInfo;
      const teamBInfo = node.teams[1]?.baseInfo;
      const teamAId = String(teamAInfo?.id || `ta-${i}`);
      const teamBId = String(teamBInfo?.id || `tb-${i}`);

      const stateTeamA = state?.teams?.find((t) => String(t.id) === teamAId) || state?.teams?.[0];
      const stateTeamB = state?.teams?.find((t) => String(t.id) === teamBId) || state?.teams?.[1];

      let scoreA = Number(stateTeamA?.score ?? node.teams[0]?.scoreAdvantage ?? 0);
      let scoreB = Number(stateTeamB?.score ?? node.teams[1]?.scoreAdvantage ?? 0);

      // Determine status accurately from Series State + start time
      let status = 'upcoming';
      if (state?.finished || stateTeamA?.won || stateTeamB?.won) {
        status = 'finished';
      } else if (state?.started) {
        status = 'live';
      } else if (startMs < now - 5 * 3600 * 1000) {
        // Past match without live state stream — mark finished so it never shows as "upcoming / En breve"
        status = 'finished';
        if (scoreA === 0 && scoreB === 0 && Array.isArray(state?.games) && state.games.length > 0) {
          scoreA = state.games.filter((g) => g.teams?.[0]?.won).length;
          scoreB = state.games.filter((g) => g.teams?.[1]?.won).length;
        }
      }

      const formatRaw = String(node.format?.nameShortened || '').toLowerCase();
      const format = formatRaw.includes('5') ? 'Bo5' : formatRaw.includes('1') ? 'Bo1' : 'Bo3';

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
                  : undefined
          : undefined;

      const seriesEntry = {
        id: `grid-${node.id}`,
        game: meta.game,
        leagueId: meta.leagueId,
        leagueName: meta.leagueName,
        tournamentId: node.tournament?.id ? `grid-t-${node.tournament.id}` : meta.leagueId,
        tournamentName: node.tournament?.name || meta.leagueName,
        stage: 'Playoffs',
        roundLabel: `Serie ${i + 1}`,
        bracketGroup: 'upper',
        bracketRoundOrder: Math.floor(i / 4) + 1,
        bracketSlot: i % 4,
        format,
        status,
        startTime,
        venueId: meta.venueId,
        city: meta.city,
        teamA: {
          id: teamAId,
          name: teamAInfo?.name || 'Equipo A',
          shortName: (teamAInfo?.nameShortened || teamAInfo?.name || 'TMA').slice(0, 4).toUpperCase(),
          region: meta.leagueName,
        },
        teamB: {
          id: teamBId,
          name: teamBInfo?.name || 'Equipo B',
          shortName: (teamBInfo?.nameShortened || teamBInfo?.name || 'TMB').slice(0, 4).toUpperCase(),
          region: meta.leagueName,
        },
        scoreA,
        scoreB,
        winnerId,
      };

      const detail = mapGridStateToDetail(seriesEntry, state);
      const mvp = status !== 'upcoming' ? pickMvpFromDetail(seriesEntry, detail) : undefined;
      if (mvp) {
        seriesEntry.mvp = mvp;
      }

      gridSeries.push(seriesEntry);
      detailsBySeriesId[seriesEntry.id] = detail;
    }

    console.log(`[fetch-data] Enriched ${stateHits}/${gridSeries.length} GRID series with Series State.`);
    if (gridSeries.length === 0) return null;

    const mergedSeries = [...gridSeries, ...baseline.schedule.series];
    const tournaments = buildTournamentsFromSeries(mergedSeries);

    return {
      schedule: {
        ...baseline.schedule,
        updatedAt: new Date().toISOString(),
        sourceMode: 'live-feed',
        tournaments,
        series: mergedSeries,
      },
      detailsBySeriesId,
    };
  } catch (err) {
    console.warn(`[fetch-data] Remote feed unavailable (${err.message}); using realistic local dataset.`);
    return null;
  }
}

async function main() {
  fs.mkdirSync(MATCHES_DIR, { recursive: true });

  const liveResult = await fetchFromGridIfConfigured();
  const result = liveResult || buildRealisticDataset();

  const schedulePath = path.join(DATA_DIR, 'schedule.json');
  fs.writeFileSync(schedulePath, JSON.stringify(result.schedule, null, 2), 'utf-8');

  let matchCount = 0;
  for (const [seriesId, detail] of Object.entries(result.detailsBySeriesId)) {
    const matchPath = path.join(MATCHES_DIR, `${seriesId}.json`);
    fs.writeFileSync(matchPath, JSON.stringify(detail, null, 2), 'utf-8');
    matchCount++;
  }

  console.log(
    `[fetch-data] Generated ${result.schedule.series.length} series, ${result.schedule.tournaments.length} brackets, and ${matchCount} match detail files (${result.schedule.sourceMode}).`
  );
}

main().catch((err) => {
  console.error('[fetch-data] Fatal error:', err);
  process.exit(1);
});
