// The selection listed three ways when it isn't down to one thing: by player,
// by game (game › season › round) and by place. Clicking a row narrows the
// query to it; the + on a player adds them to the ones you're comparing.

import { createMemo, createSignal, For, Show } from 'solid-js';
import { FlagText } from '@tpg-kit/ui';
import { countryCodeToFlag } from '@tpg-kit/geo';
import { playersLens, gamesLens, placesLens, sortPlayers, seasonLabel, shortRound, type GameRef, type PlayerSort } from '@tpg-kit/explorer';
import type { Explorer } from './state';
import type { Pointing } from './Views';
import { Country, ICONS, Icon, MoreButton, NUM, ROW, SECTION_LABEL, km, plural } from './ui';

interface ListProps {
  ex: Explorer;
  point: Pointing;
}

const PAGE = 100;

// ── Players ──

const COLUMNS: { id: PlayerSort; label: string; title: string; width: string }[] = [
  { id: 'rounds', label: 'Rounds', title: 'Rounds played', width: 'w-12' },
  { id: 'wins', label: 'Wins', title: 'Rounds won', width: 'w-10' },
  { id: 'median', label: 'Median', title: 'Median distance to the target', width: 'w-16' },
];

export function PlayersList(props: ListProps) {
  const ex = props.ex;
  const base = createMemo(() => {
    const t = ex.table(),
      sel = ex.selection();
    return t && sel ? playersLens(t, sel, 'wins') : [];
  });
  // Each row with its player's key, read from the table that made the row: what the list keeps it by.
  const rows = createMemo(() => {
    const t = ex.table()!;
    return sortPlayers(t, [...base()], ex.state().sort).map((r) => ({ ...r, key: t.persons[r.person].key }));
  });
  // A page of them, and again from the first page for each new list.
  const [shown, setShown] = createSignal(() => {
    rows();
    return PAGE;
  });
  const picked = () => ex.query().players;

  return (
    <Show when={rows().length} fallback={<Nothing ex={ex} />}>
      <div class="flex items-center gap-2 px-4 pt-2 pb-1">
        <span class={`${SECTION_LABEL} flex-1`}>{plural(rows().length, 'player', 'players')}</span>
        <For each={COLUMNS}>
          {(c) => (
            <button
              type="button"
              class={`${SECTION_LABEL} ${c.width} text-right transition-colors ${ex.state().sort === c.id ? '!text-accent-purple' : 'hover:text-text-secondary'}`}
              title={`Sort by ${c.title.toLowerCase()}`}
              onClick={() => ex.setSort(c.id)}
            >
              {c.label}
            </button>
          )}
        </For>
      </div>
      <div class="px-1.5 space-y-px">
        {/* The rows are worked out anew for every table (an alias change builds one): a row is kept by its player's key. */}
        <For each={rows().slice(0, shown())} keyed={(r) => r.key}>
          {(r) => {
            const person = () => ex.table()!.persons[r().person];
            const inQuery = () => picked().includes(person().key);
            return (
              <div
                class={`group/row ${ROW} cursor-pointer`}
                role="button"
                tabindex="0"
                title={`Look at ${person().name}`}
                onMouseEnter={() => props.point.person(r().person)}
                onMouseLeave={() => props.point.person(null)}
                onClick={() => ex.setQuery({ players: [person().key] })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') ex.setQuery({ players: [person().key] });
                }}
              >
                <span class="flex-1 min-w-0 flex items-center gap-1.5">
                  <Show when={ex.personColour(r().person)}>{(c) => <span class="w-2 h-2 rounded-full shrink-0" style={{ background: c() }} />}</Show>
                  <span class="truncate text-xs text-text-primary">{person().name}</span>
                  <Show when={!inQuery()}>
                    <button
                      type="button"
                      class="ml-auto p-0.5 rounded text-text-muted hover:text-accent-purple md:opacity-0 md:group-hover/row:opacity-100 focus:opacity-100 transition-opacity shrink-0"
                      title={`Compare: add ${person().name}`}
                      aria-label={`Compare: add ${person().name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        ex.setQuery({ players: [...picked(), person().key] });
                      }}
                    >
                      <Icon d={ICONS.plus} class="w-3 h-3" />
                    </button>
                  </Show>
                </span>
                <span class={`${NUM} w-12 text-right`}>{r().rounds.toLocaleString('en-US')}</span>
                <span class={`${NUM} w-10 text-right`}>{r().wins.toLocaleString('en-US')}</span>
                <span class={`${NUM} w-16 text-right !text-text-primary`}>{km(r().median)}</span>
              </div>
            );
          }}
        </For>
        <MoreButton left={rows().length - shown()} onClick={() => setShown((n) => n + PAGE)} />
      </div>
    </Show>
  );
}

// ── Games ──

export function GamesList(props: ListProps) {
  const ex = props.ex;
  const tree = createMemo(() => {
    const t = ex.table(),
      sel = ex.selection();
    return t && sel ? gamesLens(t, sel) : [];
  });
  const [open, setOpen] = createSignal<Set<string>>(new Set());
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  // A single game or season opens by itself.
  const isOpen = (k: string, only: boolean) => only || open().has(k);
  const narrow = (ref: GameRef) => ex.setQuery({ games: [ref] });
  const t = () => ex.table()!;

  return (
    <Show when={tree().length} fallback={<Nothing ex={ex} />}>
      <div class={`${SECTION_LABEL} px-4 pt-2 pb-1`}>{plural(tree().length, 'game', 'games')}</div>
      <div class="px-1.5 space-y-px">
        {/* The tree is worked out anew for every table: a game, a season and a round are each kept by their own. */}
        <For each={tree()} keyed={(g) => g.game}>
          {(g) => {
            const name = () => t().games[g().game];
            const gk = () => `g${g().game}`;
            const gOpen = () => isOpen(gk(), tree().length === 1);
            return (
              <div>
                <TreeRow
                  depth={0}
                  open={gOpen()}
                  onToggle={() => toggle(gk())}
                  onPick={() => narrow({ game: name() })}
                  label={name()}
                  meta={`${g().rounds.toLocaleString('en-US')} rds`}
                />
                <Show when={gOpen()}>
                  <For each={g().seasons} keyed={(s) => s.season}>
                    {(s) => {
                      const sk = () => `${gk()}|${s().season}`;
                      const sOpen = () => isOpen(sk(), g().seasons.length === 1);
                      return (
                        <div>
                          <TreeRow
                            depth={1}
                            open={sOpen()}
                            onToggle={() => toggle(sk())}
                            onPick={() => narrow({ game: name(), season: s().season })}
                            label={seasonLabel(s().season)}
                            meta={`${s().rounds.length} rds`}
                          />
                          <Show when={sOpen()}>
                            <For each={s().rounds} keyed={(rr) => rr.round}>
                              {(rr) => {
                                const R = () => t().rounds[rr().round];
                                return (
                                  <button
                                    type="button"
                                    class={`${ROW} pl-12`}
                                    onMouseEnter={() => props.point.round(rr().round)}
                                    onMouseLeave={() => props.point.round(null)}
                                    onClick={() => narrow({ game: name(), season: s().season, round: R().round })}
                                  >
                                    <span class="w-9 text-[11px] font-mono text-text-muted shrink-0">{shortRound(R().round)}</span>
                                    <Show when={R().target}>
                                      <Country
                                        places={ex.places()}
                                        id={ex.places()?.target[rr().round] ?? -1}
                                        short
                                        class="text-[10px] text-text-muted shrink-0"
                                      />
                                    </Show>
                                    <span class="flex-1 min-w-0 truncate text-xs text-text-secondary text-right">
                                      {R().winner >= 0 ? t().persons[R().winner].name : ''}
                                    </span>
                                    <span class={`${NUM} w-16 text-right`}>{km(R().winDist)}</span>
                                  </button>
                                );
                              }}
                            </For>
                          </Show>
                        </div>
                      );
                    }}
                  </For>
                </Show>
              </div>
            );
          }}
        </For>
      </div>
    </Show>
  );
}

function TreeRow(props: { depth: number; open: boolean; onToggle: () => void; onPick: () => void; label: string; meta: string }) {
  return (
    <div class="flex items-center rounded-lg hover:bg-white/[0.06] transition-colors" style={{ 'padding-left': `${props.depth * 16}px` }}>
      <button
        type="button"
        class="p-1.5 text-text-muted hover:text-text-primary shrink-0"
        onClick={() => props.onToggle()}
        aria-label={props.open ? 'Collapse' : 'Expand'}
      >
        <Icon d={props.open ? ICONS.chevronDown : ICONS.chevronRight} class="w-3 h-3" />
      </button>
      <button type="button" class="flex-1 min-w-0 flex items-center gap-2 py-1.5 pr-2.5 text-left" onClick={() => props.onPick()} title={`Only ${props.label}`}>
        <span class={`truncate text-xs ${props.depth ? 'text-text-secondary' : 'text-text-primary'}`}>{props.label}</span>
        <span class={`${NUM} ml-auto`}>{props.meta}</span>
      </button>
    </div>
  );
}

// ── Places ──

export function PlacesList(props: ListProps) {
  const ex = props.ex;
  const rows = createMemo(() => {
    const t = ex.table(),
      sel = ex.selection(),
      pl = ex.places();
    return t && sel && pl ? placesLens(t, sel, pl) : [];
  });

  return (
    <Show
      when={ex.places()}
      fallback={
        <p class="px-4 py-3 text-xs text-text-muted">
          {ex.placesState() === 'loading' ? 'Working out which country every submission is in…' : "Countries aren't available in this browser."}
        </p>
      }
    >
      {(pl) => (
        <Show when={rows().length} fallback={<Nothing ex={ex} />}>
          <div class="flex items-center gap-2 px-4 pt-2 pb-1">
            <span class={`${SECTION_LABEL} flex-1`}>{plural(rows().filter((r) => r.country >= 0).length, 'country', 'countries')}</span>
            <span class={`${SECTION_LABEL} w-20 text-right`}>Submissions</span>
            <span class={`${SECTION_LABEL} w-12 text-right`}>Players</span>
          </div>
          <div class="px-1.5 space-y-px">
            {/* Worked out anew for every table: a row is kept by its country. */}
            <For each={rows()} keyed={(r) => r.country}>
              {(r) => (
                <button
                  type="button"
                  class={`${ROW} disabled:cursor-default disabled:hover:bg-transparent`}
                  disabled={r().country < 0}
                  onClick={() => r().country >= 0 && ex.setQuery({ area: { kind: 'country', code: pl().codes[r().country] } })}
                >
                  <span class="flex-1 min-w-0 truncate text-xs text-text-primary">
                    <Show when={r().country >= 0} fallback={<span class="text-text-muted">At sea or unknown</span>}>
                      <FlagText text={`${countryCodeToFlag(pl().codes[r().country])} ${pl().names[r().country]}`} />
                    </Show>
                  </span>
                  <span class={`${NUM} w-20 text-right`}>{r().submissions.toLocaleString('en-US')}</span>
                  <span class={`${NUM} w-12 text-right`}>{r().players.toLocaleString('en-US')}</span>
                </button>
              )}
            </For>
          </div>
        </Show>
      )}
    </Show>
  );
}

function Nothing(props: { ex: Explorer }) {
  return <p class="px-4 py-3 text-xs text-text-muted">{props.ex.selection()?.waiting ? 'Working out countries…' : 'Nothing matches.'}</p>;
}
