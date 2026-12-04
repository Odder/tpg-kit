// The live round on a public board, scored in the visitor's browser.
//
// A scored round is baked by the host. The round in play is baked as its targets
// alone, and its posts are only a list (see live-feed.ts), so the board works out
// the rest itself, with the Host tool's own engine and never a copy of its maths:
// `foldLiveRound` rebuilds the host's rounds from what the board carries, feeds the posts to
// `computeRoundOutcome`, and bakes the result with `buildSnapshot` — the same
// path a host-published live round takes, so a provisional cut here is the one
// the host would see. `live.test.ts` pins that ("fold = publish").
//
// What each post means comes from the Host tool too: it's waiting or verified
// (BOT_DECISION), and which one counts is the round's dedupe rule. A late post
// counts like any other: the Host tool only flags it for the host's review, and
// a host who turns it down takes it out of the feed.

import { BOT_DECISION } from './bot-read';
import { targetsFromBot } from './bot-read';
import { competitorKey, normalizeName } from '@tpg-kit/scoring';
import { computeRoundOutcome, isPairingMode, roundLeaderboard, type StandingsRow } from '@tpg-kit/scoring';
import type { ScoringOptions } from '@tpg-kit/scoring';
import type { CompetitionFormat, HostRound, HostTeam, ManualElimination, RoundSnapshot, ScoringSettings } from '@tpg-kit/scoring';
import type { GenerationSettings } from '@tpg-kit/targets';
import type { ParsedThreadMessage } from '@tpg-kit/import';
import type { LiveFeed, LiveHandGiven, LivePost, LiveRound } from './live-feed';
import { buildSnapshot, competitorColor, rowKey, type LeaderboardSnapshot, type SnapshotRound, type SnapshotRow } from './snapshot';

// ─── Distance-only rounds ────────────────────────────────────

const DISTANCE_ONLY = new WeakSet<SnapshotRound>();

/**
 * A live round the board can only order by distance: the host hid the Scoring
 * page, so the rules stayed off the board. Its rows have no points to show.
 */
export function isDistanceOnly(round: SnapshotRound): boolean {
  return DISTANCE_ONLY.has(round);
}

// ─── What the board knows about who's who ────────────────────

const fold = (name: string): string => normalizeName(name) || name.trim().toLowerCase();

const standingsRows = (snapshot: LeaderboardSnapshot): StandingsRow[] =>
  snapshot.standings.kind === 'standard' || snapshot.standings.kind === 'gauntlet' ? snapshot.standings.rows : [];

/** Every player id the board can name, canonical names last so they win. */
function boardNames(snapshot: LeaderboardSnapshot): Map<string, string> {
  const names = new Map<string, string>();
  for (const row of standingsRows(snapshot)) if (!row.key.includes('|')) names.set(row.key, row.name);
  for (const c of snapshot.competitors) if (!c.key.includes('|')) names.set(c.key, c.name);
  for (const round of snapshot.rounds) {
    for (const row of round.rows) {
      row.playerIds?.forEach((id, i) => {
        if (row.players[i]) names.set(id, row.players[i]);
      });
    }
  }
  return names;
}

interface Post extends LivePost {
  /** This board's id for whoever it's for. */
  who: string;
}

/** Work out who each post is for. Newcomers join `names`, so the engine can name them. */
function identify(posts: readonly LivePost[], aliases: Record<string, string>, names: Map<string, string>): Post[] {
  const byName = new Map<string, string>();
  const shared = new Set<string>();
  for (const [id, name] of names) {
    const key = fold(name);
    if (!key) continue;
    if (byName.has(key)) shared.add(key);
    else byName.set(key, id);
  }
  /**
   * A keyed id the board hasn't heard of. A competition restored on another device has its
   * players under their older ids until the bot links them again, so the one player of that
   * name still under an older id is this person. Someone already keyed is somebody else.
   */
  const notYetKeyed = (post: LivePost): string | undefined => {
    const key = fold(post.name);
    const named = key && !shared.has(key) ? byName.get(key) : undefined;
    return named && !named.startsWith('p-h-') ? named : undefined;
  };
  return posts.flatMap((post) => {
    const keyed = post.player ? (aliases[post.player] ?? post.player) : undefined;
    const who = keyed ? (names.has(keyed) ? keyed : (notYetKeyed(post) ?? keyed)) : (byName.get(fold(post.name)) ?? fold(post.name));
    if (!who) return [];
    if (!names.has(who)) names.set(who, post.name);
    return [{ ...post, who }];
  });
}

// ─── Posts → the Host tool's submissions ─────────────────────

const atMs = (post: LivePost): number => Date.parse(post.at) || 0;

/**
 * The round's thread, oldest post first: the order the dedupe rule reads. A post
 * with several coordinates is one message again, per player — except where one
 * message is what makes a pair (a midpoint with no roster), where it's the whole
 * post and whoever isn't its first player reads as tagged.
 */
function threadOf(posts: readonly Post[], scoring: ScoringSettings, teams: readonly HostTeam[]): ParsedThreadMessage[] {
  const mode = scoring.teamMode ?? 'individual';
  const rosterTeams = mode !== 'individual' && teams.length > 0;
  const paired = !rosterTeams && (mode === 'all' || scoring.scorer === 'midpoint');

  const groups = new Map<string, Post[]>();
  for (const post of [...posts].sort((a, b) => atMs(a) - atMs(b))) {
    const key = paired ? post.at : `${post.at}␟${post.who}`;
    groups.set(key, [...(groups.get(key) ?? []), post]);
  }

  return [...groups.values()].map((group) => {
    const [first] = group;
    return {
      id: first.id,
      fingerprint: first.id,
      username: first.name,
      timestamp: first.at,
      body: '',
      imageUrls: [],
      hasImageIndicator: true,
      source: 'bot' as const,
      ...BOT_DECISION[group.every((post) => post.verified) ? 'verified' : 'seen'],
      entries: group.map((post) => ({
        playerId: post.who,
        player: post.name,
        coord: { lat: post.lat, lng: post.lon },
        sourceLine: '',
        viaMention: post.who !== first.who,
      })),
    };
  });
}

/**
 * Put back what the host gave the round in play by hand. It's baked by
 * competitor and lives on a message here, so each goes on the competitor's first
 * message: the engine then reads back exactly what the host's own bake would.
 */
function applyHandGiven(thread: ParsedThreadMessage[], given: LiveHandGiven): void {
  const firstOf = (key: string) => {
    const ids = new Set(key.split('|'));
    return thread.find((message) => message.entries.some((entry) => ids.has(entry.playerId)));
  };
  for (const [key, marks] of Object.entries(given.marks)) {
    const first = firstOf(key);
    if (first) first.bonuses = { ...marks };
  }
  for (const key of given.immune) {
    const first = firstOf(key);
    if (first) first.immune = true;
  }
}

/**
 * Who has a post still waiting that counts. Which posts count is the dedupe
 * rule's call, so the engine answers it, one player at a time: a post someone
 * has since replaced is no reason to mark their row.
 */
function playersWaiting(snap: RoundSnapshot, posts: readonly Post[]): Set<string> {
  const spot = (id: string, lat: number, lng: number) => `${id}␟${lat},${lng}`;
  const waiting = new Set(posts.filter((post) => !post.verified).map((post) => spot(post.who, post.lat, post.lon)));
  const out = new Set<string>();
  if (waiting.size === 0) return out;
  const perPlayer: RoundSnapshot = {
    ...snap,
    teams: [],
    scoring: { ...snap.scoring, scorer: 'closest', teamMode: 'individual', formula: { terms: [] } },
  };
  for (const row of roundLeaderboard(perPlayer)) {
    const [id] = row.playerIds;
    if (row.sourceCoords.some((c) => waiting.has(spot(id, c.lat, c.lng)))) out.add(id);
  }
  return out;
}

// ─── The board → the Host tool's rounds ──────────────────────

/** The round's targets as stored inputs. The bot's kinds, read the way the Host tool reads them. */
function targetInputs(round: LiveRound, baked: SnapshotRound | undefined): Pick<RoundSnapshot, 'targets' | 'targetMode' | 'circleRadius'> {
  const read = targetsFromBot(
    round.targets.map((target, position) => ({
      id: String(position),
      position,
      geometry: target,
      ...(target.type === 'point' && target.ext ? { ext: target.ext } : {}),
    })),
  );
  const fromFeed = read.targets.length > 0;
  const targets = fromFeed ? read.targets : (baked?.targets ?? []);
  return {
    targets: targets.map((t) => ({
      input: `${t.coord.lat}, ${t.coord.lng}`,
      lineEndInput: t.lineEnd ? `${t.lineEnd.lat}, ${t.lineEnd.lng}` : '',
    })),
    targetMode: fromFeed ? read.mode : (baked?.targetMode ?? 'point'),
    circleRadius: fromFeed ? (read.radiusKm ?? 0) : (baked?.targets.find((t) => t.radius != null)?.radius ?? 0),
  };
}

/** A scored round as the engine needs it: who scored what, and who it cut. */
function priorRound(round: SnapshotRound, standings: readonly StandingsRow[], shell: RoundSnapshot): HostRound {
  const nameOfKey = new Map(standings.map((s) => [s.key, s.name]));
  return {
    id: `prior-${round.index}`,
    index: round.index,
    status: 'locked',
    snapshot: shell,
    outcome: {
      rows: round.rows.map((row) => {
        const key = rowKey(row);
        return {
          name: nameOfKey.get(key) ?? row.name,
          players: row.players,
          playerIds: row.playerIds?.length ? row.playerIds : [key],
          coord: row.coord,
          sourceCoords: row.sourceCoords,
          distanceKm: row.distanceKm,
          rank: row.rank,
          points: row.points,
          breakdown: [],
          imageUrls: [],
        };
      }),
      // Standings carry the round NUMBER each competitor went out in, hand-picked exits included.
      eliminated: standings.filter((s) => s.eliminatedRound === round.index).map((s) => s.key),
      summary: round.summary,
      ...(round.matches ? { matches: round.matches } : {}),
    },
  };
}

/** With no published rules, the only thing the board can say about a round. */
function distanceSummary(rows: readonly SnapshotRow[], scorer: LeaderboardSnapshot['scorer']): string {
  if (rows.length === 0) return 'No submissions yet.';
  return `${rows[0].name} is ${scorer === 'furthest' ? 'furthest' : 'closest'} so far.`;
}

// ─── The fold ────────────────────────────────────────────────

/**
 * The board with its live round folded in. Pure, and safe to call on every
 * read: returns `snapshot` itself when there's nothing to fold, so the scored
 * board stays exactly as published. `options.isLand` is the land check the engine scores
 * with (the app passes its own; see scoreSandbox).
 */
export function foldLiveRound(snapshot: LeaderboardSnapshot, feed: LiveFeed | null | undefined, options: ScoringOptions = {}): LeaderboardSnapshot {
  const info = snapshot.liveFeed;
  const live = feed?.round;
  if (!info || !live || feed?.paused || snapshot.status === 'final') return snapshot;
  const baked = snapshot.rounds.find((r) => r.botRoundId === live.id);
  if (baked && !baked.live) return snapshot; // the host has already scored it
  // The bot has started another round while one the host published mid-play is
  // still unfinished here. Its cuts are provisional, so nothing can be scored
  // on top of them: the board stays as the host left it until they finish it.
  // One with no rows has decided nothing, so it steps aside (see `foldRound`).
  if (snapshot.rounds.some((r) => r.live && r !== baked && r.rows.length > 0)) return snapshot;

  // The feed is outside data, read while the page renders: whatever's odd about
  // it must never cost anyone the scored board.
  try {
    return foldRound(snapshot, info, live, baked, options);
  } catch (error) {
    console.warn('[tpg] Couldn’t work out the live round', error);
    return snapshot;
  }
}

function foldRound(
  snapshot: LeaderboardSnapshot,
  info: NonNullable<LeaderboardSnapshot['liveFeed']>,
  live: LiveRound,
  baked: SnapshotRound | undefined,
  options: ScoringOptions,
): LeaderboardSnapshot {
  const published = snapshot.scoring;
  const rules = published?.current;
  // The board has no seed list for a pairing format, so it can show the round's
  // submissions but can't play out its matches: those stay with the host.
  const decides = !!published && !isPairingMode(published.format.mode);
  const format: CompetitionFormat = decides ? { ...published.format } : { mode: 'standard' };
  const scoring: ScoringSettings = rules ?? {
    scorer: snapshot.scorer,
    formula: { terms: [] },
    dedupe: 'last',
    ties: { mode: 'standard', tolerance: 0, unit: 'km' },
    teamMode: 'individual',
    lowerWins: false,
  };

  const standings = standingsRows(snapshot);
  const nameOfKey = new Map(standings.map((s) => [s.key, s.name]));
  const teams: HostTeam[] = !rules
    ? []
    : info.teams.map((team, i) => {
        const name = team.name?.trim() || nameOfKey.get(competitorKey(team.memberIds));
        return { id: `team-${i}`, ...(name ? { name } : {}), memberIds: team.memberIds };
      });

  const names = boardNames(snapshot);
  const nameOf = (id: string) => names.get(id) ?? id;
  const posts = identify(live.posts, info.players, names);
  const thread = threadOf(posts, scoring, teams);
  const given = info.handGiven?.botRoundId === live.id ? info.handGiven : undefined;
  if (given && rules) applyHandGiven(thread, given);

  const snap: RoundSnapshot = {
    generation: {} as GenerationSettings,
    ...targetInputs(live, baked),
    scoring,
    threadMessages: thread,
    teams,
  };
  const shell: RoundSnapshot = { ...snap, targets: [], threadMessages: [] };

  // A live round with no rows that isn't this one is out of date. Its number still counts below.
  const earlier = snapshot.rounds.filter((r) => r !== baked && !(r.live && r.rows.length === 0));
  const priors = earlier.map((r) => priorRound(r, standings, shell));
  const manual: ManualElimination[] = rules ? (given?.manualEliminated ?? []).map((key) => ({ key })) : [];
  const index = baked?.index ?? given?.index ?? (snapshot.rounds[snapshot.rounds.length - 1]?.index ?? 0) + 1;
  const title = live.title?.trim() || baked?.name;

  const round: HostRound = {
    id: `live-${live.id}`,
    index,
    ...(title && title !== `Round ${index}` ? { name: title } : {}),
    status: 'locked',
    snapshot: snap,
    outcome: computeRoundOutcome(snap, priors, format, teams, nameOf, manual, options),
    // No `scoredBy` (D50), where a host's live publish has one: this page's own engine scores it,
    // so a replay here can't differ by engine.
    botRoundId: live.id,
    ...(manual.length > 0 ? { manualEliminations: manual } : {}),
  };

  const where = new Map((baked?.targets ?? []).map((t) => [`${t.coord.lat},${t.coord.lng}`, t.location]));
  const built = buildSnapshot({
    title: snapshot.title,
    rounds: [...priors, round],
    format,
    teams,
    nameOf,
    scorer: snapshot.scorer,
    lowerWins: snapshot.lowerWins,
    status: 'live',
    includeImages: false,
    generatedAt: snapshot.generatedAt,
    unpublished: true,
    ...(rules ? { scoring: rules } : {}),
    ...(snapshot.hiddenTabs ? { hiddenTabs: snapshot.hiddenTabs } : {}),
    liveRoundIndex: index,
    locateTarget: (c) => where.get(`${c.lat},${c.lng}`),
  });

  const bakedRound = built.rounds[built.rounds.length - 1];
  const waiting = playersWaiting(snap, posts);
  const folded: SnapshotRound = {
    ...bakedRound,
    botRoundId: live.id,
    rows: bakedRound.rows.map((row) => (row.playerIds.some((id) => waiting.has(id)) ? { ...row, unverified: true } : row)),
    ...(baked?.fairDraw ? { fairDraw: baked.fairDraw } : {}),
    ...(rules ? {} : { summary: distanceSummary(bakedRound.rows, snapshot.scorer) }),
  };
  if (!rules) DISTANCE_ONLY.add(folded);

  // Published competitors keep their colours; only newcomers get one.
  const known = new Set(snapshot.competitors.map((c) => c.key));
  const newcomers = built.competitors.filter((c) => !known.has(c.key));

  return {
    ...snapshot,
    rounds: [...earlier, folded],
    competitors:
      newcomers.length === 0
        ? snapshot.competitors
        : [...snapshot.competitors, ...newcomers.map((c, i) => ({ ...c, color: competitorColor(snapshot.competitors.length + i) }))],
    ...(decides ? { standings: built.standings, stats: built.stats } : {}),
  };
}
