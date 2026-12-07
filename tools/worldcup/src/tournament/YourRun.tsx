// "Your run" — the page, but about you.
//
// Everything here is already computed for all eighty players; this just points
// it at the one the signed-in account belongs to and says it in the second
// person. The match link is the important bit: your next fixture, what it's
// worth, and one click into the matchup.

import { createMemo, createSignal, For, Show } from 'solid-js';
import { eliminators, knownEntrants, rootingInterest } from '@tpg-kit/bracket';
import type { MeGuess } from '@tpg-kit/bracket';
import { currentUser, isAuthenticated, login } from '@tpg-kit/shell/auth';
import { PlayerName, fmtPct, fmtPP, luckChip, roundLabelOf, type TTViewProps } from './shared';

/**
 * The signed-in view. Three states, one panel: signed out, signed in but not
 * found in this draw (pick yourself, or someone to follow), and found.
 */
export function YouPanel(props: TTViewProps) {
  return (
    <Show
      when={isAuthenticated()}
      fallback={
        <div class="wc-reveal bg-bg-secondary border border-white/10 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <p class="text-xs text-text-secondary">
            In this one yourself? Sign in and I'll pull out your own run — your odds, your route,
            and which results elsewhere you should be cheering for.
          </p>
          <button
            class="text-xs text-text-primary bg-bg-tertiary hover:bg-bg-tertiary/70 rounded-lg px-3 py-1.5 shrink-0"
            onClick={() => void login()}
          >
            Sign in with Discord
          </button>
        </div>
      }
    >
      <Show when={props.me()} fallback={<FindYourself {...props} />}>
        {who => <YourRun {...props} who={who()} />}
      </Show>
    </Show>
  );
}

/**
 * Signed in, but the name on the account doesn't line up with anyone in the
 * draw — which is normal, since Challonge names are whatever people typed.
 */
function FindYourself(props: TTViewProps) {
  return (
    <div class="wc-panel wc-reveal bg-bg-secondary border border-white/10 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <p class="text-xs text-text-secondary">
          I couldn't find{' '}
          <span class="text-text-primary">
            {currentUser()?.global_name ?? currentUser()?.username ?? 'you'}
          </span>{' '}
          in this draw. Pick yourself and I'll follow your run — or pick anyone else and I'll follow
          theirs.
        </p>
      </div>
      <select
        class="bg-bg-primary border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-text-secondary
               focus:outline-none focus:border-accent-blue/50 max-w-[240px] shrink-0"
        onChange={e => {
          if (e.currentTarget.value) props.mePick(e.currentTarget.value);
        }}
      >
        <option value="">Pick a player to follow…</option>
        {/* An option is kept by its player: the bracket read again is new objects for the same players. */}
        <For each={props.bracket()?.participants ?? []} keyed={p => p.id}>
          {p => <option value={p().name}>{p().seed}. {p().name}</option>}
        </For>
      </select>
    </div>
  );
}

function YourRun(props: TTViewProps & { who: MeGuess }) {
  const [picking, setPicking] = createSignal(false);
  const index = () => props.who.index;
  /** Following someone else's run rather than your own. */
  const following = () => {
    const user = currentUser();
    if (props.who.confidence !== 'manual' || !user) return false;
    const mine = [user.global_name, user.username].filter(Boolean).map(n => n!.toLowerCase());
    return !mine.includes(props.who.participant.name.toLowerCase());
  };

  /** The next match on your route that hasn't been played. */
  const nextMatch = createMemo(() => {
    const b = props.bracket();
    const f = props.forecast();
    const w = props.winProb();
    if (!b || !f || !w) return null;
    const pid = b.participants[index()]?.id;
    const path = pid !== undefined ? (b.pathOf.get(pid) ?? []) : [];
    const upcoming = path
      .map(id => b.matchById.get(id)!)
      .find(m => m.state !== 'complete');
    if (!upcoming) return null;

    const sides = f.arrive.get(upcoming.id);
    if (!sides) return null;
    const mine = sides[0][index()] > 0 ? 0 : 1;
    const theirs = sides[mine === 0 ? 1 : 0];
    const opponents: { index: number; p: number }[] = [];
    for (let i = 0; i < theirs.length; i++) if (theirs[i] > 0.004) opponents.push({ index: i, p: theirs[i] });
    opponents.sort((a, z) => z.p - a.p);

    const known = knownEntrants(b, upcoming);
    const settled = known[0] !== null && known[1] !== null;
    const size = b.participants.length;
    const top = opponents[0];
    const lev = props.leverage().find(l => l.matchId === upcoming.id);
    return {
      match: upcoming,
      label: roundLabelOf(b, upcoming),
      settled,
      opponents: opponents.slice(0, 3),
      odds: top ? w[index() * size + top.index] : null,
      /** Title odds if you come through it. */
      ifWin: lev
        ? lev.championIf[lev.contenders[0] === b.participants[index()].id ? 0 : 1][index()]
        : null,
      reach: sides[mine][index()],
    };
  });

  /** How far you're better than even money to get. */
  const realistic = createMemo(() => {
    const b = props.bracket();
    const f = props.forecast();
    if (!b || !f) return null;
    let deepest: { label: string; p: number } | null = null;
    for (const round of b.rounds) {
      const reach = f.reachByRound.get(round.round)?.[index()] ?? 0;
      if (reach >= 0.5) deepest = { label: round.label, p: reach };
    }
    return deepest;
  });

  const nemesis = createMemo(() => {
    const b = props.bracket();
    const f = props.forecast();
    const w = props.winProb();
    if (!b || !f || !w) return null;
    return eliminators(f, b, w, index())[0] ?? null;
  });

  const rooting = createMemo(() =>
    rootingInterest(props.leverage(), index(), props.who.participant.id)
      .filter(r => Math.abs(r.delta) > 1e-6)
      .slice(0, 4),
  );

  const luck = createMemo(() =>
    props.hasData()[index()]
      ? ((props.drawLuck() ?? []).find(l => l.index === index()) ?? null)
      : null,
  );

  const out = createMemo(() => {
    const f = props.forecast();
    return f ? f.champion[index()] <= 0 && f.expWins[index()] >= 0 && isEliminated() : false;
  });

  /** Knocked out: a completed match on your route that someone else won. */
  const isEliminated = () => {
    const b = props.bracket();
    if (!b) return false;
    const p = b.participants[index()];
    return (b.pathOf.get(p.id) ?? []).some(id => {
      const m = b.matchById.get(id)!;
      return m.state === 'complete' && m.winnerId !== null && m.winnerId !== p.id;
    });
  };

  return (
    <div
      class={[
        'wc-panel wc-reveal bg-bg-secondary border rounded-xl overflow-hidden',
        {
          'border-accent-blue/35': !out(),
          'border-white/10': out(),
        },
      ]}
      style={{ '--wc-delay': '30ms' }}
    >
      <div class="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-white/5 bg-white/[0.04]">
        <h3 class="wc-panel-title text-text-primary flex items-center min-w-0">
          <span class="wc-tick" />
          <span class="truncate">{following() ? 'The run you\'re following' : 'Your run'}</span>
        </h3>
        <div class="flex items-center gap-2 text-[10px] text-text-muted shrink-0">
          <span>
            {following() ? 'following' : 'in as'}{' '}
            <span class="text-text-secondary">{props.who.participant.name}</span> (seed{' '}
            {props.who.participant.seed})
          </span>
          <button
            class="hover:text-text-primary underline"
            onClick={() => setPicking(v => !v)}
          >
            {picking() ? 'close' : following() ? 'follow someone else' : 'not you?'}
          </button>
        </div>
      </div>

      <Show when={picking()}>
        <div class="px-4 py-2.5 border-b border-white/5 bg-bg-primary/40 flex flex-wrap items-center gap-2">
          <select
            class="bg-bg-primary border border-white/10 rounded-lg px-2 py-1 text-[11px] text-text-secondary
                   focus:outline-none focus:border-accent-blue/50 max-w-[220px]"
            value={props.who.participant.name}
            onChange={e => {
              props.mePick(e.currentTarget.value);
              setPicking(false);
            }}
          >
            {/* An option is kept by its player: the bracket read again is new objects for the same players. */}
            <For each={props.bracket()?.participants ?? []} keyed={p => p.id}>
              {p => <option value={p().name}>{p().seed}. {p().name}</option>}
            </For>
          </select>
          <button
            class="text-[11px] text-text-muted hover:text-text-primary underline"
            onClick={() => {
              props.mePick(null);
              setPicking(false);
            }}
          >
            I'm not in this one
          </button>
        </div>
      </Show>

      <div class="p-4 space-y-4">
        {/* Headline numbers */}
        <div class="flex flex-wrap gap-2 text-[11px] text-text-secondary">
          <span class="wc-chip">
            Title <span class="text-accent-blue font-mono">
              {fmtPct(props.forecast()?.champion[index()] ?? 0)}
            </span>
          </span>
          <span class="wc-chip">
            Expected wins{' '}
            <span class="text-text-primary font-mono">
              {(props.forecast()?.expWins[index()] ?? 0).toFixed(2)}
            </span>
          </span>
          <Show when={realistic()}>
            {r => (
              <span class="wc-chip" title="The furthest round you're better than even money to reach">
                Odds-on to reach the{' '}
                <span class="text-text-primary">{r().label}</span>{' '}
                <span class="font-mono text-text-muted">{fmtPct(r().p)}</span>
              </span>
            )}
          </Show>
          <Show when={luck()}>
            {l => (
              <span class="wc-chip" title="Where your draw sits among the draws you could have had">
                Your draw{' '}
                <span
                  class={[
                    'font-mono',
                    {
                      'text-accent-green': l().pct >= 0.6,
                      'text-accent-red': l().pct <= 0.4,
                      'text-text-primary': l().pct > 0.4 && l().pct < 0.6,
                    },
                  ]}
                >
                  {luckChip(l().pct)}
                </span>
              </span>
            )}
          </Show>
        </div>

        <Show when={!props.hasData()[index()]}>
          <p class="text-xs text-accent-red">
            I couldn't find your tracker, so the model is scoring you as losing everything. Point it
            at the right one in the setup panel above and these numbers become real.
          </p>
        </Show>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Next match */}
          <div>
            <div class="text-[10px] text-text-muted uppercase tracking-wider mb-1.5">
              {isEliminated() ? 'Where it ended' : 'Your next match'}
            </div>
            <Show
              when={nextMatch()}
              fallback={
                <p class="text-xs text-text-muted">
                  {isEliminated() ? 'You went out — the rest is for the neutrals.' : 'Nothing left to play.'}
                </p>
              }
            >
              {m => (
                <button
                  class={['tt-box w-full p-2.5 text-left', { 'tt-box-open': m().settled }]}
                  onClick={() => props.nav.toMatch(m().match.id)}
                  title="Open the matchup"
                >
                  <div class="flex items-center justify-between text-[10px] text-text-muted mb-1">
                    <span>{m().label} · match {m().match.label}</span>
                    <span>
                      {m().settled
                        ? 'ready to play'
                        : m().reach > 0.9995
                          ? 'opponent still to be decided'
                          : `${fmtPct(m().reach)} you get there`}
                    </span>
                  </div>
                  <div class="flex items-center justify-between gap-2 text-sm">
                    <span class="flex items-center gap-1.5 min-w-0 text-text-primary">
                      <span class="text-text-muted text-xs shrink-0">vs</span>
                      <For each={m().opponents.slice(0, m().settled ? 1 : 2)}>
                        {(o, i) => (
                          <span class="flex items-baseline gap-1 min-w-0">
                            <Show when={i() > 0}>
                              <span class="text-text-muted text-xs">/</span>
                            </Show>
                            <PlayerName
                              bracket={props.bracket()}
                              index={o.index}
                              nav={props.nav}
                            />
                            <Show when={!m().settled}>
                              <span class="text-[10px] text-text-muted font-mono">
                                {(o.p * 100).toFixed(0)}%
                              </span>
                            </Show>
                          </span>
                        )}
                      </For>
                    </span>
                    <Show when={m().odds !== null}>
                      <span class="font-mono text-accent-blue shrink-0">{fmtPct(m().odds!)}</span>
                    </Show>
                  </div>
                  <Show when={m().ifWin !== null}>
                    <div class="text-[10px] text-text-muted mt-1">
                      Win it and your title odds go to{' '}
                      <span class="text-text-secondary font-mono">{fmtPct(m().ifWin!)}</span>
                    </div>
                  </Show>
                </button>
              )}
            </Show>

            <Show when={nemesis()}>
              {nem => (
                <p class="text-[11px] text-text-muted mt-2">
                  Most likely to end your tournament:{' '}
                  <PlayerName
                    bracket={props.bracket()}
                    index={nem().index}
                    nav={props.nav}
                    seed={false}
                    class="text-text-secondary"
                  />{' '}
                  <span class="font-mono">{fmtPct(nem().p)}</span>
                </p>
              )}
            </Show>
          </div>

          {/* Who to cheer for */}
          <div>
            <div class="text-[10px] text-text-muted uppercase tracking-wider mb-1.5">
              Who you should be cheering for
            </div>
            <Show
              when={rooting().length > 0}
              fallback={
                <p class="text-xs text-text-muted">
                  Nothing else on the board changes much for you right now.
                </p>
              }
            >
              <div class="space-y-1">
                <For each={rooting()}>
                  {r => {
                    // Where a contender sits in the bracket, read where it's shown (the row's top would read it once).
                    const indexOf = (id: number) => props.bracket()?.indexById.get(id) ?? -1;
                    const wanted = r.delta > 0 ? r.contenders[0] : r.contenders[1];
                    const other = r.delta > 0 ? r.contenders[1] : r.contenders[0];
                    return (
                      <button
                        class="w-full flex items-center justify-between gap-2 text-xs text-left hover:bg-white/[0.03] rounded px-1 py-0.5 transition-colors"
                        onClick={() => props.nav.toMatch(r.matchId)}
                      >
                        <span class="flex items-center gap-1.5 min-w-0">
                          <span class="text-accent-green shrink-0">▲</span>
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
          </div>
        </div>

        <button
          class="text-[11px] text-text-muted hover:text-text-primary underline"
          onClick={() => props.nav.toPlayer(index())}
        >
          your full profile — route, territory map and every matchup →
        </button>
      </div>
    </div>
  );
}
