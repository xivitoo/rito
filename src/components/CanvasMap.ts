import {getCartoTileUrl, getGameBadgeColors} from '../constants';
import type {SeriesSummary, VenueInfo} from '../types';

const TILE_SIZE = 256;
const SUBDOMAINS = ['a', 'b', 'c', 'd'];

function lonToWorldX(lon: number, zoom: number): number {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  return ((lon + 180) / 360) * scale;
}

function latToWorldY(lat: number, zoom: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  const scale = TILE_SIZE * Math.pow(2, zoom);
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * scale;
}

interface TileCacheEntry {
  key: string;
  img: HTMLImageElement;
  loaded: boolean;
  failed: boolean;
  lastUsed: number;
}

interface VenuePinRect {
  venue: VenueInfo;
  sx: number;
  sy: number;
  w: number;
  h: number;
}

export interface CanvasMapOptions {
  container: HTMLElement;
  isDark: boolean;
  onSelectVenue: (venue: VenueInfo) => void;
  onStageInteract?: () => void;
}

export class CanvasMap {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private isDark: boolean;
  private onSelectVenue: (venue: VenueInfo) => void;
  private onStageInteract?: () => void;

  private venues: VenueInfo[] = [];
  private seriesList: SeriesSummary[] = [];
  private selectedVenueId: string | null = null;
  private hoveredVenueId: string | null = null;
  private pinRects: VenuePinRect[] = [];

  // Map camera state (center lat/lng + continuous zoom)
  private centerLon = 15;
  private centerLat = 34;
  private zoom = 2.35;
  private targetLon = 15;
  private targetLat = 34;
  private targetZoom = 2.35;
  private isAnimatingCam = false;

  // Inertia & pointers
  private vx = 0;
  private vy = 0;
  private activePointers = new Map<number, {x: number; y: number}>();
  private isDragging = false;
  private dragMoved = false;
  private lastDragX = 0;
  private lastDragY = 0;
  private pinchStartDist = 0;
  private pinchStartZoom = 2.35;
  private lastTapTime = 0;

  // Tile caching (paused while picker open or bracket active)
  private tileCache = new Map<string, TileCacheEntry>();
  private paused = true;
  private active = false;
  private rafId: number | null = null;
  private needsDraw = true;
  private resizeObserver: ResizeObserver;
  private dpr = 1;
  private width = 0;
  private height = 0;

  constructor(opts: CanvasMapOptions) {
    this.container = opts.container;
    this.isDark = opts.isDark;
    this.onSelectVenue = opts.onSelectVenue;
    this.onStageInteract = opts.onStageInteract;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'block w-full h-full touch-none cursor-grab active:cursor-grabbing';
    this.canvas.style.display = 'none';
    this.canvas.setAttribute('aria-label', 'Mapa mundial interactivo de sedes esports');
    this.container.appendChild(this.canvas);

    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('No 2D context available');
    this.ctx = ctx;

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    this.handleResize();
    this.bindEvents();
    this.startLoop();
  }

  public setTheme(isDark: boolean): void {
    if (this.isDark === isDark) return;
    this.isDark = isDark;
    this.tileCache.clear();
    this.needsDraw = true;
  }

  public setActive(active: boolean): void {
    this.active = active;
    this.canvas.style.display = active ? 'block' : 'none';
    if (active) {
      this.handleResize();
      this.needsDraw = true;
    }
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused && this.active) {
      this.needsDraw = true;
    }
  }

  public setData(venues: VenueInfo[], series: SeriesSummary[], selectedVenueId: string | null): void {
    this.venues = venues;
    this.seriesList = series;
    this.selectedVenueId = selectedVenueId;
    this.needsDraw = true;
  }

  public focusVenue(venueId: string): void {
    const venue = this.venues.find((v) => v.id === venueId);
    if (!venue) return;
    this.selectedVenueId = venueId;
    this.targetLon = venue.lng;
    this.targetLat = venue.lat;
    this.targetZoom = Math.max(this.zoom, 4.6);
    this.isAnimatingCam = true;
    this.vx = 0;
    this.vy = 0;
    this.needsDraw = true;
  }

  public fitToWorld(): void {
    this.selectedVenueId = null;
    this.targetLon = 12;
    this.targetLat = 34;
    this.targetZoom = this.width < 640 ? 1.8 : 2.35;
    this.isAnimatingCam = true;
    this.vx = 0;
    this.vy = 0;
    this.needsDraw = true;
  }

  public zoomIn(): void {
    this.zoom = Math.min(8, this.zoom + 0.65);
    this.targetZoom = this.zoom;
    this.needsDraw = true;
  }

  public zoomOut(): void {
    this.zoom = Math.max(1.5, this.zoom - 0.65);
    this.targetZoom = this.zoom;
    this.needsDraw = true;
  }

  private handleResize(): void {
    const rect = this.container.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = rect.width;
    this.height = rect.height;
    this.canvas.width = Math.round(rect.width * this.dpr);
    this.canvas.height = Math.round(rect.height * this.dpr);
    this.needsDraw = true;
  }

  private panByPixels(dx: number, dy: number): void {
    const worldCenterX = lonToWorldX(this.centerLon, this.zoom) - dx;
    const worldCenterY = latToWorldY(this.centerLat, this.zoom) - dy;
    const scale = TILE_SIZE * Math.pow(2, this.zoom);

    const wrappedX = ((worldCenterX % scale) + scale) % scale;
    const clampedY = Math.max(TILE_SIZE * 0.12, Math.min(scale - TILE_SIZE * 0.12, worldCenterY));

    this.centerLon = (wrappedX / scale) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * clampedY) / scale;
    this.centerLat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  }

  private bindEvents(): void {
    const onPointerDown = (e: PointerEvent) => {
      if (!this.active) return;
      this.canvas.setPointerCapture(e.pointerId);
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      this.activePointers.set(e.pointerId, {x: sx, y: sy});
      this.isAnimatingCam = false;
      this.vx = 0;
      this.vy = 0;
      this.onStageInteract?.();

      if (this.activePointers.size === 1) {
        this.isDragging = true;
        this.dragMoved = false;
        this.lastDragX = sx;
        this.lastDragY = sy;
      } else if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        this.pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        this.pinchStartZoom = this.zoom;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!this.active) return;
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (!this.activePointers.has(e.pointerId)) {
        const hit = this.hitTestPin(sx, sy);
        const nextHover = hit ? hit.venue.id : null;
        if (nextHover !== this.hoveredVenueId) {
          this.hoveredVenueId = nextHover;
          this.canvas.style.cursor = nextHover ? 'pointer' : 'grab';
          this.needsDraw = true;
        }
        return;
      }

      this.activePointers.set(e.pointerId, {x: sx, y: sy});
      if (this.activePointers.size === 1 && this.isDragging) {
        const dx = sx - this.lastDragX;
        const dy = sy - this.lastDragY;
        if (Math.hypot(dx, dy) > 3) {
          this.dragMoved = true;
        }
        this.panByPixels(dx, dy);
        this.vx = dx * 0.85;
        this.vy = dy * 0.85;
        this.lastDragX = sx;
        this.lastDragY = sy;
        this.needsDraw = true;
      } else if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (this.pinchStartDist > 0) {
          const zoomDelta = Math.log2(dist / this.pinchStartDist);
          this.zoom = Math.max(1.5, Math.min(8, this.pinchStartZoom + zoomDelta));
          this.dragMoved = true;
          this.needsDraw = true;
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!this.active) return;
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (this.activePointers.size === 1 && !this.dragMoved) {
        const now = performance.now();
        const hit = this.hitTestPin(sx, sy);
        if (hit) {
          this.focusVenue(hit.venue.id);
          this.onSelectVenue(hit.venue);
        } else if (now - this.lastTapTime < 280) {
          this.zoom = Math.min(8, this.zoom + 0.8);
          this.needsDraw = true;
        }
        this.lastTapTime = now;
      }

      this.activePointers.delete(e.pointerId);
      if (this.activePointers.size === 0) {
        this.isDragging = false;
      } else if (this.activePointers.size === 1) {
        const rem = Array.from(this.activePointers.values())[0];
        this.lastDragX = rem.x;
        this.lastDragY = rem.y;
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!this.active) return;
      e.preventDefault();
      this.onStageInteract?.();
      const delta = e.deltaY < 0 ? 0.35 : -0.35;
      this.zoom = Math.max(1.5, Math.min(8, this.zoom + delta));
      this.needsDraw = true;
    };

    this.canvas.addEventListener('pointerdown', onPointerDown);
    this.canvas.addEventListener('pointermove', onPointerMove);
    this.canvas.addEventListener('pointerup', onPointerUp);
    this.canvas.addEventListener('pointercancel', onPointerUp);
    this.canvas.addEventListener('wheel', onWheel, {passive: false});
  }

  private hitTestPin(sx: number, sy: number): VenuePinRect | null {
    for (let i = this.pinRects.length - 1; i >= 0; i--) {
      const p = this.pinRects[i];
      if (sx >= p.sx && sx <= p.sx + p.w && sy >= p.sy && sy <= p.sy + p.h) {
        return p;
      }
    }
    return null;
  }

  private getTile(z: number, x: number, y: number): TileCacheEntry | null {
    const maxTiles = Math.pow(2, z);
    if (y < 0 || y >= maxTiles) return null;
    const wrappedX = ((x % maxTiles) + maxTiles) % maxTiles;
    const key = `${this.isDark ? 'd' : 'l'}-${z}-${wrappedX}-${y}`;

    const existing = this.tileCache.get(key);
    if (existing) {
      existing.lastUsed = performance.now();
      return existing;
    }

    if (this.paused || !this.active) return null;

    // Limit cache size cleanly
    if (this.tileCache.size > 160) {
      const oldest = Array.from(this.tileCache.values())
        .sort((a, b) => a.lastUsed - b.lastUsed)
        .slice(0, 40);
      for (const item of oldest) this.tileCache.delete(item.key);
    }

    const sub = SUBDOMAINS[(wrappedX + y) % SUBDOMAINS.length];
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const entry: TileCacheEntry = {
      key,
      img,
      loaded: false,
      failed: false,
      lastUsed: performance.now(),
    };

    img.onload = () => {
      entry.loaded = true;
      this.needsDraw = true;
    };
    img.onerror = () => {
      entry.failed = true;
    };
    img.src = getCartoTileUrl(sub, z, wrappedX, y, this.isDark);
    this.tileCache.set(key, entry);
    return entry;
  }

  private drawFallbackParentTile(
    z: number,
    x: number,
    y: number,
    dx: number,
    dy: number,
    drawSize: number
  ): boolean {
    const maxTiles = Math.pow(2, z);
    const wrappedX = ((x % maxTiles) + maxTiles) % maxTiles;

    for (let dz = 1; dz <= 3; dz++) {
      const pz = z - dz;
      if (pz < 0) break;
      const factor = Math.pow(2, dz);
      const px = Math.floor(wrappedX / factor);
      const py = Math.floor(y / factor);
      const pKey = `${this.isDark ? 'd' : 'l'}-${pz}-${px}-${py}`;
      const parent = this.tileCache.get(pKey);
      if (parent && parent.loaded && !parent.failed) {
        const subX = wrappedX % factor;
        const subY = y % factor;
        const srcSize = TILE_SIZE / factor;
        this.ctx.drawImage(
          parent.img,
          subX * srcSize,
          subY * srcSize,
          srcSize,
          srcSize,
          dx,
          dy,
          drawSize + 0.6,
          drawSize + 0.6
        );
        return true;
      }
    }
    return false;
  }

  private startLoop(): void {
    const tick = () => {
      if (this.active) {
        if (this.isAnimatingCam) {
          const ease = 0.14;
          this.centerLon += (this.targetLon - this.centerLon) * ease;
          this.centerLat += (this.targetLat - this.centerLat) * ease;
          this.zoom += (this.targetZoom - this.zoom) * ease;
          if (
            Math.abs(this.targetLon - this.centerLon) < 0.05 &&
            Math.abs(this.targetLat - this.centerLat) < 0.05 &&
            Math.abs(this.targetZoom - this.zoom) < 0.01
          ) {
            this.centerLon = this.targetLon;
            this.centerLat = this.targetLat;
            this.zoom = this.targetZoom;
            this.isAnimatingCam = false;
          }
          this.needsDraw = true;
        } else if (!this.isDragging && (Math.abs(this.vx) > 0.2 || Math.abs(this.vy) > 0.2)) {
          this.panByPixels(this.vx, this.vy);
          this.vx *= 0.91;
          this.vy *= 0.91;
          this.needsDraw = true;
        }

        if (this.needsDraw) {
          this.draw();
          this.needsDraw = false;
        }
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private draw(): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    if (!w || !h) return;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Base sea color
    ctx.fillStyle = this.isDark ? '#1e2432' : '#eef2f6';
    ctx.fillRect(0, 0, w, h);

    // Tile grid rendering
    const intZoom = Math.max(1, Math.min(8, Math.round(this.zoom)));
    const zoomScale = Math.pow(2, this.zoom - intZoom);
    const scaledTile = TILE_SIZE * zoomScale;

    const worldCenterX = lonToWorldX(this.centerLon, intZoom);
    const worldCenterY = latToWorldY(this.centerLat, intZoom);
    const topLeftTileX = Math.floor((worldCenterX - w / (2 * zoomScale)) / TILE_SIZE);
    const topLeftTileY = Math.floor((worldCenterY - h / (2 * zoomScale)) / TILE_SIZE);
    const cols = Math.ceil(w / scaledTile) + 2;
    const rows = Math.ceil(h / scaledTile) + 2;

    for (let tx = topLeftTileX; tx < topLeftTileX + cols; tx++) {
      for (let ty = topLeftTileY; ty < topLeftTileY + rows; ty++) {
        const dx = w / 2 + (tx * TILE_SIZE - worldCenterX) * zoomScale;
        const dy = h / 2 + (ty * TILE_SIZE - worldCenterY) * zoomScale;
        const entry = this.getTile(intZoom, tx, ty);
        if (entry && entry.loaded && !entry.failed) {
          ctx.drawImage(entry.img, dx, dy, scaledTile + 0.6, scaledTile + 0.6);
        } else {
          this.drawFallbackParentTile(intZoom, tx, ty, dx, dy, scaledTile);
        }
      }
    }

    // Soft pastel wash on dark mode without using ctx.filter
    if (this.isDark) {
      ctx.fillStyle = 'rgba(30, 36, 50, 0.28)';
      ctx.fillRect(0, 0, w, h);
    }

    // Render venue markers & clickable labels
    this.pinRects = [];
    const currentWorldCenterX = lonToWorldX(this.centerLon, this.zoom);
    const currentWorldCenterY = latToWorldY(this.centerLat, this.zoom);

    for (const venue of this.venues) {
      const vx = lonToWorldX(venue.lng, this.zoom);
      const vy = latToWorldY(venue.lat, this.zoom);
      const sx = w / 2 + (vx - currentWorldCenterX);
      const sy = h / 2 + (vy - currentWorldCenterY);

      if (sx < -120 || sx > w + 120 || sy < -80 || sy > h + 80) continue;

      const venueSeries = this.seriesList.filter((s) => s.venueId === venue.id);
      const liveCount = venueSeries.filter((s) => s.status === 'live').length;
      const upcomingCount = venueSeries.filter((s) => s.status === 'upcoming').length;
      const isSelected = this.selectedVenueId === venue.id;
      const isHovered = this.hoveredVenueId === venue.id;

      // Determine game accent for marker
      const hasVal = venue.leagues.some((l) => l.includes('VCT') || l === 'Champions' || l === 'Masters');
      const hasLol = venue.leagues.some((l) => ['Worlds', 'LEC', 'LCK', 'LCS'].includes(l));
      const lolColors = getGameBadgeColors('lol', this.isDark);
      const valColors = getGameBadgeColors('valorant', this.isDark);
      const pinColor = liveCount > 0
        ? this.isDark
          ? '#fda4af'
          : '#be123c'
        : hasLol && !hasVal
          ? lolColors.accent
          : valColors.accent;

      // Outer halo
      ctx.beginPath();
      ctx.arc(sx, sy, isSelected || isHovered ? 16 : 12, 0, Math.PI * 2);
      ctx.fillStyle = this.isDark ? 'rgba(147, 197, 253, 0.18)' : 'rgba(15, 23, 42, 0.12)';
      ctx.fill();

      // Core pin dot
      ctx.beginPath();
      ctx.arc(sx, sy, isSelected ? 7.5 : 6, 0, Math.PI * 2);
      ctx.fillStyle = pinColor;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = this.isDark ? '#1e2432' : '#ffffff';
      ctx.stroke();

      // Label card right next to pin
      const titleText = venue.city;
      const subText = `${venue.leagues.join(' · ')}${liveCount > 0 ? ` · ${liveCount} en vivo` : upcomingCount > 0 ? ` · ${upcomingCount} próx.` : ''}`;
      ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
      const tw = ctx.measureText(titleText).width;
      ctx.font = '500 10.5px "Plus Jakarta Sans", sans-serif';
      const sw = ctx.measureText(subText).width;

      const cardW = Math.max(tw, sw) + 22;
      const cardH = 40;
      const cardX = sx + 12;
      const cardY = sy - cardH / 2;

      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, 10);
      ctx.fillStyle = this.isDark
        ? isSelected || isHovered
          ? 'rgba(42, 51, 70, 0.96)'
          : 'rgba(36, 44, 60, 0.92)'
        : isSelected || isHovered
          ? 'rgba(255, 255, 255, 0.98)'
          : 'rgba(255, 255, 255, 0.92)';
      ctx.fill();
      ctx.lineWidth = isSelected ? 1.8 : 1;
      ctx.strokeStyle = isSelected
        ? pinColor
        : this.isDark
          ? '#343e52'
          : 'rgba(203, 213, 225, 0.9)';
      ctx.stroke();

      ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = this.isDark ? '#f1f5f9' : '#0f172a';
      ctx.fillText(titleText, cardX + 10, cardY + 13);

      ctx.font = '500 10.5px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = liveCount > 0
        ? this.isDark
          ? '#fda4af'
          : '#be123c'
        : this.isDark
          ? '#cbd5e1'
          : '#475569';
      ctx.fillText(subText, cardX + 10, cardY + 28);

      this.pinRects.push({
        venue,
        sx: Math.min(sx - 16, cardX),
        sy: Math.min(sy - 16, cardY),
        w: cardW + 28,
        h: Math.max(cardH, 32),
      });
    }

    ctx.restore();
  }

  public destroy(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.canvas.remove();
  }
}
