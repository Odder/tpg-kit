// What the panel shows when the query comes down to one thing: a round, a
// player, two players, or a spot. Each is a header, a stats line and one list,
// with the same rows as everywhere else.

import { createMemo, createSignal, For, Show } from 'solid-js';
import { CountryFlag } from '@tpg-kit/ui';
import { copyToClipboard } from '@tpg-kit/browser';
import { formatCoordinate } from '@tpg-kit/geo';
import {
  roundStandings,
  neighbourRounds,
  playerProfile,
  playerCountries,
  playerRounds,
  headToHead,
  spotSummary,
  usesOf,
  usesByGame,
  reusedSpots,
  seasonLabel,
  roundLabel,
  shortSeason,
  shortRound,
  type GameRef,
  type Table,
} from '@tpg-kit/explorer';
import type { Explorer } from './state';
import {
  Country,
  ICONS,
  Icon,
  IconButton,
  MoreButton,
  NUM,
  ROW,
  SECTION_LABEL,
  Section,
  SplitBar,
  Stats,
  ViewHeader,
  km,
  ordinal,
  plural,
  roundTitle,
} from './ui';
import { playersInProximity, roundInProximity } from './links';

/** What a view tells the map it's pointing at, and what a click picks. */
export interface Pointing {
  person: (p: number | null) => void;
  round: (r: number | null) => void;
  row: (row: number | null) => void;
  /** Ring a handful of submissions (a country's, say). */
  rows: (rows: number[] | null) => void;
  /** Pick a submission; `fly` brings the map to it (picked from a list, not the map). */
  pick: (row: number, fly?: boolean) => void;
  /** The picked submission, if any. */
  picked: () => number | null;
  unpick: () => void;
}

interface ViewProps {
  ex: Explorer;
  point: Pointing;
}

const PAGE = 60;

const roundRef = (t: Table, r: number): GameRef => {
  const R = t.rounds[r];
  return { game: t.games[R.game], season: R.season, round: R.round };
};

/** "1st" in green for the podium, plain after, a dash when unknown. */
function Placing(props: { n: number }) {
  return (
    <span class={`w-7 text-[11px] font-mono tabular-nums shrink-0 ${props.n <= 3 ? 'text-accent-green font-semibold' : 'text-text-muted'}`}>
      {Number.isNaN(props.n) ? '–' : props.n}
    </span>
  );
}

// ── One round ──

export function RoundView(props: ViewProps & { round: number }) {
  const ex = props.ex;
  const t = () => ex.table()!;
  const R = () => t().rounds[props.round];
  const standings = createMemo(() => roundStandings(t(), props.round));
  const nb = createMemo(() => neighbourRounds(t(), props.round));
  const picked = createMemo(() => new Set(ex.pickedPeople()));
  const [shown, setShown] = createSignal(PAGE);
  const [copied, setCopied] = createSignal(false);
  // Stepping keeps the players you're following.
  const step = (r: number) => ex.setQuery({ games: [roundRef(t(), r)] });
  const proximity = createMemo(() => roundInProximity(t(), props.round, standings()));
  // One country for everyone (a US game) says nothing per row.
  const countryOf = (row: number) => ex.places()?.loc[t().loc[row]] ?? -1;
  const mixed = createMemo(() => new Set(standings().map((s) => countryOf(s.row))).size > 1);

  const copy = () => {
    const lines = standings().map(
      (s) => `${Number.isNaN(s.placing) ? '–' : `${s.placing}.`} ${t().persons[s.person].name}${Number.isNaN(s.dist) ? '' : ` — ${km(s.dist)}`}`,
    );
    void copyToClipboard(`${roundTitle(t(), props.round)}\n${lines.join('\n')}`).then((ok) => {
      if (ok) {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }
    });
  };

  return (
    <div class="pb-2">
      <ViewHeader
        title={t().games[R().game]}
        sub={`${seasonLabel(R().season)} · ${roundLabel(R().round)}`}
        right={
          <>
            <IconButton d={ICONS.chevronLeft} title="Previous round" disabled={nb().prev < 0} onClick={() => step(nb().prev)} />
            <IconButton d={ICONS.chevronRight} title="Next round" disabled={nb().next < 0} onClick={() => step(nb().next)} />
          </>
        }
      />
      <div class="flex items-center gap-1.5 px-3.5 pb-1 text-xs text-text-secondary min-w-0">
        <Icon d={ICONS.pin} class="w-3.5 h-3.5 text-accent-red shrink-0" />
        <Show when={R().target} fallback={<span class="text-text-muted">No target on file</span>}>
          {(a) => (
            <>
              <Country places={ex.places()} id={ex.places()?.target[props.round] ?? -1} class="truncate" />
              <span class="font-mono text-[11px] text-text-muted shrink-0">{formatCoordinate(a().lat, a().lng, 3)}</span>
            </>
          )}
        </Show>
      </div>
      <Stats items={[plural(R().players, 'player', 'players'), R().host && `hosted by ${R().host}`]} />
      <Show when={R().targetCount > 1}>
        <p class="px-3.5 pb-2 text-[11px] text-accent-orange/90">
          {R().targetCount} targets on file, so there are no distances. Placings are as the map lists them.
        </p>
      </Show>
      <Section
        label="Standings"
        right={
          <span class="flex items-center">
            <IconButton d={ICONS.copy} title={copied() ? 'Copied' : 'Copy the standings'} onClick={copy} />
            <Show when={proximity()}>{(href) => <IconButton d={ICONS.external} title="Open in Proximity" href={href()} />}</Show>
          </span>
        }
      >
        {/* Worked out anew for every table: a row is kept by its submission, whose number an alias change keeps. */}
        <For each={standings().slice(0, shown())} keyed={(s) => s.row}>
          {(s) => (
            <button
              type="button"
              class={`${ROW} ${picked().has(s().person) ? 'bg-white/[0.07]' : ''}`}
              onMouseEnter={() => props.point.row(s().row)}
              onMouseLeave={() => props.point.row(null)}
              onClick={() => props.point.pick(s().row)}
            >
              <Placing n={s().placing} />
              <Show when={ex.personColour(s().person)}>{(c) => <span class="w-2 h-2 rounded-full shrink-0" style={{ background: c() }} />}</Show>
              <span class="flex-1 min-w-0 truncate text-xs text-text-primary">{t().persons[s().person].name}</span>
              <Show when={mixed()}>
                <Country places={ex.places()} id={countryOf(s().row)} short class="text-[10px] text-text-muted shrink-0" />
              </Show>
              <span class={NUM}>{km(s().dist)}</span>
            </button>
          )}
        </For>
        <MoreButton left={standings().length - shown()} onClick={() => setShown((n) => n + PAGE)} />
      </Section>
    </div>
  );
}

// ── One player ──

export function PlayerView(props: ViewProps & { person: number }) {
  const ex = props.ex;
  const t = () => ex.table()!;
  const person = () => t().persons[props.person];
  const profile = createMemo(() => playerProfile(t(), ex.selection()!, props.person));
  // Inside one game, their rounds; across several, their games.
  const rounds = createMemo(() => (profile().games.length === 1 ? playerRounds(t(), ex.selection()!, props.person) : []));
  const [shown, setShown] = createSignal(PAGE);
  const narrowTo = (game: number) => ex.setQuery({ games: [{ game: t().games[game] }] });
  const openRound = (r: number) => ex.setQuery({ games: [roundRef(t(), r)] });
  const aliases = () => person().handles.length - 1;
  // A picked submission of theirs takes the panel: where else that spot was used.
  const picked = createMemo(() => {
    const r = props.point.picked();
    return r !== null && r < t().n && t().person[r] === props.person ? r : null;
  });
  const spots = createMemo(() => reusedSpots(t(), ex.selection()!, props.person));
  /** The picked submission, as something a Show can hand its content (row 0 is a submission). */
  const card = createMemo(() => {
    const row = picked();
    return row === null ? null : { row };
  });

  return (
    <div class="pb-2">
      <ViewHeader
        dot={ex.personColour(props.person)}
        title={person().name}
        sub={
          aliases()
            ? `${aliases()} other name${aliases() === 1 ? '' : 's'}: ${person()
                .handles.filter((h) => h !== person().key)
                .join(', ')}`
            : undefined
        }
        right={<Show when={playersInProximity([person().name])}>{(href) => <IconButton d={ICONS.external} title="Open in Proximity" href={href()} />}</Show>}
      />
      <Stats
        items={[
          plural(profile().submissions, 'submission', 'submissions'),
          plural(profile().rounds, 'round', 'rounds'),
          plural(profile().wins, 'win', 'wins'),
          !Number.isNaN(profile().median) && `${km(profile().median)} median`,
        ]}
      />
      <Show when={picked() === null} fallback={<Show when={card()}>{(c) => <SubmissionCard ex={ex} point={props.point} row={c().row} />}</Show>}>
        <Countries ex={ex} point={props.point} person={props.person} total={profile().submissions} />
        <Show when={spots().length}>
          <Section label="Most re-used spots">
            {/* Each of the player's lists is worked out anew for every table: a spot is kept by its submission, a game and a round by their own. */}
            <For each={spots()} keyed={(s) => s.row}>
              {(s) => (
                <button
                  type="button"
                  class={ROW}
                  onMouseEnter={() => props.point.row(s().row)}
                  onMouseLeave={() => props.point.row(null)}
                  onClick={() => props.point.pick(s().row, true)}
                >
                  {/* Several spots share a country: the coordinates tell them apart. */}
                  <span class="flex-1 min-w-0 flex items-center gap-1.5 truncate text-xs text-text-primary">
                    <Country places={ex.places()} id={ex.places()?.loc[t().loc[s().row]] ?? -1} short class="shrink-0 text-text-secondary" />
                    <span class="font-mono text-[11px] truncate">{formatCoordinate(t().lat[s().row], t().lng[s().row], 3)}</span>
                  </span>
                  <span class={`${NUM} text-right`}>
                    {s().rounds} rounds{s().games > 1 ? ` · ${s().games} games` : ''}
                  </span>
                </button>
              )}
            </For>
          </Section>
        </Show>
        <Show
          when={rounds().length}
          fallback={
            <Section label="Games">
              <For each={profile().games.slice(0, shown())} keyed={(g) => g.game}>
                {(g) => (
                  <button type="button" class={ROW} onClick={() => narrowTo(g().game)}>
                    <span class="flex-1 min-w-0 truncate text-xs text-text-primary">{t().games[g().game]}</span>
                    <span class="text-[10px] text-text-muted shrink-0">
                      {g().seasons.length > 3 ? `${g().seasons.length} seasons` : g().seasons.map(shortSeason).join(', ')}
                    </span>
                    <span class={`${NUM} w-12 text-right`}>
                      {g().rounds} rd{g().rounds === 1 ? '' : 's'}
                    </span>
                    <span class={`${NUM} w-12 text-right`}>{g().wins ? `${g().wins} win${g().wins === 1 ? '' : 's'}` : ''}</span>
                  </button>
                )}
              </For>
              <MoreButton left={profile().games.length - shown()} onClick={() => setShown((n) => n + PAGE)} />
            </Section>
          }
        >
          <Section label="Rounds">
            <For each={rounds().slice(0, shown())} keyed={(r) => r.round}>
              {(r) => (
                <button
                  type="button"
                  class={ROW}
                  onMouseEnter={() => props.point.row(r().row)}
                  onMouseLeave={() => props.point.row(null)}
                  onClick={() => openRound(r().round)}
                >
                  <span class="flex-1 min-w-0 truncate text-xs text-text-primary">
                    {shortSeason(t().rounds[r().round].season)} · {shortRound(t().rounds[r().round].round)}
                  </span>
                  <span class={`${NUM} w-10 text-right ${r().placing <= 3 ? 'text-accent-green' : ''}`}>{ordinal(r().placing)}</span>
                  <span class={`${NUM} w-16 text-right`}>{km(r().dist)}</span>
                </button>
              )}
            </For>
            <MoreButton left={rounds().length - shown()} onClick={() => setShown((n) => n + PAGE)} />
          </Section>
        </Show>
      </Show>
    </div>
  );
}

/** Countries with a bar of their own; the rest as flags. */
const TOP_COUNTRIES = 6;
/** Flags shown before "+N" (about two rows). */
const FLAGS_FOLDED = 20;

/** A country's flag; a globe for a code that isn't a real one (Natural Earth's -99s). */
const Flag = (props: { code: string }) => (
  <Show when={/^[A-Z]{2}$/.test(props.code)} fallback={<span>{'🌍'}</span>}>
    <CountryFlag code={props.code} />
  </Show>
);

const share = (part: number, whole: number) => {
  const pc = whole ? (100 * part) / whole : 0;
  return pc >= 1 ? `${Math.round(pc)}%` : '<1%';
};

/**
 * Where a player submitted from: a bar per country (scaled to the top one; the
 * figure is its share of all their submissions), how many spots they used there and the rounds they won from
 * it, the rest as flags. Hovering rings that country's submissions on the
 * map; a click narrows to it.
 */
function Countries(props: ViewProps & { person: number; total: number }) {
  const ex = props.ex;
  const t = () => ex.table()!;
  const list = createMemo(() => {
    const pl = ex.places();
    return pl ? playerCountries(t(), ex.selection()!, props.person, pl) : [];
  });
  // The countries go away with a new tracker index, a moment before the rows that name them do.
  const code = (c: number) => ex.places()?.codes[c] ?? '';
  const name = (c: number) => ex.places()?.names[c] ?? '';
  const narrow = (c: number) => {
    props.point.rows(null);
    ex.setQuery({ area: { kind: 'country', code: code(c) } });
  };
  const colour = () => ex.personColour(props.person) ?? '#a855f7';
  const most = () => list()[0]?.submissions || 1;
  const [allFlags, setAllFlags] = createSignal(false);
  const flags = () => {
    const rest = list().slice(TOP_COUNTRIES);
    return allFlags() ? rest : rest.slice(0, FLAGS_FOLDED);
  };
  const folded = () => (allFlags() ? 0 : Math.max(0, list().length - TOP_COUNTRIES - FLAGS_FOLDED));
  // Already inside one country: the chip says so.
  const inCountry = () => ex.query().area?.kind === 'country';

  return (
    <Show when={!inCountry() && ex.placesState() !== 'unavailable'}>
      <Show
        when={ex.placesState() === 'ready'}
        fallback={
          <Section label="Countries">
            <p class="px-2.5 py-1 text-xs text-text-muted">Working out countries…</p>
          </Section>
        }
      >
        <Show when={list().length}>
          <Section label="Countries" right={<span class="text-[10px] text-text-muted">{plural(list().length, 'country', 'countries')}</span>}>
            {/* Worked out anew for every table: a country's row and its flag are kept by the country. */}
            <For each={list().slice(0, TOP_COUNTRIES)} keyed={(c) => c.country}>
              {(c) => (
                <button
                  type="button"
                  class={`${ROW} relative overflow-hidden`}
                  title={`${plural(c().submissions, 'submission', 'submissions')} in ${plural(c().rounds, 'round', 'rounds')}. Show only ${name(c().country)}`}
                  onMouseEnter={() => props.point.rows(c().rows)}
                  onMouseLeave={() => props.point.rows(null)}
                  onClick={() => narrow(c().country)}
                >
                  {/* Behind the row, against the country they submitted from most. */}
                  <span
                    class="absolute inset-y-0 left-0 pointer-events-none"
                    style={{ width: `${(100 * c().submissions) / most()}%`, background: colour(), opacity: 0.16 }}
                    aria-hidden="true"
                  />
                  <span class="relative flex-1 min-w-0 truncate text-xs text-text-primary">
                    <Country places={ex.places()} id={c().country} />
                  </span>
                  <span class="relative text-[10px] text-text-muted shrink-0">{plural(c().spots, 'spot', 'spots')}</span>
                  <span class={`relative ${NUM} w-9 text-right`}>{share(c().submissions, props.total)}</span>
                  <span class={`relative ${NUM} w-16 text-right whitespace-nowrap ${c().wins ? 'text-accent-green' : ''}`}>
                    {c().wins ? plural(c().wins, 'win', 'wins') : ''}
                  </span>
                </button>
              )}
            </For>
            <Show when={list().length > TOP_COUNTRIES}>
              <div class="flex flex-wrap items-center gap-0.5 px-2 pt-1">
                <span class="text-[10px] text-text-muted mr-1">Also</span>
                <For each={flags()} keyed={(c) => c.country}>
                  {(c) => (
                    <button
                      type="button"
                      class="px-1 py-0.5 rounded hover:bg-white/10 transition-colors text-sm leading-none"
                      title={`${name(c().country)}: ${plural(c().submissions, 'submission', 'submissions')}${c().wins ? `, ${plural(c().wins, 'win', 'wins')}` : ''}`}
                      aria-label={name(c().country)}
                      onMouseEnter={() => props.point.rows(c().rows)}
                      onMouseLeave={() => props.point.rows(null)}
                      onClick={() => narrow(c().country)}
                    >
                      <Flag code={code(c().country)} />
                    </button>
                  )}
                </For>
                <Show when={folded()}>
                  <button
                    type="button"
                    class="px-1.5 py-0.5 rounded text-[10px] font-mono text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors"
                    title="Show every country"
                    onClick={() => setAllFlags(true)}
                  >
                    +{folded()}
                  </button>
                </Show>
              </div>
            </Show>
          </Section>
        </Show>
      </Show>
    </Show>
  );
}

/**
 * One submission's whole history: every round its spot was used in, by game,
 * with how it placed each time. Not narrowed by the query.
 */
function SubmissionCard(props: ViewProps & { row: number }) {
  const ex = props.ex;
  const t = () => ex.table()!;
  const uses = createMemo(() => usesOf(t(), props.row));
  const groups = createMemo(() => usesByGame(t(), uses()));
  const [copied, setCopied] = createSignal(false);
  const country = () => ex.places()?.loc[t().loc[props.row]] ?? -1;
  // Opening a round keeps the player, and the submission picked there.
  const openUse = (id: number) => {
    ex.setQuery({ games: [roundRef(t(), t().round[id])] });
    props.point.pick(id);
  };
  const copy = () => {
    void copyToClipboard(`${t().lat[props.row]}, ${t().lng[props.row]}`).then((ok) => {
      if (ok) {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }
    });
  };

  return (
    <div class="pt-2">
      <div class="flex items-center gap-1 pl-3.5 pr-2">
        <span class={`${SECTION_LABEL} flex-1`}>This submission</span>
        <IconButton d={ICONS.copy} title={copied() ? 'Copied' : 'Copy the coordinates'} onClick={copy} />
        <IconButton d={ICONS.close} title="Back to all their games" onClick={props.point.unpick} />
      </div>
      <div class="flex items-center gap-1.5 px-3.5 text-xs text-text-primary min-w-0">
        <span class="w-2 h-2 rounded-full shrink-0" style={{ background: ex.rowColour(props.row) }} />
        <Show when={country() >= 0}>
          <Country places={ex.places()} id={country()} class="truncate" />
        </Show>
        <span class="font-mono text-[11px] text-text-muted shrink-0">{formatCoordinate(t().lat[props.row], t().lng[props.row], 4)}</span>
      </div>
      <Stats items={[`Used in ${plural(uses().length, 'round', 'rounds')}`, groups().length > 1 && plural(groups().length, 'game', 'games')]} />
      <For each={groups()} keyed={(g) => g.game}>
        {(g) => (
          <div class="pt-1">
            <div class="flex items-baseline gap-2 px-3.5 pb-0.5">
              <span class="text-xs font-medium text-text-secondary truncate">{t().games[g().game]}</span>
              <span class="ml-auto text-[10px] text-text-muted shrink-0">{t().servers[t().server[g().rows[0]]] || ''}</span>
            </div>
            <div class="px-1.5 space-y-px">
              <For each={g().rows}>
                {(id) => {
                  const R = () => t().rounds[t().round[id]];
                  return (
                    <button
                      type="button"
                      class={`${ROW} ${id === props.row ? 'bg-white/[0.07]' : ''}`}
                      onMouseEnter={() => props.point.round(t().round[id])}
                      onMouseLeave={() => props.point.round(null)}
                      onClick={() => openUse(id)}
                    >
                      <span class="flex-1 min-w-0 truncate text-xs text-text-primary">
                        {shortSeason(R().season)} · {shortRound(R().round)}
                      </span>
                      <span class={`${NUM} w-10 text-right ${t().placing[id] <= 3 ? 'text-accent-green' : ''}`}>{ordinal(t().placing[id])}</span>
                      <span class={`${NUM} w-16 text-right`}>{km(t().dist[id])}</span>
                    </button>
                  );
                }}
              </For>
            </div>
          </div>
        )}
      </For>
    </div>
  );
}

// ── Two players ──

export function DuelView(props: ViewProps & { a: number; b: number }) {
  const ex = props.ex;
  const t = () => ex.table()!;
  const h = createMemo(() => headToHead(t(), ex.selection()!, props.a, props.b));
  const name = (p: number) => t().persons[p].name;
  const colourA = () => ex.personColour(props.a) ?? '#a855f7';
  const colourB = () => ex.personColour(props.b) ?? '#3b82f6';
  const [shown, setShown] = createSignal(PAGE);
  const openRound = (r: number) => ex.setQuery({ games: [roundRef(t(), r)] });
  const value = (x: { placing: number; dist: number }) => (!Number.isNaN(x.dist) ? km(x.dist) : !Number.isNaN(x.placing) ? ordinal(x.placing) : '—');

  return (
    <div class="pb-2">
      <ViewHeader
        title={
          <span class="inline-flex items-center gap-1.5 flex-wrap">
            <span class="w-2 h-2 rounded-full" style={{ background: colourA() }} />
            {name(props.a)}
            <span class="text-text-muted font-normal text-xs">vs</span>
            <span class="w-2 h-2 rounded-full" style={{ background: colourB() }} />
            {name(props.b)}
          </span>
        }
        right={
          <Show when={playersInProximity([name(props.a), name(props.b)])}>
            {(href) => <IconButton d={ICONS.external} title="Open both in Proximity" href={href()} />}
          </Show>
        }
      />
      <Show when={h().together} fallback={<p class="px-3.5 pb-2 text-xs text-text-muted">They haven't played a round together here.</p>}>
        <Stats items={[plural(h().together, 'round together', 'rounds together'), h().ties > 0 && plural(h().ties, 'tie', 'ties')]} />
        <SplitBar a={h().aAhead} b={h().bAhead} colourA={colourA()} colourB={colourB()} />
        <Section label="Rounds together">
          {/* Worked out anew for every table: a row is kept by its round. */}
          <For each={h().duels.slice(0, shown())} keyed={(d) => d.round}>
            {(d) => (
              <button
                type="button"
                class={ROW}
                onMouseEnter={() => props.point.round(d().round)}
                onMouseLeave={() => props.point.round(null)}
                onClick={() => openRound(d().round)}
              >
                <span class="flex-1 min-w-0 truncate text-xs text-text-secondary">{roundTitle(t(), d().round)}</span>
                <span class={`${NUM} w-14 text-right`} style={d().winner === 'a' ? { color: colourA(), 'font-weight': 600 } : undefined}>
                  {value(d().a)}
                </span>
                <span class={`${NUM} w-14 text-right`} style={d().winner === 'b' ? { color: colourB(), 'font-weight': 600 } : undefined}>
                  {value(d().b)}
                </span>
              </button>
            )}
          </For>
          <MoreButton left={h().duels.length - shown()} onClick={() => setShown((n) => n + PAGE)} />
        </Section>
      </Show>
    </div>
  );
}

// ── One spot ──

export function SpotView(props: ViewProps & { lat: number; lng: number; km: number }) {
  const ex = props.ex;
  const t = () => ex.table()!;
  const s = createMemo(() => spotSummary(t(), ex.selection()!, { lat: props.lat, lng: props.lng }, props.km));
  // Who submitted most here, each with their key, read from the table that made the list: what it keeps them by.
  const top = createMemo(() => {
    const tt = t();
    return s().top.map((x) => ({ ...x, key: tt.persons[x.person].key }));
  });
  const openRound = (r: number) => ex.setQuery({ games: [roundRef(t(), r)], area: null });
  const addPlayer = (p: number) => ex.setQuery({ players: [...ex.query().players, t().persons[p].key] });

  return (
    <div class="pb-2">
      <ViewHeader title={`Within ${km(props.km)}`} sub={formatCoordinate(props.lat, props.lng, 4)} />
      <Stats items={[plural(s().submissions, 'submission', 'submissions'), plural(s().players, 'player', 'players')]} />
      <Section label="Rounds with their target here">
        <Show when={s().rounds.length} fallback={<p class="px-2.5 py-1 text-xs text-text-muted">None yet.</p>}>
          {/* Worked out anew for every table: a round is kept by its number, a player below by their key. */}
          <For each={s().rounds.slice(0, 20)} keyed={(a) => a.round}>
            {(a) => (
              <button
                type="button"
                class={ROW}
                onMouseEnter={() => props.point.round(a().round)}
                onMouseLeave={() => props.point.round(null)}
                onClick={() => openRound(a().round)}
              >
                <Icon d={ICONS.pin} class="w-3.5 h-3.5 text-accent-red shrink-0" />
                <span class="flex-1 min-w-0 truncate text-xs text-text-primary">{roundTitle(t(), a().round)}</span>
                <span class={NUM}>{km(a().km)} away</span>
              </button>
            )}
          </For>
        </Show>
      </Section>
      <Show when={top().length}>
        <Section label="Most submissions here">
          <For each={top()} keyed={(x) => x.key}>
            {(x) => (
              <button
                type="button"
                class={ROW}
                onMouseEnter={() => props.point.person(x().person)}
                onMouseLeave={() => props.point.person(null)}
                onClick={() => addPlayer(x().person)}
              >
                <span class="flex-1 min-w-0 truncate text-xs text-text-primary">{t().persons[x().person].name}</span>
                <span class={NUM}>{x().submissions}</span>
              </button>
            )}
          </For>
        </Section>
      </Show>
    </div>
  );
}
