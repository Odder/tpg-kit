// The body of the panel. Which view it shows follows from the query — one
// round, one player, two players, one spot — so there's no mode to switch;
// anything broader is listed, by player, game or place.

import { For, Match, Switch } from 'solid-js';
import type { Lens } from '@tpg-kit/explorer';
import type { Explorer } from './state';
import { DuelView, PlayerView, RoundView, SpotView, type Pointing } from './Views';
import { GamesList, PlacesList, PlayersList } from './Lists';

const LENSES: { id: Lens; label: string }[] = [
  { id: 'players', label: 'Players' },
  { id: 'games', label: 'Games' },
  { id: 'places', label: 'Places' },
];

export function Content(props: { ex: Explorer; point: Pointing }) {
  const ex = props.ex;
  const v = () => ex.view();
  const as = <K extends ReturnType<Explorer['view']>['kind']>(kind: K) =>
    v().kind === kind ? (v() as Extract<ReturnType<Explorer['view']>, { kind: K }>) : null;

  return (
    <Switch>
      <Match when={ex.selection()?.waiting}>
        <p class="px-4 py-3 text-xs text-text-muted">Working out countries…</p>
      </Match>
      <Match when={as('round')}>{(x) => <RoundView ex={ex} point={props.point} round={x().round} />}</Match>
      <Match when={as('duel')}>{(x) => <DuelView ex={ex} point={props.point} a={x().a} b={x().b} />}</Match>
      <Match when={as('player')}>{(x) => <PlayerView ex={ex} point={props.point} person={x().person} />}</Match>
      <Match when={as('spot')}>{(x) => <SpotView ex={ex} point={props.point} lat={x().lat} lng={x().lng} km={x().km} />}</Match>
      <Match when={v().kind === 'lists'}>
        <div class="px-3.5 pt-2.5">
          <div class="flex rounded-lg bg-bg-tertiary p-0.5 gap-0.5" role="tablist" aria-label="List by">
            <For each={LENSES}>
              {(l) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={ex.state().lens === l.id ? 'true' : 'false'}
                  class={`flex-1 text-[11px] py-1 rounded-md font-medium transition-colors ${
                    ex.state().lens === l.id ? 'bg-white/10 text-text-primary' : 'text-text-muted hover:text-text-secondary'
                  }`}
                  onClick={() => ex.setLens(l.id)}
                >
                  {l.label}
                </button>
              )}
            </For>
          </div>
        </div>
        <Switch>
          <Match when={ex.state().lens === 'players'}>
            <PlayersList ex={ex} point={props.point} />
          </Match>
          <Match when={ex.state().lens === 'games'}>
            <GamesList ex={ex} point={props.point} />
          </Match>
          <Match when={ex.state().lens === 'places'}>
            <PlacesList ex={ex} point={props.point} />
          </Match>
        </Switch>
      </Match>
    </Switch>
  );
}
