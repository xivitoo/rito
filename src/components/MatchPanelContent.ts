import {
  getGameBadgeColors,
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
  MatchEvent,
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

function getEventIconAndColor(ev: MatchEvent, isDark: boolean): {icon: string; colorClass: string} {
  switch (ev.type) {
    case 'first_blood':
      return {icon: '•', colorClass: isDark ? 'text-[#fda4af]' : 'text-rose-700'};
    case 'dragon':
      return {icon: '•', colorClass: isDark ? 'text-[#fde68a]' : 'text-amber-700'};
    case 'baron':
      return {icon: '•', colorClass: isDark ? 'text-[#c4b5fd]' : 'text-indigo-700'};
    case 'tower':
      return {icon: '•', colorClass: isDark ? 'text-[#93c5fd]' : 'text-sky-700'};
    case 'spike_plant':
      return {icon: '•', colorClass: isDark ? 'text-[#fda4af]' : 'text-rose-700'};
    case 'spike_defuse':
      return {icon: '•', colorClass: isDark ? 'text-[#6ee7b7]' : 'text-cyan-700'};
    case 'eco_round':
      return {icon: '•', colorClass: isDark ? 'text-[#fde68a]' : 'text-amber-700'};
    case 'ace':
      return {icon: '•', colorClass: isDark ? 'text-[#fda4af]' : 'text-rose-700'};
    default:
      return {icon: '•', colorClass: isDark ? 'text-[#93c5fd]' : 'text-sky-700'};
  }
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
  const gameColors = getGameBadgeColors(series.game, isDark);
  const follows = getFollows();
  const seriesFollow = follows.find((f) => f.id === series.id && f.kind === 'series');
  const activeTags = seriesFollow?.tags || [];

  const maps = detail?.maps || [];
  const safeMapIdx = Math.max(0, Math.min(maps.length - 1, selectedMapIndex));
  const currentMap: MapBreakdown | null = maps[safeMapIdx] || null;
  const mapMvpId = currentMap ? pickMapMvpId(currentMap) : null;

  const statusLabel =
    series.status === 'live'
      ? '🔴 En vivo'
      : series.status === 'finished'
        ? 'Finalizado'
        : formatCountdown(series.startTime);

  const deepLinkUrl = (() => {
    const url = new URL(window.location.href);
    url.searchParams.set('partido', series.id);
    return url.toString();
  })();

  const whatsappText = encodeURIComponent(
    `${series.leagueName}: ${series.teamA.name} ${series.scoreA} - ${series.scoreB} ${series.teamB.name} (${series.format}). Mira el desglose completo en rito: ${deepLinkUrl}`
  );

  const teamScoreBlock =
    series.status === 'upcoming'
      ? `<span class="font-mono-tabular text-lg font-bold text-slate-500 dark:text-slate-400">vs</span>`
      : series.status === 'finished' && series.scoreA === 0 && series.scoreB === 0
        ? `<span class="font-mono-tabular text-sm font-semibold text-slate-500 dark:text-slate-400">Finalizado</span>`
        : `<span class="font-mono-tabular text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">${series.scoreA} <span class="text-slate-400 dark:text-slate-500">-</span> ${series.scoreB}</span>`;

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

    const cards: Array<{label: string; value: string}> = [];
    if (kA > 0 || kB > 0) {
      cards.push({label: 'Bajas totales', value: `${kA} – ${kB}`});
    }
    if (avail.hasPrimary && (pA > 0 || pB > 0)) {
      cards.push({
        label: isLol ? 'Oro total' : 'ACS medio',
        value: isLol
          ? `${(pA / 1000).toFixed(1)}k – ${(pB / 1000).toFixed(1)}k`
          : `${Math.round(pA / Math.max(1, map.playersA.length))} – ${Math.round(
              pB / Math.max(1, map.playersB.length)
            )}`,
      });
    }
    if (avail.hasDamage && (dA > 0 || dB > 0)) {
      cards.push({
        label: 'Daño total',
        value: isLol
          ? `${(dA / 1000).toFixed(1)}k – ${(dB / 1000).toFixed(1)}k`
          : `${Math.round(dA)} – ${Math.round(dB)}`,
      });
    }

    if (cards.length === 0) return '';

    const gridColsClass =
      cards.length === 1 ? 'grid-cols-1' : cards.length === 2 ? 'grid-cols-2' : 'grid-cols-3';

    return `
      <div class="grid ${gridColsClass} gap-2">
        ${cards
          .map(
            (c) => `
          <div class="rounded-xl border border-slate-200/80 dark:border-[#343e52] bg-slate-50/70 dark:bg-[#1e2432]/70 px-3 py-2 text-center">
            <div class="text-[10px] font-medium text-slate-500 dark:text-slate-400">${escapeHtml(c.label)}</div>
            <div class="font-mono-tabular text-xs font-bold text-slate-900 dark:text-slate-100 mt-0.5">${escapeHtml(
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
    if (!players.length) {
      return '';
    }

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
        <div class="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200">
          <span>${escapeHtml(team.name)}${isWinner ? ' · Ganador' : ''}</span>
          <span class="font-mono-tabular text-slate-500 dark:text-slate-400">${
            isLol ? `${side === 'A' ? map.scoreA : map.scoreB} bajas` : `${side === 'A' ? map.scoreA : map.scoreB} rondas`
          }</span>
        </div>
        <div class="overflow-x-auto no-scrollbar rounded-xl border border-slate-200/80 dark:border-[#343e52] bg-slate-50/70 dark:bg-[#1e2432]/70">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="border-b border-slate-200/80 dark:border-[#343e52] text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <th class="py-2 pl-3 pr-2">Jugador</th>
                ${avail.hasKda ? `<th class="py-2 px-2 text-right">K/D/A</th>` : ''}
                ${avail.hasPrimary ? `<th class="py-2 px-2 text-right">${colPrimary}</th>` : ''}
                ${avail.hasDamage ? `<th class="py-2 px-2 text-right">Daño</th>` : ''}
                ${avail.hasSecondary ? `<th class="py-2 pl-2 pr-3 text-right">${colSecondary}</th>` : ''}
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200/60 dark:divide-[#343e52]/70 text-xs">
              ${players
                .map((p) => {
                  const subParts = [p.championOrAgent, p.role].filter(Boolean) as string[];
                  const isMvp = mapMvpId === p.id;
                  return `
                  <tr class="hover:bg-slate-100/70 dark:hover:bg-[#2a3346]/60 transition-colors">
                    <td class="py-2 pl-3 pr-2">
                      <div class="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap flex items-center gap-1.5">
                        <span>${escapeHtml(p.name)}</span>
                        ${
                          isMvp
                            ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-[#2a3346] text-amber-800 dark:text-[#fde68a]" title="Mejor rendimiento del mapa">MVP</span>`
                            : ''
                        }
                      </div>
                      ${
                        subParts.length
                          ? `<div class="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">${escapeHtml(
                              subParts.join(' · ')
                            )}</div>`
                          : ''
                      }
                    </td>
                    ${
                      avail.hasKda
                        ? `<td class="py-2 px-2 text-right font-mono-tabular text-slate-800 dark:text-slate-200 whitespace-nowrap">${p.kills}/${p.deaths}/${p.assists}</td>`
                        : ''
                    }
                    ${
                      avail.hasPrimary
                        ? `<td class="py-2 px-2 text-right font-mono-tabular font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">${formatPrimary(
                            p.primaryStat
                          )}</td>`
                        : ''
                    }
                    ${
                      avail.hasDamage
                        ? `<td class="py-2 px-2 text-right font-mono-tabular text-slate-600 dark:text-slate-300 whitespace-nowrap">${formatDamage(
                            p.damage
                          )}</td>`
                        : ''
                    }
                    ${
                      avail.hasSecondary
                        ? `<td class="py-2 pl-2 pr-3 text-right font-mono-tabular text-slate-500 dark:text-slate-400 whitespace-nowrap">${formatSecondary(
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
      <div class="rounded-2xl border border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#242c3c] p-3.5 space-y-2.5">
        <div class="flex items-center justify-between text-xs">
          <h3 class="font-semibold text-slate-800 dark:text-slate-100">Objetivos del mapa</h3>
          <span class="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">${escapeHtml(
            series.teamA.shortName
          )} vs ${escapeHtml(series.teamB.shortName)}</span>
        </div>
        <div class="space-y-1.5 text-xs">
          ${Array.from(byLabel.entries())
            .map(
              ([label, counts]) => `
              <div class="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-slate-50/70 dark:bg-[#1e2432]/65">
                <span class="font-mono-tabular font-bold w-8 text-left text-slate-900 dark:text-slate-100">${counts.a}</span>
                <span class="text-slate-600 dark:text-slate-300 font-medium">${escapeHtml(label)}</span>
                <span class="font-mono-tabular font-bold w-8 text-right text-slate-900 dark:text-slate-100">${counts.b}</span>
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
      <div class="rounded-2xl border border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#242c3c] p-4 space-y-3">
        <h3 class="text-xs font-semibold text-slate-800 dark:text-slate-100">Cronología del mapa</h3>
        <ol class="space-y-2.5">
          ${map.events
            .map((ev) => {
              const meta = getEventIconAndColor(ev, isDark);
              const teamShort = ev.teamSide === 'A' ? series.teamA.shortName : series.teamB.shortName;
              return `
                <li class="flex items-start gap-2.5 text-xs">
                  <span class="font-mono-tabular text-[11px] font-semibold text-slate-500 dark:text-slate-400 pt-0.5 w-14 shrink-0">${escapeHtml(
                    ev.timeLabel
                  )}</span>
                  <span class="shrink-0 pt-0.5 ${meta.colorClass}" aria-hidden="true">${meta.icon}</span>
                  <div class="min-w-0 flex-1">
                    <div class="font-semibold text-slate-900 dark:text-slate-100">
                      <span class="${meta.colorClass}">${escapeHtml(teamShort)}</span> · ${escapeHtml(ev.title)}
                    </div>
                    <div class="text-slate-600 dark:text-slate-300 leading-relaxed">${escapeHtml(ev.detail)}</div>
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
    <div class="p-4 space-y-5">
      <!-- Top back & quick stage actions -->
      <div class="flex items-center justify-between gap-2">
        <button
          type="button"
          data-action="back"
          class="min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-[#343e52] bg-slate-50 dark:bg-[#2a3346] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#323d54] active:scale-[0.98] transition focus-visible:outline-2 focus-visible:outline-sky-500 whitespace-nowrap shrink-0"
        >
          ← Volver
        </button>

        <div class="flex items-center gap-1.5">
          <button
            type="button"
            data-action="locate-bracket"
            class="min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-[#343e52] bg-white dark:bg-[#2a3346] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#323d54] active:scale-[0.98] transition whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-sky-500"
          >
            Ver cuadro
          </button>
          <button
            type="button"
            data-action="locate-map"
            class="min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-[#343e52] bg-white dark:bg-[#2a3346] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#323d54] active:scale-[0.98] transition whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-sky-500"
          >
            Ver sede
          </button>
        </div>
      </div>

      <!-- Matchup Hero Card -->
      <div class="rounded-2xl border border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#242c3c] p-4 space-y-3">
        <div class="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span class="font-medium truncate">${escapeHtml(series.tournamentName)} · ${escapeHtml(series.roundLabel)}</span>
          <span class="font-mono-tabular shrink-0">${escapeHtml(series.format)}</span>
        </div>

        <div class="flex items-center justify-between gap-3 py-1">
          <div class="flex items-center gap-2.5 min-w-0 flex-1">
            ${renderMonogram(series.teamA.id, series.teamA.shortName, isDark)}
            <div class="min-w-0">
              <div class="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">${escapeHtml(
                series.teamA.name
              )}</div>
              <div class="text-[11px] text-slate-500 dark:text-slate-400">${escapeHtml(series.teamA.region)}</div>
            </div>
          </div>

          <div class="shrink-0 text-center px-2">
            ${teamScoreBlock}
            <div class="mt-0.5 text-[11px] font-semibold" style="color:${gameColors.accent};">${escapeHtml(statusLabel)}</div>
          </div>

          <div class="flex items-center justify-end gap-2.5 min-w-0 flex-1 text-right">
            <div class="min-w-0">
              <div class="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">${escapeHtml(
                series.teamB.name
              )}</div>
              <div class="text-[11px] text-slate-500 dark:text-slate-400">${escapeHtml(series.teamB.region)}</div>
            </div>
            ${renderMonogram(series.teamB.id, series.teamB.shortName, isDark)}
          </div>
        </div>

        <div class="pt-2 border-t border-slate-200/70 dark:border-[#343e52] flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>${escapeHtml(series.city)} · <span class="font-mono-tabular">${escapeHtml(
            formatLocalMatchTime(series.startTime)
          )}</span></span>
          <span>${fromBackup ? 'Respaldo local' : 'Actualizado'}</span>
        </div>
      </div>

      <!-- Analytics Toggle + Share row -->
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-action="toggle-analytics"
          class="flex-1 min-h-[40px] px-3 rounded-xl border text-xs font-semibold transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-sky-500 whitespace-nowrap ${
            analyticsActive
              ? 'border-sky-600/60 dark:border-[#93c5fd]/60 bg-sky-50 dark:bg-[#2a3346] text-sky-800 dark:text-[#93c5fd]'
              : 'border-slate-200 dark:border-[#343e52] bg-white dark:bg-[#2a3346] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#323d54]'
          }"
        >
          ${analyticsActive ? 'Ocultar gráficos' : 'Ver gráficos del mapa'}
        </button>

        <a
          href="https://wa.me/?text=${whatsappText}"
          target="_blank"
          rel="noopener noreferrer"
          class="min-h-[40px] px-3 inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-[#343e52] bg-white dark:bg-[#2a3346] text-xs font-semibold text-emerald-700 dark:text-[#6ee7b7] hover:bg-slate-100 dark:hover:bg-[#323d54] active:scale-[0.98] transition focus-visible:outline-2 focus-visible:outline-sky-500 whitespace-nowrap"
        >
          WhatsApp
        </a>

        <button
          type="button"
          data-action="copy-link"
          class="min-h-[40px] px-3 inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-[#343e52] bg-white dark:bg-[#2a3346] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#323d54] active:scale-[0.98] transition focus-visible:outline-2 focus-visible:outline-sky-500 whitespace-nowrap"
        >
          Copiar enlace
        </button>
      </div>

      <!-- Follow & Quick Tags -->
      <div class="rounded-2xl border border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#242c3c] p-3.5 space-y-3">
        <div class="flex items-center justify-between">
          <h3 class="text-xs font-semibold text-slate-700 dark:text-slate-200">Seguir serie y etiquetas</h3>
          ${
            activeTags.length > 0
              ? `<span class="text-[11px] text-slate-500 dark:text-slate-400">${activeTags.length} guardadas</span>`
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
                class="min-h-[34px] px-2.5 rounded-lg border text-xs font-medium transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-sky-500 ${
                  active
                    ? 'border-amber-600/50 dark:border-[#fde68a]/60 bg-amber-50 dark:bg-[#2a3346] text-amber-800 dark:text-[#fde68a]'
                    : 'border-slate-200 dark:border-[#343e52] bg-slate-50 dark:bg-[#1e2432] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#2a3346]'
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
                class="min-h-[34px] px-2.5 rounded-lg border border-sky-600/50 dark:border-[#93c5fd]/60 bg-sky-50 dark:bg-[#2a3346] text-xs font-medium text-sky-800 dark:text-[#93c5fd] hover:opacity-90 active:scale-[0.98] transition"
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
            class="flex-1 h-9 px-3 rounded-xl border border-slate-200 dark:border-[#343e52] bg-slate-50 dark:bg-[#1e2432] text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 dark:focus:border-[#93c5fd]"
          />
          <button
            type="submit"
            class="h-9 px-3.5 rounded-xl border border-slate-200 dark:border-[#343e52] bg-slate-900 dark:bg-[#2a3346] text-xs font-semibold text-white dark:text-[#93c5fd] hover:bg-slate-800 dark:hover:bg-[#323d54] active:scale-[0.98] transition focus-visible:outline-2 focus-visible:outline-sky-500 whitespace-nowrap"
          >
            Guardar
          </button>
        </form>
      </div>

      <!-- Map Tabs + Organized Breakdown -->
      ${
        loading
          ? `<div class="py-10 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span class="h-5 w-5 rounded-full border-2 border-slate-300 dark:border-slate-600 border-t-sky-600 dark:border-t-[#93c5fd] rito-spinner"></span>
              <span>Cargando desglose por mapa...</span>
            </div>`
          : maps.length === 0
            ? `<div class="rounded-2xl border border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#242c3c] p-5 text-center space-y-1.5">
                <div class="text-sm font-semibold text-slate-800 dark:text-slate-100">${
                  series.status === 'upcoming' ? 'Serie aún por comenzar' : 'Sin desglose detallado disponible'
                }</div>
                <p class="text-xs text-slate-500 dark:text-slate-400">${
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
                        class="min-h-[36px] px-3 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-sky-500 ${
                          idx === safeMapIdx
                            ? 'border-sky-600/60 dark:border-[#93c5fd]/60 bg-sky-50 dark:bg-[#2a3346] text-sky-800 dark:text-[#93c5fd]'
                            : 'border-slate-200 dark:border-[#343e52] bg-white dark:bg-[#242c3c] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#2a3346]'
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
                        <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                          <span class="font-semibold text-slate-800 dark:text-slate-100">${escapeHtml(currentMap.mapName)}</span>
                          ${
                            currentMap.durationLabel
                              ? `<span class="font-mono-tabular">${escapeHtml(currentMap.durationLabel)}</span>`
                              : ''
                          }
                        </div>

                        ${renderMapSummaryStrip(currentMap)}

                        ${
                          currentMap.playersA.length === 0 && currentMap.playersB.length === 0
                            ? `<div class="rounded-2xl border border-slate-200/80 dark:border-[#343e52] bg-white dark:bg-[#242c3c] p-4 text-xs text-slate-500 dark:text-slate-400">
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
