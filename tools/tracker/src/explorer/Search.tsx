// The top of the panel: one search box for players, games and places, a back
// arrow that goes up a level, and the chips that say where you are.

import { createMemo, For, Show } from 'solid-js';
import { SmartInput, type SmartInputRow } from '@tpg-kit/ui';
import { FlagText } from '@tpg-kit/ui';
import { searchTracker } from '@tpg-kit/shell/tracker';
import { countryCodeToFlag } from '@tpg-kit/geo';
import { parseCoordinate, formatCoordinate } from '@tpg-kit/geo';
import { formatDistance } from '@tpg-kit/shell/settings';
import { searchGames, topGames, refLabel, refCovers, isEmptyQuery, type Area, type GameRef, type Query } from '@tpg-kit/explorer';
import type { Explorer } from './state';
import { ClearButton, ICONS, Icon } from './ui';

export interface MapView {
  centre: { lat: number; lng: number };
  zoom: number;
  bounds: { west: number; south: number; east: number; north: number };
}

export const DEFAULT_RADIUS_KM = 25;
const RADII = [5, 25, 100, 500, 2000];

export function areaLabel(ex: Explorer, a: Area): string {
  switch (a.kind) {
    case 'country': {
      const pl = ex.places();
      const i = pl ? pl.codes.indexOf(a.code) : -1;
      return `${countryCodeToFlag(a.code)} ${i >= 0 ? pl!.names[i] : a.code}`;
    }
    case 'circle':
      return `Around ${formatCoordinate(a.lat, a.lng, 2)}`;
    case 'view':
      return 'This map view';
  }
}

/** The whole query in a few words: "Player A · TPG Gauntlet › S3". */
export function queryWords(ex: Explorer, q: Query): string {
  if (isEmptyQuery(q)) return 'Everything';
  const t = ex.table();
  const out: string[] = [];
  if (q.players.length) {
    const names = q.players.map((k) => {
      const p = t?.personByKey.get(k);
      return p !== undefined ? t!.persons[p].name : k;
    });
    out.push(names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(' vs '));
  }
  for (const ref of q.games) out.push(refLabel(ref, true));
  // Words only: the flag would show as letters in a tooltip on Windows.
  if (q.area) out.push(q.area.kind === 'country' ? areaLabel(ex, q.area).replace(/^\S+ /, '') : areaLabel(ex, q.area));
  return out.join(' · ');
}

export function SearchBox(props: { ex: Explorer; mapView: () => MapView | null }) {
  const ex = props.ex;
  const q = () => ex.query();

  const addPlayers = (keys: string[]) => ex.setQuery({ players: [...q().players, ...keys.filter((k) => !q().players.includes(k))] });
  /** A game ref replaces any it covers or is covered by: picking a season of a game you have narrows it. */
  const addRef = (ref: GameRef) => ex.setQuery({ games: [...q().games.filter((r) => !refCovers(r, ref) && !refCovers(ref, r)), ref] });
  const setArea = (area: Area) => ex.setQuery({ area });

  const rows = (raw: string): SmartInputRow[] => {
    const t = ex.table();
    if (!t) return [];
    const picked = new Set(q().players);

    // A pasted list of names.
    const names = raw
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length > 1) {
      const found: string[] = [];
      const missing: string[] = [];
      for (const name of names) {
        const res = searchTracker(name, 1);
        const h = res.exact?.h ?? res.candidates[0]?.h;
        const p = h ? t.personOfHandle.get(h) : undefined;
        if (p === undefined) {
          missing.push(name);
          continue;
        }
        const key = t.persons[p].key;
        if (!found.includes(key) && !picked.has(key)) found.push(key);
      }
      if (!found.length) return [];
      return [
        {
          section: 'Players',
          label: `Add ${found.length} player${found.length === 1 ? '' : 's'}`,
          sub: missing.length ? `Not found: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ` and ${missing.length - 4} more` : ''}` : undefined,
          run: () => addPlayers(found),
        },
      ];
    }

    const text = raw.trim();
    const out: SmartInputRow[] = [];
    if (!text) {
      for (const g of topGames(t, 5))
        out.push({ section: 'Most played', label: g.label, sub: `${g.rounds.toLocaleString('en-US')} rounds`, run: () => addRef(g.ref) });
      const v = props.mapView();
      if (v) out.push({ section: 'Places', label: 'This map view', sub: 'Only what you can see right now', run: () => setArea({ kind: 'view', ...v.bounds }) });
      return out;
    }

    // Players
    const res = searchTracker(text, 6);
    const seen = new Set<number>();
    const pushPlayer = (h: string) => {
      const p = t.personOfHandle.get(h);
      if (p === undefined || seen.has(p) || picked.has(t.persons[p].key) || seen.size >= 4) return;
      seen.add(p);
      const person = t.persons[p];
      out.push({ section: 'Players', label: person.name, run: () => addPlayers([person.key]) });
    };
    if (res.exact) pushPlayer(res.exact.h);
    for (const c of res.candidates) pushPlayer(c.h);

    // Games
    for (const s of searchGames(t, text, 4)) {
      out.push({
        section: 'Games',
        label: refLabel(s.ref),
        sub: `${s.rounds.toLocaleString('en-US')} round${s.rounds === 1 ? '' : 's'}`,
        run: () => addRef(s.ref),
      });
    }

    // Places
    const coord = parseCoordinate(text);
    if (coord) {
      out.push({
        section: 'Places',
        label: `Around ${formatCoordinate(coord.lat, coord.lng, 4)}`,
        sub: `Within ${formatDistance(DEFAULT_RADIUS_KM)}`,
        run: () => setArea({ kind: 'circle', lat: coord.lat, lng: coord.lng, km: DEFAULT_RADIUS_KM }),
      });
    }
    const pl = ex.places();
    if (pl && !coord) {
      const low = text.toLowerCase();
      pl.codes
        .map((code, i) => ({ code, name: pl.names[i] }))
        .filter((c) => c.name.toLowerCase().includes(low) || c.code.toLowerCase() === low)
        .sort((a, b) => Number(b.name.toLowerCase().startsWith(low)) - Number(a.name.toLowerCase().startsWith(low)) || a.name.localeCompare(b.name))
        .slice(0, 3)
        .forEach((c) =>
          out.push({
            section: 'Places',
            label: `${countryCodeToFlag(c.code)} ${c.name}`,
            flagged: true,
            run: () => setArea({ kind: 'country', code: c.code }),
          }),
        );
    }
    return out;
  };

  const hint = (raw: string) => {
    if (!raw.trim()) return 'A player, a game like "gauntlet 3 7", a country or a coordinate. Or right-click the map.';
    return rows(raw).length ? null : `Nothing matches "${raw.trim()}"`;
  };

  return (
    <div class="flex items-center gap-1.5">
      <Show when={ex.up()}>
        {(up) => (
          <button
            type="button"
            class="p-2 rounded-lg text-text-secondary hover:text-text-primary hover:bg-white/10 transition-colors shrink-0"
            title={`Back to ${queryWords(ex, up())}`}
            aria-label={`Back to ${queryWords(ex, up())}`}
            onClick={() => ex.replaceQuery(up())}
          >
            <Icon d={ICONS.back} class="w-4 h-4" />
          </button>
        )}
      </Show>
      <div class="flex-1 min-w-0">
        <SmartInput accent="purple" placeholder="Search players, games or places" rows={rows} hint={hint} />
      </div>
    </div>
  );
}

function Chip(props: { label: string; colour?: string | null; flagged?: boolean; title?: string; onRemove: () => void; children?: any }) {
  return (
    <span
      class="inline-flex items-center gap-1.5 max-w-full pl-2.5 pr-0.5 py-0.5 rounded-full bg-white/[0.07] border border-white/10 text-xs text-text-primary"
      title={props.title ?? props.label}
    >
      <Show when={props.colour}>
        <span class="w-2 h-2 rounded-full shrink-0" style={{ background: props.colour! }} />
      </Show>
      <span class="truncate">
        <Show when={props.flagged} fallback={props.label}>
          <FlagText text={props.label} />
        </Show>
      </span>
      {props.children}
      <ClearButton onClick={props.onRemove} title={`Remove ${props.label}`} />
    </span>
  );
}

/** Where you are, as chips; × takes one away. */
export function Chips(props: { ex: Explorer; mapView: () => MapView | null }) {
  const ex = props.ex;
  const q = () => ex.query();
  const count = createMemo(() => q().players.length + q().games.length + (q().area ? 1 : 0));

  return (
    <Show when={count()}>
      <div class="flex flex-wrap items-center gap-1.5">
        <For each={q().players}>
          {(key) => {
            // Who the key is in the data there is now: read where the chip shows it.
            const person = () => {
              const t = ex.table();
              const p = t?.personByKey.get(key);
              return t && p !== undefined ? { p, name: t.persons[p].name } : null;
            };
            const colour = () => {
              const who = person();
              return who ? ex.personColour(who.p) : null;
            };
            return (
              <Chip
                label={person()?.name ?? key}
                colour={colour()}
                title={person() ? undefined : 'Not in your tracker data'}
                onRemove={() => ex.setQuery({ players: q().players.filter((k) => k !== key) })}
              />
            );
          }}
        </For>
        <For each={q().games}>
          {(ref, i) => (
            <Chip label={refLabel(ref, true)} title={refLabel(ref)} onRemove={() => ex.setQuery({ games: q().games.filter((_, k) => k !== i()) })} />
          )}
        </For>
        <Show when={q().area}>
          {(a) => (
            <Chip label={areaLabel(ex, a())} flagged={a().kind === 'country'} onRemove={() => ex.setQuery({ area: null })}>
              <Show when={a().kind === 'circle' ? (a() as Extract<Area, { kind: 'circle' }>) : null}>
                {(c) => (
                  <select
                    class="bg-transparent text-[11px] text-text-secondary hover:text-text-primary focus:outline-none cursor-pointer"
                    value={c().km}
                    title="Radius"
                    onChange={(e) => ex.setQuery({ area: { ...c(), km: Number(e.currentTarget.value) } })}
                  >
                    <For each={[...new Set([...RADII, c().km])].sort((x, y) => x - y)}>{(r) => <option value={r}>{formatDistance(r)}</option>}</For>
                  </select>
                )}
              </Show>
              <Show when={a().kind === 'view'}>
                <button
                  type="button"
                  class="text-[11px] text-text-secondary hover:text-text-primary"
                  title="Use the map as it is now"
                  onClick={() => {
                    const v = props.mapView();
                    if (v) ex.setQuery({ area: { kind: 'view', ...v.bounds } });
                  }}
                >
                  update
                </button>
              </Show>
            </Chip>
          )}
        </Show>
        <Show when={count() > 1}>
          <button
            type="button"
            class="text-[11px] text-text-muted hover:text-text-primary px-1"
            onClick={() => ex.replaceQuery({ players: [], games: [], area: null })}
          >
            Clear
          </button>
        </Show>
      </div>
    </Show>
  );
}
