import {CACHE_TTL_MS} from '../constants';
import type {
  CachedPayload,
  FollowEntry,
  MatchDetail,
  ScheduleData,
  ThemeMode,
  UserPreferences,
} from '../types';

const KEYS = {
  PREFS: 'rito_prefs_v1',
  SCHEDULE_CACHE: 'rito_schedule_cache_v1',
  MATCH_CACHE_PREFIX: 'rito_match_cache_v1_',
  FOLLOWS: 'rito_follows_v1',
  RECENT_MATCHES: 'rito_recent_matches_v1',
} as const;

function safeReadJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function getPreferences(): UserPreferences {
  const stored = safeReadJson<Partial<UserPreferences>>(KEYS.PREFS);
  return {
    favoriteGame: stored?.favoriteGame,
    favoriteLeague: stored?.favoriteLeague,
    hasCompletedOnboarding: Boolean(stored?.hasCompletedOnboarding),
    theme: stored?.theme === 'light' ? 'light' : 'dark',
  };
}

export function savePreferences(partial: Partial<UserPreferences>): UserPreferences {
  const current = getPreferences();
  const next: UserPreferences = {...current, ...partial};
  safeWriteJson(KEYS.PREFS, next);
  return next;
}

export function setThemePreference(theme: ThemeMode): void {
  savePreferences({theme});
  if (theme === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'dark' ? '#0f0f0f' : '#f5f5f5');
  }
}

export function getCachedSchedule(): {data: ScheduleData; isFresh: boolean; timestamp: number} | null {
  const cached = safeReadJson<CachedPayload<ScheduleData>>(KEYS.SCHEDULE_CACHE);
  if (!cached || !cached.data || !Array.isArray(cached.data.series)) return null;
  const age = Date.now() - cached.timestamp;
  return {
    data: cached.data,
    isFresh: age <= CACHE_TTL_MS,
    timestamp: cached.timestamp,
  };
}

export function setCachedSchedule(data: ScheduleData): void {
  safeWriteJson(KEYS.SCHEDULE_CACHE, {
    timestamp: Date.now(),
    data,
  } satisfies CachedPayload<ScheduleData>);
}

export function getCachedMatchDetail(seriesId: string): {data: MatchDetail; isFresh: boolean} | null {
  const cached = safeReadJson<CachedPayload<MatchDetail>>(`${KEYS.MATCH_CACHE_PREFIX}${seriesId}`);
  if (!cached || !cached.data) return null;
  const age = Date.now() - cached.timestamp;
  return {
    data: cached.data,
    isFresh: age <= CACHE_TTL_MS,
  };
}

export function setCachedMatchDetail(seriesId: string, data: MatchDetail): void {
  safeWriteJson(`${KEYS.MATCH_CACHE_PREFIX}${seriesId}`, {
    timestamp: Date.now(),
    data,
  } satisfies CachedPayload<MatchDetail>);
}

export function getFollows(): FollowEntry[] {
  const list = safeReadJson<FollowEntry[]>(KEYS.FOLLOWS);
  return Array.isArray(list) ? list : [];
}

export function saveFollow(entry: FollowEntry): FollowEntry[] {
  const list = getFollows();
  const idx = list.findIndex((item) => item.id === entry.id && item.kind === entry.kind);
  if (idx >= 0) {
    list[idx] = {...entry, updatedAt: new Date().toISOString()};
  } else {
    list.unshift({...entry, updatedAt: new Date().toISOString()});
  }
  safeWriteJson(KEYS.FOLLOWS, list);
  return list;
}

export function toggleFollowTag(
  entry: Omit<FollowEntry, 'tags' | 'updatedAt'>,
  tag: string
): FollowEntry[] {
  const list = getFollows();
  const existing = list.find((item) => item.id === entry.id && item.kind === entry.kind);
  if (!existing) {
    return saveFollow({
      ...entry,
      tags: [tag],
      updatedAt: new Date().toISOString(),
    });
  }
  const hasTag = existing.tags.includes(tag);
  const nextTags = hasTag ? existing.tags.filter((t) => t !== tag) : [...existing.tags, tag];
  if (nextTags.length === 0) {
    return removeFollow(entry.id, entry.kind);
  }
  return saveFollow({
    ...existing,
    tags: nextTags,
    updatedAt: new Date().toISOString(),
  });
}

export function addCustomFollowTag(
  entry: Omit<FollowEntry, 'tags' | 'updatedAt'>,
  customTag: string
): FollowEntry[] {
  const trimmed = customTag.trim();
  if (!trimmed) return getFollows();
  const list = getFollows();
  const existing = list.find((item) => item.id === entry.id && item.kind === entry.kind);
  const tags = existing ? Array.from(new Set([...existing.tags, trimmed])) : [trimmed];
  return saveFollow({
    ...entry,
    tags,
    updatedAt: new Date().toISOString(),
  });
}

export function removeFollow(id: string, kind: 'team' | 'series'): FollowEntry[] {
  const next = getFollows().filter((item) => !(item.id === id && item.kind === kind));
  safeWriteJson(KEYS.FOLLOWS, next);
  return next;
}

export function getRecentMatchIds(): string[] {
  const ids = safeReadJson<string[]>(KEYS.RECENT_MATCHES);
  return Array.isArray(ids) ? ids : [];
}

export function pushRecentMatchId(seriesId: string): string[] {
  const current = getRecentMatchIds().filter((id) => id !== seriesId);
  const next = [seriesId, ...current].slice(0, 10);
  safeWriteJson(KEYS.RECENT_MATCHES, next);
  return next;
}
