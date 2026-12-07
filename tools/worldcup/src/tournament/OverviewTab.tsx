// The front door.
//
// Four numbers, your own run if you're signed in, the title race, and what's
// worth watching. Everything else — the seeding audit, the draw forensics, the
// method — is folded away until asked for; it's all interesting, but not all
// at once.

import { createMemo, For, Show } from 'solid-js';
import { chalkReport, seedAgreement, seedCheck, sectionStrengths } from '@tpg-kit/bracket';
import {
  Panel,
  PlayerName,
  Badge,
  fmtPct,
  fmtPP,
  fmtSigned,
  fmtStrength,
  luckChip,
  roundLabelOf,
  type TTViewProps,
} from './shared';
import { YouPanel } from './YourRun';

export function OverviewTab(props: TTViewProps) {
  const n = () => props.bracket()?.participants.length ?? 0;

  const contenders = createMemo(() => {
    const b = props.bracket();
    const f = props.forecast();
    if (!b || !f) return [];
    return b.participants
      .map((_, i) => ({ index: i, p: f.champion[i], exp: f.expWins[i] }))
      .filter(c => c.p > 0)
      .sort((a, z) => z.p - a.p);
  });

  /**
   * Effective field size: 1 / Σp². Six players each on a sixth reads as a
   * six-horse race; one player on 90% reads as barely more than one.
   */
  const openness = createMemo(() => {
    const f = props.forecast();
    if (!f) return 0;
    let sumSq = 0;
    for (let i = 0; i < f.champion.length; i++) sumSq += f.champion[i] ** 2;
    return sumSq > 0 ? 1 / sumSq : 0;
  });

  const byes = createMemo(() => {
    const b = props.bracket();
    if (!b) return 0;
    const first = b.rounds[0]?.round;
    return b.participants.filter(p => {
      const entry = b.entryMatchOf.get(p.id);
      return entry !== undefined && b.matchById.get(entry)!.round !== first;
    }).length;
  });

  const seeding = createMemo(() => {
    const b = props.bracket();
    const s = props.strength();
    if (!b || !s) return null;
    const checks = seedCheck(b, s);
    return {
      checks,
      agreement: seedAgreement(checks),
      underrated: [...checks].sort((a, z) => z.delta - a.delta).slice(0, 6),
      overrated: [...checks].sort((a, z) => a.delta - z.delta).slice(0, 6),
    };
  });

  // Balance is a property of the *draw*, so it reads the results-blind solve —
  // otherwise a finished tournament would just report 100% for whichever
  // quarter the champion came out of.
  const sections = createMemo(() => {
    const b = props.bracket();
    const s = props.strength();
    const f = props.forecastBlind();
    if (!b || !s || !f) return [];
    return sectionStrengths(b, s, f.champion);
  });

  const luck = createMemo(() => {
    const list = props.drawLuck();
    if (!list) return null;
    // A player the model can't see has no equity to be lucky or unlucky about.
    const seen = props.hasData();
    const sorted = list.filter(l => seen[l.index]).sort((a, z) => z.pct - a.pct);
    if (sorted.length === 0) return null;
    return { blessed: sorted.slice(0, 5), cursed: sorted.slice(-5).reverse() };
  });

  /** Ready matches, with the numbers that make one worth watching. */
  const readyMatches = createMemo(() => {
    const b = props.bracket();
    const w = props.winProb();
    if (!b || !w) return [];
    const size = b.participants.length;
    return props.leverage().map(l => {
      const a = b.indexById.get(l.contenders[0])!;
      const z = b.indexById.get(l.contenders[1])!;
      const p = w[a * size + z];
      return {
        matchId: l.matchId,
        a,
        z,
        p,
        gap: Math.abs(p - 0.5),
        swing: l.swing,
        label: roundLabelOf(b, b.matchById.get(l.matchId), true),
      };
    });
  });

  const chalk = createMemo(() => chalkReport(props.rated()));
  const unrated = createMemo(() => props.played().length - props.rated().length);
  const decided = createMemo(() => (contenders()[0]?.p ?? 0) > 0.9995);

  const formTable = createMemo(() => {
    const entries = [...props.form().values()].filter(f => f.played > 0);
    const sorted = entries.sort((a, z) => z.delta - a.delta);
    return { hot: sorted.slice(0, 5), cold: sorted.slice(-5).reverse() };
  });

  const heaviestQuarter = createMemo(() => {
    const s = sections();
    if (s.length === 0) return null;
    return s.reduce((best, sec) => (sec.titleShare > best.titleShare ? sec : best));
  });

  return (
    <div class="space-y-4">
      {/* Headline tiles */}
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 wc-reveal">
        <Tile
          label={decided() ? 'Champion' : 'Favourite'}
          value={
            <Show when={contenders()[0]} fallback={<span class="text-text-muted">—</span>}>
              {c => (
                <span class="flex items-baseline gap-1.5 min-w-0">
                  <PlayerName
                    bracket={props.bracket()}
                    index={c().index}
                    nav={props.nav}
                    seed={false}
                    class="truncate"
                  />
                  <span class="text-accent-blue font-mono text-sm">{fmtPct(c().p)}</span>
                </span>
              )}
            </Show>
          }
          hint={`${n()} in the draw · ${byes()} on a bye`}
        />
        <Tile
          label="How open"
          value={
            <span class="font-mono">
              {openness() >= 1 ? openness().toFixed(1) : '—'}
              <span class="text-text-muted text-sm"> horse race</span>
            </span>
          }
          hint="Effective number of real contenders"
          title="1 ÷ the sum of squared title odds. If six players each held a sixth of the trophy, this would read 6.0."
        />
        <Tile
          label="Seeding vs model"
          value={
            <Show when={seeding()} fallback={<span class="text-text-muted">—</span>}>
              {s => (
                <span class="font-mono">
                  ρ {s().agreement.toFixed(2)}
                  <span class="text-text-muted text-sm">
                    {' '}{s().agreement > 0.7 ? 'strong' : s().agreement > 0.4 ? 'loose' : 'weak'}
                  </span>
                </span>
              )}
            </Show>
          }
          hint="Rank correlation with the official seeds"
          title="Spearman correlation between the official seeding and where the coverage model would have seeded everyone. 1.00 is perfect agreement."
        />
        <Show
          when={chalk().played > 0}
          fallback={
            <Tile
              label="Balance of the draw"
              value={
                <Show when={heaviestQuarter()} fallback={<span class="text-text-muted">—</span>}>
                  {q => (
                    <span class="font-mono">
                      {fmtPct(q().titleShare)}
                      <span class="text-text-muted text-sm"> heaviest quarter</span>
                    </span>
                  )}
                </Show>
              }
              hint="An even draw would be 25% in each"
            />
          }
        >
          <Tile
            label="Bracket holding?"
            value={
              <span class="font-mono">
                {fmtPct(chalk().favouriteWins / Math.max(chalk().played, 1))}
                <span class="text-text-muted text-sm"> went to form</span>
              </span>
            }
            hint={`${chalk().played} rated · ${chalk().shocks.length} real shocks${
              unrated() > 0 ? ` · ${unrated()} skipped` : ''
            }`}
            title="Share of played matches won by the player the model favoured. Matches involving someone with no tracker coverage are skipped — the model had no opinion to be right or wrong about."
          />
        </Show>
      </div>

      {/* You */}
      <YouPanel {...props} />

      {/* Title race */}
      <Panel
        title="The title race"
        delay={60}
        info="Exact odds, not a simulation: the bracket is solved in closed form from every player's chance of beating every other over the whole target pool. Expected wins is how many matches they take on average — a better read on 'how far do they go' than the trophy odds alone."
        headerRight={
          <button
            class="text-[10px] text-text-muted hover:text-text-primary uppercase tracking-wider"
            onClick={() => props.nav.toPlayer(contenders()[0]?.index ?? 0)}
          >
            full field →
          </button>
        }
      >
        <Show
          when={contenders().length > 0}
          fallback={<p class="text-sm text-text-muted">Waiting for the first pass…</p>}
        >
          <div class="overflow-x-auto">
            <table class="w-full text-xs border-collapse">
              <thead>
                <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
                  <th class="py-1.5 px-2 text-right w-10">#</th>
                  <th class="py-1.5 px-2 text-left">Player</th>
                  <th class="py-1.5 px-2 text-right w-16">Rating</th>
                  <th class="py-1.5 px-2 text-right w-20">Exp. wins</th>
                  <th class="py-1.5 px-2 text-right w-24">Title odds</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-white/5">
                {/* Every pass of the simulation makes these anew: a row is kept by its player. */}
                <For each={contenders().slice(0, 10)} keyed={c => c.index}>
                  {(c, i) => (
                    <tr
                      class={['hover:bg-white/[0.03] transition-colors', { 'bg-accent-blue/10': props.me()?.index === c().index }]}
                    >
                      <td class="py-1.5 px-2 text-right font-mono text-text-muted">{i() + 1}</td>
                      <td class="py-1.5 px-2">
                        <PlayerName bracket={props.bracket()} index={c().index} nav={props.nav} />
                      </td>
                      <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-secondary">
                        {props.strength() ? fmtStrength(props.strength()![c().index]) : '—'}
                      </td>
                      <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-secondary">
                        {c().exp.toFixed(2)}
                      </td>
                      <td class="py-1.5 px-2">
                        <div
                          class="tt-oddsbar px-1.5 py-0.5 rounded text-right font-mono tabular-nums text-text-primary"
                          style={{ '--tt-p': `${Math.min(100, (c().p / contenders()[0].p) * 100)}%` }}
                        >
                          {fmtPct(c().p)}
                        </div>
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
      </Panel>

      {/* Worth watching */}
      <Show when={readyMatches().length > 0}>
        <Panel
          title="Worth watching"
          delay={90}
          info="Closest calls are the ready-to-play matches the model can't separate. Biggest swing re-solves the whole bracket for each possible result and measures how far apart the two title pictures end up — that's the match that matters most to the tournament, not just to the two in it."
        >
          <div class="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
            <div>
              <div class="text-[10px] text-text-muted uppercase tracking-wider mb-1.5">
                Closest calls
              </div>
              <MatchList
                entries={[...readyMatches()].sort((a, b) => a.gap - b.gap).slice(0, 5)}
                {...props}
              />
            </div>
            <div>
              <div class="text-[10px] text-text-muted uppercase tracking-wider mb-1.5">
                Biggest swing
              </div>
              <MatchList
                entries={[...readyMatches()].sort((a, b) => b.swing - a.swing).slice(0, 5)}
                showSwing
                {...props}
              />
            </div>
          </div>
        </Panel>
      </Show>

      {/* Results */}
      <Show when={chalk().played > 0}>
        <Panel
          title="What's happened so far"
          delay={110}
          info="Shocks are results the model gave the winner less than a one-in-four chance of. Form is wins banked against wins expected from those exact fixtures — over a handful of knockout matches that's mostly noise, so treat it as a scoreboard, not a verdict. Matches where the model couldn't see a player are left out of both."
        >
          <div class="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
            <div>
              <div class="text-[10px] text-text-muted uppercase tracking-wider mb-1.5">
                Biggest shocks
              </div>
              <Show
                when={chalk().shocks.length > 0}
                fallback={<p class="text-xs text-text-muted">Nothing genuinely wild yet.</p>}
              >
                <div class="space-y-1.5">
                  <For each={chalk().shocks.slice(0, 5)}>
                    {s => (
                      <button
                        class="w-full flex items-center justify-between gap-2 text-xs text-left hover:bg-white/[0.03] rounded px-1 py-0.5 transition-colors"
                        onClick={() => props.nav.toMatch(s.match.id)}
                        title="Open the matchup"
                      >
                        <span class="flex items-center gap-1.5 min-w-0">
                          <PlayerName
                            bracket={props.bracket()}
                            index={s.winnerIndex}
                            nav={props.nav}
                            seed={false}
                            class="text-accent-green"
                          />
                          <span class="text-text-muted shrink-0">beat</span>
                          <PlayerName
                            bracket={props.bracket()}
                            index={s.loserIndex}
                            nav={props.nav}
                            seed={false}
                            class="text-text-secondary"
                          />
                        </span>
                        <span class="flex items-center gap-2 shrink-0">
                          <span class="text-[10px] text-text-muted">
                            {roundLabelOf(props.bracket(), s.match, true)}
                          </span>
                          <Badge color="red">{s.winnerProb > 0 ? fmtPct(s.winnerProb) : '0%'}</Badge>
                        </span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </div>
            <div class="grid grid-cols-2 gap-4">
              <div>
                <div class="text-[10px] text-accent-green uppercase tracking-wider mb-1.5">
                  Running hot
                </div>
                <For each={formTable().hot} keyed={f => f.index}>
                  {f => (
                    <div class="flex justify-between gap-2 text-[11px] py-0.5">
                      <PlayerName bracket={props.bracket()} index={f().index} nav={props.nav} seed={false} />
                      <span class="font-mono tabular-nums text-text-muted shrink-0">
                        {f().wins}/{f().played} {fmtSigned(f().delta, 1)}
                      </span>
                    </div>
                  )}
                </For>
              </div>
              <div>
                <div class="text-[10px] text-accent-red uppercase tracking-wider mb-1.5">
                  Running cold
                </div>
                <For each={formTable().cold} keyed={f => f.index}>
                  {f => (
                    <div class="flex justify-between gap-2 text-[11px] py-0.5">
                      <PlayerName bracket={props.bracket()} index={f().index} nav={props.nav} seed={false} />
                      <span class="font-mono tabular-nums text-text-muted shrink-0">
                        {f().wins}/{f().played} {fmtSigned(f().delta, 1)}
                      </span>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </div>
        </Panel>
      </Show>

      {/* ── Folded away: the forensics ── */}

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel
          title="Seeding vs the model"
          delay={140}
          info="The official seed against where raw coverage would have put them. A big positive gap means the committee seeded someone well below what their map says; a big negative one means they were flattered."
        >
          <Show when={seeding()} fallback={<p class="text-sm text-text-muted">Measuring the field…</p>}>
            {s => (
              <div class="grid grid-cols-2 gap-4">
                <SeedList
                  label="Sold short"
                  tone="green"
                  entries={s().underrated}
                  bracket={props.bracket()}
                  nav={props.nav}
                />
                <SeedList
                  label="Flattered"
                  tone="red"
                  entries={s().overrated}
                  bracket={props.bracket()}
                  nav={props.nav}
                />
              </div>
            )}
          </Show>
        </Panel>

        <Panel
          title="Is the draw balanced?"
          delay={160}
          info="Each quarter sends one player to the semifinals, so an even draw would put 25% of the trophy in each — a quarter well above that is the group of death. Read as drawn, ignoring results, or a finished tournament would just say 100% for whichever quarter the winner came from."
        >
          <Show when={sections().length > 0} fallback={<p class="text-sm text-text-muted">Measuring the field…</p>}>
            <div class="space-y-2.5">
              <For each={sections()}>
                {sec => (
                  <div>
                    <div class="flex items-baseline justify-between gap-2 text-xs mb-1">
                      <span class="text-text-secondary truncate">{sec.name}</span>
                      <span class="font-mono tabular-nums text-text-primary shrink-0">
                        {fmtPct(sec.titleShare)}
                        <span class="text-text-muted ml-1.5">rating {fmtStrength(sec.avgStrength)}</span>
                      </span>
                    </div>
                    <div class="h-2 rounded-full bg-bg-tertiary overflow-hidden relative">
                      <div
                        class="h-full rounded-full"
                        style={{
                          width: `${Math.min(100, sec.titleShare * 200)}%`,
                          background:
                            sec.titleShare > 0.3 ? '#ef4444' : sec.titleShare < 0.2 ? '#22c55e' : '#38bdf8',
                        }}
                      />
                      {/* The 25% mark: what an even draw would look like. */}
                      <div class="absolute inset-y-0 left-1/2 w-px bg-white/30" />
                    </div>
                    <div class="text-[10px] text-text-muted mt-0.5 truncate">
                      {sec.members.slice(0, 3).map(m => m.participant.name).join(' · ')}
                    </div>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </Panel>
      </div>

      <Show when={luck()}>
        {l => (
          <Panel
            title="Draw luck"
            delay={180}
            info="I re-drew the whole bracket at random thousands of times and worked out how far each player gets under each version. This is where their real draw sits in their own distribution — so a bottom seed with a hard route reads near the middle, because that's just what being a bottom seed is. The pair of numbers is expected wins with this draw against a neutral one."
          >
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div class="text-[10px] text-accent-green uppercase tracking-wider mb-1.5">
                  Kindest draws
                </div>
                <LuckList entries={l().blessed} bracket={props.bracket()} nav={props.nav} tone="green" />
              </div>
              <div>
                <div class="text-[10px] text-accent-red uppercase tracking-wider mb-1.5">
                  Cruellest draws
                </div>
                <LuckList entries={l().cursed} bracket={props.bracket()} nav={props.nav} tone="red" />
              </div>
            </div>
          </Panel>
        )}
      </Show>
    </div>
  );
}

function Tile(props: { label: string; value: unknown; hint?: string; title?: string }) {
  return (
    <div
      class="wc-panel bg-bg-secondary border border-white/10 rounded-xl px-3.5 py-3"
      title={props.title}
    >
      <div class="text-[10px] text-text-muted uppercase tracking-wider">{props.label}</div>
      <div class="text-base font-semibold text-text-primary mt-1 truncate">
        {props.value as never}
      </div>
      <Show when={props.hint}>
        <div class="text-[10px] text-text-muted mt-0.5 truncate">{props.hint}</div>
      </Show>
    </div>
  );
}

function SeedList(props: {
  label: string;
  tone: 'green' | 'red';
  entries: { index: number; officialSeed: number; powerRank: number; delta: number }[];
  bracket: ReturnType<TTViewProps['bracket']>;
  nav: TTViewProps['nav'];
}) {
  return (
    <div>
      <div
        class={`text-[10px] uppercase tracking-wider mb-1 ${
          props.tone === 'green' ? 'text-accent-green' : 'text-accent-red'
        }`}
      >
        {props.label}
      </div>
      <For each={props.entries} keyed={e => e.index}>
        {e => (
          <div class="flex justify-between gap-2 text-[11px] py-0.5">
            <PlayerName bracket={props.bracket} index={e().index} nav={props.nav} seed={false} />
            <span class="font-mono tabular-nums text-text-muted shrink-0" title="Official seed → power rank">
              {e().officialSeed}→{e().powerRank}{' '}
              <span class={props.tone === 'green' ? 'text-accent-green' : 'text-accent-red'}>
                {fmtSigned(e().delta)}
              </span>
            </span>
          </div>
        )}
      </For>
    </div>
  );
}

function LuckList(props: {
  entries: { index: number; pct: number; actual: number; neutral: number }[];
  bracket: ReturnType<TTViewProps['bracket']>;
  nav: TTViewProps['nav'];
  tone: 'green' | 'red';
}) {
  return (
    <div class="space-y-1">
      <For each={props.entries} keyed={e => e.index}>
        {e => (
          <div class="flex items-center justify-between gap-2 text-xs">
            <PlayerName bracket={props.bracket} index={e().index} nav={props.nav} />
            <span class="flex items-center gap-2 shrink-0 font-mono tabular-nums text-[10px]">
              <span class="text-text-muted" title="Expected wins with this draw vs a neutral one">
                {e().actual.toFixed(2)} vs {e().neutral.toFixed(2)}
              </span>
              <span class={props.tone === 'green' ? 'text-accent-green' : 'text-accent-red'}>
                {luckChip(e().pct)}
              </span>
            </span>
          </div>
        )}
      </For>
    </div>
  );
}

function MatchList(
  props: TTViewProps & {
    entries: { matchId: number; a: number; z: number; p: number; swing: number; label: string }[];
    showSwing?: boolean;
  },
) {
  return (
    <div class="space-y-1">
      <For each={props.entries} keyed={m => m.matchId}>
        {m => (
          <button
            class="w-full flex items-center justify-between gap-2 text-xs text-left hover:bg-white/[0.03] rounded px-1 py-0.5 transition-colors"
            onClick={() => props.nav.toMatch(m().matchId)}
            title="Open the matchup"
          >
            <span class="flex items-center gap-1.5 min-w-0">
              <span class="text-[9px] text-text-muted font-mono shrink-0 w-8">{m().label}</span>
              <PlayerName bracket={props.bracket()} index={m().a} nav={props.nav} seed={false} />
              <span class="text-text-muted shrink-0">v</span>
              <PlayerName bracket={props.bracket()} index={m().z} nav={props.nav} seed={false} />
            </span>
            <span class="font-mono tabular-nums text-text-secondary shrink-0">
              {props.showSwing
                ? fmtPP(m().swing)
                : `${(m().p * 100).toFixed(0)}–${(100 - m().p * 100).toFixed(0)}`}
            </span>
          </button>
        )}
      </For>
    </div>
  );
}
