// A context's next season: a context of its own, with this one's settings and players and no rounds
// yet. The season before it stays as it was, with its rounds and its board. Pure: the dialog shows what
// `nextSeason` says, and the store's command saves what `newSeasonConfig` makes.

import { currentRoundOf, defaultFairDrawTimeAt, emptySnapshot, type StoredConfig } from '@tpg-kit/browser/host';
import type { HostConfig, HostTeam } from '@tpg-kit/scoring';

export interface NextSeason {
  season: number;
  name: string;
  /** The number after the last round played: where the count carries on. */
  continuesAt: number;
}

/** A season in a context's name: "TPG Season 3", "TPG S3". */
const NAMED_SEASON = /\b(season\s*|s)(\d+)\b/i;

/**
 * What comes after this season, or null while it has no round played (locked, or with submissions):
 * a round that was only set up ahead doesn't count, so the next season can have its number.
 */
export function nextSeason(c: Pick<HostConfig, 'name' | 'season' | 'rounds'>): NextSeason | null {
  const played = (c.rounds ?? []).filter((r) => r.status === 'locked' || (r.snapshot.threadMessages ?? []).length > 0);
  if (played.length === 0) return null;
  const named = NAMED_SEASON.exec(c.name);
  const season = (c.season ?? (named ? Number(named[2]) : 1)) + 1;
  return {
    season,
    name: named ? c.name.replace(NAMED_SEASON, (_, word: string) => word + season) : `${c.name} Season ${season}`,
    continuesAt: Math.max(...played.map((r) => r.index)) + 1,
  };
}

/** The roster with everyone back on it: a gauntlet takes players off as they're knocked out. */
function fullRoster(c: StoredConfig): HostTeam[] {
  const teams = structuredClone(c.teams ?? []);
  for (const round of c.rounds ?? []) {
    for (const key of round.outcome?.eliminated ?? []) {
      const out = key.split('|').filter((id) => !teams.some((t) => t.memberIds.includes(id)));
      const was = round.snapshot.teams.find((t) => out.some((id) => t.memberIds.includes(id)));
      if (!was) continue;
      const team = teams.find((t) => t.id === was.id);
      if (team) team.memberIds.push(...out);
      else teams.push({ ...structuredClone(was), memberIds: out });
    }
  }
  return teams;
}

export interface NewSeason {
  newId: string;
  roundId: string;
  season: number;
  name: string;
  /** 1 to start over, or `continuesAt` to carry on the count. */
  firstRoundNumber: number;
}

/** The new season's context: `c` without what belongs to the season it was. */
export function newSeasonConfig(c: StoredConfig, to: NewSeason, now: number): StoredConfig {
  // Its board, its game on the bot, and a roster closed once that season was under way stay behind.
  const { published: _board, botLink: _game, lockRoster: _closed, firstRoundNumber: _first, ...settings } = structuredClone(c);
  const config: StoredConfig = { ...settings, id: to.newId, name: to.name, season: to.season, teams: fullRoster(c) };
  if (to.firstRoundNumber > 1) config.firstRoundNumber = to.firstRoundNumber;
  delete config.format?.seeds;

  const snapshot = emptySnapshot(config);
  // As for any next round: the Fair Draw preference, never a commitment or a proof.
  if (currentRoundOf(c)?.snapshot.fairDraw?.enabled) snapshot.fairDraw = { enabled: true, drawTimeUtc: defaultFairDrawTimeAt(now), seed: '' };
  config.rounds = [{ id: to.roundId, index: to.firstRoundNumber, status: 'active', snapshot }];
  config.currentRoundId = to.roundId;
  return config;
}
