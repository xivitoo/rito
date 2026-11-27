import './index.css';
import {CanvasBracket} from './components/CanvasBracket';
import {CanvasMap} from './components/CanvasMap';
import {CanvasMatchCharts} from './components/CanvasMatchCharts';
import {renderLeaguePickerModal} from './components/LeaguePickerModal';
import {renderMatchPanelContent} from './components/MatchPanelContent';
import {PWAInstallManager, registerServiceWorker} from './components/PWAInstallManager';
import {
  formatShortTimezone,
  getGameBadgeColors,
  getInitials,
  getMonogramPalette,
  getUserTimezone,
  LOGO_PATH,
} from './constants';
import {
  type DataFreshnessStatus,
  formatCountdown,
  formatLocalMatchTime,
  getOfflineFallbackSchedule,
  loadMatchDetail,
  loadSchedule,
} from './services/esportsService';
import {
  getFollows,
  getPreferences,
  getRecentMatchIds,
  pushRecentMatchId,
  removeFollow,
  savePreferences,
  setThemePreference,
  toggleFollowTag,
} from './services/storage';
import type {
  FollowEntry,
  GameFilter,
  MatchDetail,
  ScheduleData,
  SeriesSummary,
  SheetSnap,
  SidebarTab,
  StageViewMode,
  ThemeMode,
  TournamentBracket,
  VenueInfo,
} from './types';

interface AppState {
  schedule: ScheduleData | null;
  freshness: DataFreshnessStatus;
  errorBanner: string | null;

  theme: ThemeMode;
  gameFilter: GameFilter;
  leagueFilter: string; // 'all' or leagueId within active game
  tournamentFilter: string | null; // null or specific tournamentId within active game
  venueFilter: string | null;
  statusFilter: 'all' | 'live' | 'upcoming' | 'finished';
  searchQuery: string;

  activeTab: SidebarTab;
  stageMode: StageViewMode;
  previousStageMode: 'bracket' | 'map';
  activeTournamentId: string | null;

  selectedSeries: SeriesSummary | null;
  selectedDetail: MatchDetail | null;
  detailLoading: boolean;
  detailFromBackup: boolean;
  selectedMapIndex: number;

  follows: FollowEntry[];
  recentIds: string[];
  sheetSnap: SheetSnap;
  pickerOpen: boolean;
}

const DEFAULT_TITLE = 'rito — Calendario, Playoffs y Sedes de LoL y VALORANT';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderTeamMonogram(id: string, shortName: string, isDark: boolean, sizeClass = 'h-9 w-9'): string {
  const pal = getMonogramPalette(id);
  const bg = isDark ? pal.bgDark : pal.bgLight;
  const text = isDark ? pal.textDark : pal.textLight;
  const border = isDark ? pal.borderDark : pal.borderLight;
  return `<span class="inline-flex ${sizeClass} shrink-0 items-center justify-center rounded-xl text-[11px] font-bold tracking-tight border" style="background:${bg};color:${text};border-color:${border};">${escapeHtml(
    getInitials(shortName)
  )}</span>`;
}

class RitoApp {
  private root: HTMLElement;
  private state: AppState;

  private bracketCanvas: CanvasBracket | null = null;
  private mapCanvas: CanvasMap | null = null;
  private chartsCanvas: CanvasMatchCharts | null = null;
  private pwaManager: PWAInstallManager | null = null;

  private listScrollDesktop: HTMLElement | null = null;
  private listScrollMobile: HTMLElement | null = null;
  private mobileSheetEl: HTMLElement | null = null;
  private sheetTranslateY = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    const prefs = getPreferences();
    setThemePreference(prefs.theme);
    const initialGame: GameFilter = prefs.favoriteGame === 'valorant' ? 'valorant' : 'lol';

    this.state = {
      schedule: null,
      freshness: 'updated',
      errorBanner: null,
      theme: prefs.theme,
      gameFilter: initialGame,
      leagueFilter: prefs.favoriteLeague || 'all',
      tournamentFilter: prefs.favoriteTournament || null,
      venueFilter: null,
      statusFilter: 'all',
      searchQuery: '',
      activeTab: 'schedule',
      stageMode: 'bracket',
      previousStageMode: 'bracket',
      activeTournamentId: prefs.favoriteTournament || null,
      selectedSeries: null,
      selectedDetail: null,
      detailLoading: false,
      detailFromBackup: false,
      selectedMapIndex: 0,
      follows: getFollows(),
      recentIds: getRecentMatchIds(),
      sheetSnap: 'full',
      pickerOpen: false,
    };

    void this.bootstrap(prefs.hasCompletedOnboarding);
  }

  private async bootstrap(hasCompletedOnboarding: boolean): Promise<void> {
    registerServiceWorker();

    const params = new URLSearchParams(window.location.search);
    const deepSeriesId = params.get('partido');

    // If returning user (or opening a shared deep link), show clean centered logo + spinner immediately (no picker flicker)
    if (hasCompletedOnboarding || deepSeriesId) {
      this.renderSplash();
    }

    const res = await loadSchedule(false);
    this.state.schedule = res.schedule;
    this.state.freshness = res.status;
    this.state.errorBanner = res.errorMessage || null;

    this.mountShell();

    if (deepSeriesId) {
      const target = res.schedule.series.find((s) => s.id === deepSeriesId);
      if (target) {
        savePreferences({hasCompletedOnboarding: true});
        void this.openSeries(target, true);
        return;
      }
    }

    if (!hasCompletedOnboarding) {
      this.openLeaguePicker(true);
    }

    this.startAutoRefreshLoop();
  }

  private startAutoRefreshLoop(): void {
    const runRefresh = async () => {
      if (document.visibilityState !== 'visible') return;
      if (this.state.pickerOpen) return;
      const updatedMs = Date.parse(this.state.schedule?.updatedAt || '') || 0;
      if (updatedMs > 0 && Date.now() - updatedMs < 60_000) return;

      const res = await loadSchedule(false);
      if (res.schedule.series.length === 0 && (this.state.schedule?.series.length || 0) > 0) {
        return;
      }
      const prevUpdated = this.state.schedule?.updatedAt;
      this.state.schedule = res.schedule;
      this.state.freshness = res.status;
      this.state.errorBanner = res.errorMessage || null;

      if (this.state.selectedSeries) {
        const updatedSeries = res.schedule.series.find((s) => s.id === this.state.selectedSeries!.id);
        if (updatedSeries) {
          this.state.selectedSeries = updatedSeries;
          if (updatedSeries.status === 'live') {
            const {detail, fromBackup} = await loadMatchDetail(updatedSeries);
            if (this.state.selectedSeries?.id === updatedSeries.id) {
              this.state.selectedDetail = detail;
              this.state.detailFromBackup = fromBackup;
              const currentMap = detail.maps[this.state.selectedMapIndex] || null;
              this.chartsCanvas?.setData(updatedSeries, currentMap);
            }
          }
        }
      }

      if (res.schedule.updatedAt !== prevUpdated) {
        this.renderTopControls();
        this.renderStatusBanners();
        this.renderLivePinnedBar();
        if (!this.state.searchQuery.trim()) {
          this.syncPanels();
        }
        this.syncCanvasData();
      }
    };

    window.setInterval(() => {
      void runRefresh();
    }, 60_000);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void runRefresh();
      }
    });
  }

  private renderSplash(): void {
    this.root.innerHTML = `
      <div class="fixed inset-0 flex flex-col items-center justify-center bg-slate-50 dark:bg-[#1e2432] gap-5">
        <img
          src="${LOGO_PATH}"
          alt="rito"
          class="h-20 w-20 rounded-2xl object-cover border border-slate-200/80 dark:border-[#343e52] shadow-lg"
        />
        <span class="h-6 w-6 rounded-full border-2 border-slate-300 dark:border-[#343e52] border-t-sky-700 dark:border-t-[#93c5fd] rito-spinner" aria-label="Cargando"></span>
      </div>
    `;
  }

  private mountShell(): void {
    const tzLabel = formatShortTimezone(getUserTimezone());

    this.root.innerHTML = `
      <div class="relative h-full w-full flex overflow-hidden bg-slate-50 dark:bg-[#1e2432] text-slate-900 dark:text-slate-100">
        <!-- DESKTOP FIXED LEFT SIDEBAR (lg:+) -->
        <aside class="hidden lg:flex lg:w-[400px] xl:w-[440px] 2xl:w-[460px] shrink-0 h-full flex-col border-r border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#242c3c] z-20">
          <!-- Solo-logo header -->
          <header class="px-4 py-3 border-b border-slate-200/80 dark:border-[#343e52] flex items-center justify-between">
            <button type="button" data-action="home-logo" class="rounded-xl focus-visible:outline-2 focus-visible:outline-sky-500 active:scale-[0.98] transition" aria-label="rito inicio">
              <img src="${LOGO_PATH}" alt="rito" class="h-10 w-10 rounded-xl object-cover border border-slate-200/80 dark:border-[#343e52]" />
            </button>
          </header>

          <!-- Offline / Retry Banner slot -->
          <div id="desktop-status-banner"></div>

          <!-- Scrollable List / Match Detail -->
          <div id="desktop-panel-scroll" class="flex-1 min-h-0 native-scroll"></div>

          <!-- Pinned Live Followed Series Bar -->
          <div id="desktop-live-pinned"></div>

          <!-- Bottom 3-Tab Switcher -->
          <nav id="desktop-bottom-tabs" class="border-t border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#242c3c] grid grid-cols-3 p-1.5 gap-1" aria-label="Navegación principal"></nav>
        </aside>

        <!-- MAIN INTERACTIVE CANVAS 2D STAGE (Full remaining space on desktop, full viewport on mobile) -->
        <main class="relative flex-1 h-full w-full overflow-hidden">
          <div id="canvas-stage" class="absolute inset-0"></div>

          <!-- FLOATING TOP BAR OVER MAIN STAGE (Zero narrow max-width limit on desktop) -->
          <div id="stage-top-bar" class="pointer-events-none absolute top-0 left-0 right-0 z-20 px-3 sm:px-5 pt-safe-overlay space-y-2">
            <div class="flex items-start justify-between gap-2 sm:gap-4">
              <!-- Left Controls: Game (LoL | VALORANT) -> View (Cuadro | Mapa) -> Tournament (for active game) -->
              <div class="pointer-events-auto flex flex-wrap items-center gap-2">
                <!-- 1-Tap Game Switcher (LoL vs VALORANT only, no Todos) -->
                <div id="game-switcher-top" class="inline-flex items-center p-1 rounded-xl border border-slate-200/80 dark:border-[#343e52] bg-white/90 dark:bg-[#242c3c]/92 backdrop-blur-md shadow-sm"></div>

                <!-- 1-Tap Stage View Switcher -->
                <div class="inline-flex items-center p-1 rounded-xl border border-slate-200/80 dark:border-[#343e52] bg-white/90 dark:bg-[#242c3c]/92 backdrop-blur-md shadow-sm">
                  <button
                    type="button"
                    data-stage-mode="bracket"
                    class="min-h-[32px] px-3 rounded-lg text-xs font-semibold transition active:scale-[0.98] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-sky-500"
                  >
                    🏆 Cuadro
                  </button>
                  <button
                    type="button"
                    data-stage-mode="map"
                    class="min-h-[32px] px-3 rounded-lg text-xs font-semibold transition active:scale-[0.98] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-sky-500"
                  >
                    🌍 Mapa
                  </button>
                </div>

                <!-- Game-Scoped Tournament Selector -->
                <button
                  type="button"
                  id="btn-league-picker"
                  class="min-h-[40px] max-w-[230px] sm:max-w-[280px] px-3.5 rounded-xl border border-slate-200/80 dark:border-[#343e52] bg-white/90 dark:bg-[#242c3c]/92 backdrop-blur-md text-xs font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#2a3346] active:scale-[0.98] transition shadow-sm inline-flex items-center gap-2 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-sky-500"
                >
                  <span id="league-picker-label" class="truncate">Torneos</span>
                  <svg class="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6"/></svg>
                </button>

                <!-- Return button when Analytics 2D is active -->
                <button
                  type="button"
                  id="btn-exit-analytics"
                  class="hidden min-h-[40px] px-3 rounded-xl border border-sky-600/40 dark:border-[#93c5fd]/40 bg-sky-50/95 dark:bg-[#2a3346]/95 backdrop-blur-md text-xs font-semibold text-sky-800 dark:text-[#93c5fd] hover:bg-sky-100 dark:hover:bg-[#323d54] active:scale-[0.98] transition shadow-sm whitespace-nowrap focus-visible:outline-2 focus-visible:outline-sky-500"
                >
                  ← Volver al Cuadro
                </button>
              </div>

              <!-- Right Controls -->
              <div class="pointer-events-auto flex items-center gap-1.5 sm:gap-2 shrink-0">
                <button
                  type="button"
                  id="btn-center-view"
                  title="Centrar vista"
                  class="min-h-[40px] px-3 rounded-xl border border-slate-200/80 dark:border-[#343e52] bg-white/90 dark:bg-[#242c3c]/92 backdrop-blur-md text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#2a3346] active:scale-[0.98] transition shadow-sm inline-flex items-center gap-1.5 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-sky-500"
                >
                  <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path stroke-linecap="round" d="M12 2v3m0 14v3M2 12h3m14 0h3"/></svg>
                  <span class="hidden sm:inline">Centrar</span>
                </button>

                <span
                  class="hidden md:inline-flex items-center min-h-[40px] px-3 rounded-xl border border-slate-200/80 dark:border-[#343e52] bg-white/90 dark:bg-[#242c3c]/92 backdrop-blur-md text-[11px] font-mono-tabular text-slate-600 dark:text-slate-300 shadow-sm whitespace-nowrap"
                  title="Zona horaria detectada automáticamente"
                >
                  ${escapeHtml(tzLabel)}
                </span>

                <button
                  type="button"
                  id="btn-theme-toggle"
                  aria-label="Cambiar tema claro u oscuro"
                  class="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200/80 dark:border-[#343e52] bg-white/90 dark:bg-[#242c3c]/92 backdrop-blur-md text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#2a3346] active:scale-[0.98] transition shadow-sm focus-visible:outline-2 focus-visible:outline-sky-500"
                ></button>

                <button
                  type="button"
                  id="btn-pwa-install"
                  class="min-h-[40px] px-3 rounded-xl border border-slate-200/80 dark:border-[#343e52] bg-white/90 dark:bg-[#242c3c]/92 backdrop-blur-md text-xs font-semibold text-sky-700 dark:text-[#93c5fd] hover:bg-slate-100 dark:hover:bg-[#2a3346] active:scale-[0.98] transition shadow-sm inline-flex items-center gap-1.5 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-sky-500"
                >
                  <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path stroke-linecap="round" stroke-linejoin="round" d="M12 4v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>
                  <span class="hidden sm:inline">Instalar</span>
                </button>
              </div>
            </div>

            <!-- Discreet Status Line + Quick Tournament Strip for Active Game -->
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="pointer-events-auto inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-white/85 dark:bg-[#242c3c]/88 backdrop-blur-md px-2.5 py-1 rounded-xl border border-slate-200/70 dark:border-[#343e52] shadow-sm">
                <span id="stage-status-line"></span>
                <button
                  type="button"
                  id="btn-refresh-data"
                  title="Actualizar datos"
                  aria-label="Actualizar datos"
                  class="p-0.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 active:scale-[0.95] transition"
                >
                  <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path stroke-linecap="round" stroke-linejoin="round" d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"/></svg>
                </button>
              </div>
            </div>

            <!-- Tournament selector strip filtered to active game -->
            <div id="bracket-tournament-strip" class="pointer-events-auto flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1"></div>
          </div>

          <!-- Canvas Zoom Controls (+ / -) -->
          <div id="canvas-zoom-controls" class="absolute right-4 bottom-24 lg:bottom-5 z-20 flex flex-col gap-1.5">
            <button
              type="button"
              id="btn-zoom-in"
              aria-label="Acercar"
              class="h-10 w-10 rounded-xl border border-slate-200/80 dark:border-[#343e52] bg-white/92 dark:bg-[#242c3c]/92 backdrop-blur-md text-base font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#2a3346] active:scale-[0.98] transition shadow-sm flex items-center justify-center focus-visible:outline-2 focus-visible:outline-sky-500"
            >+</button>
            <button
              type="button"
              id="btn-zoom-out"
              aria-label="Alejar"
              class="h-10 w-10 rounded-xl border border-slate-200/80 dark:border-[#343e52] bg-white/92 dark:bg-[#242c3c]/92 backdrop-blur-md text-base font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#2a3346] active:scale-[0.98] transition shadow-sm flex items-center justify-center focus-visible:outline-2 focus-visible:outline-sky-500"
            >−</button>
          </div>

          <!-- MOBILE DRAGGABLE BOTTOM SHEET (< lg) -->
          <section
            id="mobile-bottom-sheet"
            class="lg:hidden fixed left-0 right-0 bottom-[64px] z-30 flex flex-col rounded-t-[24px] border-t border-slate-200/90 dark:border-[#343e52] bg-white/98 dark:bg-[#242c3c]/98 backdrop-blur-xl shadow-[0_-12px_36px_rgba(15,23,42,0.14)] dark:shadow-[0_-12px_36px_rgba(0,0,0,0.4)] sheet-transition overflow-hidden"
            style="top: 142px;"
            aria-label="Panel de partidos"
          >
            <!-- Drag Handle & Snap Indicator Button -->
            <div id="mobile-sheet-handle" class="px-4 pt-2.5 pb-2 flex items-center justify-between cursor-grab active:cursor-grabbing touch-none border-b border-slate-200/70 dark:border-[#343e52]/70 shrink-0">
              <div class="w-16"></div>
              <div class="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-[#475569]"></div>
              <button
                type="button"
                id="btn-sheet-snap"
                aria-label="Cambiar altura del panel"
                class="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-[#343e52] bg-slate-50 dark:bg-[#2a3346] text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#323d54] active:scale-[0.98] transition"
              >
                Minimizar
              </button>
            </div>

            <div id="mobile-status-banner" class="shrink-0"></div>
            <div id="mobile-panel-scroll" class="flex-1 min-h-0 native-scroll"></div>
            <div id="mobile-live-pinned" class="shrink-0"></div>
          </section>

          <!-- MOBILE FIXED BOTTOM 3-TAB BAR (< lg) -->
          <nav
            id="mobile-bottom-tabs"
            class="lg:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200/90 dark:border-[#343e52] bg-white/95 dark:bg-[#242c3c]/95 backdrop-blur-md grid grid-cols-3 pt-1 px-2 pb-safe-bar"
            aria-label="Navegación móvil"
          ></nav>
        </main>
      </div>
    `;

    this.listScrollDesktop = this.root.querySelector('#desktop-panel-scroll');
    this.listScrollMobile = this.root.querySelector('#mobile-panel-scroll');
    this.mobileSheetEl = this.root.querySelector('#mobile-bottom-sheet');

    const stageEl = this.root.querySelector<HTMLElement>('#canvas-stage')!;
    const isDark = this.state.theme === 'dark';

    this.bracketCanvas = new CanvasBracket({
      container: stageEl,
      isDark,
      onSelectSeries: (series) => void this.openSeries(series),
      onStageInteract: () => this.collapseSheetOnCanvasTouch(),
    });

    this.mapCanvas = new CanvasMap({
      container: stageEl,
      isDark,
      onSelectVenue: (venue) => this.handleSelectVenue(venue),
      onStageInteract: () => this.collapseSheetOnCanvasTouch(),
    });

    this.chartsCanvas = new CanvasMatchCharts({
      container: stageEl,
      isDark,
      onStageInteract: () => this.collapseSheetOnCanvasTouch(),
    });

    const installBtn = this.root.querySelector<HTMLButtonElement>('#btn-pwa-install')!;
    this.pwaManager = new PWAInstallManager(installBtn);

    this.bindShellEvents();
    this.setupMobileSheetGestures();
    this.applySheetSnap('full'); // Mobile opens expanded so user lands directly on calendar
    this.syncAll();
  }

  private bindShellEvents(): void {
    this.root.querySelector('[data-action="home-logo"]')?.addEventListener('click', () => {
      this.state.selectedSeries = null;
      this.state.selectedDetail = null;
      this.state.venueFilter = null;
      this.state.activeTab = 'schedule';
      if (this.state.stageMode === 'analytics') {
        this.state.stageMode = this.state.previousStageMode;
      }
      document.title = DEFAULT_TITLE;
      this.syncAll();
    });

    this.root.querySelector('#btn-league-picker')?.addEventListener('click', () => {
      this.openLeaguePicker(false);
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-stage-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-stage-mode') as 'bracket' | 'map';
        this.setStageMode(mode);
      });
    });

    this.root.querySelector('#btn-exit-analytics')?.addEventListener('click', () => {
      this.setStageMode(this.state.previousStageMode);
    });

    this.root.querySelector('#btn-center-view')?.addEventListener('click', () => {
      if (this.state.stageMode === 'bracket') {
        this.bracketCanvas?.fitToView(true);
      } else if (this.state.stageMode === 'map') {
        if (this.state.venueFilter) {
          this.mapCanvas?.focusVenue(this.state.venueFilter);
        } else {
          this.mapCanvas?.fitToWorld();
        }
      }
    });

    this.root.querySelector('#btn-theme-toggle')?.addEventListener('click', () => {
      const next: ThemeMode = this.state.theme === 'dark' ? 'light' : 'dark';
      this.state.theme = next;
      setThemePreference(next);
      const isDark = next === 'dark';
      this.bracketCanvas?.setTheme(isDark);
      this.mapCanvas?.setTheme(isDark);
      this.chartsCanvas?.setTheme(isDark);
      this.syncAll();
    });

    this.root.querySelector('#btn-zoom-in')?.addEventListener('click', () => {
      if (this.state.stageMode === 'bracket') this.bracketCanvas?.zoomIn();
      else if (this.state.stageMode === 'map') this.mapCanvas?.zoomIn();
    });

    this.root.querySelector('#btn-zoom-out')?.addEventListener('click', () => {
      if (this.state.stageMode === 'bracket') this.bracketCanvas?.zoomOut();
      else if (this.state.stageMode === 'map') this.mapCanvas?.zoomOut();
    });

    this.root.querySelector('#btn-sheet-snap')?.addEventListener('click', () => {
      const next: SheetSnap =
        this.state.sheetSnap === 'full'
          ? 'mid'
          : this.state.sheetSnap === 'mid'
            ? 'min'
            : 'full';
      this.applySheetSnap(next);
    });

    this.root.querySelector('#btn-refresh-data')?.addEventListener('click', async () => {
      const icon = this.root.querySelector('#btn-refresh-data svg');
      icon?.classList.add('rito-spinner');
      const res = await loadSchedule(true);
      this.state.schedule = res.schedule;
      this.state.freshness = res.status;
      this.state.errorBanner = res.errorMessage || null;
      icon?.classList.remove('rito-spinner');
      this.syncAll();
    });

    window.addEventListener('resize', () => {
      this.updateMobileSheetTop();
      this.applySheetSnap(this.state.sheetSnap);
    });
  }

  private setupMobileSheetGestures(): void {
    const handle = this.root.querySelector<HTMLElement>('#mobile-sheet-handle');
    const sheet = this.mobileSheetEl;
    if (!handle || !sheet) return;

    let startY = 0;
    let startTranslate = 0;
    let dragging = false;

    handle.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      dragging = true;
      startY = e.clientY;
      startTranslate = this.sheetTranslateY;
      sheet.classList.remove('sheet-transition');
      handle.setPointerCapture(e.pointerId);
    });

    handle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dy = e.clientY - startY;
      const maxTranslate = this.getMaxSheetTranslate();
      const next = Math.max(0, Math.min(maxTranslate, startTranslate + dy));
      this.sheetTranslateY = next;
      sheet.style.transform = `translateY(${next}px)`;
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      sheet.classList.add('sheet-transition');
      const maxT = this.getMaxSheetTranslate();
      const ratio = maxT > 0 ? this.sheetTranslateY / maxT : 0;
      if (ratio < 0.25) this.applySheetSnap('full');
      else if (ratio < 0.72) this.applySheetSnap('mid');
      else this.applySheetSnap('min');
    };

    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
  }

  private getMaxSheetTranslate(): number {
    if (!this.mobileSheetEl) return 400;
    const h = this.mobileSheetEl.getBoundingClientRect().height || window.innerHeight - 172;
    return Math.max(120, h - 84);
  }

  private updateMobileSheetTop(): void {
    const sheet = this.mobileSheetEl;
    const topBar = this.root.querySelector<HTMLElement>('#stage-top-bar');
    const bottomNav = this.root.querySelector<HTMLElement>('#mobile-bottom-tabs');
    if (!sheet || !topBar || window.innerWidth >= 1024) return;
    const rect = topBar.getBoundingClientRect();
    const navH = bottomNav?.getBoundingClientRect().height || 64;
    const minTop = Math.max(112, Math.min(Math.round(rect.bottom + 8), Math.round(window.innerHeight * 0.34)));
    sheet.style.top = `${minTop}px`;
    sheet.style.bottom = `${Math.round(navH)}px`;
  }

  private applySheetSnap(snap: SheetSnap): void {
    this.updateMobileSheetTop();
    this.state.sheetSnap = snap;
    const sheet = this.mobileSheetEl;
    const btn = this.root.querySelector<HTMLButtonElement>('#btn-sheet-snap');
    if (!sheet) return;

    const sheetH = sheet.getBoundingClientRect().height || Math.max(320, window.innerHeight - 200);
    let translate = 0;
    if (snap === 'mid') {
      translate = Math.round(sheetH * 0.46);
    } else if (snap === 'min') {
      translate = Math.max(120, sheetH - 82);
    }
    this.sheetTranslateY = translate;
    sheet.style.transform = `translateY(${translate}px)`;

    if (this.listScrollMobile) {
      this.listScrollMobile.style.paddingBottom = snap === 'mid' ? `${translate + 16}px` : '12px';
    }

    if (btn) {
      btn.textContent = snap === 'full' ? 'Minimizar' : snap === 'mid' ? 'Bajar' : 'Expandir';
    }
  }

  private collapseSheetOnCanvasTouch(): void {
    if (window.innerWidth < 1024 && this.state.sheetSnap !== 'min') {
      this.applySheetSnap('min');
    }
  }

  private setStageMode(mode: StageViewMode): void {
    if (mode === 'bracket' || mode === 'map') {
      this.state.previousStageMode = mode;
    }
    this.state.stageMode = mode;
    this.syncStageVisibility();
    this.renderTopControls();
  }

  private syncStageVisibility(): void {
    const m = this.state.stageMode;
    this.bracketCanvas?.setActive(m === 'bracket');
    this.mapCanvas?.setActive(m === 'map');
    this.mapCanvas?.setPaused(this.state.pickerOpen || m !== 'map');
    this.chartsCanvas?.setActive(m === 'analytics');

    const zoomCtrl = this.root.querySelector('#canvas-zoom-controls');
    if (zoomCtrl) {
      zoomCtrl.classList.toggle('hidden', m === 'analytics');
    }
  }

  private openLeaguePicker(isInitial: boolean): void {
    if (!this.state.schedule) return;
    this.state.pickerOpen = true;
    this.mapCanvas?.setPaused(true);

    const cleanup = renderLeaguePickerModal({
      root: this.root,
      leagues: this.state.schedule.leagues,
      tournaments: this.state.schedule.tournaments,
      series: this.state.schedule.series,
      isInitialOnboarding: isInitial,
      currentGame: this.state.gameFilter,
      currentLeague: this.state.leagueFilter,
      currentTournamentId: this.state.tournamentFilter,
      onSelect: (game, leagueId, tournamentId) => {
        this.state.gameFilter = game;
        this.state.leagueFilter = leagueId;
        this.state.tournamentFilter = tournamentId;
        this.state.venueFilter = null;
        this.state.activeTournamentId = tournamentId;
        this.state.pickerOpen = false;
        savePreferences({
          favoriteGame: game,
          favoriteLeague: leagueId,
          favoriteTournament: tournamentId,
          hasCompletedOnboarding: true,
        });
        cleanup();
        this.syncAll();
      },
      onClose: () => {
        this.state.pickerOpen = false;
        this.syncStageVisibility();
      },
    });
  }

  private handleSelectVenue(venue: VenueInfo): void {
    this.state.venueFilter = this.state.venueFilter === venue.id ? null : venue.id;
    this.state.selectedSeries = null;
    this.state.activeTab = 'schedule';
    if (window.innerWidth < 1024) {
      this.applySheetSnap('mid');
    }
    this.syncAll();
  }

  private async openSeries(series: SeriesSummary, fromDeepLink = false): Promise<void> {
    if (this.state.gameFilter !== series.game) {
      this.state.tournamentFilter = null;
      this.state.leagueFilter = 'all';
      this.state.venueFilter = null;
    }
    this.state.gameFilter = series.game;
    this.state.selectedSeries = series;
    this.state.selectedMapIndex = 0;
    this.state.detailLoading = true;
    this.state.selectedDetail = null;
    this.state.recentIds = pushRecentMatchId(series.id);

    // Update URL query cleanly without reload
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('partido', series.id);
      window.history.replaceState({}, '', url.toString());
    } catch {
      // Ignore
    }

    const titleScore =
      series.status === 'upcoming' ||
      (series.status === 'finished' && series.scoreA === 0 && series.scoreB === 0)
        ? 'vs'
        : `${series.scoreA}-${series.scoreB}`;
    document.title = `${series.teamA.shortName} ${titleScore} ${series.teamB.shortName} · ${series.leagueName} — rito`;

    if (series.tournamentId) {
      this.state.activeTournamentId = series.tournamentId;
    }

    if (fromDeepLink && window.innerWidth < 1024) {
      this.applySheetSnap('full');
    }

    this.syncAll();

    const {detail, fromBackup} = await loadMatchDetail(series);
    if (this.state.selectedSeries?.id !== series.id) return;
    this.state.selectedDetail = detail;
    this.state.detailFromBackup = fromBackup;
    this.state.detailLoading = false;

    const currentMap = detail.maps[this.state.selectedMapIndex] || null;
    this.chartsCanvas?.setData(series, currentMap);
    this.syncPanels();
  }

  private getFilteredSeries(): SeriesSummary[] {
    if (!this.state.schedule) return [];
    const q = this.state.searchQuery.trim().toLowerCase();

    return this.state.schedule.series
      .filter((s) => {
        if (s.game !== this.state.gameFilter) return false;
        if (this.state.tournamentFilter && s.tournamentId !== this.state.tournamentFilter) return false;
        if (this.state.leagueFilter !== 'all' && s.leagueId !== this.state.leagueFilter) return false;
        if (this.state.venueFilter && s.venueId !== this.state.venueFilter) return false;
        if (this.state.statusFilter !== 'all' && s.status !== this.state.statusFilter) return false;
        if (q) {
          const hay = `${s.teamA.name} ${s.teamA.shortName} ${s.teamB.name} ${s.teamB.shortName} ${s.leagueName} ${s.tournamentName} ${s.city}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const rank = {live: 0, upcoming: 1, finished: 2};
        if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
        if (a.status === 'upcoming') {
          return new Date(a.startTime).getTime() - new Date(b.startTime).getTime();
        }
        return new Date(b.startTime).getTime() - new Date(a.startTime).getTime();
      });
  }

  private getMatchingTournaments(): TournamentBracket[] {
    if (!this.state.schedule) return [];
    return this.state.schedule.tournaments.filter((t) => {
      if (t.game !== this.state.gameFilter) return false;
      if (this.state.leagueFilter !== 'all' && t.leagueId !== this.state.leagueFilter) return false;
      return true;
    });
  }

  private syncAll(): void {
    this.renderTopControls();
    this.renderBottomTabs();
    this.renderStatusBanners();
    this.renderLivePinnedBar();
    this.syncPanels();
    this.syncCanvasData();
    this.syncStageVisibility();
  }

  private renderTopControls(): void {
    const pickerLabel = this.root.querySelector('#league-picker-label');
    if (pickerLabel) {
      if (this.state.tournamentFilter) {
        const tr = this.state.schedule?.tournaments.find(
          (t) => t.tournamentId === this.state.tournamentFilter && t.game === this.state.gameFilter
        );
        pickerLabel.textContent = tr ? tr.tournamentName : 'Torneo';
      } else if (this.state.leagueFilter !== 'all') {
        const lg = this.state.schedule?.leagues.find(
          (l) => l.id === this.state.leagueFilter && l.game === this.state.gameFilter
        );
        pickerLabel.textContent = lg ? lg.name : this.state.leagueFilter.toUpperCase();
      } else {
        pickerLabel.textContent =
          this.state.gameFilter === 'lol' ? 'Torneos LoL' : 'Torneos VALORANT';
      }
    }

    // Stage mode active classes
    this.root.querySelectorAll<HTMLButtonElement>('[data-stage-mode]').forEach((btn) => {
      const mode = btn.getAttribute('data-stage-mode');
      const isActive = this.state.stageMode === mode;
      btn.className = `min-h-[32px] px-3 rounded-lg text-xs font-semibold transition active:scale-[0.98] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-sky-500 ${
        isActive
          ? 'bg-slate-900 dark:bg-[#343e52] text-white dark:text-slate-100 shadow-sm'
          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#2a3346]'
      }`;
    });

    const exitAnalyticsBtn = this.root.querySelector<HTMLButtonElement>('#btn-exit-analytics');
    if (exitAnalyticsBtn) {
      exitAnalyticsBtn.classList.toggle('hidden', this.state.stageMode !== 'analytics');
      exitAnalyticsBtn.textContent =
        this.state.previousStageMode === 'map' ? '← Volver al Mapa' : '← Volver al Cuadro';
    }

    // Top Game Switcher (LoL vs VALORANT only — NO Todos)
    const gameSwitcher = this.root.querySelector('#game-switcher-top');
    if (gameSwitcher) {
      const games: Array<{id: GameFilter; label: string}> = [
        {id: 'lol', label: 'LoL'},
        {id: 'valorant', label: 'VALORANT'},
      ];
      gameSwitcher.innerHTML = games
        .map((g) => {
          const active = this.state.gameFilter === g.id;
          return `
            <button
              type="button"
              data-game-switch="${g.id}"
              class="min-h-[32px] px-3 rounded-lg text-xs font-semibold transition active:scale-[0.98] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-sky-500 ${
                active
                  ? 'bg-slate-900 dark:bg-[#343e52] text-white dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#2a3346]'
              }"
            >
              ${g.label}
            </button>
          `;
        })
        .join('');

      gameSwitcher.querySelectorAll<HTMLButtonElement>('[data-game-switch]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const g = btn.getAttribute('data-game-switch') as GameFilter;
          if (g === this.state.gameFilter) return;
          this.state.gameFilter = g;
          this.state.leagueFilter = 'all';
          this.state.tournamentFilter = null;
          this.state.venueFilter = null;
          this.state.activeTournamentId = null;
          savePreferences({favoriteGame: g, favoriteLeague: 'all', favoriteTournament: null});
          this.syncAll();
        });
      });
    }

    // Theme toggle icon
    const themeBtn = this.root.querySelector('#btn-theme-toggle');
    if (themeBtn) {
      themeBtn.innerHTML =
        this.state.theme === 'dark'
          ? `<svg class="w-4 h-4 text-[#fde68a]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path stroke-linecap="round" d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`
          : `<svg class="w-4 h-4 text-slate-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"/></svg>`;
    }

    // Discreet status line (NEVER mentions "API")
    const statusLine = this.root.querySelector('#stage-status-line');
    if (statusLine && this.state.schedule) {
      const gameSeries = this.state.schedule.series.filter((s) => s.game === this.state.gameFilter);
      const total = gameSeries.length;
      const liveCount = gameSeries.filter((s) => s.status === 'live').length;
      const updatedDate = new Date(this.state.schedule.updatedAt);
      const updatedHHMM = !Number.isNaN(updatedDate.getTime())
        ? new Intl.DateTimeFormat('es-ES', {hour: '2-digit', minute: '2-digit'}).format(updatedDate)
        : '';
      const prefix =
        this.state.schedule.sourceMode === 'no-data' && this.state.schedule.series.length === 0
          ? 'Sin datos aún'
          : this.state.freshness === 'offline-backup' || this.state.freshness === 'error'
            ? 'Offline'
            : this.state.freshness === 'cached'
              ? 'Respaldo local'
              : updatedHHMM
                ? `Actualizado ${updatedHHMM}`
                : 'Actualizado';
      const gameShort = this.state.gameFilter === 'lol' ? 'LoL' : 'VALORANT';
      const liveText = liveCount > 0 ? ` · En vivo · ${liveCount} ${liveCount === 1 ? 'serie' : 'series'}` : '';
      statusLine.textContent = `${prefix} · ${gameShort}: ${total} partidos${liveText}`;
    }

    // Tournament strip for active game (shown in bracket & map so user can switch tournament of active game in 1 tap)
    const strip = this.root.querySelector('#bracket-tournament-strip');
    if (strip) {
      const tournaments = this.getMatchingTournaments();
      if (this.state.stageMode === 'analytics' || tournaments.length === 0) {
        strip.innerHTML = '';
        strip.classList.add('hidden');
      } else {
        strip.classList.remove('hidden');

        const allChip = `
          <button
            type="button"
            data-bracket-tournament="__all__"
            class="min-h-[32px] px-3 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 backdrop-blur-md transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-sky-500 ${
              !this.state.tournamentFilter
                ? 'border-sky-600/60 dark:border-[#93c5fd]/60 bg-sky-50/95 dark:bg-[#2a3346]/95 text-sky-900 dark:text-[#93c5fd]'
                : 'border-slate-200/80 dark:border-[#343e52] bg-white/85 dark:bg-[#242c3c]/88 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#2a3346]'
            }"
          >
            Todos los torneos
          </button>
        `;

        strip.innerHTML =
          allChip +
          tournaments
            .map((t) => {
              const isSel = this.state.tournamentFilter === t.tournamentId;
              return `
                <button
                  type="button"
                  data-bracket-tournament="${escapeHtml(t.tournamentId)}"
                  class="min-h-[32px] px-3 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 backdrop-blur-md transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-sky-500 ${
                    isSel
                      ? 'border-sky-600/60 dark:border-[#93c5fd]/60 bg-sky-50/95 dark:bg-[#2a3346]/95 text-sky-900 dark:text-[#93c5fd]'
                      : 'border-slate-200/80 dark:border-[#343e52] bg-white/85 dark:bg-[#242c3c]/88 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#2a3346]'
                  }"
                >
                  ${escapeHtml(t.tournamentName)}
                </button>
              `;
            })
            .join('');

        strip.querySelectorAll<HTMLButtonElement>('[data-bracket-tournament]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const tid = btn.getAttribute('data-bracket-tournament');
            if (tid === '__all__') {
              this.state.tournamentFilter = null;
              this.state.activeTournamentId = null;
              this.state.leagueFilter = 'all';
              savePreferences({favoriteLeague: 'all', favoriteTournament: null});
            } else if (tid) {
              this.state.tournamentFilter = tid;
              this.state.activeTournamentId = tid;
              this.state.leagueFilter = 'all';
              savePreferences({favoriteLeague: 'all', favoriteTournament: tid});
            }
            this.syncAll();
          });
        });
      }
    }

    requestAnimationFrame(() => this.updateMobileSheetTop());
  }

  private renderStatusBanners(): void {
    const targets = [
      this.root.querySelector('#desktop-status-banner'),
      this.root.querySelector('#mobile-status-banner'),
    ];

    const noDataYet = this.state.schedule?.sourceMode === 'no-data' && this.state.schedule.series.length === 0;
    const showBanner = this.state.freshness === 'error' || this.state.freshness === 'offline-backup' || noDataYet;
    const html = showBanner
      ? `
        <div class="mx-4 mt-3 rounded-xl border border-amber-300/80 dark:border-[#fde68a]/30 bg-amber-50/80 dark:bg-[#2a3346] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
          <span class="text-amber-900 dark:text-[#fde68a] font-medium">${
            noDataYet
              ? 'No hay partidos cargados en este momento. Comprueba la clave de acceso en los secretos del proyecto y pulsa Reintentar.'
              : this.state.freshness === 'offline-backup'
                ? 'Modo Offline · Copia local activa'
                : escapeHtml(this.state.errorBanner || 'Conexión interrumpida')
          }</span>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" data-action="retry-load" class="px-2.5 py-1 rounded-lg border border-amber-400/60 dark:border-[#fde68a]/40 bg-white dark:bg-[#242c3c] text-amber-900 dark:text-[#fde68a] font-semibold hover:bg-amber-100 dark:hover:bg-[#323d54] active:scale-[0.98] transition">
              Reintentar
            </button>
            ${
              this.state.freshness === 'error'
                ? `<button type="button" data-action="use-offline" class="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#343e52] bg-white dark:bg-[#242c3c] text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-100 dark:hover:bg-[#323d54] active:scale-[0.98] transition">
                    Ver respaldo Offline
                  </button>`
                : ''
            }
          </div>
        </div>
      `
      : '';

    for (const target of targets) {
      if (!target) continue;
      target.innerHTML = html;
      target.querySelector('[data-action="retry-load"]')?.addEventListener('click', async () => {
        const res = await loadSchedule(true);
        this.state.schedule = res.schedule;
        this.state.freshness = res.status;
        this.state.errorBanner = res.errorMessage || null;
        this.syncAll();
      });
      target.querySelector('[data-action="use-offline"]')?.addEventListener('click', () => {
        const res = getOfflineFallbackSchedule();
        this.state.schedule = res.schedule;
        this.state.freshness = res.status;
        this.state.errorBanner = null;
        this.syncAll();
      });
    }
  }

  private renderBottomTabs(): void {
    const tabs: Array<{id: SidebarTab; label: string; icon: string}> = [
      {
        id: 'schedule',
        label: 'Calendario',
        icon: `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="3"/><path stroke-linecap="round" d="M16 2v4M8 2v4M3 10h18"/></svg>`,
      },
      {
        id: 'results',
        label: 'Resultados',
        icon: `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M8 21h8m-4-4v4m-5-9a5 5 0 0 0 10 0V4H7v8Zm-2-6h2m10 0h2"/></svg>`,
      },
      {
        id: 'following',
        label: 'Seguidos',
        icon: `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M12 3l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.8l-5.8 3.1 1.1-6.5L2.6 9.8l6.5-.9L12 3Z"/></svg>`,
      },
    ];

    const targets = [
      this.root.querySelector('#desktop-bottom-tabs'),
      this.root.querySelector('#mobile-bottom-tabs'),
    ];

    for (const target of targets) {
      if (!target) continue;
      target.innerHTML = tabs
        .map((t) => {
          const active = this.state.activeTab === t.id && !this.state.selectedSeries;
          return `
            <button
              type="button"
              data-tab-id="${t.id}"
              class="min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-sky-500 ${
                active
                  ? 'bg-sky-50 dark:bg-[#2a3346] text-sky-700 dark:text-[#93c5fd]'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#2a3346]/60 hover:text-slate-800 dark:hover:text-slate-200'
              }"
            >
              ${t.icon}
              <span>${t.label}</span>
            </button>
          `;
        })
        .join('');

      target.querySelectorAll<HTMLButtonElement>('[data-tab-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextTab = btn.getAttribute('data-tab-id') as SidebarTab;
          this.state.activeTab = nextTab;
          this.state.selectedSeries = null;
          this.state.selectedDetail = null;
          if (this.state.stageMode === 'analytics') {
            this.state.stageMode = this.state.previousStageMode;
          }
          document.title = DEFAULT_TITLE;
          if (window.innerWidth < 1024 && this.state.sheetSnap === 'min') {
            this.applySheetSnap('mid');
          }
          this.syncAll();
        });
      });
    }
  }

  private renderLivePinnedBar(): void {
    const targets = [
      this.root.querySelector('#desktop-live-pinned'),
      this.root.querySelector('#mobile-live-pinned'),
    ];

    const followedSeriesIds = new Set(
      this.state.follows.filter((f) => f.kind === 'series').map((f) => f.id)
    );
    const followedTeamIds = new Set(
      this.state.follows.filter((f) => f.kind === 'team').map((f) => f.id)
    );

    const liveFollowed =
      this.state.schedule?.series.find(
        (s) =>
          s.status === 'live' &&
          (followedSeriesIds.has(s.id) ||
            followedTeamIds.has(s.teamA.id) ||
            followedTeamIds.has(s.teamB.id))
      ) || null;

    for (const target of targets) {
      if (!target) continue;
      if (!liveFollowed) {
        target.innerHTML = '';
        continue;
      }

      target.innerHTML = `
        <button
          type="button"
          data-open-live="${escapeHtml(liveFollowed.id)}"
          class="w-full px-4 py-2.5 border-t border-slate-200/80 dark:border-[#343e52] bg-rose-50/75 dark:bg-[#2a3346] flex items-center justify-between gap-2 text-left hover:bg-rose-100/70 dark:hover:bg-[#323d54] active:scale-[0.99] transition focus-visible:outline-2 focus-visible:outline-sky-500"
        >
          <div class="min-w-0 flex items-center gap-2 text-xs">
            <span class="font-semibold text-rose-700 dark:text-[#fda4af] shrink-0">En vivo</span>
            <span class="font-semibold text-slate-900 dark:text-slate-100 truncate">${escapeHtml(
              liveFollowed.teamA.shortName
            )} vs ${escapeHtml(liveFollowed.teamB.shortName)}</span>
            <span class="text-slate-500 dark:text-slate-400 truncate">· ${escapeHtml(liveFollowed.leagueName)}</span>
          </div>
          <span class="font-mono-tabular text-xs font-bold text-slate-900 dark:text-slate-100 shrink-0">${
            liveFollowed.scoreA
          } - ${liveFollowed.scoreB}</span>
        </button>
      `;

      target.querySelector('[data-open-live]')?.addEventListener('click', () => {
        void this.openSeries(liveFollowed);
      });
    }
  }

  private syncPanels(): void {
    const panels = [this.listScrollDesktop, this.listScrollMobile].filter(Boolean) as HTMLElement[];

    for (const panel of panels) {
      if (this.state.selectedSeries) {
        renderMatchPanelContent({
          container: panel,
          series: this.state.selectedSeries,
          detail: this.state.selectedDetail,
          loading: this.state.detailLoading,
          fromBackup: this.state.detailFromBackup,
          isDark: this.state.theme === 'dark',
          selectedMapIndex: this.state.selectedMapIndex,
          analyticsActive: this.state.stageMode === 'analytics',
          onSelectMap: (idx) => {
            this.state.selectedMapIndex = idx;
            const map = this.state.selectedDetail?.maps[idx] || null;
            this.chartsCanvas?.setData(this.state.selectedSeries, map);
            this.syncPanels();
          },
          onToggleAnalytics: () => {
            if (this.state.stageMode === 'analytics') {
              this.setStageMode(this.state.previousStageMode);
            } else {
              const map = this.state.selectedDetail?.maps[this.state.selectedMapIndex] || null;
              this.chartsCanvas?.setData(this.state.selectedSeries, map);
              this.setStageMode('analytics');
              if (window.innerWidth < 1024) {
                this.applySheetSnap('min');
              }
            }
            this.syncPanels();
          },
          onBack: () => {
            this.state.selectedSeries = null;
            this.state.selectedDetail = null;
            if (this.state.stageMode === 'analytics') {
              this.state.stageMode = this.state.previousStageMode;
            }
            try {
              const url = new URL(window.location.href);
              url.searchParams.delete('partido');
              window.history.replaceState({}, '', url.toString());
            } catch {
              // Ignore
            }
            document.title = DEFAULT_TITLE;
            this.syncAll();
          },
          onLocateInBracket: (series) => {
            this.state.gameFilter = series.game;
            this.state.tournamentFilter = series.tournamentId || null;
            this.state.activeTournamentId = series.tournamentId || null;
            this.setStageMode('bracket');
            this.syncAll();
            this.bracketCanvas?.focusSeries(series.id);
            if (window.innerWidth < 1024) {
              this.applySheetSnap('min');
            }
          },
          onLocateInMap: (series) => {
            this.setStageMode('map');
            this.syncCanvasData();
            this.mapCanvas?.focusVenue(series.venueId);
            if (window.innerWidth < 1024) {
              this.applySheetSnap('min');
            }
          },
          onFollowChanged: (follows) => {
            this.state.follows = follows;
            this.renderLivePinnedBar();
          },
        });
        continue;
      }

      if (this.state.activeTab === 'schedule') {
        this.renderScheduleTab(panel);
      } else if (this.state.activeTab === 'results') {
        this.renderResultsTab(panel);
      } else {
        this.renderFollowingTab(panel);
      }
    }
  }

  private renderScheduleTab(container: HTMLElement): void {
    const isDark = this.state.theme === 'dark';
    const filtered = this.getFilteredSeries();
    const activeVenue = this.state.venueFilter
      ? this.state.schedule?.venues.find((v) => v.id === this.state.venueFilter)
      : null;

    const statusOptions: Array<{id: AppState['statusFilter']; label: string}> = [
      {id: 'all', label: 'Todos'},
      {id: 'live', label: 'En vivo'},
      {id: 'upcoming', label: 'Próximos'},
      {id: 'finished', label: 'Resultados'},
    ];

    container.innerHTML = `
      <div class="p-4 space-y-4">
        <div class="space-y-2.5">
          <div class="relative">
            <svg class="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path stroke-linecap="round" d="m21 21-4.3-4.3"/></svg>
            <input
              type="search"
              data-action="schedule-search"
              value="${escapeHtml(this.state.searchQuery)}"
              placeholder="Buscar equipo, liga, torneo o sede..."
              class="w-full h-10 pl-10 pr-4 rounded-xl border border-slate-200 dark:border-[#343e52] bg-slate-50 dark:bg-[#1e2432] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 dark:focus:border-[#93c5fd]"
            />
          </div>

          <div class="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#1e2432] border border-slate-200/70 dark:border-[#343e52]">
            ${statusOptions
              .map((opt) => {
                const active = this.state.statusFilter === opt.id;
                return `
                  <button
                    type="button"
                    data-status-filter="${opt.id}"
                    class="flex-1 min-h-[32px] px-2 rounded-lg text-xs font-semibold transition active:scale-[0.98] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-sky-500 ${
                      active
                        ? 'bg-white dark:bg-[#2a3346] text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }"
                  >
                    ${opt.label}
                  </button>
                `;
              })
              .join('')}
          </div>

          ${
            activeVenue
              ? `<div class="flex items-center justify-between px-3 py-2 rounded-xl border border-sky-200 dark:border-[#343e52] bg-sky-50/70 dark:bg-[#2a3346] text-xs">
                  <span class="font-medium text-slate-800 dark:text-slate-100">Sede: ${escapeHtml(activeVenue.city)} (${escapeHtml(activeVenue.arena)})</span>
                  <button type="button" data-action="clear-venue" class="font-semibold text-sky-700 dark:text-[#93c5fd] hover:underline">Quitar</button>
                </div>`
              : ''
          }
        </div>

        <div class="space-y-3" data-role="series-list">
          ${
            filtered.length === 0
              ? `<div class="rounded-2xl border border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#2a3346]/60 p-6 text-center space-y-2">
                  <p class="text-sm font-semibold text-slate-800 dark:text-slate-100">Sin partidos con este filtro</p>
                  <p class="text-xs text-slate-500 dark:text-slate-400">Prueba cambiando el estado, el buscador o la liga activa.</p>
                </div>`
              : this.renderGroupedSeriesHtml(filtered, isDark)
          }
        </div>
      </div>
    `;

    const searchInput = container.querySelector<HTMLInputElement>('[data-action="schedule-search"]');
    searchInput?.addEventListener('input', () => {
      const pos = searchInput.selectionStart ?? searchInput.value.length;
      this.state.searchQuery = searchInput.value;
      this.renderScheduleTab(container);
      const nextInput = container.querySelector<HTMLInputElement>('[data-action="schedule-search"]');
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(pos, pos);
      }
    });

    container.querySelectorAll<HTMLButtonElement>('[data-status-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.statusFilter = btn.getAttribute('data-status-filter') as AppState['statusFilter'];
        this.renderScheduleTab(container);
      });
    });

    container.querySelector('[data-action="clear-venue"]')?.addEventListener('click', () => {
      this.state.venueFilter = null;
      this.syncAll();
    });

    this.wireSeriesCards(container, filtered);
  }

  private renderGroupedSeriesHtml(list: SeriesSummary[], isDark: boolean): string {
    if (this.state.statusFilter !== 'all') {
      return `<div class="space-y-2.5">${list.map((s) => this.renderSeriesCardHtml(s, isDark)).join('')}</div>`;
    }

    const live = list.filter((s) => s.status === 'live');
    const upcoming = list.filter((s) => s.status === 'upcoming');
    const finished = list.filter((s) => s.status === 'finished');

    const sections: Array<{title: string; items: SeriesSummary[]}> = [];
    if (live.length) sections.push({title: 'En vivo ahora', items: live});
    if (upcoming.length) sections.push({title: 'Próximos partidos', items: upcoming});
    if (finished.length) sections.push({title: 'Resultados recientes', items: finished});

    return sections
      .map(
        (sec) => `
        <section class="space-y-2">
          <h3 class="px-1 text-[11px] font-semibold tracking-wide text-slate-500 dark:text-slate-400">${sec.title} · ${sec.items.length}</h3>
          <div class="space-y-2.5">
            ${sec.items.map((s) => this.renderSeriesCardHtml(s, isDark)).join('')}
          </div>
        </section>
      `
      )
      .join('');
  }

  private renderSeriesCardHtml(s: SeriesSummary, isDark: boolean): string {
    const colors = getGameBadgeColors(s.game, isDark);
    const isSelected = this.state.selectedSeries?.id === s.id;
    const statusText =
      s.status === 'live'
        ? 'En vivo'
        : s.status === 'finished'
          ? 'Final'
          : formatCountdown(s.startTime);

    const statusColor =
      s.status === 'live'
        ? isDark
          ? 'text-[#fda4af]'
          : 'text-rose-700'
        : s.status === 'finished'
          ? isDark
            ? 'text-[#6ee7b7]'
            : 'text-cyan-700'
          : isDark
            ? 'text-[#93c5fd]'
            : 'text-sky-700';

    const followedTeamIds = new Set(
      this.state.follows.filter((f) => f.kind === 'team').map((f) => f.id)
    );
    const teamAFollowed = followedTeamIds.has(s.teamA.id);
    const teamBFollowed = followedTeamIds.has(s.teamB.id);

    const scoreDisplay =
      s.status === 'upcoming'
        ? '– : –'
        : s.status === 'finished' && s.scoreA === 0 && s.scoreB === 0
          ? 'Final'
          : `${s.scoreA} - ${s.scoreB}`;

    return `
      <article class="rounded-2xl border transition-all duration-150 ${
        isSelected
          ? 'border-sky-600/60 dark:border-[#93c5fd]/65 bg-sky-50/75 dark:bg-[#2a3346] shadow-sm'
          : 'border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#2a3346]/55 hover:bg-slate-50 dark:hover:bg-[#2a3346] hover:border-slate-300/90 dark:hover:border-[#43506a]'
      }">
        <button type="button" data-series-card="${escapeHtml(s.id)}" class="w-full p-3.5 text-left space-y-2.5 focus-visible:outline-2 focus-visible:outline-sky-500 rounded-2xl active:scale-[0.985] transition-transform duration-150">
          <div class="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span class="truncate font-medium">
              <span class="font-semibold" style="color:${colors.text};">${s.game === 'lol' ? 'LoL' : 'VAL'}</span> · ${escapeHtml(
      s.leagueName
    )} · ${escapeHtml(s.roundLabel)}
            </span>
            <span class="font-mono-tabular shrink-0">${escapeHtml(s.format)}</span>
          </div>

          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0 flex-1 space-y-2">
              <div class="flex items-center gap-2.5">
                ${renderTeamMonogram(s.teamA.id, s.teamA.shortName, isDark, 'h-8 w-8')}
                <span class="text-sm ${
                  s.winnerId === s.teamA.id
                    ? 'font-bold text-slate-900 dark:text-slate-50'
                    : s.status === 'finished' && s.winnerId
                      ? 'font-medium text-slate-500 dark:text-slate-400'
                      : 'font-semibold text-slate-800 dark:text-slate-100'
                } truncate">${escapeHtml(s.teamA.name)}</span>
                ${teamAFollowed ? `<span class="text-[11px]" title="Equipo seguido">⭐</span>` : ''}
              </div>
              <div class="flex items-center gap-2.5">
                ${renderTeamMonogram(s.teamB.id, s.teamB.shortName, isDark, 'h-8 w-8')}
                <span class="text-sm ${
                  s.winnerId === s.teamB.id
                    ? 'font-bold text-slate-900 dark:text-slate-50'
                    : s.status === 'finished' && s.winnerId
                      ? 'font-medium text-slate-500 dark:text-slate-400'
                      : 'font-semibold text-slate-800 dark:text-slate-100'
                } truncate">${escapeHtml(s.teamB.name)}</span>
                ${teamBFollowed ? `<span class="text-[11px]" title="Equipo seguido">⭐</span>` : ''}
              </div>
            </div>

            <div class="text-right shrink-0 space-y-1">
              <div class="font-mono-tabular text-base font-bold text-slate-900 dark:text-slate-100">
                ${scoreDisplay}
              </div>
              <div class="font-mono-tabular text-[11px] font-semibold ${statusColor}">${escapeHtml(statusText)}</div>
            </div>
          </div>

          <div class="pt-1.5 border-t border-slate-200/60 dark:border-[#343e52]/70 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>${escapeHtml(s.city)}</span>
            <span class="font-mono-tabular">${escapeHtml(formatLocalMatchTime(s.startTime))}</span>
          </div>
        </button>
      </article>
    `;
  }

  private renderResultsTab(container: HTMLElement): void {
    const isDark = this.state.theme === 'dark';
    const allSeries = this.state.schedule?.series || [];
    const matchingGame = allSeries.filter((s) => {
      if (s.game !== this.state.gameFilter) return false;
      if (this.state.tournamentFilter && s.tournamentId !== this.state.tournamentFilter) return false;
      if (this.state.leagueFilter !== 'all' && s.leagueId !== this.state.leagueFilter) return false;
      return s.status === 'finished' || s.status === 'live';
    });

    const featured = [...matchingGame]
      .sort((a, b) => {
        if (a.status === 'live' && b.status !== 'live') return -1;
        if (b.status === 'live' && a.status !== 'live') return 1;
        const timeDiff = new Date(b.startTime).getTime() - new Date(a.startTime).getTime();
        if (Math.abs(timeDiff) > 3600 * 1000) return timeDiff;
        return (a.featuredRank ?? 99) - (b.featuredRank ?? 99);
      })
      .slice(0, 10);

    const mvps = matchingGame
      .filter((s) => Boolean(s.mvp))
      .sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime())
      .slice(0, 8);

    container.innerHTML = `
      <div class="p-4 space-y-5">
        <section class="space-y-2.5">
          <h2 class="text-xs font-semibold text-slate-600 dark:text-slate-300">Resultados y series recientes</h2>
          <div class="space-y-2.5">
            ${
              featured.length === 0
                ? `<p class="text-xs text-slate-500 dark:text-slate-400">No hay resultados recientes con este filtro.</p>`
                : featured.map((s) => this.renderSeriesCardHtml(s, isDark)).join('')
            }
          </div>
        </section>

        ${
          mvps.length > 0
            ? `<section class="space-y-2.5">
                <h2 class="text-xs font-semibold text-slate-600 dark:text-slate-300">Mejores rendimientos individuales (MVP)</h2>
                <div class="space-y-2">
                  ${mvps
                    .map((s, idx) => {
                      const mvp = s.mvp!;
                      const colors = getGameBadgeColors(s.game, isDark);
                      return `
                        <button
                          type="button"
                          data-series-card="${escapeHtml(s.id)}"
                          class="w-full rounded-2xl border border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#1e2432]/65 p-3.5 text-left hover:bg-slate-50 dark:hover:bg-[#2a3346]/70 active:scale-[0.99] transition focus-visible:outline-2 focus-visible:outline-sky-500 flex items-center justify-between gap-3"
                        >
                          <div class="flex items-center gap-3 min-w-0">
                            <span class="font-mono-tabular text-xs font-bold text-slate-400 dark:text-slate-500 w-5">#${
                              idx + 1
                            }</span>
                            ${renderTeamMonogram(mvp.teamShort, mvp.teamShort, isDark, 'h-9 w-9')}
                            <div class="min-w-0">
                              <div class="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                                ${escapeHtml(mvp.playerName)} <span class="text-xs font-medium text-slate-500 dark:text-slate-400">· ${escapeHtml(mvp.teamShort)}</span>
                              </div>
                              <div class="text-xs text-slate-500 dark:text-slate-400 truncate">
                                ${escapeHtml(mvp.championOrAgent)} · ${escapeHtml(s.leagueName)}
                              </div>
                            </div>
                          </div>
                          <div class="text-right shrink-0">
                            <div class="font-mono-tabular text-xs font-bold" style="color:${colors.accent};">${escapeHtml(
                              mvp.metricValue
                            )} ${escapeHtml(mvp.metricLabel)}</div>
                            <div class="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">${escapeHtml(
                              mvp.kda
                            )}</div>
                          </div>
                        </button>
                      `;
                    })
                    .join('')}
                </div>
              </section>`
            : ''
        }
      </div>
    `;

    this.wireSeriesCards(container, [...featured, ...mvps]);
  }

  private renderFollowingTab(container: HTMLElement): void {
    const isDark = this.state.theme === 'dark';
    const allSeries = this.state.schedule?.series || [];
    const byId = new Map(allSeries.map((s) => [s.id, s]));

    // Suggest popular teams for 1-tap follow
    const uniqueTeams = new Map<string, {id: string; name: string; shortName: string; game: 'lol' | 'valorant'; league: string}>();
    for (const s of allSeries) {
      if (!uniqueTeams.has(s.teamA.id)) {
        uniqueTeams.set(s.teamA.id, {
          id: s.teamA.id,
          name: s.teamA.name,
          shortName: s.teamA.shortName,
          game: s.game,
          league: s.leagueName,
        });
      }
    }
    const followedTeamIds = new Set(
      this.state.follows.filter((f) => f.kind === 'team').map((f) => f.id)
    );

    const recentSeries = this.state.recentIds
      .map((id) => byId.get(id))
      .filter((s): s is SeriesSummary => Boolean(s));

    container.innerHTML = `
      <div class="p-4 space-y-5">
        <section class="space-y-2.5">
          <h2 class="text-xs font-semibold text-slate-600 dark:text-slate-300">Series y equipos guardados</h2>
          ${
            this.state.follows.length === 0
              ? `<div class="rounded-2xl border border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#1e2432]/65 p-4 text-xs text-slate-500 dark:text-slate-400">
                  Aún no sigues ningún partido ni equipo. Pulsa una serie para añadir etiquetas como ⭐ Favorito o 🔔 Directo.
                </div>`
              : `<div class="space-y-2">
                  ${this.state.follows
                    .map((item) => {
                      const linkedSeries = item.kind === 'series' ? byId.get(item.id) : null;
                      return `
                        <div class="rounded-2xl border border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#1e2432]/65 p-3 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            ${linkedSeries ? `data-series-card="${escapeHtml(linkedSeries.id)}"` : ''}
                            class="min-w-0 flex-1 text-left"
                          >
                            <div class="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">${escapeHtml(
                              item.label
                            )}</div>
                            <div class="text-[11px] text-slate-500 dark:text-slate-400 truncate">${escapeHtml(
                              item.sublabel
                            )} · ${escapeHtml(item.tags.join(' '))}</div>
                          </button>
                          <button
                            type="button"
                            data-remove-follow="${escapeHtml(item.kind)}:${escapeHtml(item.id)}"
                            class="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-[#343e52] bg-slate-50 dark:bg-[#2a3346] text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#323d54] active:scale-[0.98] transition shrink-0"
                          >
                            Quitar
                          </button>
                        </div>
                      `;
                    })
                    .join('')}
                </div>`
          }
        </section>

        <section class="space-y-2.5">
          <h2 class="text-xs font-semibold text-slate-600 dark:text-slate-300">Seguir equipos rápidamente</h2>
          <div class="grid grid-cols-2 gap-2">
            ${Array.from(uniqueTeams.values())
              .slice(0, 8)
              .map((team) => {
                const isF = followedTeamIds.has(team.id);
                return `
                  <button
                    type="button"
                    data-toggle-team="${escapeHtml(team.id)}"
                    class="min-h-[44px] px-3 py-2 rounded-xl border text-left flex items-center gap-2 transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-sky-500 ${
                      isF
                        ? 'border-amber-500/50 dark:border-[#fde68a]/50 bg-amber-50/70 dark:bg-[#2a3346]'
                        : 'border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#1e2432]/65 hover:bg-slate-50 dark:hover:bg-[#2a3346]'
                    }"
                  >
                    ${renderTeamMonogram(team.id, team.shortName, isDark, 'h-7 w-7')}
                    <div class="min-w-0 flex-1">
                      <div class="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">${escapeHtml(
                        team.shortName
                      )}</div>
                      <div class="text-[10px] text-slate-500 dark:text-slate-400 truncate">${escapeHtml(
                        team.league
                      )}</div>
                    </div>
                    <span class="text-xs shrink-0">${isF ? '⭐' : '+'}</span>
                  </button>
                `;
              })
              .join('')}
          </div>
        </section>

        <section class="space-y-2.5">
          <h2 class="text-xs font-semibold text-slate-600 dark:text-slate-300">Últimos partidos consultados</h2>
          ${
            recentSeries.length === 0
              ? `<p class="text-xs text-slate-500 dark:text-slate-400">Tus partidos abiertos recientemente aparecerán aquí.</p>`
              : `<div class="space-y-2">
                  ${recentSeries.map((s) => this.renderSeriesCardHtml(s, isDark)).join('')}
                </div>`
          }
        </section>
      </div>
    `;

    container.querySelectorAll<HTMLButtonElement>('[data-remove-follow]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.getAttribute('data-remove-follow') || '';
        const [kind, id] = val.split(':') as ['team' | 'series', string];
        this.state.follows = removeFollow(id, kind);
        this.renderLivePinnedBar();
        this.syncPanels();
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-toggle-team]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const teamId = btn.getAttribute('data-toggle-team');
        if (!teamId) return;
        const team = uniqueTeams.get(teamId);
        if (!team) return;
        this.state.follows = toggleFollowTag(
          {
            id: team.id,
            kind: 'team',
            label: team.name,
            sublabel: `${team.league} · ${team.game === 'lol' ? 'LoL' : 'VALORANT'}`,
            game: team.game,
          },
          '⭐ Favorito'
        );
        this.renderLivePinnedBar();
        this.syncPanels();
      });
    });

    this.wireSeriesCards(container, allSeries);
  }

  private wireSeriesCards(container: HTMLElement, pool: SeriesSummary[]): void {
    const byId = new Map(pool.map((s) => [s.id, s]));
    container.querySelectorAll<HTMLElement>('[data-series-card]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.getAttribute('data-series-card');
        if (!id) return;
        const series = byId.get(id) || this.state.schedule?.series.find((s) => s.id === id);
        if (series) {
          void this.openSeries(series);
        }
      });
    });
  }

  private syncCanvasData(): void {
    if (!this.state.schedule) return;

    const matchingTournaments = this.getMatchingTournaments();
    const visibleTournaments = this.state.tournamentFilter
      ? matchingTournaments.filter((t) => t.tournamentId === this.state.tournamentFilter)
      : matchingTournaments;

    this.state.activeTournamentId = this.state.tournamentFilter || null;

    this.bracketCanvas?.setBrackets(visibleTournaments, this.state.schedule.series, true);
    this.bracketCanvas?.setSelectedSeriesId(this.state.selectedSeries?.id || null);

    const visibleSeries = this.getFilteredSeries();
    const visibleVenueIds = new Set(visibleSeries.map((s) => s.venueId));
    const visibleVenues = this.state.schedule.venues.filter((v) => visibleVenueIds.has(v.id));

    this.mapCanvas?.setData(visibleVenues, visibleSeries, this.state.venueFilter);
  }
}

const appRoot = document.getElementById('app');
if (appRoot) {
  new RitoApp(appRoot);
}
