import {getGameBadgeColors, getInitials, getMonogramPalette} from '../constants';
import {formatLocalMatchTime} from '../services/esportsService';
import type {SeriesSummary, TournamentBracket} from '../types';

interface BracketNodeRect {
  series: SeriesSummary;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CanvasBracketOptions {
  container: HTMLElement;
  isDark: boolean;
  onSelectSeries: (series: SeriesSummary) => void;
  onStageInteract?: () => void;
}

const NODE_W = 264;
const NODE_H = 98;
const COL_GAP = 86;
const ROW_GAP = 26;
const GROUP_GAP = 64;

export class CanvasBracket {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private isDark: boolean;
  private onSelectSeries: (series: SeriesSummary) => void;
  private onStageInteract?: () => void;

  private tournaments: TournamentBracket[] = [];
  private seriesList: SeriesSummary[] = [];
  private selectedSeriesId: string | null = null;
  private hoveredSeriesId: string | null = null;

  private nodes: BracketNodeRect[] = [];
  private nodeById = new Map<string, BracketNodeRect>();
  private tournamentHeaders: Array<{title: string; x: number; y: number; game: 'lol' | 'valorant'}> = [];
  private roundHeaders: Array<{label: string; x: number; y: number; group: string}> = [];
  private bounds = {minX: 0, minY: 0, maxX: 800, maxY: 500};

  // Camera state
  private camX = 0;
  private camY = 0;
  private zoom = 1;
  private targetCamX = 0;
  private targetCamY = 0;
  private targetZoom = 1;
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
  private pinchStartZoom = 1;
  private lastTapTime = 0;

  private rafId: number | null = null;
  private needsDraw = true;
  private active = true;
  private resizeObserver: ResizeObserver;
  private dpr = 1;
  private width = 0;
  private height = 0;

  constructor(opts: CanvasBracketOptions) {
    this.container = opts.container;
    this.isDark = opts.isDark;
    this.onSelectSeries = opts.onSelectSeries;
    this.onStageInteract = opts.onStageInteract;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'block w-full h-full touch-none cursor-grab active:cursor-grabbing';
    this.canvas.setAttribute('aria-label', 'Cuadro interactivo de playoffs');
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
    this.isDark = isDark;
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

  public setSelectedSeriesId(seriesId: string | null): void {
    this.selectedSeriesId = seriesId;
    this.needsDraw = true;
  }

  public setBracket(tournament: TournamentBracket | null, allSeries: SeriesSummary[], autoFit = true): void {
    this.setBrackets(tournament ? [tournament] : [], allSeries, autoFit);
  }

  public setBrackets(tournaments: TournamentBracket[], allSeries: SeriesSummary[], autoFit = true): void {
    this.tournaments = tournaments;
    this.seriesList = allSeries;
    this.computeLayout();
    if (autoFit) {
      this.fitToView(false);
    }
    this.needsDraw = true;
  }

  public focusSeries(seriesId: string): void {
    this.selectedSeriesId = seriesId;
    const node = this.nodeById.get(seriesId);
    if (!node || !this.width || !this.height) return;
    const cx = node.x + node.w / 2;
    const cy = node.y + node.h / 2;
    this.targetZoom = Math.max(this.zoom, 1.02);
    this.targetCamX = this.width / 2 - cx * this.targetZoom;
    this.targetCamY = this.height / 2 - cy * this.targetZoom;
    this.isAnimatingCam = true;
    this.vx = 0;
    this.vy = 0;
    this.needsDraw = true;
  }

  public zoomIn(): void {
    this.zoomAt(this.width / 2, this.height / 2, 1.24);
  }

  public zoomOut(): void {
    this.zoomAt(this.width / 2, this.height / 2, 1 / 1.24);
  }

  public fitToView(animate = true): void {
    if (!this.width || !this.height) return;
    const bw = Math.max(300, this.bounds.maxX - this.bounds.minX);
    const bh = Math.max(220, this.bounds.maxY - this.bounds.minY);
    const padX = this.width < 640 ? 36 : 96;
    const padTop = this.width < 640 ? 132 : 128;
    const padBottom = this.width < 640 ? 150 : 56;
    const availW = Math.max(200, this.width - padX * 2);
    const availH = Math.max(180, this.height - padTop - padBottom);
    const minZoom = this.tournaments.length > 1 ? 0.28 : 0.42;
    const nextZoom = Math.max(minZoom, Math.min(1.12, Math.min(availW / bw, availH / bh)));
    const centerX = (this.bounds.minX + this.bounds.maxX) / 2;
    const centerY = (this.bounds.minY + this.bounds.maxY) / 2;
    const nextCamX = this.width / 2 - centerX * nextZoom;
    const nextCamY = padTop + availH / 2 - centerY * nextZoom;

    this.vx = 0;
    this.vy = 0;
    if (animate) {
      this.targetZoom = nextZoom;
      this.targetCamX = nextCamX;
      this.targetCamY = nextCamY;
      this.isAnimatingCam = true;
    } else {
      this.zoom = nextZoom;
      this.camX = nextCamX;
      this.camY = nextCamY;
      this.targetZoom = nextZoom;
      this.targetCamX = nextCamX;
      this.targetCamY = nextCamY;
      this.isAnimatingCam = false;
    }
    this.needsDraw = true;
  }

  private computeLayout(): void {
    this.nodes = [];
    this.nodeById.clear();
    this.tournamentHeaders = [];
    this.roundHeaders = [];

    if (this.tournaments.length === 0) {
      this.bounds = {minX: 0, minY: 0, maxX: 400, maxY: 200};
      return;
    }

    const byId = new Map(this.seriesList.map((s) => [s.id, s]));
    let cursorY = 44;

    for (const tournament of this.tournaments) {
      const rounds = tournament.rounds;
      const upperRounds = rounds.filter((r) => r.group === 'upper').sort((a, b) => a.order - b.order);
      const lowerRounds = rounds.filter((r) => r.group === 'lower').sort((a, b) => a.order - b.order);
      const finalRounds = rounds.filter((r) => r.group === 'final').sort((a, b) => a.order - b.order);

      const hasAnySeries = rounds.some((r) => r.seriesIds.some((sid) => byId.has(sid)));
      if (!hasAnySeries) continue;

      this.tournamentHeaders.push({
        title: tournament.tournamentName,
        x: 0,
        y: cursorY,
        game: tournament.game,
      });

      const hasTreeLinks = rounds.some((r) =>
        r.seriesIds.some((sid) => Boolean(byId.get(sid)?.nextSeriesId))
      );

      const upperBaseY = cursorY + 52;
      let maxUpperBottom = upperBaseY + NODE_H;
      let sectionBottom = maxUpperBottom;
      const sectionNodes: BracketNodeRect[] = [];

      // Position Upper Bracket / Chronological columns
      upperRounds.forEach((round, colIdx) => {
        const x = colIdx * (NODE_W + COL_GAP);
        const count = round.seriesIds.length;
        const clampedExp = Math.min(colIdx, 3);
        const stepY = hasTreeLinks ? (NODE_H + ROW_GAP) * Math.pow(2, clampedExp) : NODE_H + ROW_GAP;
        const firstOffset =
          hasTreeLinks && colIdx > 0
            ? ((Math.pow(2, clampedExp) - 1) * (NODE_H + ROW_GAP)) / 2
            : 0;

        this.roundHeaders.push({label: round.label, x, y: upperBaseY - 24, group: 'upper'});

        round.seriesIds.forEach((sid, idx) => {
          const s = byId.get(sid);
          if (!s) return;
          const y = upperBaseY + firstOffset + idx * stepY;
          const rect: BracketNodeRect = {series: s, x, y, w: NODE_W, h: NODE_H};
          this.nodes.push(rect);
          sectionNodes.push(rect);
          this.nodeById.set(s.id, rect);
          maxUpperBottom = Math.max(maxUpperBottom, y + NODE_H);
          sectionBottom = Math.max(sectionBottom, y + NODE_H);
        });
        if (count === 0) {
          maxUpperBottom = Math.max(maxUpperBottom, upperBaseY + NODE_H);
        }
      });

      // Position Lower Bracket rounds below Upper
      const lowerBaseY = upperRounds.length > 0 ? maxUpperBottom + GROUP_GAP + 28 : upperBaseY;
      lowerRounds.forEach((round, colIdx) => {
        const x = colIdx * (NODE_W + COL_GAP);
        this.roundHeaders.push({label: round.label, x, y: lowerBaseY - 24, group: 'lower'});

        round.seriesIds.forEach((sid, idx) => {
          const s = byId.get(sid);
          if (!s) return;
          const y = lowerBaseY + idx * (NODE_H + ROW_GAP);
          const rect: BracketNodeRect = {series: s, x, y, w: NODE_W, h: NODE_H};
          this.nodes.push(rect);
          sectionNodes.push(rect);
          this.nodeById.set(s.id, rect);
          sectionBottom = Math.max(sectionBottom, y + NODE_H);
        });
      });

      // Position Grand Final column to the right
      const maxCols = Math.max(upperRounds.length, lowerRounds.length, 0);
      finalRounds.forEach((round, idx) => {
        const x = (maxCols + idx) * (NODE_W + COL_GAP);
        let y = upperBaseY;
        if (sectionNodes.length > 0) {
          const ys = sectionNodes.map((n) => n.y);
          const minNodeY = Math.min(...ys);
          const maxNodeY = Math.max(...ys);
          y = (minNodeY + maxNodeY) / 2;
        }
        this.roundHeaders.push({label: round.label, x, y: y - 24, group: 'final'});

        round.seriesIds.forEach((sid, sIdx) => {
          const s = byId.get(sid);
          if (!s) return;
          const nodeY = y + sIdx * (NODE_H + ROW_GAP);
          const rect: BracketNodeRect = {series: s, x, y: nodeY, w: NODE_W, h: NODE_H};
          this.nodes.push(rect);
          sectionNodes.push(rect);
          this.nodeById.set(s.id, rect);
          sectionBottom = Math.max(sectionBottom, nodeY + NODE_H);
        });
      });

      cursorY = sectionBottom + 78;
    }

    if (this.nodes.length === 0) {
      this.bounds = {minX: 0, minY: 0, maxX: 400, maxY: 200};
      return;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const h of this.tournamentHeaders) {
      minY = Math.min(minY, h.y - 12);
    }
    for (const n of this.nodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y - 40);
      maxX = Math.max(maxX, n.x + n.w);
      maxY = Math.max(maxY, n.y + n.h);
    }
    this.bounds = {minX, minY, maxX, maxY};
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

  private zoomAt(screenX: number, screenY: number, factor: number): void {
    const nextZoom = Math.max(0.35, Math.min(2.0, this.zoom * factor));
    const worldX = (screenX - this.camX) / this.zoom;
    const worldY = (screenY - this.camY) / this.zoom;
    this.zoom = nextZoom;
    this.camX = screenX - worldX * nextZoom;
    this.camY = screenY - worldY * nextZoom;
    this.targetZoom = nextZoom;
    this.targetCamX = this.camX;
    this.targetCamY = this.camY;
    this.isAnimatingCam = false;
    this.needsDraw = true;
  }

  private screenToWorld(sx: number, sy: number): {x: number; y: number} {
    return {
      x: (sx - this.camX) / this.zoom,
      y: (sy - this.camY) / this.zoom,
    };
  }

  private hitTest(sx: number, sy: number): BracketNodeRect | null {
    const {x, y} = this.screenToWorld(sx, sy);
    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const n = this.nodes[i];
      if (x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h) {
        return n;
      }
    }
    return null;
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
        const hit = this.hitTest(sx, sy);
        const nextHover = hit ? hit.series.id : null;
        if (nextHover !== this.hoveredSeriesId) {
          this.hoveredSeriesId = nextHover;
          this.canvas.style.cursor = nextHover ? 'pointer' : 'grab';
          this.needsDraw = true;
        }
        return;
      }

      const prev = this.activePointers.get(e.pointerId)!;
      this.activePointers.set(e.pointerId, {x: sx, y: sy});

      if (this.activePointers.size === 1 && this.isDragging) {
        const dx = sx - this.lastDragX;
        const dy = sy - this.lastDragY;
        if (Math.hypot(dx, dy) > 3) {
          this.dragMoved = true;
        }
        this.camX += dx;
        this.camY += dy;
        this.vx = dx * 0.85;
        this.vy = dy * 0.85;
        this.lastDragX = sx;
        this.lastDragY = sy;
        this.needsDraw = true;
      } else if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;

        if (this.pinchStartDist > 0) {
          const factor = dist / this.pinchStartDist;
          const nextZoom = Math.max(0.35, Math.min(2.0, this.pinchStartZoom * factor));
          const worldX = (midX - this.camX) / this.zoom;
          const worldY = (midY - this.camY) / this.zoom;
          this.zoom = nextZoom;
          this.camX = midX - worldX * nextZoom;
          this.camY = midY - worldY * nextZoom;
          this.dragMoved = true;
          this.needsDraw = true;
        }
      }
      void prev;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!this.active) return;
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (this.activePointers.size === 1 && !this.dragMoved) {
        const now = performance.now();
        const hit = this.hitTest(sx, sy);
        if (hit) {
          this.selectedSeriesId = hit.series.id;
          this.onSelectSeries(hit.series);
          this.needsDraw = true;
        } else if (now - this.lastTapTime < 280) {
          this.zoomAt(sx, sy, 1.35);
        }
        this.lastTapTime = now;
      }

      this.activePointers.delete(e.pointerId);
      if (this.activePointers.size === 0) {
        this.isDragging = false;
      } else if (this.activePointers.size === 1) {
        const remaining = Array.from(this.activePointers.values())[0];
        this.lastDragX = remaining.x;
        this.lastDragY = remaining.y;
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!this.active) return;
      e.preventDefault();
      this.onStageInteract?.();
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      this.zoomAt(sx, sy, factor);
    };

    this.canvas.addEventListener('pointerdown', onPointerDown);
    this.canvas.addEventListener('pointermove', onPointerMove);
    this.canvas.addEventListener('pointerup', onPointerUp);
    this.canvas.addEventListener('pointercancel', onPointerUp);
    this.canvas.addEventListener('wheel', onWheel, {passive: false});
  }

  private startLoop(): void {
    const tick = () => {
      if (this.active) {
        if (this.isAnimatingCam) {
          const ease = 0.16;
          this.camX += (this.targetCamX - this.camX) * ease;
          this.camY += (this.targetCamY - this.camY) * ease;
          this.zoom += (this.targetZoom - this.zoom) * ease;
          if (
            Math.abs(this.targetCamX - this.camX) < 0.4 &&
            Math.abs(this.targetCamY - this.camY) < 0.4 &&
            Math.abs(this.targetZoom - this.zoom) < 0.002
          ) {
            this.camX = this.targetCamX;
            this.camY = this.targetCamY;
            this.zoom = this.targetZoom;
            this.isAnimatingCam = false;
          }
          this.needsDraw = true;
        } else if (!this.isDragging && (Math.abs(this.vx) > 0.15 || Math.abs(this.vy) > 0.15)) {
          this.camX += this.vx;
          this.camY += this.vy;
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

  private drawRoundedRect(x: number, y: number, w: number, h: number, r: number): void {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  private draw(): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    if (!w || !h) return;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Subtle canvas background with fine dot grid
    ctx.fillStyle = this.isDark ? '#1e2432' : '#f8fafc';
    ctx.fillRect(0, 0, w, h);

    const gridStep = 36 * this.zoom;
    if (gridStep >= 14) {
      ctx.fillStyle = this.isDark ? 'rgba(148, 163, 184, 0.08)' : 'rgba(100, 116, 139, 0.12)';
      const offsetX = ((this.camX % gridStep) + gridStep) % gridStep;
      const offsetY = ((this.camY % gridStep) + gridStep) % gridStep;
      for (let gx = offsetX; gx < w; gx += gridStep) {
        for (let gy = offsetY; gy < h; gy += gridStep) {
          ctx.fillRect(gx - 0.75, gy - 0.75, 1.5, 1.5);
        }
      }
    }

    ctx.translate(this.camX, this.camY);
    ctx.scale(this.zoom, this.zoom);

    if (this.tournaments.length === 0 || this.nodes.length === 0) {
      ctx.restore();
      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      ctx.fillStyle = this.isDark ? '#94a3b8' : '#475569';
      ctx.font = '500 14px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('No hay cuadros disponibles para este filtro', w / 2, h / 2);
      ctx.restore();
      return;
    }

    // 0. Draw tournament section headers
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const th of this.tournamentHeaders) {
      const colors = getGameBadgeColors(th.game, this.isDark);
      ctx.fillStyle = colors.accent;
      ctx.beginPath();
      ctx.arc(th.x + 5, th.y + 4, 4, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '700 15px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = this.isDark ? '#f1f5f9' : '#0f172a';
      ctx.fillText(`🏆 ${th.title}`, th.x + 16, th.y + 4);
    }

    // 1. Draw connector lines between rounds
    for (const node of this.nodes) {
      const nextId = node.series.nextSeriesId;
      if (!nextId) continue;
      const target = this.nodeById.get(nextId);
      if (!target) continue;

      const x1 = node.x + node.w;
      const y1 = node.y + node.h / 2;
      const x2 = target.x;
      const y2 = target.y + target.h / 2;
      const midX = (x1 + x2) / 2;

      const isWinnerPath = Boolean(node.series.winnerId);
      const colors = getGameBadgeColors(node.series.game, this.isDark);

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.bezierCurveTo(midX, y1, midX, y2, x2, y2);
      ctx.lineWidth = isWinnerPath ? 2.4 : 1.5;
      ctx.strokeStyle = isWinnerPath
        ? colors.accent
        : this.isDark
          ? 'rgba(148, 163, 184, 0.25)'
          : 'rgba(100, 116, 139, 0.28)';
      ctx.stroke();
    }

    // 2. Draw round headers
    ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const header of this.roundHeaders) {
      ctx.fillStyle = this.isDark ? '#94a3b8' : '#64748b';
      ctx.fillText(header.label, header.x + 2, header.y + 8);
    }

    // 3. Draw match nodes
    for (const node of this.nodes) {
      this.drawMatchNode(node);
    }

    ctx.restore();
  }

  private drawMatchNode(node: BracketNodeRect): void {
    const ctx = this.ctx;
    const {series, x, y, w, h} = node;
    const isSelected = series.id === this.selectedSeriesId;
    const isHovered = series.id === this.hoveredSeriesId;
    const gameColors = getGameBadgeColors(series.game, this.isDark);

    // Card surface
    this.drawRoundedRect(x, y, w, h, 14);
    ctx.fillStyle = this.isDark
      ? isSelected || isHovered
        ? '#2a3346'
        : '#242c3c'
      : isSelected || isHovered
        ? '#ffffff'
        : '#ffffff';
    ctx.fill();

    // Card border
    ctx.lineWidth = isSelected ? 2 : 1;
    ctx.strokeStyle = isSelected
      ? gameColors.accent
      : isHovered
        ? this.isDark
          ? '#4b5873'
          : '#94a3b8'
        : this.isDark
          ? '#343e52'
          : 'rgba(203, 213, 225, 0.85)';
    ctx.stroke();

    // Top metadata line: Format · Status · Time
    const topY = y + 16;
    ctx.font = '600 10.5px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';

    let statusText = '⏳ Próximo';
    let statusColor = this.isDark ? '#94a3b8' : '#64748b';
    if (series.status === 'live') {
      statusText = '🔴 EN VIVO';
      statusColor = this.isDark ? '#fda4af' : '#be123c';
    } else if (series.status === 'finished') {
      statusText = '🏁 Final';
      statusColor = this.isDark ? '#6ee7b7' : '#0f766e';
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = statusColor;
    ctx.fillText(`${series.format} · ${statusText}`, x + 12, topY);

    ctx.textAlign = 'right';
    ctx.fillStyle = this.isDark ? '#94a3b8' : '#64748b';
    ctx.fillText(`🕒 ${formatLocalMatchTime(series.startTime)}`, x + w - 12, topY);

    // Hairline divider
    ctx.beginPath();
    ctx.moveTo(x + 12, y + 29);
    ctx.lineTo(x + w - 12, y + 29);
    ctx.lineWidth = 1;
    ctx.strokeStyle = this.isDark ? 'rgba(52, 62, 82, 0.8)' : 'rgba(226, 232, 240, 0.9)';
    ctx.stroke();

    // Team rows
    this.drawTeamRow(series, series.teamA, series.scoreA, series.winnerId === series.teamA.id, x, y + 36, w);
    this.drawTeamRow(series, series.teamB, series.scoreB, series.winnerId === series.teamB.id, x, y + 66, w);
  }

  private drawTeamRow(
    series: SeriesSummary,
    team: SeriesSummary['teamA'],
    score: number,
    isWinner: boolean,
    x: number,
    rowY: number,
    w: number
  ): void {
    const ctx = this.ctx;
    const palette = getMonogramPalette(team.id);

    // Deterministic pastel monogram square
    const badgeSize = 22;
    const bx = x + 12;
    const by = rowY + 2;
    this.drawRoundedRect(bx, by, badgeSize, badgeSize, 6);
    ctx.fillStyle = this.isDark ? palette.canvasBg : palette.bgLight;
    ctx.fill();

    ctx.font = '700 9.5px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = this.isDark ? palette.canvasText : palette.textLight;
    ctx.fillText(getInitials(team.shortName), bx + badgeSize / 2, by + badgeSize / 2 + 0.5);

    // Team name
    const dimmed = series.status === 'finished' && !isWinner;
    ctx.font = `${isWinner ? '700' : '500'} 13px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillStyle = dimmed
      ? this.isDark
        ? '#94a3b8'
        : '#64748b'
      : this.isDark
        ? '#f1f5f9'
        : '#0f172a';
    const displayName = isWinner ? `👑 ${team.name}` : team.name;
    ctx.fillText(displayName, bx + badgeSize + 9, by + badgeSize / 2 + 0.5, w - 90);

    // Score
    ctx.font = '700 14px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillStyle = isWinner
      ? getGameBadgeColors(series.game, this.isDark).accent
      : dimmed
        ? this.isDark
          ? '#64748b'
          : '#94a3b8'
        : this.isDark
          ? '#e2e8f0'
          : '#1e293b';
    const scoreStr =
      series.status === 'upcoming' ||
      (series.status === 'finished' && series.scoreA === 0 && series.scoreB === 0)
        ? '–'
        : String(score);
    ctx.fillText(scoreStr, x + w - 13, by + badgeSize / 2 + 0.5);
  }

  public destroy(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.canvas.remove();
  }
}
