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

interface ComparisonRow {
  emoji: string;
  label: string;
  valA: number;
  valB: number;
  textA: string;
  textB: string;
}

function getObjectiveEmoji(label: string): string {
  const l = label.toLowerCase();
  if (l.includes('drag')) return '🐉';
  if (l.includes('bar') || l.includes('nash')) return '👑';
  if (l.includes('torr') || l.includes('tower') || l.includes('turret')) return '🗼';
  if (l.includes('herald')) return '🔮';
  if (l.includes('vac') || l.includes('grub') || l.includes('larv')) return '🟣';
  if (l.includes('inhib')) return '💎';
  if (l.includes('spike') || l.includes('plant')) return '⚡';
  if (l.includes('desact') || l.includes('defus')) return '🛡️';
  if (l.includes('primera') || l.includes('first')) return '🩸';
  if (l.includes('baja') || l.includes('kill') || l.includes('ases')) return '⚔️';
  return '🎯';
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

  private scrollY = 0;
  private maxScrollY = 0;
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
    this.scrollY = 0;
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
    let lastTouchY: number | null = null;

    const updatePointer = (clientX: number, clientY: number) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      this.pointerX = sx;
      this.pointerY = sy;

      const worldY = sy + this.scrollY;
      const cb = this.curveBounds;
      if (
        this.map &&
        this.map.economyCurve.length > 1 &&
        sx >= cb.x &&
        sx <= cb.x + cb.w &&
        worldY >= cb.y &&
        worldY <= cb.y + cb.h
      ) {
        const ratio = (sx - cb.x) / cb.w;
        const idx = Math.round(ratio * (this.map.economyCurve.length - 1));
        this.hoveredCurveIndex = Math.max(0, Math.min(this.map.economyCurve.length - 1, idx));
      } else {
        this.hoveredCurveIndex = null;
      }

      this.hoveredBar =
        this.barHitRects.find(
          (b) => sx >= b.x && sx <= b.x + b.w && worldY >= b.y && worldY <= b.y + b.h
        ) || null;
      this.needsDraw = true;
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      this.onStageInteract?.();
      lastTouchY = e.clientY;
      updatePointer(e.clientX, e.clientY);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      if (e.buttons === 1 && lastTouchY !== null && this.maxScrollY > 0 && e.pointerType === 'touch') {
        const dy = lastTouchY - e.clientY;
        lastTouchY = e.clientY;
        this.scrollY = Math.max(0, Math.min(this.maxScrollY, this.scrollY + dy));
      }
      updatePointer(e.clientX, e.clientY);
    });

    this.canvas.addEventListener('pointerup', () => {
      lastTouchY = null;
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.active || this.maxScrollY <= 0) return;
        e.preventDefault();
        this.scrollY = Math.max(0, Math.min(this.maxScrollY, this.scrollY + e.deltaY * 0.75));
        this.needsDraw = true;
      },
      {passive: false}
    );

    this.canvas.addEventListener('pointerleave', () => {
      this.pointerX = null;
      this.pointerY = null;
      this.hoveredCurveIndex = null;
      this.hoveredBar = null;
      lastTouchY = null;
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

  private drawCard(x: number, y: number, w: number, h: number, radius = 16): void {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = this.isDark ? '#242c3c' : '#ffffff';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = this.isDark ? '#343e52' : 'rgba(203, 213, 225, 0.85)';
    ctx.stroke();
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

    const topOffset = w < 1280 ? 154 : 114;
    const padX = w < 640 ? 14 : 32;
    const contentW = Math.max(260, w - padX * 2);

    const hasCurve = Boolean(this.map && this.map.economyCurve.length >= 2);
    const hasPlayers = Boolean(
      this.map && (this.map.playersA.length > 0 || this.map.playersB.length > 0)
    );
    const hasObjectives = Boolean(this.map && (this.map.objectivesSummary?.length || 0) > 0);

    if (!this.map || this.series.status === 'upcoming' || (!hasCurve && !hasPlayers && !hasObjectives)) {
      const cardH = 196;
      const cardY = Math.max(topOffset, (h - cardH) / 2);
      this.drawCard(padX, cardY, contentW, cardH);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = this.isDark ? '#f1f5f9' : '#0f172a';
      ctx.font = '700 18px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        `${this.series.game === 'lol' ? '⚔️' : '🎯'} ${this.series.teamA.name} vs ${this.series.teamB.name}`,
        w / 2,
        cardY + 58
      );

      ctx.font = '600 13px "JetBrains Mono", monospace';
      ctx.fillStyle = getGameBadgeColors(this.series.game, this.isDark).accent;
      ctx.fillText(
        `⏳ ${formatCountdown(this.series.startTime)} · 🕒 ${formatLocalMatchTime(this.series.startTime)}`,
        w / 2,
        cardY + 96
      );

      ctx.font = '400 13px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = this.isDark ? '#94a3b8' : '#475569';
      ctx.fillText(
        this.series.status === 'upcoming'
          ? '📊 Los gráficos en vivo aparecerán cuando comience el Mapa 1.'
          : '📊 No hay telemetría detallada disponible para este mapa.',
        w / 2,
        cardY + 134,
        contentW - 40
      );

      this.maxScrollY = 0;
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

    // Apply scroll transform for clean overflow handling on compact screens
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, topOffset - 4, w, h - topOffset + 4);
    ctx.clip();
    ctx.translate(0, -this.scrollY);

    let cursorY = topOffset;
    this.barHitRects = [];

    // --- HEADER SUMMARY STRIP ---
    const headerH = 74;
    this.drawCard(padX, cursorY, contentW, headerH, 16);

    const gameEmoji = isLol ? '⚔️' : '🎯';
    const durText = this.map.durationLabel ? ` · ⏱️ ${this.map.durationLabel}` : '';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = this.isDark ? '#94a3b8' : '#64748b';
    ctx.fillText(
      `${gameEmoji} ${this.series.leagueName} · 🗺️ Mapa ${this.map.mapNumber}: ${this.map.mapName}${durText}`,
      padX + 16,
      cursorY + 23
    );

    const winCrownA = this.map.winnerSide === 'A' ? '👑 ' : '';
    const winCrownB = this.map.winnerSide === 'B' ? ' 👑' : '';
    ctx.font = '700 16px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = colorA;
    ctx.fillText(`${winCrownA}${this.series.teamA.shortName}`, padX + 16, cursorY + 50);

    const scoreBoxText = `${this.map.scoreA}  –  ${this.map.scoreB}`;
    ctx.font = '700 16px "JetBrains Mono", monospace';
    const teamAWidth = ctx.measureText(`${winCrownA}${this.series.teamA.shortName}   `).width + 8;
    ctx.fillStyle = this.isDark ? '#f8fafc' : '#0f172a';
    ctx.fillText(scoreBoxText, padX + 16 + teamAWidth, cursorY + 50);
    const scoreWidth = ctx.measureText(`${scoreBoxText}   `).width;
    ctx.font = '700 16px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = colorB;
    ctx.fillText(`${this.series.teamB.shortName}${winCrownB}`, padX + 16 + teamAWidth + scoreWidth, cursorY + 50);

    // Quick summary badges on right of header (if wide enough)
    const killsA = this.map.playersA.reduce((acc, p) => acc + p.kills, 0);
    const killsB = this.map.playersB.reduce((acc, p) => acc + p.kills, 0);
    if (contentW >= 540 && (killsA > 0 || killsB > 0)) {
      const goldA = this.map.playersA.reduce((acc, p) => acc + (p.primaryStat || 0), 0);
      const goldB = this.map.playersB.reduce((acc, p) => acc + (p.primaryStat || 0), 0);
      const summaryRight = isLol && (goldA > 0 || goldB > 0)
        ? `⚔️ ${killsA} vs ${killsB} Bajas   ·   💰 ${(goldA / 1000).toFixed(1)}k vs ${(goldB / 1000).toFixed(1)}k`
        : `⚔️ ${killsA} vs ${killsB} Bajas`;
      ctx.font = '600 12px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = this.isDark ? '#cbd5e1' : '#334155';
      ctx.fillText(summaryRight, padX + contentW - 16, cursorY + 48);
    }

    cursorY += headerH + 14;

    // --- PANEL 1: Economy Curve OR Team & Objectives Comparison ---
    if (hasCurve) {
      const chart1H = Math.max(210, Math.min(270, Math.round((h - topOffset) * 0.42)));
      this.drawCard(padX, cursorY, contentW, chart1H, 16);

      const curve = this.map.economyCurve;
      const maxAbs = Math.max(1000, ...curve.map((pt) => Math.abs(pt.diff)));
      const peakPt = curve.reduce((best, pt) => (Math.abs(pt.diff) > Math.abs(best.diff) ? pt : best), curve[0]);
      const peakLeader = peakPt.diff >= 0 ? this.series.teamA.shortName : this.series.teamB.shortName;

      ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = this.isDark ? '#f1f5f9' : '#0f172a';
      ctx.fillText(
        isLol ? '💰 Diferencial de oro por minuto' : '⚡ Ventaja económica por ronda',
        padX + 16,
        cursorY + 22
      );

      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = this.isDark ? '#94a3b8' : '#64748b';
      if (contentW >= 520) {
        ctx.fillText(
          `🔝 Máx: ${peakLeader} +${Math.abs(peakPt.diff).toLocaleString('es-ES')}`,
          padX + contentW - 175,
          cursorY + 22
        );
      }
      ctx.fillStyle = colorA;
      ctx.fillText(`▲ ${this.series.teamA.shortName}`, padX + contentW - 92, cursorY + 22);
      ctx.fillStyle = colorB;
      ctx.fillText(`▼ ${this.series.teamB.shortName}`, padX + contentW - 16, cursorY + 22);

      const plotX = padX + 58;
      const plotY = cursorY + 46;
      const plotW = Math.max(120, contentW - 82);
      const plotH = Math.max(96, chart1H - 76);
      this.curveBounds = {x: plotX, y: plotY, w: plotW, h: plotH};

      const zeroY = plotY + plotH / 2;

      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = this.isDark ? 'rgba(148, 163, 184, 0.28)' : 'rgba(100, 116, 139, 0.25)';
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
          ctx.fillText(p.data.label, p.x, plotY + plotH + 15);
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
        ctx.arc(anchor.x, anchor.y, 4.4, 0, Math.PI * 2);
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
        const tipText = `🕒 ${hp.data.label} · ${leader} +${Math.abs(hp.data.diff).toLocaleString('es-ES')}`;
        ctx.font = '600 11px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tipText).width + 20;
        const tx = Math.min(padX + contentW - tw - 10, Math.max(padX + 10, hp.x - tw / 2));
        const ty = plotY + 4;

        ctx.beginPath();
        ctx.roundRect(tx, ty, tw, 24, 8);
        ctx.fillStyle = this.isDark ? '#2a3346' : '#0f172a';
        ctx.fill();
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'center';
        ctx.fillText(tipText, tx + tw / 2, ty + 12);
      }

      cursorY += chart1H + 14;
    } else {
      this.curveBounds = {x: 0, y: 0, w: 0, h: 0};

      // --- ALTERNATIVE PANEL 1: Clean Team & Objectives Tug-of-War Comparison ---
      const compRows: ComparisonRow[] = [];
      const kA = this.map.playersA.reduce((s, p) => s + p.kills, 0);
      const kB = this.map.playersB.reduce((s, p) => s + p.kills, 0);
      if (kA > 0 || kB > 0) {
        compRows.push({emoji: '⚔️', label: 'Bajas', valA: kA, valB: kB, textA: String(kA), textB: String(kB)});
      }

      const pA = this.map.playersA.reduce((s, p) => s + (p.primaryStat || 0), 0);
      const pB = this.map.playersB.reduce((s, p) => s + (p.primaryStat || 0), 0);
      if (pA > 0 || pB > 0) {
        if (isLol) {
          compRows.push({
            emoji: '💰',
            label: 'Oro total',
            valA: pA,
            valB: pB,
            textA: `${(pA / 1000).toFixed(1)}k`,
            textB: `${(pB / 1000).toFixed(1)}k`,
          });
        } else {
          const avgA = Math.round(pA / Math.max(1, this.map.playersA.length));
          const avgB = Math.round(pB / Math.max(1, this.map.playersB.length));
          compRows.push({
            emoji: '⚡',
            label: 'ACS medio',
            valA: avgA,
            valB: avgB,
            textA: String(avgA),
            textB: String(avgB),
          });
        }
      }

      const dA = this.map.playersA.reduce((s, p) => s + (p.damage || 0), 0);
      const dB = this.map.playersB.reduce((s, p) => s + (p.damage || 0), 0);
      if (dA > 0 || dB > 0) {
        compRows.push({
          emoji: '💥',
          label: 'Daño',
          valA: dA,
          valB: dB,
          textA: dA >= 1000 ? `${(dA / 1000).toFixed(1)}k` : String(dA),
          textB: dB >= 1000 ? `${(dB / 1000).toFixed(1)}k` : String(dB),
        });
      }

      const objMap = new Map<string, {a: number; b: number}>();
      for (const o of this.map.objectivesSummary || []) {
        const cur = objMap.get(o.label) || {a: 0, b: 0};
        if (o.teamSide === 'A') cur.a = o.count;
        else cur.b = o.count;
        objMap.set(o.label, cur);
      }
      for (const [label, counts] of objMap.entries()) {
        if (compRows.length >= 6) break;
        compRows.push({
          emoji: getObjectiveEmoji(label),
          label,
          valA: counts.a,
          valB: counts.b,
          textA: String(counts.a),
          textB: String(counts.b),
        });
      }

      if (compRows.length > 0) {
        const compH = 56 + compRows.length * 32;
        this.drawCard(padX, cursorY, contentW, compH, 16);

        ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = this.isDark ? '#f1f5f9' : '#0f172a';
        ctx.fillText('🎯 Balance del mapa · Equipos y objetivos', padX + 16, cursorY + 22);

        ctx.font = '700 11px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.fillStyle = colorA;
        ctx.fillText(this.series.teamA.shortName, padX + contentW / 2 - 58, cursorY + 22);
        ctx.textAlign = 'left';
        ctx.fillStyle = colorB;
        ctx.fillText(this.series.teamB.shortName, padX + contentW / 2 + 58, cursorY + 22);

        const midX = padX + contentW / 2;
        const barAreaMaxW = Math.max(46, contentW / 2 - 118);

        compRows.forEach((row, idx) => {
          const ry = cursorY + 46 + idx * 32;
          const total = Math.max(1, row.valA + row.valB);
          const wA = (row.valA / total) * barAreaMaxW;
          const wB = (row.valB / total) * barAreaMaxW;

          // Center metric label
          ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = this.isDark ? '#cbd5e1' : '#334155';
          ctx.fillText(`${row.emoji} ${row.label}`, midX, ry + 10, 108);

          // Left track & bar (Team A)
          const trackAX = midX - 58 - barAreaMaxW;
          ctx.beginPath();
          ctx.roundRect(trackAX, ry + 4, barAreaMaxW, 12, 6);
          ctx.fillStyle = this.isDark ? 'rgba(52, 62, 82, 0.55)' : 'rgba(226, 232, 240, 0.8)';
          ctx.fill();
          if (wA > 0) {
            ctx.beginPath();
            ctx.roundRect(midX - 58 - Math.max(8, wA), ry + 4, Math.max(8, wA), 12, 6);
            ctx.fillStyle = colorA;
            ctx.fill();
          }
          ctx.font = '700 11px "JetBrains Mono", monospace';
          ctx.textAlign = 'right';
          ctx.fillStyle = this.isDark ? '#f1f5f9' : '#0f172a';
          ctx.fillText(row.textA, trackAX - 8, ry + 10);

          // Right track & bar (Team B)
          const trackBX = midX + 58;
          ctx.beginPath();
          ctx.roundRect(trackBX, ry + 4, barAreaMaxW, 12, 6);
          ctx.fillStyle = this.isDark ? 'rgba(52, 62, 82, 0.55)' : 'rgba(226, 232, 240, 0.8)';
          ctx.fill();
          if (wB > 0) {
            ctx.beginPath();
            ctx.roundRect(trackBX, ry + 4, Math.max(8, wB), 12, 6);
            ctx.fillStyle = colorB;
            ctx.fill();
          }
          ctx.textAlign = 'left';
          ctx.fillStyle = this.isDark ? '#f1f5f9' : '#0f172a';
          ctx.fillText(row.textB, trackBX + barAreaMaxW + 8, ry + 10);
        });

        cursorY += compH + 14;
      }
    }

    // --- PANEL 2: Clear Side-by-Side / Stacked Player Breakdown ---
    if (hasPlayers) {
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

      const formatShortMetric = (p: PlayerMatchStats) => {
        if (isLol) {
          if (hasDamage && p.damage != null) return `💥 ${(p.damage / 1000).toFixed(1)}k`;
          if (hasPrimary && p.primaryStat != null) return `💰 ${(p.primaryStat / 1000).toFixed(1)}k`;
          return `⚔️ ${p.kills}/${p.deaths}/${p.assists}`;
        }
        if (hasPrimary && p.primaryStat != null) return `⚡ ${Math.round(p.primaryStat)}`;
        if (hasDamage && p.damage != null) return `💥 ${Math.round(p.damage)}`;
        return `⚔️ ${p.kills}/${p.deaths}/${p.assists}`;
      };

      const panelTitle = isLol
        ? hasDamage
          ? '👥 Rendimiento por jugador · 💥 Daño y ⚔️ K/D/A'
          : hasPrimary
            ? '👥 Rendimiento por jugador · 💰 Oro y ⚔️ K/D/A'
            : '👥 Rendimiento por jugador · ⚔️ K/D/A'
        : hasPrimary
          ? '👥 Rendimiento por jugador · ⚡ ACS y ⚔️ K/D/A'
          : hasDamage
            ? '👥 Rendimiento por jugador · 💥 Daño y ⚔️ K/D/A'
            : '👥 Rendimiento por jugador · ⚔️ K/D/A';

      const maxStat = Math.max(1, ...allPlayers.map(metricValue));
      const isTwoCol = contentW >= 700;
      const rowH = 44;
      const teamHeaderH = 28;
      const rowsMax = Math.max(playersA.length, playersB.length, 1);

      const panelH = isTwoCol
        ? 54 + teamHeaderH + rowsMax * rowH + 14
        : 54 + (teamHeaderH + playersA.length * rowH + 12) + (teamHeaderH + playersB.length * rowH + 14);

      this.drawCard(padX, cursorY, contentW, panelH, 16);

      ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = this.isDark ? '#f1f5f9' : '#0f172a';
      ctx.fillText(panelTitle, padX + 16, cursorY + 24);

      const drawPlayerColumn = (
        teamName: string,
        teamShort: string,
        players: PlayerMatchStats[],
        colX: number,
        colY: number,
        colW: number,
        barColor: string
      ) => {
        ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillStyle = barColor;
        ctx.fillText(`🛡️ ${teamName}`, colX, colY + 12, colW);

        players.forEach((p, idx) => {
          const ry = colY + teamHeaderH + idx * rowH;
          const isHovered = this.hoveredBar?.player.id === p.id;
          const val = metricValue(p);
          const ratio = Math.max(0.06, Math.min(1, val / maxStat));

          // Row subtle container on hover
          if (isHovered) {
            ctx.beginPath();
            ctx.roundRect(colX - 6, ry, colW + 12, rowH - 4, 10);
            ctx.fillStyle = this.isDark ? 'rgba(52, 62, 82, 0.45)' : 'rgba(241, 245, 249, 0.9)';
            ctx.fill();
          }

          // Top line of player row: Name (Champ/Agent) on left, K/D/A + metric on right
          const champText = p.championOrAgent ? ` · ${p.championOrAgent}` : '';
          ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'left';
          ctx.fillStyle = this.isDark ? '#f1f5f9' : '#0f172a';
          ctx.fillText(`${p.name}${champText}`, colX, ry + 11, colW - 140);

          ctx.font = '600 11px "JetBrains Mono", monospace';
          ctx.textAlign = 'right';
          ctx.fillStyle = this.isDark ? '#cbd5e1' : '#334155';
          ctx.fillText(
            `${p.kills}/${p.deaths}/${p.assists}  ·  ${formatShortMetric(p)}`,
            colX + colW,
            ry + 11
          );

          // Bottom line of player row: Clean progress bar
          const barY = ry + 24;
          const barH = 9;
          ctx.beginPath();
          ctx.roundRect(colX, barY, colW, barH, 4.5);
          ctx.fillStyle = this.isDark ? 'rgba(30, 36, 50, 0.95)' : 'rgba(226, 232, 240, 0.85)';
          ctx.fill();

          ctx.beginPath();
          ctx.roundRect(colX, barY, Math.max(10, ratio * colW), barH, 4.5);
          ctx.fillStyle = barColor;
          ctx.globalAlpha = isHovered ? 1 : 0.82;
          ctx.fill();
          ctx.globalAlpha = 1;

          this.barHitRects.push({
            x: colX - 6,
            y: ry,
            w: colW + 12,
            h: rowH - 2,
            player: p,
            teamShort,
          });
        });
      };

      if (isTwoCol) {
        const innerGap = 32;
        const colW = (contentW - 32 - innerGap) / 2;
        const leftX = padX + 16;
        const rightX = leftX + colW + innerGap;
        const colTop = cursorY + 46;

        // Vertical divider
        ctx.beginPath();
        ctx.moveTo(leftX + colW + innerGap / 2, colTop);
        ctx.lineTo(leftX + colW + innerGap / 2, cursorY + panelH - 16);
        ctx.lineWidth = 1;
        ctx.strokeStyle = this.isDark ? 'rgba(52, 62, 82, 0.8)' : 'rgba(226, 232, 240, 0.9)';
        ctx.stroke();

        drawPlayerColumn(this.series.teamA.name, this.series.teamA.shortName, playersA, leftX, colTop, colW, colorA);
        drawPlayerColumn(this.series.teamB.name, this.series.teamB.shortName, playersB, rightX, colTop, colW, colorB);
      } else {
        const colW = contentW - 32;
        const colX = padX + 16;
        const colATop = cursorY + 46;
        const colBTop = colATop + teamHeaderH + playersA.length * rowH + 12;
        drawPlayerColumn(this.series.teamA.name, this.series.teamA.shortName, playersA, colX, colATop, colW, colorA);
        drawPlayerColumn(this.series.teamB.name, this.series.teamB.shortName, playersB, colX, colBTop, colW, colorB);
      }

      cursorY += panelH + 18;
    }

    const bottomPad = w < 1024 ? 92 : 24;
    this.maxScrollY = Math.max(0, cursorY + bottomPad - h);
    this.scrollY = Math.min(this.scrollY, this.maxScrollY);

    ctx.restore();

    // Floating player tooltip drawn in screen space above scroll clip
    if (this.hoveredBar && this.pointerX !== null && this.pointerY !== null) {
      const p = this.hoveredBar.player;
      const metricParts: string[] = [];
      if (p.primaryStat != null) {
        metricParts.push(isLol ? `💰 Oro ${p.primaryStat.toLocaleString('es-ES')}` : `⚡ ACS ${p.primaryStat}`);
      }
      if (p.damage != null) {
        metricParts.push(isLol ? `💥 Daño ${p.damage.toLocaleString('es-ES')}` : `💥 ADR ${p.damage}`);
      }
      if (p.secondaryStat != null) {
        metricParts.push(isLol ? `🌾 CS ${p.secondaryStat}` : `💎 Econ ${p.secondaryStat}`);
      }
      const champPart = p.championOrAgent ? ` (${p.championOrAgent})` : '';
      const suffix = metricParts.length ? ` · ${metricParts.join(' · ')}` : '';
      const label = `${this.hoveredBar.teamShort} · ${p.name}${champPart} · ⚔️ ${p.kills}/${p.deaths}/${p.assists}${suffix}`;
      ctx.font = '500 11px "JetBrains Mono", monospace';
      const tw = ctx.measureText(label).width + 22;
      const tx = Math.min(w - tw - 12, Math.max(12, this.pointerX - tw / 2));
      const ty = Math.max(topOffset, this.pointerY - 36);

      ctx.beginPath();
      ctx.roundRect(tx, ty, tw, 28, 8);
      ctx.fillStyle = this.isDark ? '#2a3346' : '#0f172a';
      ctx.fill();
      ctx.strokeStyle = this.isDark ? '#475569' : '#334155';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, tx + tw / 2, ty + 14);
    }

    ctx.restore();
  }

  public destroy(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.canvas.remove();
  }
}
