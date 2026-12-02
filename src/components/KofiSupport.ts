export const KOFI_ACCOUNT_ID = 'U1D02BMLEE';
export const KOFI_URL = `https://ko-fi.com/${KOFI_ACCOUNT_ID}`;
export const KOFI_LABEL = 'Donación';
export const KOFI_INITIAL_DELAY_MS = 120_000; // 2 minutos
export const KOFI_REPEAT_INTERVAL_MS = 600_000; // 10 minutos

export const KOFI_CUP_SVG = `<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 8h1.5a2.5 2.5 0 0 1 0 5H17"/><path d="M3 8h14v7a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8Z"/><path d="M10 15.2s-2.4-1.55-2.4-3.15a1.35 1.35 0 0 1 2.4-.85 1.35 1.35 0 0 1 2.4.85c0 1.6-2.4 3.15-2.4 3.15Z"/></svg>`;

export function renderKofiFooterMarkup(extraClass = ''): string {
  return `
    <footer class="border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0f0f0f] px-4 py-2 flex items-center justify-between gap-3 shrink-0 ${extraClass}">
      <span class="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 truncate">Rito by XivIoT</span>
      <a
        href="${KOFI_URL}"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="${KOFI_LABEL} en Ko-fi"
        class="min-h-[44px] px-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171717] text-xs font-semibold text-neutral-950 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-[#1c1c1c] active:scale-[0.98] transition duration-150 inline-flex items-center gap-2 shrink-0"
      >
        ${KOFI_CUP_SVG}
        <span>${KOFI_LABEL}</span>
      </a>
    </footer>
  `;
}

export class KofiToastManager {
  private host: HTMLElement;
  private toastEl: HTMLElement | null = null;
  private timerId: number | null = null;
  private nextShowAt: number;
  private isToastVisible = false;
  private destroyed = false;

  constructor(host: HTMLElement) {
    this.host = host;
    this.nextShowAt = Date.now() + KOFI_INITIAL_DELAY_MS;
    this.init();
  }

  private init(): void {
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('keydown', this.handleKeyDown);
    this.scheduleCheck(KOFI_INITIAL_DELAY_MS);
  }

  private clearTimer(): void {
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  private scheduleCheck(delayMs: number): void {
    if (this.destroyed) return;
    this.clearTimer();
    const safeDelay = Math.max(0, delayMs);
    this.nextShowAt = Date.now() + safeDelay;
    this.timerId = window.setTimeout(() => {
      this.tryShowIfDue();
    }, safeDelay);
  }

  private tryShowIfDue(): void {
    if (this.destroyed || this.isToastVisible) return;
    if (document.visibilityState === 'hidden') return;

    const remaining = this.nextShowAt - Date.now();
    if (remaining <= 0) {
      this.show();
    } else {
      this.clearTimer();
      this.timerId = window.setTimeout(() => {
        this.tryShowIfDue();
      }, remaining);
    }
  }

  private handleVisibilityChange = (): void => {
    if (this.destroyed || this.isToastVisible) return;
    if (document.visibilityState === 'visible') {
      this.tryShowIfDue();
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.isToastVisible) {
      this.dismissAndReschedule();
    }
  };

  private show(): void {
    if (this.destroyed || this.isToastVisible) return;
    this.clearTimer();
    this.isToastVisible = true;

    const el = document.createElement('aside');
    el.className =
      'pointer-events-auto fixed lg:absolute bottom-[calc(76px+env(safe-area-inset-bottom,0px))] inset-x-3 sm:inset-x-auto sm:right-4 sm:w-[360px] lg:bottom-5 lg:left-5 lg:right-auto z-[45] rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white/95 dark:bg-[#171717]/95 backdrop-blur-xl shadow-2xl p-4 text-neutral-950 dark:text-neutral-100';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.setAttribute('aria-label', 'Apoya Rito by XivIoT');

    el.innerHTML = `
      <div class="flex items-start gap-3">
        <div class="h-10 w-10 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#1c1c1c] text-neutral-950 dark:text-white flex items-center justify-center shrink-0">
          ${KOFI_CUP_SVG}
        </div>
        <div class="min-w-0 flex-1">
          <p class="text-xs font-semibold text-neutral-950 dark:text-white">Apoya Rito by XivIoT</p>
          <p class="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
            Si sigues tus torneos aquí, considera apoyar el proyecto con un café en Ko-fi.
          </p>
        </div>
        <button
          type="button"
          data-kofi-dismiss="close"
          aria-label="Cerrar aviso de donación"
          class="h-11 w-11 min-h-[44px] min-w-[44px] -mt-1.5 -mr-1.5 rounded-xl inline-flex items-center justify-center text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-[#1c1c1c] hover:text-neutral-950 dark:hover:text-white active:scale-[0.98] transition duration-150 shrink-0"
        >
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
        </button>
      </div>
      <div class="mt-3 flex items-center gap-2">
        <a
          href="${KOFI_URL}"
          target="_blank"
          rel="noopener noreferrer"
          data-kofi-action="donate"
          class="flex-1 min-h-[44px] px-4 rounded-xl bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200 text-xs font-semibold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition duration-150"
        >
          ${KOFI_CUP_SVG}
          <span>${KOFI_LABEL}</span>
        </a>
        <button
          type="button"
          data-kofi-dismiss="later"
          class="min-h-[44px] px-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#1c1c1c] text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-950 dark:hover:text-white active:scale-[0.98] transition duration-150 shrink-0"
        >
          Ahora no
        </button>
      </div>
    `;

    el.querySelectorAll<HTMLElement>('[data-kofi-dismiss]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.dismissAndReschedule();
      });
    });

    el.querySelector('[data-kofi-action="donate"]')?.addEventListener('click', () => {
      this.dismissAndReschedule();
    });

    this.host.appendChild(el);
    this.toastEl = el;
  }

  private hide(): void {
    if (this.toastEl) {
      this.toastEl.remove();
      this.toastEl = null;
    }
    this.isToastVisible = false;
  }

  public dismissAndReschedule(): void {
    this.hide();
    this.scheduleCheck(KOFI_REPEAT_INTERVAL_MS);
  }

  public destroy(): void {
    this.destroyed = true;
    this.clearTimer();
    this.hide();
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('keydown', this.handleKeyDown);
  }
}
