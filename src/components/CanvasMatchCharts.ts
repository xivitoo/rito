import {getGameBadgeColors} from '../constants';
import {formatCountdown, formatLocalMatchTime} from '../services/esportsService';
import type {MapBreakdown, PlayerMatchStats, SeriesSummary} from '../types';

export interface CanvasMatchChartsOptions {
  container: HTMLElement;
  isDark: boolean;
  onStageInteract?: () => void;
}

interface BarHitRect {
  x: number;
  y: number;
  w: number;
  h: number;
  player: PlayerMatchStats;
  teamShort: string;
}

export class CanvasMatchCharts {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private isDark: boolean;
  private onStageInteract?: () => void;

  private series: SeriesSummary | null = null;
  private map: MapBreakdown | null = null;
  private active = false;
  private needsDraw = true;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver;
  private dpr = 1;
  private width = 0;
  private height = 0;

  private pointerX: number | null = null;
  private pointerY: number | null = null;
  private hoveredCurveIndex: number | null = null;
  private hoveredBar: BarHitRect | null = null;
  private barHitRects: BarHitRect[] = [];
  private curveBounds = {x: 0, y: 0, w: 0, h: 0};

  constructor(opts: CanvasMatchChartsOptions) {
    this.container = opts.container;
    this.isDark = opts.isDark;
    this.onStageInteract = opts.onStageInteract;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'block w-full h-full touch-pan-y cursor-crosshair';
    this.canvas.style.display = 'none';
    this.canvas.setAttribute('aria-label', 'Gráficos analíticos del partido');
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

  public setData(series: SeriesSummary | null, map: MapBreakdown | null): void {
    this.series = series;
    this.map = map;
    this.hoveredCurveIndex = null;
    this.hoveredBar = null;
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

  private bindEvents(): void {
    const updatePointer = (clientX: number, clientY: number) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      this.pointerX = sx;
      this.pointerY = sy;

      // Check curve hit
      const cb = this.curveBounds;
      if (
        this.map &&
        this.map.economyCurve.length > 1 &&
        sx >= cb.x &&
        sx <= cb.x + cb.w &&
        sy >= cb.y &&
        sy <= cb.y + cb.h
      ) {
        const ratio = (sx - cb.x) / cb.w;
        const idx = Math.round(ratio * (this.map.economyCurve.length - 1));
        this.hoveredCurveIndex = Math.max(0, Math.min(this.map.economyCurve.length - 1, idx));
      } else {
        this.hoveredCurveIndex = null;
      }

      // Check bar hit
      this.hoveredBar =
        this.barHitRects.find((b) => sx >= b.x && sx <= b.x + b.w && sy >= b.y && sy <= b.y + b.h) || null;
      this.needsDraw = true;
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      this.onStageInteract?.();
      updatePointer(e.clientX, e.clientY);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      updatePointer(e.clientX, e.clientY);
    });

    this.canvas.addEventListener('pointerleave', () => {
      this.pointerX = null;
      this.pointerY = null;
      this.hoveredCurveIndex = null;
      this.hoveredBar = null;
      this.needsDraw = true;
    });
  }

  private startLoop(): void {
    const tick = () => {
      if (this.active && this.needsDraw) {
        this.draw();
        this.needsDraw = false;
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

    ctx.fillStyle = this.isDark ? '#1e2432' : '#f8fafc';
    ctx.fillRect(0, 0, w, h);

    if (!this.series) {
      ctx.restore();
      return;
    }

    const topOffset = w < 1280 ? 152 : 112;
    const padX = w < 640 ? 16 : 36;
    const contentW = Math.max(240, w - padX * 2);

    const hasCurve = Boolean(this.map && this.map.economyCurve.length >= 2);
    const hasPlayers = Boolean(
      this.map && (this.map.playersA.length > 0 || this.map.playersB.length > 0)
    );

    if (!this.map || this.series.status === 'upcoming' || (!hasCurve && !hasPlayers)) {
      const cardH = 190;
      const cardY = Math.max(topOffset, (h - cardH) / 2);
      ctx.beginPath();
      ctx.roundRect(padX, cardY, contentW, cardH, 16);
      ctx.fillStyle = this.isDark ? '#242c3c' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = this.isDark ? '#343e52' : 'rgba(203, 213, 225, 0.85)';
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = this.isDark ? '#f1f5f9' : '#0f172a';
      ctx.font = '700 18px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`${this.series.teamA.name} vs ${this.series.teamB.name}`, w / 2, cardY + 58);

      ctx.font = '600 13px "JetBrains Mono", monospace';
      ctx.fillStyle = getGameBadgeColors(this.series.game, this.isDark).accent;
      ctx.fillText(
        `${formatCountdown(this.series.startTime)} · ${formatLocalMatchTime(this.series.startTime)}`,
        w / 2,
        cardY + 94
      );

      ctx.font = '400 13px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = this.isDark ? '#94a3b8' : '#475569';
      ctx.fillText(
        this.series.status === 'upcoming'
          ? 'Los gráficos reales aparecerán cuando comience la partida.'
          : 'No hay telemetría temporal o de jugadores disponible para este mapa.',
        w / 2,
        cardY + 132,
        contentW - 40
      );

      ctx.restore();
      return;
    }

    const isLol = this.series.game === 'lol';
    const colorA = this.isDark ? (isLol ? '#93c5fd' : '#fda4af') : isLol ? '#0369a1' : '#be123c';
    const colorB = this.isDark ? (isLol ? '#fde68a' : '#6ee7b7') : isLol ? '#b45309' : '#0e7490';
    const fillA = this.isDark
      ? isLol
        ? 'rgba(147, 197, 253, 0.22)'
        : 'rgba(253, 164, 175, 0.22)'
      : isLol
        ? 'rgba(3, 105, 161, 0.14)'
        : 'rgba(190, 18, 60, 0.14)';
    const fillB = this.isDark
      ? isLol
        ? 'rgba(253, 230, 138, 0.20)'
        : 'rgba(110, 231, 183, 0.20)'
      : isLol
        ? 'rgba(180, 83, 9, 0.14)'
        : 'rgba(14, 116, 144, 0.14)';

    const availH = Math.max(300, h - topOffset - (w < 1024 ? 96 : 28));
    const chart1H = hasCurve ? Math.round(availH * (hasPlayers ? 0.48 : 0.88)) : 0;
    const chart2H = hasCurve ? availH - chart1H - 16 : availH;

    if (hasCurve) {
      // --- PANEL 1: Economy / Gold Differential Curve ---
      const p1X = padX;
      const p1Y = topOffset;
      ctx.beginPath();
      ctx.roundRect(p1X, p1Y, contentW, chart1H, 16);
      ctx.fillStyle = this.isDark ? '#242c3c' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = this.isDark ? '#343e52' : 'rgba(203, 213, 225, 0.85)';
      ctx.stroke();

      ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = this.isDark ? '#f1f5f9' : '#0f172a';
      ctx.fillText(
        isLol ? 'Diferencial de oro por minuto' : 'Ventaja económica por ronda',
        p1X + 16,
        p1Y + 22
      );

      ctx.font = '600 12px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = colorA;
      ctx.fillText(`▲ ${this.series.teamA.shortName}`, p1X + contentW - 84, p1Y + 22);
      ctx.fillStyle = colorB;
      ctx.fillText(`▼ ${this.series.teamB.shortName}`, p1X + contentW - 16, p1Y + 22);

      const plotX = p1X + 54;
      const plotY = p1Y + 44;
      const plotW = Math.max(120, contentW - 76);
      const plotH = Math.max(80, chart1H - 72);
      this.curveBounds = {x: plotX, y: plotY, w: plotW, h: plotH};

      const curve = this.map.economyCurve;
      const maxAbs = Math.max(1000, ...curve.map((pt) => Math.abs(pt.diff)));
      const zeroY = plotY + plotH / 2;

      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = this.isDark ? 'rgba(148, 163, 184, 0.25)' : 'rgba(100, 116, 139, 0.25)';
      ctx.beginPath();
      ctx.moveTo(plotX, zeroY);
      ctx.lineTo(plotX + plotW, zeroY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = this.isDark ? '#94a3b8' : '#64748b';
      const maxK = `${(maxAbs / 1000).toFixed(1)}k`;
      ctx.fillText(`+${maxK}`, plotX - 8, plotY + 6);
      ctx.fillText('0', plotX - 8, zeroY);
      ctx.fillText(`-${maxK}`, plotX - 8, plotY + plotH - 6);

      const pts = curve.map((pt, idx) => ({
        x: plotX + (idx / Math.max(1, curve.length - 1)) * plotW,
        y: zeroY - (pt.diff / maxAbs) * (plotH / 2 - 8),
        data: pt,
      }));

      ctx.save();
      ctx.beginPath();
      ctx.rect(plotX, plotY, plotW, zeroY - plotY);
      ctx.clip();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, zeroY);
      pts.forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.lineTo(pts[pts.length - 1].x, zeroY);
      ctx.closePath();
      ctx.fillStyle = fillA;
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.rect(plotX, zeroY, plotW, plotY + plotH - zeroY);
      ctx.clip();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, zeroY);
      pts.forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.lineTo(pts[pts.length - 1].x, zeroY);
      ctx.closePath();
      ctx.fillStyle = fillB;
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      pts.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = this.isDark ? '#e2e8f0' : '#1e293b';
      ctx.stroke();

      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = this.isDark ? '#94a3b8' : '#64748b';
      const labelStep = Math.max(1, Math.floor(pts.length / 6));
      pts.forEach((p, idx) => {
        if (idx % labelStep === 0 || idx === pts.length - 1) {
          ctx.fillText(p.data.label, p.x, plotY + plotH + 14);
        }
      });

      for (const ev of this.map.events) {
        const closestIdx = curve.reduce(
          (best, c, idx) =>
            Math.abs(c.step - ev.step) < Math.abs(curve[best].step - ev.step) ? idx : best,
          0
        );
        const anchor = pts[closestIdx];
        if (!anchor) continue;
        ctx.beginPath();
        ctx.arc(anchor.x, anchor.y, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = ev.teamSide === 'A' ? colorA : colorB;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = this.isDark ? '#242c3c' : '#ffffff';
        ctx.stroke();
      }

      if (this.hoveredCurveIndex !== null && pts[this.hoveredCurveIndex]) {
        const hp = pts[this.hoveredCurveIndex];
        ctx.beginPath();
        ctx.moveTo(hp.x, plotY);
        ctx.lineTo(hp.x, plotY + plotH);
        ctx.lineWidth = 1;
        ctx.strokeStyle = this.isDark ? 'rgba(226, 232, 240, 0.45)' : 'rgba(30, 41, 59, 0.35)';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(hp.x, hp.y, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = hp.data.diff >= 0 ? colorA : colorB;
        ctx.fill();

        const leader = hp.data.diff >= 0 ? this.series.teamA.shortName : this.series.teamB.shortName;
        const tipText = `${hp.data.label} · ${leader} +${Math.abs(hp.data.diff).toLocaleString('es-ES')}`;
        ctx.font = '600 11px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tipText).width + 18;
        const tx = Math.min(p1X + contentW - tw - 10, Math.max(p1X + 10, hp.x - tw / 2));
        const ty = plotY + 4;

        ctx.beginPath();
        ctx.roundRect(tx, ty, tw, 24, 7);
        ctx.fillStyle = this.isDark ? '#2a3346' : '#0f172a';
        ctx.fill();
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'center';
        ctx.fillText(tipText, tx + tw / 2, ty + 12);
      }
    } else {
      this.curveBounds = {x: 0, y: 0, w: 0, h: 0};
    }

    if (!hasPlayers) {
      ctx.restore();
      return;
    }

    // --- PANEL 2: Player Comparative Bars ---
    const p2X = padX;
    const p2Y = hasCurve ? topOffset + chart1H + 16 : topOffset;
    ctx.beginPath();
    ctx.roundRect(p2X, p2Y, contentW, chart2H, 16);
    ctx.fillStyle = this.isDark ? '#242c3c' : '#ffffff';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = this.isDark ? '#343e52' : 'rgba(203, 213, 225, 0.85)';
    ctx.stroke();

    const playersA = this.map.playersA;
    const playersB = this.map.playersB;
    const allPlayers = [...playersA, ...playersB];
    const hasDamage = allPlayers.some((p) => (p.damage ?? 0) > 0);
    const hasPrimary = allPlayers.some((p) => (p.primaryStat ?? 0) > 0);
    const metricValue = (p: PlayerMatchStats) => {
      if (isLol) {
        if (hasDamage && p.damage != null) return p.damage;
        if (hasPrimary && p.primaryStat != null) return p.primaryStat;
        return p.kills * 2 + p.assists;
      }
      if (hasPrimary && p.primaryStat != null) return p.primaryStat;
      if (hasDamage && p.damage != null) return p.damage;
      return p.kills * 2 + p.assists;
    };

    const panelTitle = isLol
      ? hasDamage
        ? 'Comparativa por jugador · Daño y K/D/A'
        : hasPrimary
          ? 'Comparativa por jugador · Oro y K/D/A'
          : 'Comparativa por jugador · Participaciones (K+A)'
      : hasPrimary
        ? 'Comparativa por jugador · ACS y K/D/A'
        : hasDamage
          ? 'Comparativa por jugador · Daño y K/D/A'
          : 'Comparativa por jugador · Participaciones (K+A)';

    ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = this.isDark ? '#f1f5f9' : '#0f172a';
    ctx.fillText(panelTitle, p2X + 16, p2Y + 22);

    this.barHitRects = [];
    const rowsCount = Math.max(playersA.length, playersB.length, 1);
    const maxStat = Math.max(1, ...allPlayers.map(metricValue));

    const rowsTop = p2Y + 42;
    const rowsAreaH = Math.max(100, chart2H - 54);
    const rowH = Math.min(44, rowsAreaH / rowsCount);
    const halfW = (contentW - 44) / 2;
    const centerGapX = p2X + contentW / 2;

    for (let i = 0; i < rowsCount; i++) {
      const ry = rowsTop + i * rowH;
      const pA = playersA[i];
      const pB = playersB[i];

      if (pA) {
        const valA = metricValue(pA);
        const barMaxW = Math.max(40, halfW - 115);
        const bw = Math.max(10, (valA / maxStat) * barMaxW);
        const bx = centerGapX - 10 - bw;
        const by = ry + 5;
        const bh = Math.max(14, rowH - 11);

        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 5);
        ctx.fillStyle = colorA;
        ctx.globalAlpha = this.hoveredBar?.player.id === pA.id ? 0.95 : 0.72;
        ctx.fill();
        ctx.globalAlpha = 1;

        ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillStyle = this.isDark ? '#e2e8f0' : '#0f172a';
        ctx.fillText(pA.name, p2X + 16, by + bh / 2, 95);

        ctx.font = '500 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.fillStyle = this.isDark ? '#cbd5e1' : '#334155';
        ctx.fillText(`${pA.kills}/${pA.deaths}/${pA.assists}`, bx - 6, by + bh / 2);

        this.barHitRects.push({
          x: p2X + 12,
          y: ry,
          w: halfW,
          h: rowH,
          player: pA,
          teamShort: this.series.teamA.shortName,
        });
      }

      if (pB) {
        const valB = metricValue(pB);
        const barMaxW = Math.max(40, halfW - 115);
        const bw = Math.max(10, (valB / maxStat) * barMaxW);
        const bx = centerGapX + 10;
        const by = ry + 5;
        const bh = Math.max(14, rowH - 11);

        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 5);
        ctx.fillStyle = colorB;
        ctx.globalAlpha = this.hoveredBar?.player.id === pB.id ? 0.95 : 0.72;
        ctx.fill();
        ctx.globalAlpha = 1;

        ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'right';
        ctx.fillStyle = this.isDark ? '#e2e8f0' : '#0f172a';
        ctx.fillText(pB.name, p2X + contentW - 16, by + bh / 2, 95);

        ctx.font = '500 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillStyle = this.isDark ? '#cbd5e1' : '#334155';
        ctx.fillText(`${pB.kills}/${pB.deaths}/${pB.assists}`, bx + bw + 6, by + bh / 2);

        this.barHitRects.push({
          x: centerGapX + 4,
          y: ry,
          w: halfW,
          h: rowH,
          player: pB,
          teamShort: this.series.teamB.shortName,
        });
      }
    }

    if (this.hoveredBar && this.pointerX !== null && this.pointerY !== null) {
      const p = this.hoveredBar.player;
      const metricParts: string[] = [];
      if (p.primaryStat != null) {
        metricParts.push(isLol ? `Oro ${p.primaryStat.toLocaleString('es-ES')}` : `ACS ${p.primaryStat}`);
      }
      if (p.damage != null) {
        metricParts.push(isLol ? `Daño ${p.damage.toLocaleString('es-ES')}` : `ADR ${p.damage}`);
      }
      if (p.secondaryStat != null) {
        metricParts.push(isLol ? `CS ${p.secondaryStat}` : `Econ ${p.secondaryStat}`);
      }
      const champPart = p.championOrAgent ? ` (${p.championOrAgent})` : '';
      const suffix = metricParts.length ? ` · ${metricParts.join(' · ')}` : '';
      const label = `${this.hoveredBar.teamShort} ${p.name}${champPart} · ${p.kills}/${p.deaths}/${p.assists}${suffix}`;
      ctx.font = '500 11px "JetBrains Mono", monospace';
      const tw = ctx.measureText(label).width + 20;
      const tx = Math.min(w - tw - 12, Math.max(12, this.pointerX - tw / 2));
      const ty = Math.max(topOffset, this.pointerY - 34);

      ctx.beginPath();
      ctx.roundRect(tx, ty, tw, 26, 8);
      ctx.fillStyle = this.isDark ? '#2a3346' : '#0f172a';
      ctx.fill();
      ctx.strokeStyle = this.isDark ? '#475569' : '#334155';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.fillText(label, tx + tw / 2, ty + 13);
    }

    ctx.restore();
  }

  public destroy(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.canvas.remove();
  }
}
