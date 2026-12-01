import {
  getInitials,
  getMonogramPalette,
  QUICK_FOLLOW_TAGS,
} from '../constants';
import {formatCountdown, formatLocalMatchTime} from '../services/esportsService';
import {
  addCustomFollowTag,
  getFollows,
  toggleFollowTag,
} from '../services/storage';
import type {
  FollowEntry,
  MapBreakdown,
  MatchDetail,
  PlayerMatchStats,
  SeriesSummary,
} from '../types';

export interface MatchPanelOptions {
  container: HTMLElement;
  series: SeriesSummary;
  detail: MatchDetail | null;
  loading: boolean;
  fromBackup: boolean;
  isDark: boolean;
  selectedMapIndex: number;
  analyticsActive: boolean;
  onSelectMap: (index: number) => void;
  onToggleAnalytics: () => void;
  onBack: () => void;
  onLocateInBracket: (series: SeriesSummary) => void;
  onLocateInMap: (series: SeriesSummary) => void;
  onFollowChanged: (follows: FollowEntry[]) => void;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderMonogram(id: string, shortName: string, isDark: boolean): string {
  const pal = getMonogramPalette(id);
  const bg = isDark ? pal.bgDark : pal.bgLight;
  const text = isDark ? pal.textDark : pal.textLight;
  const border = isDark ? pal.borderDark : pal.borderLight;
  return `<span class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-bold tracking-tight border" style="background:${bg};color:${text};border-color:${border};">${escapeHtml(
    getInitials(shortName)
  )}</span>`;
}

function normalizeObjectiveLabel(label: string): string {
  const l = label.toLowerCase();
  if (l === 'destroyfortifier' || l.includes('fortifier')) return 'Fortificaciones';
  if (l === 'destroynexus' || l.includes('nexus')) return 'Nexo';
  return label;
}

function pickMapMvpId(map: MapBreakdown): string | null {
  const all = [...map.playersA, ...map.playersB];
  if (!all.length) return null;
  let best: PlayerMatchStats = all[0];
  let bestScore = -1;
  for (const p of all) {
    const score = (p.kills * 2 + p.assists) / Math.max(1, p.deaths);
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return bestScore > 0 ? best.id : null;
}

export function renderMatchPanelContent(opts: MatchPanelOptions): void {
  const {
    container,
    series,
    detail,
    loading,
    fromBackup,
    isDark,
    selectedMapIndex,
    analyticsActive,
  } = opts;

  const isLol = series.game === 'lol';
  const follows = getFollows();
  const seriesFollow = follows.find((f) => f.id === series.id && f.kind === 'series');
  const activeTags = seriesFollow?.tags || [];

  const maps = detail?.maps || [];
  const safeMapIdx = Math.max(0, Math.min(maps.length - 1, selectedMapIndex));
  const currentMap: MapBreakdown | null = maps[safeMapIdx] || null;
  const mapMvpId = currentMap ? pickMapMvpId(currentMap) : null;

  const statusLabel =
    series.status === 'live'
      ? 'EN VIVO'
      : series.status === 'finished'
        ? 'Finalizado'
        : formatCountdown(series.startTime);

  const deepLinkUrl = (() => {
    const url = new URL(window.location.href);
    url.searchParams.set('partido', series.id);
    return url.toString();
  })();

  const whatsappText = encodeURIComponent(
    `${series.leagueName}: ${series.teamA.name} ${series.scoreA} - ${series.scoreB} ${series.teamB.name} (${series.format}). Mira el desglose completo en Rito by XivIoT: ${deepLinkUrl}`
  );

  const teamScoreBlock =
    series.status === 'upcoming'
      ? `<span class="font-mono-tabular text-lg font-bold text-neutral-500 dark:text-neutral-400">vs</span>`
      : series.status === 'finished' && series.scoreA === 0 && series.scoreB === 0
        ? `<span class="font-mono-tabular text-sm font-semibold text-neutral-500 dark:text-neutral-400">Finalizado</span>`
        : `<span class="font-mono-tabular text-2xl font-bold tracking-tight text-neutral-950 dark:text-white">${series.scoreA} <span class="text-neutral-400 dark:text-neutral-500">-</span> ${series.scoreB}</span>`;

  const getMapAvailableStats = (map: MapBreakdown) => {
    const all = [...map.playersA, ...map.playersB];
    return {
      hasKda: all.some((p) => p.kills > 0 || p.deaths > 0 || p.assists > 0),
      hasPrimary: all.some((p) => p.primaryStat != null && p.primaryStat > 0),
      hasDamage: all.some((p) => p.damage != null && p.damage > 0),
      hasSecondary: all.some((p) => p.secondaryStat != null && p.secondaryStat > 0),
    };
  };

  const renderMapSummaryStrip = (map: MapBreakdown) => {
    const avail = getMapAvailableStats(map);
    const kA = map.playersA.reduce((s, p) => s + p.kills, 0);
    const kB = map.playersB.reduce((s, p) => s + p.kills, 0);
    const pA = map.playersA.reduce((s, p) => s + (p.primaryStat || 0), 0);
    const pB = map.playersB.reduce((s, p) => s + (p.primaryStat || 0), 0);
    const dA = map.playersA.reduce((s, p) => s + (p.damage || 0), 0);
    const dB = map.playersB.reduce((s, p) => s + (p.damage || 0), 0);

    const metrics: Array<{label: string; value: string}> = [];
    if (kA > 0 || kB > 0) {
      metrics.push({label: 'Bajas totales', value: `${kA} – ${kB}`});
    }
    if (avail.hasPrimary && (pA > 0 || pB > 0)) {
      metrics.push({
        label: isLol ? 'Oro total' : 'ACS medio',
        value: isLol
          ? `${(pA / 1000).toFixed(1)}k – ${(pB / 1000).toFixed(1)}k`
          : `${Math.round(pA / Math.max(1, map.playersA.length))} – ${Math.round(
              pB / Math.max(1, map.playersB.length)
            )}`,
      });
    }
    if (avail.hasDamage && (dA > 0 || dB > 0)) {
      metrics.push({
        label: 'Daño total',
        value: isLol
          ? `${(dA / 1000).toFixed(1)}k – ${(dB / 1000).toFixed(1)}k`
          : `${Math.round(dA)} – ${Math.round(dB)}`,
      });
    }

    if (metrics.length === 0) return '';

    const gridColsClass =
      metrics.length === 1 ? 'grid-cols-1' : metrics.length === 2 ? 'grid-cols-2' : 'grid-cols-3';

    return `
      <div class="grid ${gridColsClass} gap-2">
        ${metrics
          .map(
            (c) => `
          <div class="rounded-xl bg-neutral-50 dark:bg-[#1c1c1c] border border-neutral-200 dark:border-neutral-800 px-3 py-2.5 text-center">
            <div class="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">${escapeHtml(c.label)}</div>
            <div class="font-mono-tabular text-xs font-bold text-neutral-950 dark:text-white mt-0.5">${escapeHtml(
              c.value
            )}</div>
          </div>
        `
          )
          .join('')}
      </div>
    `;
  };

  const renderPlayersTable = (map: MapBreakdown, side: 'A' | 'B') => {
    const team = side === 'A' ? series.teamA : series.teamB;
    const players = side === 'A' ? map.playersA : map.playersB;
    if (!players.length) return '';

    const avail = getMapAvailableStats(map);
    const isWinner = map.winnerSide === side;
    const colPrimary = isLol ? 'Oro' : 'ACS';
    const colSecondary = isLol ? 'CS' : 'Econ';

    const formatPrimary = (val: number | null) => {
      if (val == null) return '–';
      return isLol ? `${(val / 1000).toFixed(1)}k` : String(Math.round(val));
    };

    const formatDamage = (val: number | null) => {
      if (val == null) return '–';
      return isLol ? `${(val / 1000).toFixed(1)}k` : String(Math.round(val));
    };

    const formatSecondary = (val: number | null) => {
      if (val == null) return '–';
      return String(Math.round(val));
    };

    return `
      <div class="space-y-2">
        <div class="flex items-center justify-between text-xs font-semibold text-neutral-950 dark:text-neutral-100">
          <span>${escapeHtml(team.name)}${isWinner ? ' · Ganador' : ''}</span>
          <span class="font-mono-tabular text-neutral-500 dark:text-neutral-400">${
            isLol ? `${side === 'A' ? map.scoreA : map.scoreB} bajas` : `${side === 'A' ? map.scoreA : map.scoreB} rondas`
          }</span>
        </div>
        <div class="overflow-x-auto no-scrollbar rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0f0f0f]">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="border-b border-neutral-200 dark:border-neutral-800 text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                <th class="py-2.5 pl-3 pr-2">Jugador</th>
                ${avail.hasKda ? `<th class="py-2.5 px-2 text-right">K/D/A</th>` : ''}
                ${avail.hasPrimary ? `<th class="py-2.5 px-2 text-right">${colPrimary}</th>` : ''}
                ${avail.hasDamage ? `<th class="py-2.5 px-2 text-right">Daño</th>` : ''}
                ${avail.hasSecondary ? `<th class="py-2.5 pl-2 pr-3 text-right">${colSecondary}</th>` : ''}
              </tr>
            </thead>
            <tbody class="divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
              ${players
                .map((p) => {
                  const subParts = [p.championOrAgent, p.role].filter(Boolean) as string[];
                  const isMvp = mapMvpId === p.id;
                  return `
                  <tr class="hover:bg-neutral-100/70 dark:hover:bg-[#1c1c1c] transition duration-150">
                    <td class="py-2.5 pl-3 pr-2">
                      <div class="font-semibold text-neutral-950 dark:text-neutral-100 whitespace-nowrap flex items-center gap-1.5">
                        <span>${escapeHtml(p.name)}</span>
                        ${
                          isMvp
                            ? `<span class="font-mono-tabular text-[10px] font-bold text-neutral-950 dark:text-white" title="Mejor rendimiento del mapa">· MVP</span>`
                            : ''
                        }
                      </div>
                      ${
                        subParts.length
                          ? `<div class="text-[11px] text-neutral-500 dark:text-neutral-400 whitespace-nowrap">${escapeHtml(
                              subParts.join(' · ')
                            )}</div>`
                          : ''
                      }
                    </td>
                    ${
                      avail.hasKda
                        ? `<td class="py-2.5 px-2 text-right font-mono-tabular text-neutral-900 dark:text-neutral-100 whitespace-nowrap">${p.kills}/${p.deaths}/${p.assists}</td>`
                        : ''
                    }
                    ${
                      avail.hasPrimary
                        ? `<td class="py-2.5 px-2 text-right font-mono-tabular font-semibold text-neutral-950 dark:text-white whitespace-nowrap">${formatPrimary(
                            p.primaryStat
                          )}</td>`
                        : ''
                    }
                    ${
                      avail.hasDamage
                        ? `<td class="py-2.5 px-2 text-right font-mono-tabular text-neutral-600 dark:text-neutral-300 whitespace-nowrap">${formatDamage(
                            p.damage
                          )}</td>`
                        : ''
                    }
                    ${
                      avail.hasSecondary
                        ? `<td class="py-2.5 pl-2 pr-3 text-right font-mono-tabular text-neutral-500 dark:text-neutral-400 whitespace-nowrap">${formatSecondary(
                            p.secondaryStat
                          )}</td>`
                        : ''
                    }
                  </tr>
                `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  };

  const renderObjectivesSummary = (map: MapBreakdown) => {
    const objs = map.objectivesSummary || [];
    if (!objs.length) return '';

    const byLabel = new Map<string, {a: number; b: number}>();
    for (const o of objs) {
      const cleanLabel = normalizeObjectiveLabel(o.label);
      const cur = byLabel.get(cleanLabel) || {a: 0, b: 0};
      if (o.teamSide === 'A') cur.a += o.count;
      else cur.b += o.count;
      byLabel.set(cleanLabel, cur);
    }

    return `
      <div class="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
        <div class="flex items-center justify-between text-xs">
          <h3 class="font-semibold text-neutral-950 dark:text-neutral-100">Objetivos del mapa</h3>
          <span class="font-mono-tabular text-[11px] text-neutral-500 dark:text-neutral-400">${escapeHtml(
            series.teamA.shortName
          )} vs ${escapeHtml(series.teamB.shortName)}</span>
        </div>
        <div class="divide-y divide-neutral-100 dark:divide-neutral-800 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0f0f0f] text-xs">
          ${Array.from(byLabel.entries())
            .map(
              ([label, counts]) => `
              <div class="flex items-center justify-between px-3 py-2.5">
                <span class="font-mono-tabular font-bold w-8 text-left text-neutral-950 dark:text-white">${counts.a}</span>
                <span class="text-neutral-600 dark:text-neutral-300 font-medium">${escapeHtml(label)}</span>
                <span class="font-mono-tabular font-bold w-8 text-right text-neutral-950 dark:text-white">${counts.b}</span>
              </div>
            `
            )
            .join('')}
        </div>
      </div>
    `;
  };

  const renderEventsSection = (map: MapBreakdown) => {
    if (!map.events.length) return '';

    return `
      <div class="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
        <h3 class="text-xs font-semibold text-neutral-950 dark:text-neutral-100">Cronología del mapa</h3>
        <ol class="divide-y divide-neutral-100 dark:divide-neutral-800">
          ${map.events
            .map((ev) => {
              const teamShort = ev.teamSide === 'A' ? series.teamA.shortName : series.teamB.shortName;
              return `
                <li class="py-2.5 flex items-start gap-3 text-xs">
                  <span class="font-mono-tabular text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 pt-0.5 w-14 shrink-0">${escapeHtml(
                    ev.timeLabel
                  )}</span>
                  <div class="min-w-0 flex-1">
                    <div class="font-semibold text-neutral-950 dark:text-neutral-100">
                      ${escapeHtml(teamShort)} · ${escapeHtml(ev.title)}
                    </div>
                    <div class="text-neutral-500 dark:text-neutral-400 leading-relaxed">${escapeHtml(ev.detail)}</div>
                  </div>
                </li>
              `;
            })
            .join('')}
        </ol>
      </div>
    `;
  };

  container.innerHTML = `
    <div class="divide-y divide-neutral-200 dark:divide-neutral-800">
      <!-- Top back & quick stage actions -->
      <div class="p-4 flex items-center justify-between gap-2">
        <button
          type="button"
          data-action="back"
          class="min-h-[44px] px-3.5 inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#1c1c1c] text-xs font-semibold text-neutral-950 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800 active:scale-[0.98] transition duration-150 whitespace-nowrap shrink-0"
        >
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
          <span>Volver</span>
        </button>

        <div class="flex items-center gap-1.5">
          <button
            type="button"
            data-action="locate-bracket"
            class="min-h-[44px] px-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171717] text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-[#1c1c1c] active:scale-[0.98] transition duration-150 whitespace-nowrap shrink-0"
          >
            Cuadro
          </button>
          <button
            type="button"
            data-action="locate-map"
            class="min-h-[44px] px-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171717] text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-[#1c1c1c] active:scale-[0.98] transition duration-150 whitespace-nowrap shrink-0"
          >
            Sede
          </button>
        </div>
      </div>

      <!-- Matchup Hero Section -->
      <div class="p-4 space-y-3">
        <div class="flex items-center justify-between gap-2 text-xs text-neutral-500 dark:text-neutral-400">
          <span class="font-medium truncate">${escapeHtml(series.tournamentName)} · ${escapeHtml(series.roundLabel)}</span>
          <span class="font-mono-tabular shrink-0">${escapeHtml(series.format)}</span>
        </div>

        <div class="flex items-center justify-between gap-3 py-1">
          <div class="flex items-center gap-2.5 min-w-0 flex-1">
            ${renderMonogram(series.teamA.id, series.teamA.shortName, isDark)}
            <div class="min-w-0">
              <div class="text-sm font-bold text-neutral-950 dark:text-white truncate">${escapeHtml(
                series.teamA.name
              )}</div>
              <div class="text-[11px] text-neutral-500 dark:text-neutral-400">${escapeHtml(series.teamA.region)}</div>
            </div>
          </div>

          <div class="shrink-0 text-center px-2">
            ${teamScoreBlock}
            <div class="mt-0.5 font-mono-tabular text-[11px] font-semibold ${
              series.status === 'live'
                ? 'text-neutral-950 dark:text-white'
                : 'text-neutral-500 dark:text-neutral-400'
            }">${escapeHtml(statusLabel)}</div>
          </div>

          <div class="flex items-center justify-end gap-2.5 min-w-0 flex-1 text-right">
            <div class="min-w-0">
              <div class="text-sm font-bold text-neutral-950 dark:text-white truncate">${escapeHtml(
                series.teamB.name
              )}</div>
              <div class="text-[11px] text-neutral-500 dark:text-neutral-400">${escapeHtml(series.teamB.region)}</div>
            </div>
            ${renderMonogram(series.teamB.id, series.teamB.shortName, isDark)}
          </div>
        </div>

        <div class="pt-1 flex items-center justify-between gap-2 text-xs text-neutral-500 dark:text-neutral-400">
          <span>${escapeHtml(series.city)} · <span class="font-mono-tabular">${escapeHtml(
            formatLocalMatchTime(series.startTime)
          )}</span></span>
          <span>${fromBackup ? 'Respaldo local' : 'Actualizado'}</span>
        </div>

        <!-- Analytics Toggle + Share row -->
        <div class="pt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-action="toggle-analytics"
            class="flex-1 min-h-[44px] px-3.5 rounded-xl text-xs font-semibold transition duration-150 active:scale-[0.98] whitespace-nowrap ${
              analyticsActive
                ? 'bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200'
                : 'border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#1c1c1c] text-neutral-950 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }"
          >
            ${analyticsActive ? 'Ocultar gráficos' : 'Ver gráficos del mapa'}
          </button>

          <a
            href="https://wa.me/?text=${whatsappText}"
            target="_blank"
            rel="noopener noreferrer"
            class="min-h-[44px] px-3.5 inline-flex items-center justify-center rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171717] text-xs font-semibold text-neutral-950 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-[#1c1c1c] active:scale-[0.98] transition duration-150 whitespace-nowrap"
          >
            WhatsApp
          </a>

          <button
            type="button"
            data-action="copy-link"
            class="min-h-[44px] px-3.5 inline-flex items-center justify-center rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171717] text-xs font-semibold text-neutral-950 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-[#1c1c1c] active:scale-[0.98] transition duration-150 whitespace-nowrap"
          >
            Copiar enlace
          </button>
        </div>
      </div>

      <!-- Follow & Quick Tags -->
      <div class="p-4 space-y-3">
        <div class="flex items-center justify-between">
          <h3 class="text-xs font-semibold text-neutral-950 dark:text-neutral-100">Seguir serie y etiquetas</h3>
          ${
            activeTags.length > 0
              ? `<span class="font-mono-tabular text-[11px] text-neutral-500 dark:text-neutral-400">${activeTags.length} guardadas</span>`
              : ''
          }
        </div>
        <div class="flex flex-wrap gap-1.5">
          ${QUICK_FOLLOW_TAGS.map((tag) => {
            const active = activeTags.includes(tag);
            return `
              <button
                type="button"
                data-follow-tag="${escapeHtml(tag)}"
                class="min-h-[44px] px-3 rounded-xl border text-xs font-medium transition duration-150 active:scale-[0.98] mono-filter ${
                  active
                    ? 'border-neutral-900 dark:border-white bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200'
                    : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#1c1c1c] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }"
              >
                ${escapeHtml(tag)}
              </button>
            `;
          }).join('')}
          ${activeTags
            .filter((t) => !QUICK_FOLLOW_TAGS.includes(t as (typeof QUICK_FOLLOW_TAGS)[number]))
            .map(
              (custom) => `
              <button
                type="button"
                data-follow-tag="${escapeHtml(custom)}"
                class="min-h-[44px] px-3 rounded-xl border border-neutral-900 dark:border-white bg-neutral-900 text-white dark:bg-white dark:text-neutral-950 text-xs font-medium hover:opacity-90 active:scale-[0.98] transition duration-150 mono-filter"
                title="Pulsa para quitar etiqueta"
              >
                ${escapeHtml(custom)} ×
              </button>
            `
            )
            .join('')}
        </div>

        <form data-action="custom-tag-form" class="flex items-center gap-2">
          <input
            type="text"
            name="customTag"
            maxlength="28"
            placeholder="Etiqueta personalizada (ej. Revancha)"
            class="flex-1 min-h-[44px] px-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0f0f0f] text-xs text-neutral-950 dark:text-neutral-100 placeholder:text-neutral-500 dark:placeholder:text-neutral-400 focus:outline-none focus:border-neutral-900 dark:focus:border-white"
          />
          <button
            type="submit"
            class="min-h-[44px] px-4 rounded-xl bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200 text-xs font-semibold active:scale-[0.98] transition duration-150 whitespace-nowrap"
          >
            Guardar
          </button>
        </form>
      </div>

      <!-- Map Tabs + Organized Breakdown -->
      <div class="p-4">
        ${
          loading
            ? `<div class="py-10 flex flex-col items-center justify-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                <span class="h-5 w-5 rounded-full border-2 border-neutral-300 dark:border-neutral-700 border-t-neutral-900 dark:border-t-white rito-spinner"></span>
                <span>Cargando desglose por mapa...</span>
              </div>`
            : maps.length === 0
              ? `<div class="py-6 text-center space-y-1.5">
                  <div class="text-sm font-semibold text-neutral-950 dark:text-neutral-100">${
                    series.status === 'upcoming' ? 'Serie aún por comenzar' : 'Sin desglose detallado disponible'
                  }</div>
                  <p class="text-xs text-neutral-500 dark:text-neutral-400">${
                    series.status === 'upcoming'
                      ? 'Cuando arranque el Mapa 1 verás aquí el marcador completo y las estadísticas disponibles.'
                      : 'No se registraron datos detallados por mapa para esta serie.'
                  }</p>
                </div>`
              : `
                <div class="space-y-4">
                  <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                    ${maps
                      .map(
                        (m, idx) => `
                        <button
                          type="button"
                          data-map-index="${idx}"
                          class="min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition duration-150 active:scale-[0.98] ${
                            idx === safeMapIdx
                              ? 'border-neutral-900 dark:border-white bg-neutral-900 text-white dark:bg-white dark:text-neutral-950'
                              : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#1c1c1c] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                          }"
                        >
                          Mapa ${m.mapNumber}
                        </button>
                      `
                      )
                      .join('')}
                  </div>

                  ${
                    currentMap
                      ? `
                        <div class="space-y-4">
                          <div class="flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400">
                            <span class="font-semibold text-neutral-950 dark:text-neutral-100">${escapeHtml(currentMap.mapName)}</span>
                            ${
                              currentMap.durationLabel
                                ? `<span class="font-mono-tabular">${escapeHtml(currentMap.durationLabel)}</span>`
                                : ''
                            }
                          </div>

                          ${renderMapSummaryStrip(currentMap)}

                          ${
                            currentMap.playersA.length === 0 && currentMap.playersB.length === 0
                              ? `<div class="py-3 text-xs text-neutral-500 dark:text-neutral-400">
                                  Marcador registrado (${currentMap.scoreA} - ${currentMap.scoreB}). No hay estadísticas individuales por jugador disponibles para este mapa.
                                </div>`
                              : `<div class="space-y-4">
                                  ${renderPlayersTable(currentMap, 'A')}
                                  ${renderPlayersTable(currentMap, 'B')}
                                </div>`
                          }

                          ${renderObjectivesSummary(currentMap)}

                          ${renderEventsSection(currentMap)}
                        </div>
                      `
                      : ''
                  }
                </div>
              `
        }
      </div>
    </div>
  `;

  container.querySelector('[data-action="back"]')?.addEventListener('click', opts.onBack);
  container
    .querySelector('[data-action="locate-bracket"]')
    ?.addEventListener('click', () => opts.onLocateInBracket(series));
  container
    .querySelector('[data-action="locate-map"]')
    ?.addEventListener('click', () => opts.onLocateInMap(series));
  container
    .querySelector('[data-action="toggle-analytics"]')
    ?.addEventListener('click', opts.onToggleAnalytics);

  const copyBtn = container.querySelector<HTMLButtonElement>('[data-action="copy-link"]');
  copyBtn?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(deepLinkUrl);
      copyBtn.textContent = 'Copiado';
      setTimeout(() => {
        copyBtn.textContent = 'Copiar enlace';
      }, 2000);
    } catch {
      copyBtn.textContent = 'Enlace listo';
    }
  });

  const baseFollow = {
    id: series.id,
    kind: 'series' as const,
    label: `${series.teamA.shortName} vs ${series.teamB.shortName}`,
    sublabel: `${series.leagueName} · ${series.roundLabel}`,
    game: series.game,
  };

  container.querySelectorAll<HTMLButtonElement>('[data-follow-tag]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tag = btn.getAttribute('data-follow-tag');
      if (!tag) return;
      const updated = toggleFollowTag(baseFollow, tag);
      opts.onFollowChanged(updated);
      renderMatchPanelContent(opts);
    });
  });

  const form = container.querySelector<HTMLFormElement>('[data-action="custom-tag-form"]');
  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = form.querySelector<HTMLInputElement>('input[name="customTag"]');
    const val = input?.value.trim() || '';
    if (!val) return;
    const updated = addCustomFollowTag(baseFollow, val);
    opts.onFollowChanged(updated);
    renderMatchPanelContent(opts);
  });

  container.querySelectorAll<HTMLButtonElement>('[data-map-index]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-map-index') || 0);
      opts.onSelectMap(idx);
    });
  });
}
