// "My list": a hand-picked set of players for the Connections page, as an
// alternative to everyone in the tracker. Filled with the same player import
// the Mystery page uses — a pasted name list (fuzzy-matched against your player
// source), a Discord thread (everyone who posted a guess), or one player at a
// time from any dataset the DataSourcePicker offers.
//
// Persisted in localStorage. Tracker players are stored by handle only and
// their points re-read from the tracker when it loads (fresh after a
// re-import, and tiny); anything else keeps its points inline.

import { createMemo, createSignal } from 'solid-js';
import type { Point } from '@tpg-kit/geo';
import { trackerIndex, combinedAliases, initTracker } from '@tpg-kit/shell/tracker';
import { fetchUserList, fetchUserPoints, trackerPlayerPoints } from '@tpg-kit/shell/sources';
import { matchRosterNames } from '@tpg-kit/import';
import { extractSubmissions, deduplicateSubmissions } from '@tpg-kit/import';
import type { ListedPlayer } from '@tpg-kit/connections';

export type PlayerScope = 'all' | 'custom';

export interface CustomPlayer {
  /** "tracker:<handle>", "local:…", "community:<id>" or "csv:<name>". */
  id: string;
  name: string;
  points: Point[];
}

const ROSTER_KEY = 'tpg_connections_roster';
const SCOPE_KEY = 'tpg_connections_scope';
const TRACKER = 'tracker:';

interface Stored { id: string; name: string; pts?: number[] }

function load(): CustomPlayer[] {
  try {
    const raw = JSON.parse(localStorage.getItem(ROSTER_KEY) ?? '[]') as Stored[];
    return raw.map(s => ({
      id: s.id,
      name: s.name,
      points: s.pts ? Array.from({ length: s.pts.length / 2 }, (_, i) => ({ lat: s.pts![2 * i], lng: s.pts![2 * i + 1] })) : [],
    }));
  } catch {
    return [];
  }
}

function save(players: CustomPlayer[]): void {
  const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
  const stored: Stored[] = players.map(p =>
    p.id.startsWith(TRACKER)
      ? { id: p.id, name: p.name }
      : { id: p.id, name: p.name, pts: p.points.flatMap(q => [round6(q.lat), round6(q.lng)]) },
  );
  try { localStorage.setItem(ROSTER_KEY, JSON.stringify(stored)); } catch (err) {
    console.warn('[connections] could not save the player list', err);
  }
}

/** The graph key for a listed player: the tracker handle where there is one, so links work across modes. */
export const keyOf = (id: string) => (id.startsWith(TRACKER) ? id.slice(TRACKER.length) : id);

export function createRoster() {
  const [scope, setScopeRaw] = createSignal<PlayerScope>(
    (() => { try { return localStorage.getItem(SCOPE_KEY) === 'custom' ? 'custom' : 'all'; } catch { return 'all'; } })(),
  );
  const setScope = (s: PlayerScope) => {
    setScopeRaw(s);
    try { localStorage.setItem(SCOPE_KEY, s); } catch {}
  };

  // The list as it was made and is stored. A stored tracker player has no points of its own.
  const loaded = load();
  const [stored, setStored] = createSignal<CustomPlayer[]>(loaded);
  /**
   * A change of the list, made from the setter's own value, which has every write so far (players()
   * shows one at the next flush, so two changes in one tick would lose the first), and saved.
   */
  const change = (make: (list: CustomPlayer[]) => CustomPlayer[]) => {
    let next: CustomPlayer[] = [];
    setStored((list) => {
      next = make(list);
      return next;
    });
    save(next);
  };
  // Stored tracker players have no points until the tracker has loaded; until
  // then the list isn't ready (a link's ?from= would look up an empty list).
  const [ready, setReady] = createSignal(!loaded.some((p) => p.id.startsWith(TRACKER)));
  void initTracker().then(() => setReady(true));

  // Tracker players' points come from the tracker itself: once it's loaded, and again after a
  // re-import or an alias change. Each is asked for once per tracker (its index and aliases) and
  // kept by its stored entry, so a list that changes asks only for who's new and the others keep
  // their place on the page.
  const fromTracker = createMemo(() => {
    combinedAliases();
    return trackerIndex() ? new WeakMap<CustomPlayer, CustomPlayer>() : null;
  });
  const players = createMemo<CustomPlayer[]>(() => {
    const list = stored();
    const fresh = fromTracker();
    if (!fresh) return list;
    return list.map((p) => {
      if (!p.id.startsWith(TRACKER)) return p;
      let withPoints = fresh.get(p);
      if (!withPoints) {
        withPoints = { ...p, points: trackerPlayerPoints(keyOf(p.id)) };
        fresh.set(p, withPoints);
      }
      return withPoints;
    });
  });

  /** Add (or refresh) players; the same id replaces the old entry in place. */
  function add(incoming: CustomPlayer[]) {
    change((list) => {
      const next = [...list];
      for (const p of incoming) {
        const at = next.findIndex((x) => x.id === p.id);
        if (at >= 0) next[at] = p;
        else next.push(p);
      }
      return next;
    });
  }
  const remove = (id: string) => change((list) => list.filter((p) => p.id !== id));
  const clear = () => change(() => []);

  /**
   * Paste → players. A Discord thread adds everyone who posted a guess;
   * anything else is a name per line (or comma-separated). Returns the names
   * that matched nobody.
   */
  async function addFromText(text: string): Promise<string[]> {
    const posted = deduplicateSubmissions(extractSubmissions(text)).map(s => s.username);
    const names = posted.length
      ? [...new Set(posted)]
      : text.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);
    if (!names.length) return [];
    const { players: matched, unmatched } = await matchRosterNames(names, { fetchUserList, fetchUserPoints });
    add(matched.map(m => ({ id: m.user?.discord_id ?? m.id, name: m.name, points: m.collection })));
    return unmatched;
  }

  /** The DataSourcePicker's callback, as a player. */
  function addFromPicker(points: Point[], source: string, name: string, discordId?: string) {
    if (!name || !points.length) return; // the picker clearing itself
    const id = source === 'community' && discordId ? `community:${discordId}` : discordId ?? `csv:${name.toLowerCase()}`;
    add([{ id, name, points }]);
  }

  /** As the graph wants them: players with points, one per key. */
  const listed = (): ListedPlayer[] => {
    const seen = new Set<string>();
    const out: ListedPlayer[] = [];
    for (const p of players()) {
      const key = keyOf(p.id);
      if (!p.points.length || seen.has(key)) continue;
      seen.add(key);
      out.push({ key, name: p.name, points: p.points });
    }
    return out;
  };

  return { scope, setScope, players, ready, add, remove, clear, addFromText, addFromPicker, listed };
}

export type Roster = ReturnType<typeof createRoster>;
