/**
 * Whole-competition export: cumulative standings followed by every locked
 * round's leaderboard, as a single copyable/downloadable document. Per-round
 * leaderboards reuse the host's own export template (the same renderer behind
 * the Submissions "Copy"/"Download" buttons), so round tables match the rest
 * of the tool. Single-round export just calls `hostLeaderboardCustom` /
 * `hostLeaderboardKML` directly — no wrapper needed here.
 */

import type { CompetitionFormat, HostRound, RoundSnapshot, ScoreTarget } from '@tpg-kit/scoring';
import { formatLabel, type Standings } from '@tpg-kit/scoring';
import { competitionKML, type RoundKML } from '@tpg-kit/kml';
import { parseCoordinate } from '@tpg-kit/geo';
import { hostLeaderboardCustom, DEFAULT_EXPORT_FORMAT, defaultExportContext, type ExportFormat, type ExportContext } from '@tpg-kit/format';
import { distanceUnit } from '@tpg-kit/shell/settings';

/** Thousands-separated integer, locale-independent. */
function fmt(n: number): string {
  return Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function competitionToText(
  name: string,
  lockedRounds: HostRound[],
  standings: Standings,
  format: CompetitionFormat,
  rowFormat: ExportFormat = DEFAULT_EXPORT_FORMAT,
  ctx: ExportContext = defaultExportContext({ unit: distanceUnit() }),
): string {
  const out: string[] = [];
  out.push(`# ${name} — ${formatLabel(format)}`);
  out.push(`${standings.roundCount} round${standings.roundCount === 1 ? '' : 's'} played`);
  out.push('');
  out.push('## Standings');
  if (standings.rows.length === 0) {
    out.push('No results yet.');
  } else {
    for (const r of standings.rows) {
      const tag = r.eliminatedRound ? ` (out R${r.eliminatedRound})` : '';
      out.push(`${r.rank}. ${r.name} — ${fmt(r.total)} pts${tag}`);
    }
  }

  for (const round of lockedRounds) {
    if (!round.outcome) continue;
    out.push('');
    out.push(`## Round ${round.index}${round.name ? ` — ${round.name}` : ''}`);
    if (round.outcome.summary) out.push(round.outcome.summary);
    const body = hostLeaderboardCustom(round.outcome.rows, rowFormat, ctx);
    if (body.trim()) out.push(body);
  }

  return out.join('\n') + '\n';
}

/** Parse a locked round's stored target inputs back into scorable targets. */
function snapshotTargets(snap: RoundSnapshot): ScoreTarget[] {
  const out: ScoreTarget[] = [];
  for (const t of snap.targets) {
    const coord = parseCoordinate(t.input);
    if (!coord) continue;
    out.push({ coord, lineEnd: t.lineEndInput ? parseCoordinate(t.lineEndInput) : null });
  }
  return out;
}

/**
 * Whole-competition KML: every locked round as its own top-level folder (→ one
 * Google My Maps layer per round). Player screenshots are never embedded here.
 */
export function competitionToKML(name: string, lockedRounds: HostRound[]): string {
  const rounds: RoundKML[] = lockedRounds
    .filter((r) => r.outcome)
    .map((r) => ({
      label: `Round ${r.index}${r.name ? ` — ${r.name}` : ''}`,
      rows: r.outcome!.rows,
      targets: snapshotTargets(r.snapshot),
      mode: r.snapshot.targetMode,
      circleRadius: r.snapshot.circleRadius,
    }));
  return competitionKML(name, rounds);
}
