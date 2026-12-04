import { A } from '@solidjs/router';
import { onMount, Show } from 'solid-js';
import { link } from '@tpg-kit/shell';
import { UserSearch } from '@tpg-kit/widgets';
import { MERGE_METERS } from '@tpg-kit/import';
import { initTracker, trackerAgeLabel, trackerReady } from '@tpg-kit/shell/tracker';
import type { DatasetEditor } from './editor';

/**
 * Pick the tracker player a dataset follows. The tracker is the base, your own
 * points sit on top, and the same spot counts once.
 */
export function PlayerLinkPanel(props: { ed: DatasetEditor; mode: 'link' | 'new' }) {
  const ed = props.ed;
  onMount(() => void initTracker());
  const name = () => ed.ds()?.name;
  // Tracker → Settings, or null on a site without the tracker: then the words stay, without the link (D45).
  const trackerSettings = link('tracker:settings');

  return (
    <div class="px-4 md:px-6 pb-5 space-y-3 text-sm">
      <p class="text-text-secondary">
        <Show when={props.mode === 'link' && name()} fallback={<>Pick a player and I'll start a dataset from their tracker points. </>}>
          Pick a player and I'll merge their tracker points into <span class="text-text-primary">{name()}</span>.{' '}
        </Show>
        A tracker point within {MERGE_METERS} m of one of your points counts as the same spot: yours keeps its name and columns. Anything the tracker has that
        you don't gets added. When the tracker updates, this dataset follows, and your own points are never removed.
      </p>

      <Show
        when={trackerReady()}
        fallback={
          <div class="rounded-lg border border-accent-orange/35 bg-accent-orange/5 px-3 py-2 text-xs text-text-secondary">
            The tracker isn't loaded in this browser yet.{' '}
            <Show when={trackerSettings} fallback="Import it on Tracker → Settings">
              {(href) => (
                <A href={href()} class="text-accent-green hover:underline">
                  Import it on Tracker → Settings
                </A>
              )}
            </Show>{' '}
            and come back. It only takes a minute.
          </div>
        }
      >
        <UserSearch autofocus placeholder="Search tracker players…" onSelect={(user) => void ed.linkPlayer(user, props.mode)} />
        <p class="text-[11px] text-text-muted">Tracker data is {trackerAgeLabel() || 'fresh'} old in this browser.</p>
      </Show>
    </div>
  );
}
