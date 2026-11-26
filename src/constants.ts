import type {GameFilter, GameTitle} from './types';

export const BASE_URL = import.meta.env.BASE_URL || '/';
export const LOGO_PATH = `${BASE_URL}assets/aistudio/rito_8868dc38.jpg`;
export const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutos

export const QUICK_PICK_FILTERS: Array<{
  id: string;
  label: string;
  subtitle: string;
  game: GameFilter;
  leagueId: string;
}> = [
  {id: 'all', label: 'Todos', subtitle: 'LoL y VALORANT global', game: 'all', leagueId: 'all'},
  {id: 'lol', label: 'League of Legends', subtitle: 'Worlds, LEC, LCK, LCS', game: 'lol', leagueId: 'all'},
  {id: 'valorant', label: 'VALORANT', subtitle: 'Champions, Masters, VCT', game: 'valorant', leagueId: 'all'},
  {id: 'worlds', label: 'Worlds', subtitle: 'Campeonato Mundial LoL', game: 'lol', leagueId: 'worlds'},
  {id: 'lec', label: 'LEC', subtitle: 'EMEA · Berlín', game: 'lol', leagueId: 'lec'},
  {id: 'lck', label: 'LCK', subtitle: 'Corea · Seúl', game: 'lol', leagueId: 'lck'},
  {id: 'vct-emea', label: 'VCT EMEA', subtitle: 'Europa · Berlín', game: 'valorant', leagueId: 'vct-emea'},
  {id: 'vct-americas', label: 'VCT Americas', subtitle: 'América · Los Ángeles', game: 'valorant', leagueId: 'vct-americas'},
  {id: 'champions', label: 'Champions', subtitle: 'Mundial VALORANT', game: 'valorant', leagueId: 'champions'},
];

export const QUICK_FOLLOW_TAGS = ['⭐ Favorito', '🔔 Directo', '🏆 Playoffs'] as const;

export interface MonogramPalette {
  bgLight: string;
  textLight: string;
  borderLight: string;
  bgDark: string;
  textDark: string;
  borderDark: string;
  canvasBg: string;
  canvasText: string;
}

const MONOGRAM_PALETTES: MonogramPalette[] = [
  {
    bgLight: '#fef3c7',
    textLight: '#92400e',
    borderLight: '#fcd34d',
    bgDark: 'rgba(253, 230, 138, 0.16)',
    textDark: '#fde68a',
    borderDark: 'rgba(253, 230, 138, 0.35)',
    canvasBg: '#3a352a',
    canvasText: '#fde68a',
  },
  {
    bgLight: '#e0f2fe',
    textLight: '#075985',
    borderLight: '#7dd3fc',
    bgDark: 'rgba(147, 197, 253, 0.16)',
    textDark: '#93c5fd',
    borderDark: 'rgba(147, 197, 253, 0.35)',
    canvasBg: '#27364c',
    canvasText: '#93c5fd',
  },
  {
    bgLight: '#ffe4e6',
    textLight: '#9f1239',
    borderLight: '#fda4af',
    bgDark: 'rgba(253, 164, 175, 0.16)',
    textDark: '#fda4af',
    borderDark: 'rgba(253, 164, 175, 0.35)',
    canvasBg: '#3e2934',
    canvasText: '#fda4af',
  },
  {
    bgLight: '#d1fae5',
    textLight: '#065f46',
    borderLight: '#6ee7b7',
    bgDark: 'rgba(110, 231, 183, 0.16)',
    textDark: '#6ee7b7',
    borderDark: 'rgba(110, 231, 183, 0.35)',
    canvasBg: '#233b39',
    canvasText: '#6ee7b7',
  },
  {
    bgLight: '#e0e7ff',
    textLight: '#3730a3',
    borderLight: '#a5b4fc',
    bgDark: 'rgba(165, 180, 252, 0.16)',
    textDark: '#c7d2fe',
    borderDark: 'rgba(165, 180, 252, 0.35)',
    canvasBg: '#2b304b',
    canvasText: '#c7d2fe',
  },
  {
    bgLight: '#f3e8ff',
    textLight: '#6b21a8',
    borderLight: '#d8b4fe',
    bgDark: 'rgba(216, 180, 254, 0.16)',
    textDark: '#e9d5ff',
    borderDark: 'rgba(216, 180, 254, 0.35)',
    canvasBg: '#342c47',
    canvasText: '#e9d5ff',
  },
];

export function hashSlug(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function getMonogramPalette(slug: string): MonogramPalette {
  const index = hashSlug(slug.toLowerCase()) % MONOGRAM_PALETTES.length;
  return MONOGRAM_PALETTES[index];
}

export function getInitials(label: string): string {
  const cleaned = label.trim().toUpperCase();
  if (cleaned.length <= 3) return cleaned;
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}${parts[2]?.[0] || ''}`.slice(0, 3);
  }
  return cleaned.slice(0, 3);
}

export function getGameBadgeColors(game: GameTitle, isDark: boolean): {text: string; accent: string} {
  if (game === 'lol') {
    return isDark
      ? {text: '#fde68a', accent: '#93c5fd'}
      : {text: '#b45309', accent: '#0369a1'};
  }
  return isDark
    ? {text: '#fda4af', accent: '#6ee7b7'}
    : {text: '#be123c', accent: '#0e7490'};
}

export function getCartoTileUrl(sub: string, z: number, x: number, y: number, isDark: boolean): string {
  const style = isDark ? 'dark_all' : 'rastertiles/voyager';
  const apiKey = (import.meta.env.VITE_CARTODB_API_KEY || '').trim();
  const keyParam = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';
  return `https://${sub}.basemaps.cartocdn.com/${style}/${z}/${x}/${y}.png${keyParam}`;
}

export function getUserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function formatShortTimezone(tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat('es-ES', {
      timeZone: tz,
      timeZoneName: 'short',
    }).formatToParts(new Date());
    const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value || '';
    const city = tz.split('/').pop()?.replace(/_/g, ' ') || tz;
    return tzPart ? `${city} · ${tzPart}` : city;
  } catch {
    return tz;
  }
}
