export type GameFilter = 'lol' | 'valorant';
export type GameTitle = 'lol' | 'valorant';
export type MatchStatus = 'live' | 'upcoming' | 'finished';
export type StageViewMode = 'bracket' | 'map' | 'analytics';
export type SidebarTab = 'schedule' | 'results' | 'following';
export type SheetSnap = 'min' | 'mid' | 'full';
export type ThemeMode = 'dark' | 'light';

export interface VenueInfo {
  id: string;
  city: string;
  country: string;
  arena: string;
  lat: number;
  lng: number;
  timezone: string;
  leagues: string[];
  description: string;
}

export interface LeagueInfo {
  id: string;
  name: string;
  game: GameTitle;
  region: string;
  venueId: string;
}

export interface TeamRef {
  id: string;
  name: string;
  shortName: string;
  region: string;
  seed?: number;
}

export interface MvpHighlight {
  playerName: string;
  teamShort: string;
  championOrAgent: string;
  kda: string;
  metricLabel: string;
  metricValue: string;
}

export interface SeriesSummary {
  id: string;
  game: GameTitle;
  leagueId: string;
  leagueName: string;
  tournamentId: string;
  tournamentName: string;
  stage: string;
  roundLabel: string;
  bracketGroup: 'upper' | 'lower' | 'final';
  bracketRoundOrder: number;
  bracketSlot: number;
  nextSeriesId?: string;
  format: 'Bo1' | 'Bo2' | 'Bo3' | 'Bo5';
  status: MatchStatus;
  startTime: string;
  venueId: string;
  city: string;
  teamA: TeamRef;
  teamB: TeamRef;
  scoreA: number;
  scoreB: number;
  winnerId?: string;
  mvp?: MvpHighlight;
  featuredRank?: number;
}

export interface BracketRoundDef {
  id: string;
  label: string;
  group: 'upper' | 'lower' | 'final';
  order: number;
  seriesIds: string[];
}

export interface TournamentBracket {
  tournamentId: string;
  tournamentName: string;
  leagueId: string;
  game: GameTitle;
  venueId: string;
  season: string;
  rounds: BracketRoundDef[];
}

export interface ScheduleData {
  updatedAt: string;
  sourceMode: 'live-feed' | 'no-data';
  venues: VenueInfo[];
  leagues: LeagueInfo[];
  tournaments: TournamentBracket[];
  series: SeriesSummary[];
}

export interface PlayerMatchStats {
  id: string;
  name: string;
  teamSide: 'A' | 'B';
  role?: string | null;
  championOrAgent?: string | null;
  kills: number;
  deaths: number;
  assists: number;
  primaryStat: number | null; // Total Gold (LoL) or ACS (VALORANT)
  damage: number | null; // Total damage or ADR
  secondaryStat: number | null; // CS (LoL) or Econ Rating (VALORANT)
}

export type MatchEventType =
  | 'first_blood'
  | 'dragon'
  | 'baron'
  | 'tower'
  | 'round_win'
  | 'spike_plant'
  | 'spike_defuse'
  | 'eco_round'
  | 'ace';

export interface MatchEvent {
  id: string;
  timeLabel: string;
  step: number;
  teamSide: 'A' | 'B';
  type: MatchEventType;
  title: string;
  detail: string;
}

export interface EconomyPoint {
  step: number;
  label: string;
  diff: number; // Positive favors Team A, negative favors Team B
}

export interface ObjectiveCount {
  teamSide: 'A' | 'B';
  label: string;
  count: number;
}

export interface MapBreakdown {
  mapNumber: number;
  mapName: string;
  durationLabel?: string | null;
  status: MatchStatus;
  winnerSide?: 'A' | 'B';
  scoreA: number;
  scoreB: number;
  playersA: PlayerMatchStats[];
  playersB: PlayerMatchStats[];
  economyCurve: EconomyPoint[];
  events: MatchEvent[];
  objectivesSummary?: ObjectiveCount[];
}

export interface MatchDetail {
  seriesId: string;
  updatedAt: string;
  maps: MapBreakdown[];
}

export interface FollowEntry {
  id: string;
  kind: 'team' | 'series';
  label: string;
  sublabel: string;
  game: GameTitle;
  tags: string[];
  updatedAt: string;
}

export interface UserPreferences {
  favoriteGame?: GameFilter;
  favoriteLeague?: string;
  favoriteTournament?: string | null;
  hasCompletedOnboarding: boolean;
  theme: ThemeMode;
}

export interface CachedPayload<T> {
  timestamp: number;
  data: T;
}
