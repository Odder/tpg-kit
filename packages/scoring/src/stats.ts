/**
 * A handful of human-friendly highlights for a competition's Scoreboard,
 * computed from the locked rounds. Pure → unit-tested.
 */

import { competitorKey, formatCompetitors, effectiveSeeds, bracketChampion, nameMap, lowerIsBetter } from './formats';
import type { CompetitionFormat, HostRound, HostTeam } from './types';

export interface StatItem {
  label: string;
  value: string;
  detail?: string;
}

const fmt = (n: number) =>
  Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export function competitionStats(rounds: HostRound[], format: CompetitionFormat, teams: HostTeam[]): StatItem[] {
  const locked = rounds.filter((r) => r.status === 'locked' && r.outcome);
  if (locked.length === 0) return [];

  // Lower-wins (golf) scoring flips every "best" to the smallest value.
  const lowerWins = lowerIsBetter(locked[locked.length - 1].snapshot.scoring);
  const better = (a: number, b: number) => (lowerWins ? a < b : a > b);
  const SEED = lowerWins ? Infinity : -Infinity;

  const items: StatItem[] = [{ label: 'Rounds played', value: String(locked.length) }];

  const totals = new Map<string, number>();
  const appears = new Map<string, number>();
  const names = new Map<string, string>();
  let bestSingle = { name: '', points: SEED, round: 0 };

  for (const r of locked) {
    for (const row of r.outcome!.rows) {
      const k = competitorKey(row.players.length ? row.players : [row.name]);
      names.set(k, row.name);
      totals.set(k, (totals.get(k) ?? 0) + row.points);
      appears.set(k, (appears.get(k) ?? 0) + 1);
      if (better(row.points, bestSingle.points)) bestSingle = { name: row.name, points: row.points, round: r.index };
    }
  }

  items.push({ label: 'Competitors', value: String(names.size) });

  let leaderTotal = SEED;
  for (const t of totals.values()) if (better(t, leaderTotal)) leaderTotal = t;
  // Equal totals share the lead — name them all (the standings tie them too).
  const leaders = [...totals].filter(([, t]) => Math.abs(t - leaderTotal) < 1e-9).map(([k]) => names.get(k) ?? k);
  if (leaders.length > 0) {
    items.push({
      label: format.mode === 'tournament' ? 'Most points' : leaders.length > 1 ? 'Joint leaders' : 'Leader',
      value: leaders.length <= 2 ? leaders.join(' & ') : `${leaders[0]} +${leaders.length - 1}`,
      detail: `${fmt(leaderTotal)} pts`,
    });
  }

  if (Number.isFinite(bestSingle.points)) {
    items.push({ label: 'Best round', value: bestSingle.name, detail: `${fmt(bestSingle.points)} pts · R${bestSingle.round}` });
  }

  let bestAvg = { name: '', avg: SEED };
  for (const [k, t] of totals) {
    const a = t / (appears.get(k) || 1);
    if (better(a, bestAvg.avg)) bestAvg = { name: names.get(k) ?? k, avg: a };
  }
  if (Number.isFinite(bestAvg.avg)) {
    items.push({ label: 'Best average', value: bestAvg.name, detail: `${fmt(bestAvg.avg)} pts/round` });
  }

  // Format-specific highlight.
  if (format.mode === 'gauntlet') {
    const elim = locked.reduce((s, r) => s + r.outcome!.eliminated.length, 0);
    items.push({ label: 'Eliminated', value: String(elim) });
  } else if (format.mode === 'tournament') {
    const teamMode = locked[locked.length - 1].snapshot.scoring.teamMode ?? 'individual';
    const competitors = formatCompetitors(format, teams, teamMode);
    const champ = bracketChampion(
      effectiveSeeds(format, competitors),
      locked.filter((r) => (r.outcome?.matches?.length ?? 0) > 0),
    );
    const champName = champ ? (nameMap(competitors).get(champ) ?? champ) : null;
    items.push(champName ? { label: 'Champion', value: champName } : { label: 'Status', value: 'In progress' });
  } else if (format.mode === 'swiss' || format.mode === 'group') {
    const matches = locked.reduce((s, r) => s + (r.outcome?.matches?.filter((m) => m.b !== null).length ?? 0), 0);
    items.push({ label: 'Matches played', value: String(matches) });
  }

  return items;
}
