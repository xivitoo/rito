import type {GameFilter, GameTitle} from './types';

export const BASE_URL = import.meta.env.BASE_URL || '/';
export const LOGO_PATH = `${BASE_URL}assets/aistudio/Gemini_Generated_Image_p45fqfp45fqfp45f_54ff0a91.jpg`;
export const CACHE_TTL_MS = 60 * 1000; // 1 minuto (límite de frecuencia mínima)
export const SUITE_URL = 'https://xivitoo.github.io/';

export function renderBackToSuiteLink(compact = false): string {
  const sizeClass = compact
    ? 'min-h-[36px] px-2.5 text-[11px] gap-1.5'
    : 'min-h-[44px] px-3.5 text-xs gap-2';
  return `<a href="${SUITE_URL}" aria-label="Volver a la Suite" class="${sizeClass} rounded-xl border border-neutral-200 bg-neutral-50 text-neutral-800 hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100 dark:hover:bg-neutral-700 font-semibold inline-flex items-center whitespace-nowrap shrink-0 active:scale-[0.98] transition duration-150"><svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg><span>Volver a la Suite</span></a>`;
}

export const QUICK_PICK_FILTERS: Array<{
  id: string;
  label: string;
  subtitle: string;
  game: GameFilter;
  leagueId: string;
}> = [
  {id: 'lol', label: 'League of Legends', subtitle: 'Todos los torneos de LoL', game: 'lol', leagueId: 'all'},
  {id: 'valorant', label: 'VALORANT', subtitle: 'Todos los torneos de VALORANT', game: 'valorant', leagueId: 'all'},
  {id: 'worlds', label: 'Worlds', subtitle: 'Campeonato Mundial LoL', game: 'lol', leagueId: 'worlds'},
  {id: 'lec', label: 'LEC', subtitle: 'EMEA · Berlín', game: 'lol', leagueId: 'lec'},
  {id: 'lck', label: 'LCK', subtitle: 'Corea · Seúl', game: 'lol', leagueId: 'lck'},
  {id: 'vct-emea', label: 'VCT EMEA', subtitle: 'Europa · Berlín', game: 'valorant', leagueId: 'vct-emea'},
  {id: 'vct-americas', label: 'VCT Americas', subtitle: 'América · Los Ángeles', game: 'valorant', leagueId: 'vct-americas'},
  {id: 'champions', label: 'Champions', subtitle: 'Mundial VALORANT', game: 'valorant', leagueId: 'champions'},
];

export const QUICK_FOLLOW_TAGS = ['Favorito', 'Directo', 'Playoffs'] as const;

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
    bgLight: '#f5f5f5',
    textLight: '#0a0a0a',
    borderLight: '#e5e5e5',
    bgDark: '#1c1c1c',
    textDark: '#fafafa',
    borderDark: '#262626',
    canvasBg: '#262626',
    canvasText: '#fafafa',
  },
  {
    bgLight: '#fafafa',
    textLight: '#171717',
    borderLight: '#d4d4d4',
    bgDark: '#171717',
    textDark: '#e5e5e5',
    borderDark: '#404040',
    canvasBg: '#1c1c1c',
    canvasText: '#e5e5e5',
  },
  {
    bgLight: '#e5e5e5',
    textLight: '#0a0a0a',
    borderLight: '#d4d4d4',
    bgDark: '#262626',
    textDark: '#ffffff',
    borderDark: '#404040',
    canvasBg: '#262626',
    canvasText: '#ffffff',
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

export function getGameBadgeColors(_game: GameTitle, isDark: boolean): {text: string; accent: string} {
  return isDark
    ? {text: '#fafafa', accent: '#ffffff'}
    : {text: '#0a0a0a', accent: '#171717'};
}

export function getCartoTileUrl(sub: string, z: number, x: number, y: number, isDark: boolean): string {
  const style = isDark ? 'dark_all' : 'light_all';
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
