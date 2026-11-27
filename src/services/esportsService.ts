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

function createEmptySchedule(): ScheduleData {
  return {
    updatedAt: new Date().toISOString(),
    sourceMode: 'no-data',
    venues: [],
    leagues: [],
    tournaments: [],
    series: [],
  };
}

const EXCLUDED_TOURNAMENT_RE = /\b(test|testing|prueba|pruebas)\b/i;

function isTestOrTrial(text: string): boolean {
  return EXCLUDED_TOURNAMENT_RE.test(text);
}

function sanitizeSchedule(data: ScheduleData): ScheduleData {
  const series = (data.series || []).filter(
    (s) => !isTestOrTrial(`${s.tournamentName} ${s.leagueName} ${s.stage}`)
  );
  const activeLeagueIds = new Set(series.map((s) => s.leagueId));
  const activeTournamentIds = new Set(series.map((s) => s.tournamentId));
  const activeVenueIds = new Set(series.map((s) => s.venueId));

  const tournaments = (data.tournaments || []).filter(
    (t) => !isTestOrTrial(t.tournamentName) && activeTournamentIds.has(t.tournamentId)
  );
  const leagues = (data.leagues || []).filter(
    (l) => !isTestOrTrial(l.name) && activeLeagueIds.has(l.id)
  );
  const venues = (data.venues || []).filter((v) => activeVenueIds.has(v.id));

  return {
    ...data,
    venues,
    leagues,
    tournaments,
    series,
  };
}

const MIN_REFRESH_INTERVAL_MS = 60 * 1000;
let lastNetworkFetchMs = 0;

export async function loadSchedule(forceNetwork = false): Promise<ScheduleLoadResult> {
  const rawCached = getCachedSchedule();
  const cached = rawCached
    ? {...rawCached, data: sanitizeSchedule(rawCached.data)}
    : null;
  const now = Date.now();
  const hasUsableCache = Boolean(cached && cached.data.sourceMode === 'live-feed' && cached.data.series.length > 0);
  const withinCooldown = hasUsableCache && now - lastNetworkFetchMs < MIN_REFRESH_INTERVAL_MS;

  // Enforce strict >= 1 minute minimum interval: never fire redundant GRID refreshes faster than 60s
  if (withinCooldown && cached) {
    return {
      schedule: cached.data,
      status: 'updated',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 22000);

  try {
    const canAskServerRefresh =
      forceNetwork && (!hasUsableCache || now - lastNetworkFetchMs >= MIN_REFRESH_INTERVAL_MS);
    const url = canAskServerRefresh
      ? `${BASE_URL}data/schedule.json?refresh=1`
      : `${BASE_URL}data/schedule.json`;
    const res = await fetch(url, {
      cache: 'no-cache',
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const rawData = (await res.json()) as ScheduleData;
    if (!rawData || !Array.isArray(rawData.series)) {
      throw new Error('Formato inválido');
    }

    const data = sanitizeSchedule(rawData);
    lastNetworkFetchMs = Date.now();
    if (data.series.length > 0) {
      setCachedSchedule(data);
    }
    return {
      schedule: data,
      status: data.sourceMode === 'no-data' && data.series.length === 0 ? 'offline-backup' : 'updated',
    };
  } catch {
    clearTimeout(timeout);
    if (cached && cached.data.series.length > 0) {
      return {
        schedule: cached.data,
        status: cached.isFresh ? 'cached' : 'offline-backup',
        errorMessage: 'Sin conexión reciente. Mostrando copia local guardada.',
      };
    }
    return {
      schedule: createEmptySchedule(),
      status: 'error',
      errorMessage: 'No se pudieron cargar los datos en este momento.',
    };
  }
}

export function getOfflineFallbackSchedule(): ScheduleLoadResult {
  const cached = getCachedSchedule();
  if (cached) {
    return {
      schedule: sanitizeSchedule(cached.data),
      status: 'offline-backup',
    };
  }
  return {
    schedule: createEmptySchedule(),
    status: 'offline-backup',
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
    return {
      detail: {
        seriesId: series.id,
        updatedAt: new Date().toISOString(),
        maps: [],
      },
      fromBackup: false,
    };
  }
}

export function formatLocalMatchTime(isoDate: string): string {
  try {
    if (!isoDate) return 'Fecha por confirmar';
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
  if (Number.isNaN(target)) return 'Programado';
  const diff = target - Date.now();
  if (diff <= 0) {
    return Math.abs(diff) < 2 * 3600 * 1000 ? 'Por iniciar' : 'Programado';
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
