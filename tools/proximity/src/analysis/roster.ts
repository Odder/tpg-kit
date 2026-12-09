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
import { createSignal, createStore, type StoreSetter } from 'solid-js';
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

/** The roster in the form it is saved in: plain data only, as IndexedDB can't clone Solid's store proxies. */
const toSlim = (list: readonly LabCompetitor[]): LabCompetitor[] =>
  list.map((c) => ({
    id: c.id,
    name: c.name,
    color: c.color,
    members: c.members.map((m) => ({ ...m, points: m.points.map(slimPoint) })),
  }));

export function createLabRoster(kvKey: string, legacyKey?: string) {
  const [competitors, writeCompetitors] = createStore<LabCompetitor[]>([]);
  // The roster as the newest write left it, saved form: what save() stores. It reads no store. The
  // store shows a write at Solid's flush, and while Solid holds a tick (an on-screen async memo that
  // reads the roster is asking again: docs/solid.md, "held") only when the answer lands: a save that
  // read the list back would store the one from before the edit, and nothing would save again. Only a
  // setter's draft has every write made so far, a held one too, so every write to the store goes
  // through setCompetitors, which keeps what its draft holds.
  let slim: LabCompetitor[] = [];
  const setCompetitors: StoreSetter<LabCompetitor[]> = (change) =>
    writeCompetitors((draft) => {
      const replaced = change(draft);
      slim = toSlim(Array.isArray(replaced) ? replaced : draft);
      return replaced;
    });
  // False until the stored roster has been read — the page holds back what
  // would misread an empty roster (the solo dataset pickers).
  const [ready, setReady] = createSignal(false);
  // A mutation that lands before the async load wins over the stored copy.
  let touched = false;

  function save() {
    touched = true;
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
      setCompetitors(() => loaded);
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

  const memberOf = (list: LabCompetitor[], compId: string, memberId: string) => list.find((c) => c.id === compId)?.members.find((m) => m.id === memberId);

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
    const id = entry.id ?? crypto.randomUUID();
    // The colour is picked on the draft, which holds the competitors added earlier in this tick too.
    let competitor: LabCompetitor | undefined;
    setCompetitors((list) => {
      competitor = {
        id,
        name: entry.name,
        color: entry.color ?? nextColor(list.map((c) => c.color)),
        members: entry.members.map(makeMember),
      };
      list.push(competitor);
    });
    // The save is a microtask later, as ever (the recordings hold the order storage is written in),
    // and stores the roster as this write left it.
    queueMicrotask(save);
    return competitor as LabCompetitor;
  }

  /** Convenience for the common case: one competitor = one player. */
  function addSingle(m: Partial<LabMember> & { name: string }): LabCompetitor {
    return add({ name: m.name, members: [m] });
  }

  function addMany(entries: LabCompetitor[]) {
    setCompetitors((list) => {
      list.push(...entries);
    });
    queueMicrotask(save);
  }

  function replaceAll(entries: LabCompetitor[]) {
    setCompetitors(() => entries);
    queueMicrotask(save);
  }

  function update(id: string, patch: Partial<Omit<LabCompetitor, 'id' | 'members'>>) {
    setCompetitors((list) => {
      const competitor = list.find((c) => c.id === id);
      if (competitor) Object.assign(competitor, patch);
    });
    queueMicrotask(save);
  }

  function remove(id: string) {
    setCompetitors((list) => {
      const at = list.findIndex((c) => c.id === id);
      if (at !== -1) list.splice(at, 1);
    });
    queueMicrotask(save);
  }

  function clear() {
    setCompetitors(() => []);
    queueMicrotask(save);
  }

  function addMember(compId: string, m: Partial<LabMember> & { name: string }): LabMember {
    const member = makeMember(m);
    setCompetitors((list) => {
      list.find((c) => c.id === compId)?.members.push(member);
    });
    queueMicrotask(save);
    return member;
  }

  function updateMember(compId: string, memberId: string, patch: Partial<Omit<LabMember, 'id'>>) {
    setCompetitors((list) => {
      const member = memberOf(list, compId, memberId);
      if (member) Object.assign(member, patch);
    });
    queueMicrotask(save);
  }

  /** Append one point to a member (the map's "add a point here"). */
  function addMemberPoint(compId: string, memberId: string, point: Point) {
    setCompetitors((list) => {
      memberOf(list, compId, memberId)?.points.push(point);
    });
    queueMicrotask(save);
  }

  function removeMember(compId: string, memberId: string) {
    setCompetitors((list) => {
      const members = list.find((c) => c.id === compId)?.members;
      const at = members ? members.findIndex((m) => m.id === memberId) : -1;
      if (members && at !== -1) members.splice(at, 1);
    });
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
