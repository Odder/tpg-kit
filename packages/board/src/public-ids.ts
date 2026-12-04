// What a player goes by on a published board.
//
// Any player can have a `discordUserId` on them, and an older bot player has an
// id that spells it out (`p-d-<digits>`; new ones are `p-b-<the bot's own id>`,
// and this masking stays as a safety net). Neither may reach a board: not as a
// player id, not inside a competitor key, not anywhere. Anyone with an account
// behind them goes by a keyed hash of it instead, the same one the live round's
// posts carry (`livePlayerId`), so a post and the board agree on who it is.
//
// The hash needs `await`, and buildSnapshot has to stay synchronous, so the
// publish paths work the ids out first (bakePublicIds) and hand them in. The
// inputs are remapped up front, so everything computed from them is public
// from the start, and competitor keys are rebuilt (their parts are sorted).

import { competitorKey, type NameOf } from '@tpg-kit/scoring';
import { livePlayerId, type LiveBoardInfo } from './live-feed';
import type { CompetitionFormat, HostLeaderboardRow, HostPlayer, HostRound, HostTeam, RoundMatch, RoundOutcome } from '@tpg-kit/scoring';
import type { ParsedThreadMessage } from '@tpg-kit/import';

export interface PublicIds {
  /** An internal player id → what the board calls them. Anyone else keeps their id. */
  byId: ReadonlyMap<string, string>;
  /** An internal player id → their id in the live round's posts. */
  live: ReadonlyMap<string, string>;
  /** The Discord accounts behind them, which must appear nowhere in what's published. */
  accounts: ReadonlySet<string>;
}

const BOT_ID_PREFIX = 'p-d-';
/** A username can be a Discord id: a numeric one pings for real (HostPlayer.username). */
const DISCORD_ID = /^\d{15,}$/;

/** A board's salt: 32 random bytes, base64url. Only ever minted outside an edit. */
export function mintBoardSalt(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** The players the board's rounds, roster and bracket seeds refer to. */
function referenced(rounds: readonly HostRound[], teams: readonly HostTeam[], format: CompetitionFormat): Set<string> {
  const seen = new Set<string>();
  const addId = (id: string) => {
    if (id) seen.add(id);
  };
  const addKey = (key: string | null | undefined) => key?.split('|').forEach(addId);
  const addTeams = (list: readonly HostTeam[] | undefined) => list?.forEach((team) => team.memberIds.forEach(addId));
  addTeams(teams);
  format.seeds?.forEach(addKey);
  for (const round of rounds) {
    addTeams(round.snapshot.teams);
    round.manualEliminations?.forEach((each) => addKey(each.key));
    for (const message of round.snapshot.threadMessages ?? []) message.entries.forEach((entry) => addId(entry.playerId));
    const outcome = round.outcome;
    if (!outcome) continue;
    outcome.eliminated.forEach(addKey);
    outcome.matches?.forEach((match) => [match.a, match.b, match.winner].forEach(addKey));
    for (const row of outcome.rows) {
      row.playerIds?.forEach(addId);
      row.scoreAs?.tiedWith?.forEach(addKey);
    }
  }
  return seen;
}

/** Works out what everyone on this board goes by. Before the bake, as hashing is async. */
export async function bakePublicIds(
  players: readonly Pick<HostPlayer, 'id' | 'discordUserId' | 'username'>[],
  rounds: readonly HostRound[],
  teams: readonly HostTeam[],
  format: CompetitionFormat,
  salt: string,
): Promise<PublicIds> {
  const known = new Map(players.map((player) => [player.id, player]));
  const byId = new Map<string, string>();
  const accounts = new Set<string>();
  for (const id of referenced(rounds, teams, format)) {
    const player = known.get(id);
    const numericName = player?.username && DISCORD_ID.test(player.username) ? player.username : undefined;
    const account = player?.discordUserId ?? (id.startsWith(BOT_ID_PREFIX) ? id.slice(BOT_ID_PREFIX.length) : numericName);
    if (!account) continue;
    byId.set(id, await livePlayerId(account, salt));
    accounts.add(account);
    if (numericName) accounts.add(numericName);
  }
  return { byId, live: byId, accounts };
}

export interface PublicInputs {
  rounds: HostRound[];
  teams: HostTeam[];
  format: CompetitionFormat;
  nameOf: NameOf;
  /** The round in play, when it's held back from the board. */
  inPlay?: HostRound;
}

/** The same competition, with every id it carries the one the board uses. */
export function toPublicInputs(input: PublicInputs, ids: PublicIds): PublicInputs {
  const { byId, accounts } = ids;
  const idOf = (id: string) => byId.get(id) ?? id;
  const keyOf = (key: string) => competitorKey(key.split('|').map(idOf));
  const spelledOut = [...accounts].filter((account) => DISCORD_ID.test(account));
  /**
   * A name that's a Discord id (a player known only by a numeric username), or a team's label with
   * one in it. So is any other run of digits that long, known account or not: the live feed drops
   * those too, so a round doesn't change who it names when it's scored.
   */
  const nameIn = (name: string) =>
    (accounts.has(name.trim()) ? 'A player' : spelledOut.reduce((text, account) => text.split(account).join('A player'), name)).replace(
      /\b\d{15,}\b/g,
      'A player',
    );
  const summaryIn = (text: string) => nameIn(text.replace(/p-d-\d+/g, (found) => byId.get(found) ?? found));

  const teamOf = (team: HostTeam): HostTeam => ({ ...team, memberIds: team.memberIds.map(idOf) });
  const matchOf = (match: RoundMatch): RoundMatch => ({
    ...match,
    a: keyOf(match.a),
    b: match.b === null ? null : keyOf(match.b),
    winner: match.winner === null ? null : keyOf(match.winner),
  });
  const rowOf = (row: HostLeaderboardRow): HostLeaderboardRow => ({
    ...row,
    name: nameIn(row.name),
    players: row.players.map(nameIn),
    playerIds: row.playerIds?.map(idOf),
    ...(row.scoreAs?.tiedWith ? { scoreAs: { ...row.scoreAs, tiedWith: row.scoreAs.tiedWith.map(keyOf) } } : {}),
  });
  const outcomeOf = (outcome: RoundOutcome): RoundOutcome => ({
    ...outcome,
    rows: outcome.rows.map(rowOf),
    eliminated: outcome.eliminated.map(keyOf),
    summary: summaryIn(outcome.summary),
    ...(outcome.matches ? { matches: outcome.matches.map(matchOf) } : {}),
  });
  const messageOf = (message: ParsedThreadMessage): ParsedThreadMessage => ({
    ...message,
    entries: message.entries.map((entry) => ({ ...entry, playerId: idOf(entry.playerId) })),
  });
  // Field by field, not a deep copy: a round's generator settings can be huge.
  const roundOf = (round: HostRound): HostRound => ({
    ...round,
    ...(round.manualEliminations ? { manualEliminations: round.manualEliminations.map((each) => ({ ...each, key: keyOf(each.key) })) } : {}),
    ...(round.outcome ? { outcome: outcomeOf(round.outcome) } : {}),
    snapshot: {
      ...round.snapshot,
      teams: (round.snapshot.teams ?? []).map(teamOf),
      threadMessages: (round.snapshot.threadMessages ?? []).map(messageOf),
    },
  });

  const backToInternal = new Map([...byId].map(([internal, shown]) => [shown, internal]));
  const nameOf: NameOf = (id) => {
    const internal = backToInternal.get(id);
    if (!internal) return nameIn(input.nameOf(id));
    const name = input.nameOf(internal);
    // Not in the registry: the resolver hands the id back, and that's no name.
    return name === internal ? id : nameIn(name);
  };

  return {
    rounds: input.rounds.map(roundOf),
    teams: input.teams.map(teamOf),
    format: input.format.seeds ? { ...input.format, seeds: input.format.seeds.map(keyOf) } : input.format,
    nameOf,
    ...(input.inPlay ? { inPlay: roundOf(input.inPlay) } : {}),
  };
}

/** The fields of a baked board that hold player ids or competitor keys. */
const ID_FIELDS = new Set(['key', 'a', 'b', 'winner', 'champion', 'playerIds', 'memberIds', 'manualEliminated', 'immune']);

/** Every player id on a baked board, and nothing anyone typed. */
function idsOnBoard(baked: unknown): string[] {
  const ids: string[] = [];
  const visit = (value: unknown, isId: boolean) => {
    if (typeof value === 'string') {
      if (isId) ids.push(value);
    } else if (Array.isArray(value)) {
      value.forEach((item) => visit(item, isId));
    } else if (value && typeof value === 'object') {
      for (const [field, inner] of Object.entries(value)) visit(inner, ID_FIELDS.has(field));
    }
  };
  visit(baked, false);
  const feed = (baked as { liveFeed?: Partial<LiveBoardInfo> } | null)?.liveFeed;
  ids.push(...Object.entries(feed?.players ?? {}).flat(), ...Object.keys(feed?.handGiven?.marks ?? {}));
  return ids;
}

/**
 * The last check before anything goes out. Everything above should have made
 * this impossible; if it ever isn't, a board that won't publish is the right
 * failure. Ids only: a nickname can say anything, and a player who calls
 * themselves "p-d-1" mustn't be able to stop every publish.
 */
export function assertNoDiscordIds(baked: unknown, ids: PublicIds | undefined): void {
  const spelledOut = [...(ids?.accounts ?? [])].filter((account) => DISCORD_ID.test(account));
  const leaked = idsOnBoard(baked).some((id) => /p-d-\d+/.test(id) || spelledOut.some((account) => id.includes(account)));
  if (leaked) throw new Error('Something on this board still has a Discord id in it, so I stopped before publishing. Please let me know.');
}
