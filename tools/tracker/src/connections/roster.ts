// "My list": a hand-picked set of players for the Connections page, as an
// alternative to everyone in the tracker. Filled with the same player import
// the Mystery page uses — a pasted name list (fuzzy-matched against your player
// source), a Discord thread (everyone who posted a guess), or one player at a
// time from any dataset the DataSourcePicker offers.
//
// Persisted in localStorage. Tracker players are stored by handle only and
// their points re-read from the tracker when it loads (fresh after a
// re-import, and tiny); anything else keeps its points inline.

import { createEffect, createSignal, on } from 'solid-js';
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

  const [players, setPlayersRaw] = createSignal<CustomPlayer[]>(load());
  const setPlayers = (next: CustomPlayer[]) => { setPlayersRaw(next); save(next); };
  // Stored tracker players have no points until the tracker has loaded; until
  // then the list isn't ready (a link's ?from= would look up an empty list).
  const [ready, setReady] = createSignal(!players().some(p => p.id.startsWith(TRACKER)));
  void initTracker().then(() => setReady(true));

  // Tracker players' points come from the tracker itself — once it's loaded,
  // and again after a re-import or an alias change.
  createEffect(on([trackerIndex, combinedAliases], ([idx]) => {
    if (!idx) return;
    setPlayersRaw(ps => ps.map(p => (p.id.startsWith(TRACKER) ? { ...p, points: trackerPlayerPoints(keyOf(p.id)) } : p)));
  }));

  /** Add (or refresh) players; the same id replaces the old entry in place. */
  function add(incoming: CustomPlayer[]) {
    const next = [...players()];
    for (const p of incoming) {
      const at = next.findIndex(x => x.id === p.id);
      if (at >= 0) next[at] = p; else next.push(p);
    }
    setPlayers(next);
  }
  const remove = (id: string) => setPlayers(players().filter(p => p.id !== id));
  const clear = () => setPlayers([]);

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
