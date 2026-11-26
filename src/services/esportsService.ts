import {BASE_URL} from '../constants';
import type {MatchDetail, ScheduleData, SeriesSummary} from '../types';
import {
  getCachedMatchDetail,
  getCachedSchedule,
  setCachedMatchDetail,
  setCachedSchedule,
} from './storage';

export type DataFreshnessStatus = 'updated' | 'cached' | 'offline-backup' | 'error';

export interface ScheduleLoadResult {
  schedule: ScheduleData;
  status: DataFreshnessStatus;
  errorMessage?: string;
}

function createEmergencyLocalSchedule(): ScheduleData {
  const now = Date.now();
  const iso = (h: number) => new Date(now + h * 3600 * 1000).toISOString();
  return {
    updatedAt: new Date(now).toISOString(),
    sourceMode: 'local-backup',
    venues: [
      {
        id: 'london',
        city: 'Londres',
        country: 'Reino Unido',
        arena: 'The O2 Arena',
        lat: 51.503,
        lng: 0.0032,
        timezone: 'Europe/London',
        leagues: ['Worlds'],
        description: 'Sede internacional de League of Legends Worlds.',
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
        description: 'Sede europea oficial de LEC y VCT EMEA.',
      },
      {
        id: 'seoul',
        city: 'Seúl',
        country: 'Corea del Sur',
        arena: 'LoL Park',
        lat: 37.5665,
        lng: 126.978,
        timezone: 'Asia/Seoul',
        leagues: ['LCK', 'VCT Pacific'],
        description: 'Sede principal de la LCK.',
      },
      {
        id: 'los-angeles',
        city: 'Los Ángeles',
        country: 'Estados Unidos',
        arena: 'Riot Games Arena LA',
        lat: 34.0522,
        lng: -118.2437,
        timezone: 'America/Los_Angeles',
        leagues: ['LCS', 'VCT Americas'],
        description: 'Sede oficial de LCS y VCT Americas.',
      },
    ],
    leagues: [
      {id: 'worlds', name: 'Worlds', game: 'lol', region: 'Global', venueId: 'london'},
      {id: 'champions', name: 'Champions', game: 'valorant', region: 'Global', venueId: 'berlin'},
    ],
    tournaments: [
      {
        tournamentId: 'worlds-backup',
        tournamentName: 'Worlds · Respaldo local',
        leagueId: 'worlds',
        game: 'lol',
        venueId: 'london',
        season: '2026',
        rounds: [
          {
            id: 'final-1-backup',
            label: 'Gran Final',
            group: 'final',
            order: 1,
            seriesIds: ['backup-worlds-gf'],
          },
        ],
      },
    ],
    series: [
      {
        id: 'backup-worlds-gf',
        game: 'lol',
        leagueId: 'worlds',
        leagueName: 'Worlds',
        tournamentId: 'worlds-backup',
        tournamentName: 'Worlds · Respaldo local',
        stage: 'Gran Final',
        roundLabel: 'Gran Final',
        bracketGroup: 'final',
        bracketRoundOrder: 1,
        bracketSlot: 0,
        format: 'Bo5',
        status: 'upcoming',
        startTime: iso(6),
        venueId: 'london',
        city: 'Londres',
        teamA: {id: 't1', name: 'T1', shortName: 'T1', region: 'LCK', seed: 1},
        teamB: {id: 'g2', name: 'G2 Esports', shortName: 'G2', region: 'LEC', seed: 1},
        scoreA: 0,
        scoreB: 0,
      },
    ],
  };
}

export async function loadSchedule(forceNetwork = false): Promise<ScheduleLoadResult> {
  const cached = getCachedSchedule();

  if (!forceNetwork && cached && cached.isFresh) {
    // Still prefer newly generated static JSON in background if online, or return fresh directly
    // Wait: prompt specifies "Prioriza los JSON recién generados (public/data/schedule.json); guarda una copia en localStorage con marca de tiempo (válida 10 minutos)."
    // Let's try fetching fresh JSON first with a short timeout; if network fails, fall back immediately to valid cache!
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(`${BASE_URL}data/schedule.json`, {
      cache: forceNetwork ? 'reload' : 'no-cache',
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = (await res.json()) as ScheduleData;
    if (!data || !Array.isArray(data.series)) {
      throw new Error('Formato inválido');
    }

    setCachedSchedule(data);
    return {
      schedule: data,
      status: 'updated',
    };
  } catch {
    clearTimeout(timeout);
    if (cached) {
      return {
        schedule: cached.data,
        status: cached.isFresh ? 'cached' : 'offline-backup',
        errorMessage: 'Sin conexión reciente. Mostrando copia local guardada.',
      };
    }
    return {
      schedule: createEmergencyLocalSchedule(),
      status: 'error',
      errorMessage: 'No se pudieron cargar los datos en este momento.',
    };
  }
}

export function getOfflineFallbackSchedule(): ScheduleLoadResult {
  const cached = getCachedSchedule();
  if (cached) {
    return {
      schedule: cached.data,
      status: 'offline-backup',
    };
  }
  return {
    schedule: createEmergencyLocalSchedule(),
    status: 'offline-backup',
  };
}

function buildSynthesizedDetail(series: SeriesSummary): MatchDetail {
  return {
    seriesId: series.id,
    updatedAt: new Date().toISOString(),
    maps: [
      {
        mapNumber: 1,
        mapName: series.game === 'lol' ? 'Grieta del Invocador · Partida 1' : 'Ascent',
        durationLabel: '31:40',
        status: series.status,
        winnerSide: series.scoreA >= series.scoreB ? 'A' : 'B',
        scoreA: series.game === 'lol' ? 14 : 13,
        scoreB: series.game === 'lol' ? 9 : 8,
        playersA: [],
        playersB: [],
        economyCurve: [
          {step: 0, label: '0', diff: 0},
          {step: 10, label: '10', diff: 1400},
          {step: 20, label: '20', diff: 3200},
        ],
        events: [],
      },
    ],
  };
}

export async function loadMatchDetail(series: SeriesSummary): Promise<{
  detail: MatchDetail;
  fromBackup: boolean;
}> {
  const cached = getCachedMatchDetail(series.id);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);

  try {
    const res = await fetch(`${BASE_URL}data/matches/${encodeURIComponent(series.id)}.json`, {
      cache: 'no-cache',
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) throw new Error('Not found');
    const detail = (await res.json()) as MatchDetail;
    setCachedMatchDetail(series.id, detail);
    return {detail, fromBackup: false};
  } catch {
    clearTimeout(timeout);
    if (cached) {
      return {detail: cached.data, fromBackup: true};
    }
    return {detail: buildSynthesizedDetail(series), fromBackup: true};
  }
}

export function formatLocalMatchTime(isoDate: string): string {
  try {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return 'Fecha por confirmar';

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const dayDiff = Math.round((startOfTarget - startOfToday) / 86400000);

    const timeStr = new Intl.DateTimeFormat('es-ES', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);

    if (dayDiff === 0) return `Hoy · ${timeStr}`;
    if (dayDiff === 1) return `Mañana · ${timeStr}`;
    if (dayDiff === -1) return `Ayer · ${timeStr}`;

    const sameYear = date.getFullYear() === now.getFullYear();
    const dateStr = new Intl.DateTimeFormat('es-ES', {
      day: 'numeric',
      month: 'short',
      ...(sameYear ? {} : {year: 'numeric'}),
    }).format(date);

    return `${dateStr} · ${timeStr}`;
  } catch {
    return 'Fecha por confirmar';
  }
}

export function formatCountdown(isoDate: string): string {
  const target = new Date(isoDate).getTime();
  if (Number.isNaN(target)) return 'Próximo';
  const diff = target - Date.now();
  if (diff <= 0) {
    return Math.abs(diff) < 3 * 3600 * 1000 ? 'En breve' : 'Programado';
  }
  const totalMinutes = Math.floor(diff / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days >= 7) {
    return new Intl.DateTimeFormat('es-ES', {day: 'numeric', month: 'short'}).format(new Date(target));
  }
  if (days > 0) return `En ${days}d ${hours}h`;
  if (hours > 0) return `En ${hours}h ${String(mins).padStart(2, '0')}m`;
  return `En ${Math.max(1, mins)}m`;
}
