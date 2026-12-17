import { createSignal, For, Show } from 'solid-js';
import type { LegacyStatus } from '@tpg-kit/browser/datasets';
import type { DatasetEditor } from './editor';
import { relativeTime } from './ui';

/**
 * Every file saved by the old editor and what became of it — so it's easy to
 * check nothing was left behind. The originals are never changed or removed.
 */
export function LegacyPanel(props: { ed: DatasetEditor; onOpen: () => void }) {
  const ed = props.ed;
  const [busyId, setBusyId] = createSignal<string | null>(null);
  const [showOtherSite, setShowOtherSite] = createSignal(false);

  const summary = () => {
    const all = ed.legacy();
    const done = all.filter((l) => l.state === 'copied').length;
    const points = all.reduce((n, l) => n + l.file.points.length, 0);
    return { all: all.length, done, points, missing: all.filter((l) => l.state === 'new' || l.state === 'copy-deleted').length };
  };

  async function run(l: LegacyStatus, open = false) {
    setBusyId(l.file.id);
    try {
      await ed.copyLegacy(l.file, { open });
    } finally {
      setBusyId(null);
    }
  }

  const btn = 'shrink-0 text-xs px-2.5 py-1.5 md:py-1 rounded-md transition-colors disabled:opacity-40';

  return (
    <div class="px-4 md:px-6 pb-5 space-y-4">
      <Show
        when={summary().all > 0}
        fallback={<p class="text-sm text-text-secondary">I can't find any files from the old editor in this browser on this address.</p>}
      >
        <p class="text-sm text-text-secondary">
          <Show
            when={summary().missing === 0 && summary().done === summary().all}
            fallback={
              <>
                {summary().all} file{summary().all === 1 ? '' : 's'} in the old editor ({summary().points.toLocaleString('en-US')} points).{' '}
                <Show when={summary().missing > 0}>{summary().missing} not here yet.</Show>
              </>
            }
          >
            All {summary().all} file{summary().all === 1 ? '' : 's'} from the old editor ({summary().points.toLocaleString('en-US')} points) are here.
          </Show>{' '}
          The originals stay saved in this browser as a backup. I never change or remove them.
        </p>

        <div class="divide-y divide-white/5 border-y border-white/5 max-h-[50vh] overflow-y-auto">
          <For each={ed.legacy()}>
            {(l) => {
              const edited = () => l.state === 'copied' && l.copyRows !== undefined && l.copyRows !== l.file.points.length;
              return (
                <div class="flex items-center gap-3 py-2.5">
                  <div class="flex-1 min-w-0">
                    <div class="text-sm text-text-primary truncate">{l.file.name}</div>
                    <div class="text-[11px] text-text-muted">
                      {l.file.points.length.toLocaleString('en-US')} points
                      <Show when={l.file.modifiedAt}> · edited {relativeTime(l.file.modifiedAt!)} in the old editor</Show>
                    </div>
                    <Show when={l.state === 'copied'}>
                      <div class="text-[11px] text-accent-green">
                        ✓ Copied
                        <Show when={edited()}>
                          <span class="text-text-muted"> · your copy now has {l.copyRows!.toLocaleString('en-US')} points after edits here</span>
                        </Show>
                      </div>
                    </Show>
                    <Show when={l.state === 'changed'}>
                      <div class="text-[11px] text-accent-orange">Changed in the old editor after I copied it</div>
                    </Show>
                    <Show when={l.state === 'copy-deleted'}>
                      <div class="text-[11px] text-text-muted">You deleted the copy</div>
                    </Show>
                    <Show when={l.state === 'new'}>
                      <div class="text-[11px] text-accent-orange">Not copied yet</div>
                    </Show>
                  </div>
                  <Show when={l.state === 'copied' || l.state === 'changed'}>
                    <button
                      type="button"
                      class={`${btn} bg-white/5 text-text-primary hover:bg-white/10`}
                      onClick={() => {
                        void ed.open(l.datasetId!);
                        props.onOpen();
                      }}
                    >
                      Open
                    </button>
                  </Show>
                  <Show when={l.state === 'changed'}>
                    <button
                      type="button"
                      class={`${btn} bg-accent-orange/15 text-accent-orange hover:bg-accent-orange/25`}
                      disabled={busyId() !== null}
                      title="Replaces your copy with the old editor's current version (you can undo this)"
                      onClick={() => void run(l)}
                    >
                      {busyId() === l.file.id ? 'Copying…' : 'Replace copy'}
                    </button>
                  </Show>
                  <Show when={l.state === 'new' || l.state === 'copy-deleted'}>
                    <button
                      type="button"
                      class={`${btn} bg-accent-green/15 text-accent-green hover:bg-accent-green/25`}
                      disabled={busyId() !== null}
                      onClick={() => void run(l)}
                    >
                      {busyId() === l.file.id ? 'Copying…' : l.state === 'new' ? 'Copy' : 'Copy again'}
                    </button>
                  </Show>
                </div>
              );
            }}
          </For>
        </div>

        <Show when={summary().missing > 1}>
          <button
            type="button"
            class="w-full py-2 rounded-lg bg-accent-green text-[#052e14] text-sm font-semibold hover:bg-accent-green/90 disabled:opacity-40"
            disabled={busyId() !== null}
            onClick={async () => {
              setBusyId('*');
              try {
                await ed.copyAllLegacy();
              } finally {
                setBusyId(null);
              }
            }}
          >
            Copy the {summary().missing} missing files
          </button>
        </Show>
      </Show>

      <div class="rounded-lg bg-white/[0.03] border border-white/5 px-3 py-2.5 text-xs text-text-secondary">
        <button type="button" class="w-full text-left text-text-primary" onClick={() => setShowOtherSite((o) => !o)}>
          {showOtherSite() ? '▾' : '▸'} Used the old editor on another address?
        </button>
        <Show when={showOtherSite()}>
          <div class="mt-2 space-y-1.5">
            <p>
              Browsers keep saved files per address, so files from <span class="font-mono">tpg.odder.dev</span> or another port don't show up here. To bring
              them over:
            </p>
            <ol class="list-decimal pl-4 space-y-1">
              <li>Open any page of the site on that address.</li>
              <li>
                Open the browser console (F12 → Console) and run{' '}
                <code class="font-mono bg-black/30 px-1 rounded select-all">copy(localStorage.tpg_editor_files)</code>
              </li>
              <li>Come back here and press Ctrl+V anywhere on the page.</li>
            </ol>
            <p class="text-text-muted">Pasting the same files twice won't make duplicates.</p>
          </div>
        </Show>
      </div>
    </div>
  );
}
