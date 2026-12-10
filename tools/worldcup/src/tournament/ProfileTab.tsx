// One player, in depth.
//
// Split out from the field table on purpose: the thing people actually want
// here is *their* numbers and *their* map, and those shouldn't be below the
// fold of an eighty-row leaderboard.

import { type Accessor, createMemo, For, Show } from 'solid-js';
import { computeTerritory, medianDistance } from '@tpg-kit/worldcup';
import { formatDistance } from '@tpg-kit/shell/settings';
import {
  eliminators,
  opponentsAt,
  pathDifficulty,
  powerRanks,
  rootingInterest,
} from '@tpg-kit/bracket';
import {
  Panel,
  PlayerName,
  SeedTag,
  TerritoryMap,
  fmtPct,
  fmtPP,
  fmtSigned,
  fmtStrength,
  luckChip,
  roundLabelOf,
  type TTViewProps,
} from './shared';

interface ProfileTabProps extends TTViewProps {
  selected: Accessor<number | null>;
  onSelect: (index: number | null) => void;
}

/** Where a run ends, coloured early → late. */
const EXIT_COLORS = ['#7f1d1d', '#b91c1c', '#ef4444', '#f97316', '#eab308', '#38bdf8', '#6366f1', '#f1d77d'];

export function ProfileTab(props: ProfileTabProps) {
  // Default to you, then to the favourite — never to nothing.
  const index = createMemo(() => {
    const explicit = props.selected();
    if (explicit !== null) return explicit;
    const mine = props.me()?.index;
    if (mine !== undefined) return mine;
    const f = props.forecast();
    if (!f) return 0;
    let best = 0;
    for (let i = 0; i < f.champion.length; i++) if (f.champion[i] > f.champion[best]) best = i;
    return best;
  });

  const isMe = () => props.me()?.index === index();
  const participant = () => props.bracket()?.participants[index()] ?? null;
  const rank = createMemo(() => {
    const s = props.strength();
    return s ? powerRanks(s)[index()] : null;
  });
  const row = () => props.rows()[index()] ?? null;

  const route = createMemo(() => {
    const b = props.bracket();
    const f = props.forecast();
    const s = props.strength();
    if (!b || !f || !s) return [];
    return pathDifficulty(f, b, s, index()).map(step => ({
      ...step,
      label: roundLabelOf(b, b.matchById.get(step.matchId)),
      opponents: opponentsAt(f, b, index(), step.matchId).slice(0, 3),
    }));
  });

  const exits = createMemo(() => {
    const b = props.bracket();
    const f = props.forecast();
    if (!b || !f) return [];
    const out = b.rounds
      .map(r => ({
        full: r.label,
        p: f.exitByRound.get(r.round)?.[index()] ?? 0,
      }))
      .filter(e => e.p > 0.0005);
    const champion = f.champion[index()];
    if (champion > 0.0005) out.push({ full: 'Wins it', p: champion });
    return out;
  });

  const threats = createMemo(() => {
    const b = props.bracket();
    const f = props.forecast();
    const w = props.winProb();
    if (!b || !f || !w) return [];
    return eliminators(f, b, w, index()).slice(0, 5);
  });

  const rooting = createMemo(() =>
    rootingInterest(props.leverage(), index(), participant()?.id).slice(0, 6),
  );

  const territory = createMemo(() => {
    const r = row();
    const count = props.seeds().length;
    if (!r || count === 0) return null;
    return computeTerritory(r, props.rows(), count);
  });

  const matchups = createMemo(() => {
    const b = props.bracket();
    const w = props.winProb();
    if (!b || !w) return { best: [], worst: [] };
    const n = b.participants.length;
    const all = b.participants
      .map((_, j) => ({ index: j, p: w[index() * n + j] }))
      .filter(e => e.index !== index())
      .sort((a, z) => z.p - a.p);
    return { best: all.slice(0, 6), worst: all.slice(-6).reverse() };
  });

  const luck = createMemo(() =>
    props.hasData()[index()]
      ? ((props.drawLuck() ?? []).find(l => l.index === index()) ?? null)
      : null,
  );
  const form = createMemo(() => props.form().get(index()) ?? null);

  return (
    <div class="space-y-4">
      <Show
        when={participant()}
        fallback={<Panel><p class="text-sm text-text-muted">Working out the field…</p></Panel>}
      >
        {p => (
          <>
            <Panel
              title={isMe() ? 'Your profile' : 'Player profile'}
              delay={0}
              headerRight={
                <div class="flex items-center gap-2">
                  <select
                    class="bg-bg-primary border border-white/10 rounded-lg px-2 py-1 text-[11px] text-text-secondary
                           focus:outline-none focus:border-accent-blue/50 max-w-[200px]"
                    value={index()}
                    onChange={e => props.onSelect(Number(e.currentTarget.value))}
                  >
                    {/* An option is kept by its player: the bracket read again is new objects for the same players. */}
                    <For each={props.bracket()!.participants} keyed={entry => entry.id}>
                      {(entry, i) => <option value={i()}>{entry().seed}. {entry().name}</option>}
                    </For>
                  </select>
                  <Show when={props.me() && !isMe()}>
                    <button
                      class="text-[10px] text-accent-blue hover:underline shrink-0"
                      onClick={() => props.onSelect(props.me()!.index)}
                    >
                      back to me
                    </button>
                  </Show>
                </div>
              }
            >
              <Show when={!props.hasData()[index()]}>
                <div class="mb-3 bg-accent-red/10 border border-accent-red/25 rounded-lg px-3 py-2 text-xs text-accent-red">
                  I have no tracker coverage for this player, so the model has nothing to weigh them
                  with — it scores them as losing every match. Everything below is a floor, not a
                  forecast. Point me at the right tracker in the setup panel above and it'll come to
                  life.
                </div>
              </Show>

              <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <h4 class="text-lg font-semibold text-text-primary flex items-baseline gap-1.5">
                  {p().name}
                  <SeedTag seed={p().seed} />
                </h4>
                <div class="flex flex-wrap gap-2 text-[11px] text-text-secondary">
                  <span class="wc-chip">
                    Power rank <span class="text-text-primary font-mono">#{rank() ?? '—'}</span>
                  </span>
                  <span class="wc-chip">
                    Rating{' '}
                    <span class="text-text-primary font-mono">
                      {props.strength() ? fmtStrength(props.strength()![index()]) : '—'}
                    </span>
                  </span>
                  <span class="wc-chip">
                    Title{' '}
                    <span class="text-accent-blue font-mono">
                      {fmtPct(props.forecast()?.champion[index()] ?? 0)}
                    </span>
                  </span>
                  <span class="wc-chip">
                    Expected wins{' '}
                    <span class="text-text-primary font-mono">
                      {(props.forecast()?.expWins[index()] ?? 0).toFixed(2)}
                    </span>
                  </span>
                  <Show when={row()}>
                    <span class="wc-chip" title="Their median distance to a random target on land">
                      Median shot{' '}
                      <span class="text-text-primary font-mono">
                        {formatDistance(medianDistance(row()!))}
                      </span>
                    </span>
                  </Show>
                  <Show when={luck()}>
                    {l => (
                      <span class="wc-chip" title="Where this draw sits among the draws they could have had">
                        Draw{' '}
                        <span
                          class={[
                            'font-mono',
                            {
                              'text-accent-green': l().pct >= 0.75,
                              'text-accent-red': l().pct <= 0.25,
                              'text-text-primary': l().pct > 0.25 && l().pct < 0.75,
                            },
                          ]}
                        >
                          {luckChip(l().pct)}
                        </span>
                      </span>
                    )}
                  </Show>
                  <Show when={form() && form()!.played > 0}>
                    <span class="wc-chip">
                      Form{' '}
                      <span class="text-text-primary font-mono">
                        {form()!.wins}/{form()!.played} ({fmtSigned(form()!.delta, 1)} vs model)
                      </span>
                    </span>
                  </Show>
                  <Show when={threats()[0]}>
                    {t => (
                      <span class="wc-chip" title="Chance this player is the one who knocks them out">
                        Biggest threat{' '}
                        <span class="text-text-primary">
                          {props.bracket()!.participants[t().index].name}
                        </span>{' '}
                        <span class="font-mono text-accent-red">{fmtPct(t().p)}</span>
                      </span>
                    )}
                  </Show>
                </div>
              </div>

              {/* Where it ends */}
              <div class="mt-4">
                <div class="text-[10px] text-text-muted uppercase tracking-wider mb-1.5">
                  Where {isMe() ? 'your' : 'their'} tournament ends
                </div>
                <div class="tt-exit wc-grow">
                  {/* The exits are worked out anew for every pass: a stage keeps its piece of the bar, and its line below. */}
                  <For each={exits()} keyed={e => e.full}>
                    {(e, i) => (
                      <div
                        style={{
                          width: `${e().p * 100}%`,
                          background: EXIT_COLORS[i() % EXIT_COLORS.length],
                        }}
                        title={`${e().full}: ${fmtPct(e().p)}`}
                      />
                    )}
                  </For>
                </div>
                <div class="flex flex-wrap gap-x-3 gap-y-0.5 mt-1.5 text-[10px] text-text-muted">
                  <For each={exits()} keyed={e => e.full}>
                    {(e, i) => (
                      <span class="flex items-center gap-1">
                        <span
                          class="w-2 h-2 rounded-sm inline-block"
                          style={{ background: EXIT_COLORS[i() % EXIT_COLORS.length] }}
                        />
                        {e().full} {fmtPct(e().p)}
                      </span>
                    )}
                  </For>
                </div>
              </div>

              <button
                class="mt-3 text-[11px] text-text-muted hover:text-text-primary underline"
                onClick={() => props.nav.toBracket(index())}
              >
                show {isMe() ? 'your' : 'their'} route in the bracket →
              </button>
            </Panel>

            {/* The map is the point of this page — give it room, high up. */}
            <Show when={territory()}>
              {t => (
                <Panel
                  title={isMe() ? 'Your half of the world' : 'Their half of the world'}
                  delay={40}
                  info="Every possible target, coloured by where this player ranks against the whole field at that spot. Gold is a top-three pin on Earth; crimson is bottom three. Antarctica is left out — TPG rounds never land there."
                  headerRight={
                    <span class="text-[10px] text-text-secondary">
                      Best in the field at{' '}
                      <span class="font-mono text-accent-yellow">{fmtPct(t().goldenShare)}</span> of
                      the world
                    </span>
                  }
                >
                  <TerritoryMap seeds={props.seeds} colors={() => t().colors} />
                </Panel>
              )}
            </Show>

            {/* The road ahead */}
            <Panel
              title="The road"
              delay={80}
              info="Round by round: the chance of getting there, who'd be waiting, how strong they are on average, and the chance of coming through it."
            >
              <div class="overflow-x-auto">
                <table class="w-full text-xs border-collapse">
                  <thead>
                    <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
                      <th class="py-1.5 px-2 text-left w-28">Round</th>
                      <th class="py-1.5 px-2 text-right w-16" title="Chance of getting this far">
                        Reach
                      </th>
                      <th class="py-1.5 px-2 text-left">Who's waiting</th>
                      <th class="py-1.5 px-2 text-right w-20" title="Average rating of whoever they'd face">
                        Obstacle
                      </th>
                      <th class="py-1.5 px-2 text-right w-20" title="Chance of winning it, once they're there">
                        Survive
                      </th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-white/5">
                    <For each={route()}>
                      {step => (
                        <tr
                          class="hover:bg-white/[0.03] transition-colors cursor-pointer"
                          onClick={() => props.nav.toMatch(step.matchId)}
                          title="Open the matchup"
                        >
                          <td class="py-1.5 px-2 text-text-secondary">{step.label}</td>
                          <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-primary">
                            {fmtPct(step.reach)}
                          </td>
                          <td class="py-1.5 px-2">
                            <div class="flex flex-wrap gap-x-2 gap-y-0.5">
                              <For each={step.opponents}>
                                {o => (
                                  <span class="text-[11px] text-text-secondary">
                                    <PlayerName
                                      bracket={props.bracket()}
                                      index={o.index}
                                      nav={props.nav}
                                      seed={false}
                                    />
                                    <span class="text-text-muted font-mono ml-0.5">
                                      {(o.p * 100).toFixed(0)}%
                                    </span>
                                  </span>
                                )}
                              </For>
                            </div>
                          </td>
                          <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-secondary">
                            {fmtStrength(step.oppStrength)}
                          </td>
                          <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-secondary">
                            {fmtPct(step.survive)}
                          </td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            </Panel>

            <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Panel
                title="Styles that suit them"
                delay={120}
                info="Their exact odds against every other player in the field, best and worst. Coverage against coverage — nothing to do with whether the bracket ever lets them meet."
              >
                <div class="grid grid-cols-2 gap-4">
                  <div>
                    <div class="text-[10px] text-accent-green uppercase tracking-wider mb-1">
                      Best against
                    </div>
                    <For each={matchups().best} keyed={m => m.index}>
                      {m => (
                        <div class="flex justify-between gap-2 text-[11px] py-0.5">
                          <PlayerName bracket={props.bracket()} index={m().index} nav={props.nav} seed={false} />
                          <span class="font-mono tabular-nums text-text-muted shrink-0">
                            {fmtPct(m().p)}
                          </span>
                        </div>
                      )}
                    </For>
                  </div>
                  <div>
                    <div class="text-[10px] text-accent-red uppercase tracking-wider mb-1">
                      Worst against
                    </div>
                    <For each={matchups().worst} keyed={m => m.index}>
                      {m => (
                        <div class="flex justify-between gap-2 text-[11px] py-0.5">
                          <PlayerName bracket={props.bracket()} index={m().index} nav={props.nav} seed={false} />
                          <span class="font-mono tabular-nums text-text-muted shrink-0">
                            {fmtPct(m().p)}
                          </span>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </Panel>

              <Panel
                title={rooting().length > 0 ? 'Who to cheer for' : 'Most likely to end their run'}
                delay={150}
                info="Left: every match that's ready to play, re-solved both ways — the number is what the first name winning would do to this player's title odds. Right: the chance each player is the one who eventually knocks them out."
              >
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Show when={rooting().length > 0}>
                    <div>
                      <div class="text-[10px] text-accent-green uppercase tracking-wider mb-1">
                        Root for
                      </div>
                      <For each={rooting()}>
                        {r => {
                          // Where a contender sits in the bracket, read where it's shown (the row's top would read it once).
                          const indexOf = (id: number) => props.bracket()?.indexById.get(id) ?? -1;
                          const wanted = r.delta > 0 ? r.contenders[0] : r.contenders[1];
                          const other = r.delta > 0 ? r.contenders[1] : r.contenders[0];
                          return (
                            <button
                              class="w-full flex items-center justify-between gap-2 text-[11px] py-0.5 text-left hover:bg-white/[0.03] rounded px-1 transition-colors"
                              onClick={() => props.nav.toMatch(r.matchId)}
                            >
                              <span class="flex items-center gap-1.5 min-w-0">
                                <PlayerName
                                  bracket={props.bracket()}
                                  index={indexOf(wanted)}
                                  nav={props.nav}
                                  seed={false}
                                  class="text-text-primary"
                                />
                                <span class="text-text-muted shrink-0">over</span>
                                <PlayerName
                                  bracket={props.bracket()}
                                  index={indexOf(other)}
                                  nav={props.nav}
                                  seed={false}
                                  class="text-text-muted"
                                />
                              </span>
                              <span class="font-mono tabular-nums text-accent-blue shrink-0">
                                {fmtPP(Math.abs(r.delta))}
                              </span>
                            </button>
                          );
                        }}
                      </For>
                    </div>
                  </Show>
                  <div>
                    <div class="text-[10px] text-accent-red uppercase tracking-wider mb-1">
                      Ends their run
                    </div>
                    <For each={threats()} keyed={t => t.index}>
                      {t => (
                        <div class="flex justify-between gap-2 text-[11px] py-0.5">
                          <PlayerName bracket={props.bracket()} index={t().index} nav={props.nav} seed={false} />
                          <span class="font-mono tabular-nums text-text-muted shrink-0">
                            {fmtPct(t().p)}
                          </span>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </Panel>
            </div>
          </>
        )}
      </Show>
    </div>
  );
}
