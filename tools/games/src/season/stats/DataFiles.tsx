// Downloads: every data file the season is built from, each on its own or all
// of them in one zip, with what every column means.

import { createMemo, createSignal, Errored, For, Loading, Show } from 'solid-js';
import type { SeasonDownload } from '@tpg-kit/client';
import { siteApi, siteFetch } from '@tpg-kit/shell/api';
import { makeZip } from '@tpg-kit/tracker';
import { downloadBlob } from '@tpg-kit/browser';
import type { SeasonFile } from '@tpg-kit/board';
import { SectionHead } from './cells';

const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export function DataFiles(props: { season: SeasonFile }) {
  // The list is read under the <Errored> and the <Loading> below: each has its line.
  const files = createMemo(() => siteApi().seasons.downloads(props.season.id));
  const [zipping, setZipping] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const total = () => files().reduce((a, f) => a + f.bytes, 0);

  const downloadAll = async () => {
    const list = files();
    if (!list.length || zipping()) return;
    setZipping(true);
    setFailed(false);
    try {
      const contents = await Promise.all(list.map(async f => {
        const res = await siteFetch()(f.url);
        if (!res.ok) throw new Error(`${f.name}: ${res.status}`);
        return { name: f.name, content: new Uint8Array(await res.arrayBuffer()) };
      }));
      downloadBlob(makeZip(contents), `${props.season.id}-data.zip`);
    } catch {
      setFailed(true);
    } finally {
      setZipping(false);
    }
  };

  return (
    <div class="space-y-6">
      <SectionHead title="Downloads">
        Every data file this page and the map are built from. The CSVs join on round and player; round 44.5 is the round 44 tiebreak.
        Ranks are the official sheet's, times are UTC, and there's no message text, no photos and no Discord ids in any of it.
        Every table on this page also has its own CSV button.
      </SectionHead>

      <Errored fallback={<p class="text-sm text-text-secondary">The file list didn't load.</p>}>
        <Loading fallback={<p class="text-sm text-text-secondary">Loading the file list…</p>}>
          <div class="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={downloadAll}
              disabled={zipping()}
              class="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-accent-yellow/20 border border-accent-yellow/40 text-sm font-semibold text-yellow-100 hover:bg-accent-yellow/30 disabled:opacity-60"
            >
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14" /></svg>
              {zipping() ? 'Packing…' : 'Download everything'}
            </button>
            <span class="text-xs text-text-secondary">{files().length} files in one .zip · {size(total())}</span>
            <Show when={failed()}><span class="text-xs text-red-300">Couldn't fetch every file. The single downloads below still work.</span></Show>
          </div>

          <ul class="divide-y divide-white/[0.06] rounded-xl border border-white/10">
            <For each={files()}>{f => <FileRow file={f} />}</For>
          </ul>
        </Loading>
      </Errored>
    </div>
  );
}

function FileRow(props: { file: SeasonDownload }) {
  const f = () => props.file;
  return (
    <li class="p-4 space-y-2">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0 space-y-0.5">
          <div class="flex flex-wrap items-baseline gap-x-2">
            <span class="font-mono text-sm text-text-primary">{f().name}</span>
            <span class="text-xs text-text-muted">{f().title}</span>
          </div>
          <p class="text-sm text-text-secondary">{f().about}</p>
          <p class="text-xs text-text-muted">
            <Show when={f().rows != null}>{f().rows!.toLocaleString('en-US')} rows · {f().columns.reduce((a, c) => a + c.names.length, 0)} columns · </Show>
            {size(f().bytes)}
          </p>
        </div>
        <a
          href={f().url}
          download={f().name}
          class="shrink-0 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-white/10 text-sm text-text-primary hover:border-accent-yellow/40 hover:bg-accent-yellow/10"
        >
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14" /></svg>
          Download
        </a>
      </div>
      <Show when={f().columns.length}>
        <details class="group">
          <summary class="cursor-pointer select-none text-xs text-text-secondary hover:text-text-primary">What the columns mean</summary>
          <dl class="mt-2 grid gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(0,16rem)_1fr] text-xs">
            <For each={f().columns}>
              {c => (
                <>
                  <dt class="font-mono text-text-primary break-words">{c.names.join(', ')}</dt>
                  <dd class="text-text-secondary">{c.about}</dd>
                </>
              )}
            </For>
          </dl>
        </details>
      </Show>
    </li>
  );
}
