interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{outcome: 'accepted' | 'dismissed'; platform: string}>;
}

export class PWAInstallManager {
  private button: HTMLButtonElement;
  private deferredPrompt: BeforeInstallPromptEvent | null = null;
  private isInstalled = false;
  private isIOS = false;
  private modalEl: HTMLElement | null = null;

  constructor(button: HTMLButtonElement) {
    this.button = button;
    this.init();
  }

  private init(): void {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as {standalone?: boolean}).standalone === true;
    this.isInstalled = isStandalone;

    const ua = window.navigator.userAgent.toLowerCase();
    this.isIOS = /iphone|ipad|ipod/.test(ua);

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredPrompt = e as BeforeInstallPromptEvent;
      this.updateButtonVisibility();
    });

    window.addEventListener('appinstalled', () => {
      this.isInstalled = true;
      this.deferredPrompt = null;
      this.updateButtonVisibility();
    });

    this.button.addEventListener('click', () => {
      void this.handleInstallClick();
    });

    this.updateButtonVisibility();
  }

  private updateButtonVisibility(): void {
    if (this.isInstalled) {
      this.button.classList.add('hidden');
      return;
    }

    if (this.deferredPrompt) {
      this.button.classList.remove('hidden');
      this.button.title = 'Instalar aplicación';
      return;
    }

    if (this.isIOS) {
      this.button.classList.remove('hidden');
      this.button.title = 'Cómo instalar en iOS Safari';
      return;
    }

    // Keep accessible on desktop/browsers where beforeinstallprompt may fire later,
    // or show concise install instructions if clicked before prompt
    this.button.classList.remove('hidden');
    this.button.title = 'Instalar rito como app';
  }

  private async handleInstallClick(): Promise<void> {
    if (this.deferredPrompt) {
      await this.deferredPrompt.prompt();
      const {outcome} = await this.deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        this.isInstalled = true;
        this.deferredPrompt = null;
        this.updateButtonVisibility();
      }
      return;
    }

    this.openGuideModal();
  }

  private openGuideModal(): void {
    if (this.modalEl) return;

    const overlay = document.createElement('div');
    overlay.className =
      'fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-[#1e2432]/85 backdrop-blur-sm';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Instalar aplicación rito');

    const guideHtml = this.isIOS
      ? `
        <ol class="mt-3 space-y-2 text-sm text-slate-600 dark:text-slate-300 list-decimal pl-5">
          <li>Pulsa el botón <strong>Compartir</strong> en la barra inferior o superior de Safari.</li>
          <li>Desliza hacia abajo y elige <strong>Añadir a pantalla de inicio</strong>.</li>
          <li>Confirma pulsando <strong>Añadir</strong> para abrir rito a pantalla completa.</li>
        </ol>
      `
      : `
        <ol class="mt-3 space-y-2 text-sm text-slate-600 dark:text-slate-300 list-decimal pl-5">
          <li>Abre el menú del navegador o busca el icono de instalación en la barra de direcciones.</li>
          <li>Selecciona <strong>Instalar rito</strong> o <strong>Añadir a pantalla de inicio</strong>.</li>
          <li>Podrás consultar calendarios, cuadros y tus equipos seguidos incluso sin conexión.</li>
        </ol>
      `;

    overlay.innerHTML = `
      <div class="w-full max-w-sm rounded-2xl border border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#242c3c] p-5 text-slate-900 dark:text-slate-100 shadow-2xl">
        <h3 class="text-base font-semibold">Instalar rito</h3>
        <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
          ${this.isIOS ? 'Guía rápida para Safari en iPhone o iPad' : 'Acceso directo tipo aplicación nativa'}
        </p>
        ${guideHtml}
        <button
          type="button"
          data-action="close-pwa"
          class="mt-5 w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-[#343e52] bg-slate-100 dark:bg-[#2a3346] text-sm font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-[#323d54] active:scale-[0.98] transition focus-visible:outline-2 focus-visible:outline-sky-500"
        >
          Entendido
        </button>
      </div>
    `;

    const close = () => {
      overlay.remove();
      this.modalEl = null;
    };

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || (e.target as HTMLElement).closest('[data-action="close-pwa"]')) {
        close();
      }
    });

    document.body.appendChild(overlay);
    this.modalEl = overlay;
  }
}

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;

  if (import.meta.env.PROD) {
    window.addEventListener('load', () => {
      const base = import.meta.env.BASE_URL || '/';
      navigator.serviceWorker.register(`${base}sw.js`, {scope: base}).catch(() => {
        // Ignore registration error cleanly
      });
    });
  } else {
    // Unregister any old SW in development so Vite dev server remains fresh
    navigator.serviceWorker.getRegistrations().then((regs) => {
      for (const reg of regs) {
        void reg.unregister();
      }
    });
  }
}
