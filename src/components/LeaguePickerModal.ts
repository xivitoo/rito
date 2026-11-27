import {LOGO_PATH, QUICK_PICK_FILTERS} from '../constants';
import type {GameFilter, LeagueInfo, SeriesSummary, TournamentBracket} from '../types';

export interface LeaguePickerOptions {
  root: HTMLElement;
  leagues: LeagueInfo[];
  tournaments: TournamentBracket[];
  series: SeriesSummary[];
  isInitialOnboarding: boolean;
  currentGame: GameFilter;
  currentLeague: string;
  currentTournamentId: string | null;
  onSelect: (game: GameFilter, leagueId: string, tournamentId: string | null) => void;
  onClose?: () => void;
}

interface PickerItem {
  id: string;
  label: string;
  subtitle: string;
  badge: string;
  game: GameFilter;
  leagueId: string;
  tournamentId: string | null;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderLeaguePickerModal(opts: LeaguePickerOptions): () => void {
  const overlay = document.createElement('div');
  overlay.className =
    'fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-[#1e2432]/92 backdrop-blur-md';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute(
    'aria-label',
    opts.isInitialOnboarding ? 'Elige tu juego' : 'Selector de torneos'
  );

  const gameTitleLabel = opts.currentGame === 'lol' ? 'League of Legends' : 'VALORANT';

  const panel = document.createElement('div');
  panel.className =
    'w-full max-w-xl rounded-2xl border border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#242c3c] text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]';

  panel.innerHTML = `
    <div class="flex items-center justify-between px-5 py-4 border-b border-slate-200/80 dark:border-[#343e52]">
      <div class="flex items-center">
        <img src="${LOGO_PATH}" alt="rito" class="h-10 w-10 rounded-xl object-cover border border-slate-200/80 dark:border-[#343e52]" />
      </div>
      ${
        opts.isInitialOnboarding
          ? ''
          : `<button type="button" data-action="close" aria-label="Cerrar selector" class="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-[#343e52] bg-slate-50 dark:bg-[#2a3346] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#323d54] active:scale-[0.98] transition focus-visible:outline-2 focus-visible:outline-sky-500">
              <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
            </button>`
      }
    </div>
    <div class="p-5 flex flex-col gap-4 overflow-y-auto native-scroll">
      <div>
        <label for="league-picker-search" class="sr-only">${
          opts.isInitialOnboarding
            ? 'Buscar juego o torneo'
            : `Buscar torneo de ${gameTitleLabel}`
        }</label>
        <div class="relative">
          <svg class="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-400 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path stroke-linecap="round" d="m21 21-4.3-4.3"/></svg>
          <input
            id="league-picker-search"
            type="search"
            autocomplete="off"
            placeholder="${
              opts.isInitialOnboarding
                ? 'Buscar LoL, VALORANT, Worlds, Champions...'
                : `Buscar torneo de ${gameTitleLabel}...`
            }"
            class="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 dark:border-[#343e52] bg-slate-50 dark:bg-[#1e2432] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none focus:border-sky-600 dark:focus:border-[#93c5fd] transition"
          />
        </div>
      </div>

      <div class="space-y-2">
        <p class="text-xs font-medium text-slate-500 dark:text-slate-400">${
          opts.isInitialOnboarding
            ? '🎮 Elige un juego o torneo para empezar'
            : `🏆 Torneos de ${opts.currentGame === 'lol' ? '⚔️ ' : '🎯 '}${gameTitleLabel}`
        }</p>
        <div id="picker-grid" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5"></div>
      </div>
    </div>
  `;

  overlay.appendChild(panel);
  opts.root.appendChild(overlay);

  const searchInput = panel.querySelector<HTMLInputElement>('#league-picker-search')!;
  const grid = panel.querySelector<HTMLDivElement>('#picker-grid')!;
  const closeBtn = panel.querySelector<HTMLButtonElement>('[data-action="close"]');

  const countByTournament = new Map<string, number>();
  for (const s of opts.series) {
    countByTournament.set(s.tournamentId, (countByTournament.get(s.tournamentId) || 0) + 1);
  }

  let allItems: PickerItem[] = [];

  if (opts.isInitialOnboarding) {
    // Onboarding: let user pick between LoL and VALORANT (never "Todos") + real tournaments
    const gameCards: PickerItem[] = [
      {
        id: 'game-lol',
        label: '⚔️ League of Legends',
        subtitle: `🎮 ${opts.series.filter((s) => s.game === 'lol').length} series disponibles`,
        badge: '⚔️ LoL',
        game: 'lol',
        leagueId: 'all',
        tournamentId: null,
      },
      {
        id: 'game-val',
        label: '🎯 VALORANT',
        subtitle: `🎮 ${opts.series.filter((s) => s.game === 'valorant').length} series disponibles`,
        badge: '🎯 VAL',
        game: 'valorant',
        leagueId: 'all',
        tournamentId: null,
      },
    ];

    const realTournaments: PickerItem[] = opts.tournaments.map((t) => {
      const n = countByTournament.get(t.tournamentId) || 0;
      const lgName = opts.leagues.find((l) => l.id === t.leagueId)?.name || t.leagueId.toUpperCase();
      return {
        id: `t-${t.tournamentId}`,
        label: `🏆 ${t.tournamentName}`,
        subtitle: `📍 ${lgName} · 🎮 ${n} ${n === 1 ? 'serie' : 'series'}`,
        badge: t.game === 'lol' ? '⚔️ LoL' : '🎯 VAL',
        game: t.game,
        leagueId: 'all',
        tournamentId: t.tournamentId,
      };
    });

    const fallbackQuick =
      realTournaments.length === 0
        ? QUICK_PICK_FILTERS.filter((q) => q.leagueId !== 'all').map((q) => ({
            id: q.id,
            label: `🏆 ${q.label}`,
            subtitle: q.subtitle,
            badge: q.game === 'lol' ? '⚔️ LoL' : '🎯 VAL',
            game: q.game,
            leagueId: q.leagueId,
            tournamentId: null,
          }))
        : [];

    allItems = [...gameCards, ...realTournaments, ...fallbackQuick];
  } else {
    // Scoped strictly to opts.currentGame ('lol' or 'valorant')
    const activeGame = opts.currentGame;
    const gameSeriesCount = opts.series.filter((s) => s.game === activeGame).length;
    const badgeText = activeGame === 'lol' ? '⚔️ LoL' : '🎯 VAL';

    const allInGame: PickerItem = {
      id: `all-${activeGame}`,
      label: `🌐 Todos los torneos (${activeGame === 'lol' ? 'LoL' : 'VALORANT'})`,
      subtitle: `📅 ${gameSeriesCount} ${gameSeriesCount === 1 ? 'partido' : 'partidos'} en calendario`,
      badge: badgeText,
      game: activeGame,
      leagueId: 'all',
      tournamentId: null,
    };

    const gameTournaments: PickerItem[] = opts.tournaments
      .filter((t) => t.game === activeGame)
      .map((t) => {
        const n = countByTournament.get(t.tournamentId) || 0;
        const lgName = opts.leagues.find((l) => l.id === t.leagueId)?.name || t.leagueId.toUpperCase();
        return {
          id: `t-${t.tournamentId}`,
          label: `🏆 ${t.tournamentName}`,
          subtitle: `📍 ${lgName} · 🎮 ${n} ${n === 1 ? 'serie' : 'series'}`,
          badge: badgeText,
          game: activeGame,
          leagueId: 'all',
          tournamentId: t.tournamentId,
        };
      });

    const gameLeagues: PickerItem[] = opts.leagues
      .filter((l) => l.game === activeGame)
      .map((l) => {
        const n = opts.series.filter((s) => s.game === activeGame && s.leagueId === l.id).length;
        return {
          id: `lg-${l.id}`,
          label: `🏅 ${l.name}`,
          subtitle: `📍 ${l.region} · 🎮 ${n} ${n === 1 ? 'serie' : 'series'}`,
          badge: badgeText,
          game: activeGame,
          leagueId: l.id,
          tournamentId: null,
        };
      });

    // Put "Todos los torneos (LoL/VALORANT)", then real tournaments, then leagues (if >1 tournament shares a league)
    allItems = [
      allInGame,
      ...gameTournaments,
      ...gameLeagues.filter((lg) => {
        // Only add league filter entry if it groups multiple tournaments or isn't identical to a single tournament
        const matchingTournaments = opts.tournaments.filter(
          (t) => t.game === activeGame && `lg-${t.leagueId}` === lg.id
        );
        return matchingTournaments.length > 1 || gameTournaments.length === 0;
      }),
    ];
  }

  const renderItems = (query: string) => {
    const q = query.trim().toLowerCase();
    const filtered = allItems.filter(
      (item) =>
        !q ||
        item.label.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q)
    );

    if (filtered.length === 0) {
      grid.innerHTML = `<div class="col-span-full py-6 text-center text-sm text-slate-500 dark:text-slate-400">No se encontraron torneos para "${escapeHtml(
        query
      )}".</div>`;
      return;
    }

    grid.innerHTML = '';
    for (const item of filtered) {
      const isActive =
        !opts.isInitialOnboarding &&
        opts.currentGame === item.game &&
        (item.tournamentId
          ? opts.currentTournamentId === item.tournamentId
          : !opts.currentTournamentId && opts.currentLeague === item.leagueId);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `w-full text-left px-3.5 py-3 rounded-xl border transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-sky-500 ${
        isActive
          ? 'border-sky-600/60 dark:border-[#93c5fd]/60 bg-sky-50/70 dark:bg-[#2a3346] text-slate-900 dark:text-slate-100'
          : 'border-slate-200/80 dark:border-[#343e52] bg-slate-50/60 dark:bg-[#1e2432]/70 text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#2a3346]'
      }`;

      const accentColor =
        item.game === 'lol'
          ? 'text-amber-700 dark:text-[#fde68a]'
          : 'text-rose-700 dark:text-[#fda4af]';

      btn.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <span class="text-sm font-semibold truncate">${escapeHtml(item.label)}</span>
          <span class="text-xs font-medium ${accentColor} shrink-0">${escapeHtml(item.badge)}</span>
        </div>
        <div class="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">${escapeHtml(
          item.subtitle
        )}</div>
      `;

      btn.addEventListener('click', () => {
        opts.onSelect(item.game, item.leagueId, item.tournamentId);
      });
      grid.appendChild(btn);
    }
  };

  renderItems('');
  searchInput.addEventListener('input', () => renderItems(searchInput.value));

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !opts.isInitialOnboarding && opts.onClose) {
      cleanup();
      opts.onClose();
    }
  };
  window.addEventListener('keydown', onKeyDown);

  if (window.innerWidth >= 1024) {
    requestAnimationFrame(() => searchInput.focus());
  }

  const cleanup = () => {
    window.removeEventListener('keydown', onKeyDown);
    overlay.remove();
  };

  if (closeBtn && opts.onClose) {
    closeBtn.addEventListener('click', () => {
      cleanup();
      opts.onClose?.();
    });
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        cleanup();
        opts.onClose?.();
      }
    });
  }

  return cleanup;
}
