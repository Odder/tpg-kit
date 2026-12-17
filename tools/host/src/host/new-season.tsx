// "Start season 2…": what the Contexts page and the context menu ask before a context's next season
// is made. The one choice is its first round's number; everything else is this season's, and can be
// changed on Setup like any context's.

import { createSignal, Show } from 'solid-js';
import type { HostConfig } from '@tpg-kit/scoring';
import { flagEnabled } from '@tpg-kit/shell/flags';
import { nextSeason } from '../lib/next-season';
import { startNewSeason } from '../stores/host';
import { Fact, type ConfirmRequest } from './ConfirmDialog';
import { WayButton } from './WayButton';

/** The ask, made anew each time it's opened; null while this season has no round played. */
export function newSeasonRequest(ctx: HostConfig): ConfirmRequest | null {
  const next = nextSeason(ctx);
  if (!next) return null;
  const { season, name, continuesAt } = next;
  const last = season - 1;
  const onBot = flagEnabled('botHook') && !!ctx.botLink;
  // As this season did: one that carried on a count is followed by one that does.
  const [carriesOn, setCarriesOn] = createSignal((ctx.firstRoundNumber ?? 1) > 1);
  return {
    title: `Start season ${season}?`,
    body: () => (
      <>
        <p>
          I'll make “{name}” with the same settings and players, and no rounds yet.{' '}
          {ctx.published ? `Season ${last} and its board stay as they are.` : `Season ${last} stays as it is.`}
        </p>
        <div class="grid grid-cols-2 gap-2">
          <WayButton active={!carriesOn()} label="Start at round 1" blurb="The count starts over." onClick={() => setCarriesOn(false)} />
          <WayButton
            active={carriesOn()}
            label={`Carry on from round ${continuesAt}`}
            blurb={`Season ${last} got to round ${continuesAt - 1}.`}
            onClick={() => setCarriesOn(true)}
          />
        </div>
        <Show when={onBot}>
          <Fact>
            The TPG bot stays connected to season {last}. To move it over, end that season on the bot, disconnect it on Setup, then connect season {season}.
          </Fact>
        </Show>
      </>
    ),
    confirmLabel: `Start season ${season}`,
    run: () => startNewSeason(ctx.id, { season, name, firstRoundNumber: carriesOn() ? continuesAt : 1 }),
  };
}
