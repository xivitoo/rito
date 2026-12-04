import {LOGO_PATH, QUICK_PICK_FILTERS, renderBackToSuiteLink} from '../constants';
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
    'fixed inset-0 z-50 flex flex-col bg-neutral-50/98 dark:bg-[#0f0f0f]/98 backdrop-blur-md text-neutral-950 dark:text-neutral-100';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute(
    'aria-label',
    opts.isInitialOnboarding
      ? 'Elige tu juego — Rito by XivIoT'
      : 'Selector de torneos — Rito by XivIoT'
  );

  const gameTitleLabel = opts.currentGame === 'lol' ? 'League of Legends' : 'VALORANT';

  const panel = document.createElement('div');
  panel.className =
    'w-full max-w-4xl mx-auto h-full flex flex-col overflow-hidden';

  panel.innerHTML = `
    <header class="flex items-center justify-between gap-3 px-4 sm:px-6 pt-safe pb-3 border-b border-neutral-200 dark:border-neutral-800 shrink-0">
      <div class="min-w-0 flex items-center gap-2.5">
        <img src="${LOGO_PATH}" alt="Rito by XivIoT" class="h-11 w-11 shrink-0 rounded-xl object-cover border border-neutral-200 dark:border-neutral-800 mono-filter" />
        <span class="min-w-0 truncate text-sm font-semibold text-neutral-950 dark:text-neutral-100">Rito by XivIoT</span>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        ${renderBackToSuiteLink(false)}
        ${
          opts.isInitialOnboarding
            ? ''
            : `<button type="button" data-action="close" aria-label="Cerrar selector" class="h-11 w-11 inline-flex items-center justify-center rounded-xl bg-white/92 dark:bg-[#171717]/92 backdrop-blur-md shadow-md ring-1 ring-black/10 dark:ring-white/15 text-neutral-950 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-[#1c1c1c] active:scale-[0.98] transition duration-150 shrink-0">
                <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
              </button>`
        }
      </div>
    </header>
    <div class="flex-1 min-h-0 p-4 sm:p-6 flex flex-col gap-4 overflow-y-auto native-scroll">
      <div>
        <label for="league-picker-search" class="sr-only">${
          opts.isInitialOnboarding
            ? 'Buscar juego o torneo'
            : `Buscar torneo de ${gameTitleLabel}`
        }</label>
        <div class="relative">
          <svg class="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-500 dark:text-neutral-400 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          <input
            id="league-picker-search"
            type="search"
            autocomplete="off"
            placeholder="${
              opts.isInitialOnboarding
                ? 'Buscar LoL, VALORANT, Worlds, Champions...'
                : `Buscar torneo de ${gameTitleLabel}...`
            }"
            class="w-full min-h-[46px] pl-10 pr-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white/95 dark:bg-[#171717]/95 text-sm text-neutral-950 dark:text-neutral-100 placeholder:text-neutral-500 dark:placeholder:text-neutral-400 focus:outline-none focus:border-neutral-900 dark:focus:border-white transition duration-150"
          />
        </div>
      </div>

      <div class="space-y-2.5">
        <p class="text-xs font-medium text-neutral-500 dark:text-neutral-400">${
          opts.isInitialOnboarding
            ? 'Elige un juego o torneo para empezar'
            : `Torneos de ${gameTitleLabel}`
        }</p>
        <div id="picker-grid" class="grid grid-cols-1 sm:grid-cols-2 gap-2"></div>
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
    const gameCards: PickerItem[] = [
      {
        id: 'game-lol',
        label: 'League of Legends',
        subtitle: `${opts.series.filter((s) => s.game === 'lol').length} series disponibles`,
        badge: 'LoL',
        game: 'lol',
        leagueId: 'all',
        tournamentId: null,
      },
      {
        id: 'game-val',
        label: 'VALORANT',
        subtitle: `${opts.series.filter((s) => s.game === 'valorant').length} series disponibles`,
        badge: 'VAL',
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
        label: t.tournamentName,
        subtitle: `${lgName} · ${n} ${n === 1 ? 'serie' : 'series'}`,
        badge: t.game === 'lol' ? 'LoL' : 'VAL',
        game: t.game,
        leagueId: 'all',
        tournamentId: t.tournamentId,
      };
    });

    const fallbackQuick =
      realTournaments.length === 0
        ? QUICK_PICK_FILTERS.filter((q) => q.leagueId !== 'all').map((q) => ({
            id: q.id,
            label: q.label,
            subtitle: q.subtitle,
            badge: q.game === 'lol' ? 'LoL' : 'VAL',
            game: q.game,
            leagueId: q.leagueId,
            tournamentId: null,
          }))
        : [];

    allItems = [...gameCards, ...realTournaments, ...fallbackQuick];
  } else {
    const activeGame = opts.currentGame;
    const gameSeriesCount = opts.series.filter((s) => s.game === activeGame).length;
    const badgeText = activeGame === 'lol' ? 'LoL' : 'VAL';

    const allInGame: PickerItem = {
      id: `all-${activeGame}`,
      label: `Todos los torneos (${activeGame === 'lol' ? 'LoL' : 'VALORANT'})`,
      subtitle: `${gameSeriesCount} ${gameSeriesCount === 1 ? 'partido' : 'partidos'} en calendario`,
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
          label: t.tournamentName,
          subtitle: `${lgName} · ${n} ${n === 1 ? 'serie' : 'series'}`,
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
          label: l.name,
          subtitle: `${l.region} · ${n} ${n === 1 ? 'serie' : 'series'}`,
          badge: badgeText,
          game: activeGame,
          leagueId: l.id,
          tournamentId: null,
        };
      });

    allItems = [
      allInGame,
      ...gameTournaments,
      ...gameLeagues.filter((lg) => {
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
      grid.innerHTML = `<div class="col-span-full py-8 text-center text-sm text-neutral-500 dark:text-neutral-400">No se encontraron torneos para "${escapeHtml(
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
      btn.className = `w-full min-h-[62px] text-left px-4 py-3 rounded-xl border transition duration-150 active:scale-[0.98] ${
        isActive
          ? 'border-neutral-900 dark:border-white bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200'
          : 'border-neutral-200 dark:border-neutral-800 bg-white/95 dark:bg-[#171717]/95 text-neutral-950 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-[#1c1c1c]'
      }`;

      btn.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <span class="text-sm font-semibold truncate">${escapeHtml(item.label)}</span>
          <span class="font-mono-tabular text-xs font-semibold shrink-0 ${
            isActive ? 'opacity-90' : 'text-neutral-500 dark:text-neutral-400'
          }">${escapeHtml(item.badge)}</span>
        </div>
        <div class="mt-0.5 text-xs truncate ${
          isActive ? 'opacity-80' : 'text-neutral-500 dark:text-neutral-400'
        }">${escapeHtml(item.subtitle)}</div>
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
