/**
 * Round import for the Target card: pull a round's targets from the official
 * TPG API or a community leaderboard board.
 *
 * Sets TARGETS ONLY — never players or datasets (deliberate change from the
 * retired RoundImportCard, which replaced the whole roster on closest/multi).
 *
 * `createRoundSource` owns the data + selection and feeds the card's
 * omni-search rows (games ARE search results — no picker dialog);
 * `resolveRoundPayload` turns a RoundRef into targets (share links use it to
 * resolve a game's CURRENT round at open time); `ProvenanceBar` renders the
 * "imported from …" line above the chips with ◀ ▶ round stepping.
 */
import { createSignal, createMemo, createResource, createEffect, Show, type Accessor } from 'solid-js';
import { seasonsOf, isLiveRound, ongoingRound, type ApiClient } from '@tpg-kit/client';
import type { Round } from '@tpg-kit/board';
import { useServices } from '../services';
import type { SnapshotRound } from '@tpg-kit/board';
import { formatCoordinate, parseCoordinate } from '@tpg-kit/geo';
import { sigOfEntries } from '../hooks/useTargetRecents';
import type { Coordinate, TargetMode } from '@tpg-kit/geo';
import type { RoundProvenance } from '../types';

const fmt = (c: Coordinate) => formatCoordinate(c.lat, c.lng, 6);

/** What the module functions read of the services' api (useServices().api has it all). */
export type RoundApi = {
  games: Pick<ApiClient['games'], 'fetchGames' | 'fetchRounds' | 'cachedCommunityBoards'>;
  leaderboards: Pick<ApiClient['leaderboards'], 'loadSnapshot'>;
};

/** A reference to a round — by game, optionally pinned to a specific round.
 *  `live` (or no pin) means "whatever round is CURRENT when resolved", which
 *  is what makes shared game links long-lived. */
export type RoundRef =
  | { kind: 'api'; gameId: number; gameName?: string; season?: number; round?: number; live?: boolean }
  | { kind: 'board'; slug: string; index?: number; live?: boolean };

export function payloadForApiRound(gameId: number, gameName: string, round: Round): RoundImportPayload {
  return {
    entries: [{ input: fmt(round.target), lineEndInput: '' }],
    mode: 'point',
    provenance: {
      kind: 'api',
      gameId,
      gameName,
      season: round.season,
      round: round.number,
      live: isLiveRound(round),
      follow: isLiveRound(round),
    },
  };
}

export function payloadForBoardRound(slug: string, round: SnapshotRound, api: RoundApi): RoundImportPayload {
  const { cachedCommunityBoards } = api.games;
  return {
    entries: round.targets.map((t) => ({
      input: fmt(t.coord),
      lineEndInput: t.lineEnd ? fmt(t.lineEnd) : '',
    })),
    mode: round.targetMode,
    circleRadius: round.targetMode === 'circle' ? round.targets[0]?.radius : undefined,
    provenance: {
      kind: 'board',
      slug,
      title: cachedCommunityBoards().find((b) => b.slug === slug)?.title ?? slug,
      index: round.index,
      roundName: round.name,
      live: !!round.live,
      follow: !!round.live,
    },
  };
}

/** Resolve a round reference to an importable payload. Pinned refs fall back
 *  to the current round when the pin no longer exists. Null = source down. */
export async function resolveRoundPayload(ref: RoundRef, api: RoundApi): Promise<RoundImportPayload | null> {
  const {
    games: { fetchGames, fetchRounds },
    leaderboards: { loadSnapshot },
  } = api;
  if (ref.kind === 'api') {
    const rounds = await fetchRounds(ref.gameId);
    if (rounds.length === 0) return null;
    const pinned = !ref.live && ref.round != null ? rounds.find((r) => r.number === ref.round && (ref.season == null || r.season === ref.season)) : undefined;
    const round = pinned ?? ongoingRound(rounds) ?? rounds[rounds.length - 1];
    let name = ref.gameName;
    if (!name) {
      try {
        name = (await fetchGames()).find((g) => g.id === ref.gameId)?.name;
      } catch {}
    }
    return following(payloadForApiRound(ref.gameId, name ?? `Game ${ref.gameId}`, round), !pinned);
  }
  const res = await loadSnapshot(ref.slug);
  if (!res || res.status !== 'ok') return null;
  const rounds = [...res.snapshot.rounds].sort((a, b) => a.index - b.index);
  if (rounds.length === 0) return null;
  const pinned = !ref.live && ref.index != null ? rounds.find((r) => r.index === ref.index) : undefined;
  const round = pinned ?? rounds.find((r) => r.live) ?? rounds[rounds.length - 1];
  return following(payloadForBoardRound(ref.slug, round, api), !pinned);
}

/** A payload resolved as "the game's current round" keeps following the game. */
function following(payload: RoundImportPayload, current: boolean): RoundImportPayload {
  return current ? { ...payload, provenance: { ...payload.provenance, follow: true } } : payload;
}

/**
 * Targets that follow their game (see RoundProvenance.follow) move on to its
 * newest round when a page opens on them. Resolves the payload to apply, or
 * null: not following, edited since the import (`currentSig` no longer
 * matches), the game is unreachable, or it's still on the same round.
 */
export async function newerFollowedRound(prov: RoundProvenance, currentSig: () => string, api: RoundApi): Promise<RoundImportPayload | null> {
  if (!(prov.follow ?? prov.live) || currentSig() !== prov.sig) return null;
  const ref: RoundRef =
    prov.kind === 'api' ? { kind: 'api', gameId: prov.gameId, gameName: prov.gameName, live: true } : { kind: 'board', slug: prov.slug, live: true };
  const payload = await resolveRoundPayload(ref, api);
  if (!payload || currentSig() !== prov.sig) return null;
  const next = payload.provenance;
  const sameRound =
    next.kind === 'api' && prov.kind === 'api'
      ? next.season === prov.season && next.round === prov.round
      : next.kind === 'board' && prov.kind === 'board' && next.index === prov.index;
  const sig = sigOfEntries(payload.entries.map((e) => ({ coord: parseCoordinate(e.input), lineEnd: parseCoordinate(e.lineEndInput) })));
  return sameRound && sig === prov.sig ? null : payload;
}

export interface RoundImportPayload {
  entries: { input: string; lineEndInput: string }[];
  mode: TargetMode;
  circleRadius?: number;
  /** Provenance without its `sig` — the card computes it from what it applies. */
  provenance: Omit<RoundProvenance & { kind: 'api' }, 'sig'> | Omit<RoundProvenance & { kind: 'board' }, 'sig'>;
}

type Source = { kind: 'api'; id: number } | { kind: 'board'; slug: string };

function sourceKeyOf(s: Source): string {
  return s.kind === 'api' ? `api:${s.id}` : `board:${s.slug}`;
}

function parseSourceKey(k: string): Source {
  return k.startsWith('board:') ? { kind: 'board', slug: k.slice('board:'.length) } : { kind: 'api', id: Number(k.slice('api:'.length)) };
}

export function createRoundSource(opts: { provenance: Accessor<RoundProvenance | null>; onImport: (payload: RoundImportPayload) => void }) {
  const {
    api,
    auth: { isInServer },
  } = useServices();
  const {
    games: { fetchGames, fetchRounds, fetchCommunityBoards, cachedCommunityBoards },
    leaderboards: { loadSnapshot },
  } = api;
  // Round data is fetched lazily — only once the flyout opens or a stored
  // provenance needs stepping. The card is on every page; the API isn't.
  const [wanted, setWanted] = createSignal(false);
  const activate = () => setWanted(true);

  const [games] = createResource(
    () => (wanted() ? 'go' : null),
    () => fetchGames(),
  );

  // Community boards from the moderated Games directory (cached list until the
  // flyout actually opens — the card is on every page, the Worker isn't). Only
  // boards from servers you're in: membership is a permission, so the rest
  // never show up here (signed out, that's none).
  const [directory] = createResource(
    () => (wanted() ? 'go' : null),
    () => fetchCommunityBoards(),
    { initialValue: cachedCommunityBoards() },
  );
  const boards = createMemo(() => directory().filter((b) => isInServer(b.server)));

  const [sourceKey, setSourceKey] = createSignal<string | null>(null);
  const [season, setSeason] = createSignal<number | null>(null);
  const [roundNo, setRoundNo] = createSignal<number | null>(null);

  const source = createMemo<Source | null>(() => {
    const k = sourceKey();
    return k ? parseSourceKey(k) : null;
  });

  // Default source: the imported round's, else the first official game.
  createEffect(() => {
    if (!wanted() || sourceKey() !== null) return;
    const p = opts.provenance();
    if (p) {
      setSourceKey(p.kind === 'api' ? `api:${p.gameId}` : `board:${p.slug}`);
      return;
    }
    const g = games();
    if (g && g.length > 0) setSourceKey(sourceKeyOf({ kind: 'api', id: g[0].id }));
    else if (games.error && boards().length > 0) {
      setSourceKey(sourceKeyOf({ kind: 'board', slug: boards()[0].slug }));
    }
  });

  // ── Official API rounds ─────────────────────────────────────
  const apiGameId = createMemo(() => {
    const s = source();
    return s?.kind === 'api' ? s.id : null;
  });
  const [rounds] = createResource(apiGameId, (id) => fetchRounds(id));
  const seasons = createMemo(() => (rounds() ? seasonsOf(rounds()!) : []));

  createEffect(() => {
    const s = seasons();
    if (s.length === 0) return;
    if (season() === null || !s.includes(season()!)) {
      const p = opts.provenance();
      setSeason(p?.kind === 'api' && s.includes(p.season) ? p.season : s[0]);
    }
  });

  const seasonRounds = createMemo(() => (rounds() ?? []).filter((r) => r.season === season()).sort((a, b) => b.number - a.number));

  // ── Community board rounds ──────────────────────────────────
  const boardSlug = createMemo(() => {
    const s = source();
    return s?.kind === 'board' ? s.slug : null;
  });
  const [boardResult] = createResource(boardSlug, (slug) => loadSnapshot(slug));
  const boardRounds = createMemo<SnapshotRound[]>(() => {
    const r = boardResult();
    if (!r || r.status !== 'ok') return [];
    return [...r.snapshot.rounds].sort((a, b) => b.index - a.index);
  });

  // Default round: the provenance round when browsing its source, else live/newest.
  createEffect(() => {
    const s = source();
    if (!s) return;
    const p = opts.provenance();
    if (s.kind === 'api') {
      const rs = seasonRounds();
      if (rs.length > 0 && (roundNo() === null || !rs.some((r) => r.number === roundNo()))) {
        const provMatch = p?.kind === 'api' && p.gameId === s.id && p.season === season() ? p.round : null;
        setRoundNo(provMatch !== null && rs.some((r) => r.number === provMatch) ? provMatch : (rs.find((r) => isLiveRound(r)) ?? rs[0]).number);
      }
    } else {
      const rs = boardRounds();
      if (rs.length > 0 && (roundNo() === null || !rs.some((r) => r.index === roundNo()))) {
        const provMatch = p?.kind === 'board' && p.slug === s.slug ? p.index : null;
        setRoundNo(provMatch !== null && rs.some((r) => r.index === provMatch) ? provMatch : (rs.find((r) => r.live) ?? rs[0]).index);
      }
    }
  });

  /** Re-anchor the flyout selection on the imported round. */
  function syncToProvenance() {
    const p = opts.provenance();
    if (!p) return;
    setSourceKey(p.kind === 'api' ? `api:${p.gameId}` : `board:${p.slug}`);
    if (p.kind === 'api') {
      setSeason(p.season);
      setRoundNo(p.round);
    } else {
      setRoundNo(p.index);
    }
  }

  // ── Import ──────────────────────────────────────────────────

  function payloadForApi(gameId: number, round: Round): RoundImportPayload {
    return payloadForApiRound(gameId, games()?.find((g) => g.id === gameId)?.name ?? `Game ${gameId}`, round);
  }

  const payloadForBoard = (slug: string, round: SnapshotRound) => payloadForBoardRound(slug, round, api);

  /** All searchable game sources — the card's omni-search rows feed off this. */
  const searchSources = createMemo<{ key: string; ref: RoundRef; label: string; sub?: string }[]>(() => {
    const out: { key: string; ref: RoundRef; label: string; sub?: string }[] = [];
    for (const g of games() ?? []) {
      out.push({
        key: `api:${g.id}`,
        ref: { kind: 'api', gameId: g.id, gameName: g.name, live: true },
        label: g.name,
        sub: 'TravelPicsGame',
      });
    }
    for (const b of boards()) {
      out.push({
        key: `board:${b.slug}`,
        ref: { kind: 'board', slug: b.slug, live: true },
        label: b.title,
        sub: b.format,
      });
    }
    return out;
  });

  /** Import a source's CURRENT round (search-row action). */
  async function importCurrent(ref: RoundRef) {
    activate();
    try {
      const payload = await resolveRoundPayload(ref, api);
      if (payload) opts.onImport(payload);
    } catch (e) {
      console.warn('[rounds] current-round import failed:', e);
    }
  }

  const canImport = createMemo(() => {
    const s = source();
    if (!s) return false;
    return s.kind === 'api' ? seasonRounds().some((r) => r.number === roundNo()) : boardRounds().some((r) => r.index === roundNo());
  });

  function importSelected() {
    const s = source();
    if (!s) return;
    if (s.kind === 'api') {
      const round = seasonRounds().find((r) => r.number === roundNo());
      if (round) opts.onImport(payloadForApi(s.id, round));
    } else {
      const round = boardRounds().find((r) => r.index === roundNo());
      if (round) opts.onImport(payloadForBoard(s.slug, round));
    }
  }

  // ── Stepping (◀ ▶ on the provenance bar) ────────────────────

  // Rounds adjacent to the imported one, in its own source. Only meaningful
  // while the flyout selection still points at that source (it re-anchors via
  // syncToProvenance whenever the flyout opens).
  function neighbor(dir: -1 | 1): { label: string; import: () => void } | null {
    const p = opts.provenance();
    if (!p) return null;
    if (p.kind === 'api') {
      if (apiGameId() !== p.gameId) return null;
      const rs = (rounds() ?? []).filter((r) => r.season === p.season).sort((a, b) => a.number - b.number);
      const idx = rs.findIndex((r) => r.number === p.round);
      const next = idx === -1 ? undefined : rs[idx + dir];
      return next ? { label: `R${next.number}`, import: () => opts.onImport(payloadForApi(p.gameId, next)) } : null;
    }
    if (boardSlug() !== p.slug) return null;
    const rs = [...boardRounds()].sort((a, b) => a.index - b.index);
    const idx = rs.findIndex((r) => r.index === p.index);
    const next = idx === -1 ? undefined : rs[idx + dir];
    return next ? { label: `R${next.index}`, import: () => opts.onImport(payloadForBoard(p.slug, next)) } : null;
  }

  // Stepping needs the provenance source loaded even before the flyout is
  // ever opened this session.
  createEffect(() => {
    const p = opts.provenance();
    if (!p) return;
    activate();
    if (sourceKey() === null) syncToProvenance();
  });

  return {
    activate,
    syncToProvenance,
    games,
    sourceKey,
    setSourceKey: (k: string) => {
      setSourceKey(k);
      setRoundNo(null);
    },
    source,
    season,
    setSeason: (s: number) => {
      setSeason(s);
      setRoundNo(null);
    },
    seasons,
    roundNo,
    setRoundNo,
    seasonRounds,
    boardRounds,
    boardLoading: () => boardResult.loading,
    boardFailed: () => !!boardSlug() && !!boardResult() && boardResult()!.status !== 'ok',
    canImport,
    importSelected,
    neighbor,
    searchSources,
    importCurrent,
  };
}

export type RoundSource = ReturnType<typeof createRoundSource>;

/** "Imported from …" line above the chips, with ◀ ▶ round stepping. */
export function ProvenanceBar(props: { provenance: RoundProvenance; edited: boolean; rs: RoundSource; onOpenSwitch: () => void }) {
  const label = () => {
    const p = props.provenance;
    return p.kind === 'api' ? `${p.gameName} · S${p.season} · R${p.round}` : `${p.title} · R${p.index}${p.roundName ? ` · ${p.roundName}` : ''}`;
  };

  return (
    <div class="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-accent-purple/[0.08] border border-accent-purple/25">
      <svg class="w-3 h-3 text-accent-purple flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 7v12m0-12 5 5m-5-5-5 5M4 3h16" />
      </svg>
      <button
        type="button"
        class="min-w-0 flex-1 text-left text-[11px] text-text-primary truncate hover:text-accent-purple transition-colors"
        title="Switch round"
        onClick={props.onOpenSwitch}
      >
        {label()}
        <Show when={props.provenance.live}>
          <span class="text-accent-green"> · live</span>
        </Show>
        <Show when={props.edited}>
          <span class="text-accent-orange"> · edited</span>
        </Show>
      </button>
      <button
        type="button"
        class="p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors disabled:opacity-30 disabled:cursor-default flex-shrink-0"
        title={props.rs.neighbor(-1) ? `Previous round (${props.rs.neighbor(-1)!.label})` : 'Previous round'}
        disabled={!props.rs.neighbor(-1)}
        onClick={() => props.rs.neighbor(-1)?.import()}
      >
        <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
        </svg>
      </button>
      <button
        type="button"
        class={`p-1 rounded transition-colors disabled:opacity-30 disabled:cursor-default flex-shrink-0 ${
          props.rs.neighbor(1) ? 'text-accent-green hover:bg-accent-green/10' : 'text-text-muted hover:text-text-primary hover:bg-white/10'
        }`}
        title={props.rs.neighbor(1) ? `Newer round available (${props.rs.neighbor(1)!.label})` : 'Next round'}
        disabled={!props.rs.neighbor(1)}
        onClick={() => props.rs.neighbor(1)?.import()}
      >
        <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
        </svg>
      </button>
    </div>
  );
}
