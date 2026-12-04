/**
 * Lab roster — the Analysis Lab's competitor list ("Players"/"Teams" in the UI).
 *
 * Phase 3 of the competitor model: a competitor owns MEMBERS. One member =
 * a player; several = a team. Closest scores the best enabled member point;
 * midpoint pairs exactly two enabled members (A×B). Points are stored INLINE
 * (stripped on save — quota parity with production stores/closest.ts); source
 * refs travel along for provenance. Colors are persisted per competitor so
 * removals never recolor the rest. Each lab SETUP owns one roster record in
 * IndexedDB (a roster per TPG would crowd localStorage's ~5 MB budget); the
 * pre-setups localStorage slot is read once and moved over.
 */
import { createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import { getColor } from '@tpg-kit/base';
import { kvGet, kvSet } from '@tpg-kit/browser/storage';
import type { Point } from '@tpg-kit/geo';

export interface LabMember {
  id: string;
  name: string;
  source: 'user' | 'community' | 'csv' | null;
  discordId?: string;
  communityId?: string;
  enabled: boolean;
  points: Point[];
}

export interface LabCompetitor {
  id: string;
  name: string;
  /** Persisted — index-derived colors would recolor everyone on removal. */
  color: string;
  members: LabMember[];
}

/** First palette color not yet in use. Index 0 (red) is reserved for targets. */
export function nextColor(taken: string[]): string {
  for (let i = 1; i < 64; i++) {
    const c = getColor(i);
    if (!taken.includes(c)) return c;
  }
  return getColor(taken.length + 1);
}

export const enabledMembers = (c: LabCompetitor) => c.members.filter((m) => m.enabled);

const slimPoint = (pt: Point): Point => ({
  lat: pt.lat,
  lng: pt.lng,
  ...(pt.description ? { description: pt.description } : {}),
});

/** Phase-2 shape: a flat player carrying its own points. */
interface LegacyLabPlayer {
  id: string;
  name: string;
  source: LabMember['source'];
  discordId?: string;
  communityId?: string;
  points: Point[];
}

function migrate(entry: LegacyLabPlayer, index: number): LabCompetitor {
  return {
    id: entry.id,
    name: entry.name,
    color: getColor(index + 1),
    members: [
      {
        // Member id = the old player id — per-member ignore scopes
        // (roster:<id>) written in Phase 2 keep working.
        id: entry.id,
        name: entry.name,
        source: entry.source ?? null,
        discordId: entry.discordId,
        communityId: entry.communityId,
        enabled: true,
        points: entry.points,
      },
    ],
  };
}

/**
 * @param kvKey     this setup's IndexedDB record
 * @param legacyKey pre-setups localStorage slot to move over when the record
 *                  doesn't exist yet (the default setup only)
 */
/** One place a map point can be added to: a player, or one member of a team. */
export interface MemberTarget {
  compId: string;
  memberId: string;
  label: string;
}

/**
 * Every member of the roster as an "add a point here" destination. A player
 * (one member) reads as their own name; a team's members carry the team name,
 * so "Ann" and "Bo" stay apart when both play for different teams.
 */
export function memberTargets(competitors: readonly LabCompetitor[]): MemberTarget[] {
  const out: MemberTarget[] = [];
  for (const c of competitors) {
    for (const m of c.members) {
      out.push({
        compId: c.id,
        memberId: m.id,
        label: c.members.length > 1 ? `${c.name || 'Team'} · ${m.name || 'member'}` : c.name || m.name || 'Player',
      });
    }
  }
  return out;
}

export function createLabRoster(kvKey: string, legacyKey?: string) {
  const [competitors, setCompetitors] = createStore<LabCompetitor[]>([]);
  // False until the stored roster has been read — the page holds back what
  // would misread an empty roster (the solo dataset pickers).
  const [ready, setReady] = createSignal(false);
  // A mutation that lands before the async load wins over the stored copy.
  let touched = false;

  function save() {
    touched = true;
    // Plain data only — IndexedDB can't clone Solid's store proxies.
    const slim = competitors.map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      members: c.members.map((m) => ({ ...m, points: m.points.map(slimPoint) })),
    }));
    void kvSet(kvKey, slim).then((ok) => {
      if (!ok) console.warn('[analysis] roster save failed');
    });
  }

  async function load() {
    try {
      let data = await kvGet<unknown>(kvKey);
      let moved = false;
      if (data == null && legacyKey) {
        try {
          const raw = localStorage.getItem(legacyKey);
          if (raw) {
            data = JSON.parse(raw);
            moved = true;
          }
        } catch {}
      }
      if (touched || !Array.isArray(data)) return;
      const loaded: LabCompetitor[] = [];
      let migrated = false;
      data.forEach((entry, i) => {
        if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string') return;
        if (Array.isArray(entry.members)) {
          loaded.push({
            id: entry.id,
            name: entry.name ?? '',
            color: typeof entry.color === 'string' ? entry.color : getColor(i + 1),
            members: entry.members.filter((m: unknown): m is LabMember => !!m && typeof m === 'object' && Array.isArray((m as LabMember).points)),
          });
        } else if (Array.isArray(entry.points)) {
          loaded.push(migrate(entry as LegacyLabPlayer, i));
          migrated = true;
        }
      });
      setCompetitors(loaded);
      if (moved) {
        // Free the localStorage slot only once IndexedDB holds the copy.
        void kvSet(kvKey, JSON.parse(JSON.stringify(loaded))).then((ok) => {
          if (!ok) return;
          try {
            localStorage.removeItem(legacyKey!);
          } catch {}
        });
      } else if (migrated) queueMicrotask(save);
    } catch {
    } finally {
      setReady(true);
    }
  }

  function makeMember(m: Partial<LabMember> & { name: string }): LabMember {
    return {
      id: m.id ?? crypto.randomUUID(),
      name: m.name,
      source: m.source ?? null,
      discordId: m.discordId,
      communityId: m.communityId,
      enabled: m.enabled ?? true,
      points: m.points ?? [],
    };
  }

  function add(entry: { id?: string; name: string; color?: string; members: (Partial<LabMember> & { name: string })[] }): LabCompetitor {
    const competitor: LabCompetitor = {
      id: entry.id ?? crypto.randomUUID(),
      name: entry.name,
      color: entry.color ?? nextColor(competitors.map((c) => c.color)),
      members: entry.members.map(makeMember),
    };
    setCompetitors((list) => [...list, competitor]);
    queueMicrotask(save);
    return competitor;
  }

  /** Convenience for the common case: one competitor = one player. */
  function addSingle(m: Partial<LabMember> & { name: string }): LabCompetitor {
    return add({ name: m.name, members: [m] });
  }

  function addMany(entries: LabCompetitor[]) {
    setCompetitors((list) => [...list, ...entries]);
    queueMicrotask(save);
  }

  function replaceAll(entries: LabCompetitor[]) {
    setCompetitors(entries);
    queueMicrotask(save);
  }

  function update(id: string, patch: Partial<Omit<LabCompetitor, 'id' | 'members'>>) {
    setCompetitors((c) => c.id === id, patch);
    queueMicrotask(save);
  }

  function remove(id: string) {
    setCompetitors((list) => list.filter((c) => c.id !== id));
    queueMicrotask(save);
  }

  function clear() {
    setCompetitors([]);
    queueMicrotask(save);
  }

  function addMember(compId: string, m: Partial<LabMember> & { name: string }): LabMember {
    const member = makeMember(m);
    setCompetitors(
      (c) => c.id === compId,
      'members',
      (list) => [...list, member],
    );
    queueMicrotask(save);
    return member;
  }

  function updateMember(compId: string, memberId: string, patch: Partial<Omit<LabMember, 'id'>>) {
    setCompetitors(
      (c) => c.id === compId,
      'members',
      (m) => m.id === memberId,
      patch,
    );
    queueMicrotask(save);
  }

  /** Append one point to a member (the map's "add a point here"). */
  function addMemberPoint(compId: string, memberId: string, point: Point) {
    setCompetitors(
      (c) => c.id === compId,
      'members',
      (m) => m.id === memberId,
      'points',
      (pts) => [...pts, point],
    );
    queueMicrotask(save);
  }

  function removeMember(compId: string, memberId: string) {
    setCompetitors(
      (c) => c.id === compId,
      'members',
      (list) => list.filter((m) => m.id !== memberId),
    );
    queueMicrotask(save);
  }

  return {
    competitors,
    ready,
    load,
    add,
    addSingle,
    addMany,
    replaceAll,
    update,
    remove,
    clear,
    addMember,
    updateMember,
    addMemberPoint,
    removeMember,
  };
}

export type LabRoster = ReturnType<typeof createLabRoster>;

/** Build a competitor from a plain single-player description (bulk paths). */
export function singleCompetitor(m: Partial<LabMember> & { name: string }, color: string): LabCompetitor {
  return {
    id: crypto.randomUUID(),
    name: m.name,
    color,
    members: [
      {
        id: crypto.randomUUID(),
        name: m.name,
        source: m.source ?? null,
        discordId: m.discordId,
        communityId: m.communityId,
        enabled: m.enabled ?? true,
        points: m.points ?? [],
      },
    ],
  };
}
