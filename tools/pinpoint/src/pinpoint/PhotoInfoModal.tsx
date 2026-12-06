/**
 * "Photo info" — every metadata tag the photo carries (EXIF, GPS, XMP, IPTC,
 * ICC, …), grouped by block, searchable and copyable. Tags Pinpoint itself
 * reads are marked, so a surprising FOV can be traced back to its source.
 */

import { createMemo, createSignal, For, Loading, Show } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import { formatLabel } from '@tpg-kit/pinpoint';
import { metadataReport, type MetadataGroup } from '@tpg-kit/pinpoint';
import type { LoadedPhoto } from './types';

interface PhotoInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
  photo: LoadedPhoto | null;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** No photo, or the modal closed: nothing to read. */
const NO_GROUPS: MetadataGroup[] = [];

// Read once per photo, however often the modal is reopened.
const cache = new WeakMap<LoadedPhoto, Promise<MetadataGroup[]>>();
function metadataOf(photo: LoadedPhoto): Promise<MetadataGroup[]> {
  let p = cache.get(photo);
  if (!p) {
    p = photo.readMetadata().catch(() => []);
    cache.set(photo, p);
  }
  return p;
}

export function PhotoInfoModal(props: PhotoInfoModalProps) {
  // Asked for only while the modal is open, and waited for under the <Loading> where the tags show.
  // A file that can't be read answers with no groups (metadataOf), so there is nothing to catch here.
  const groups = createMemo(() => {
    const photo = props.isOpen ? props.photo : null;
    return photo ? metadataOf(photo) : NO_GROUPS;
  });
  const [query, setQuery] = createSignal('');
  /** Groups the user opened or closed; the rest follow their default. */
  const [toggled, setToggled] = createSignal<Record<string, boolean>>({});
  const [copied, setCopied] = createSignal(false);

  const visible = createMemo(() => {
    const q = query().trim().toLowerCase();
    const all = groups();
    if (!q) return all;
    return all
      .map((g) => ({
        ...g,
        entries: g.entries.filter((e) => e.tag.toLowerCase().includes(q) || e.value.toLowerCase().includes(q)),
      }))
      .filter((g) => g.entries.length > 0);
  });
  const isOpen = (g: MetadataGroup) => query().trim() !== '' || (toggled()[g.id] ?? !g.collapsed);
  const tagCount = () => groups().reduce((n, g) => n + g.entries.length, 0);

  const fileLines = () => {
    const p = props.photo;
    if (!p) return [];
    return [
      p.fileName,
      `${formatBytes(p.fileSize)} · ${formatLabel(p.format, p.fileName)} · shown at ${p.width} × ${p.height} px${p.fromPreview ? ' (the camera’s embedded preview)' : ''}`,
    ];
  };

  function copyAll() {
    void navigator.clipboard.writeText(metadataReport(fileLines(), groups())).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <Modal isOpen={props.isOpen} onClose={props.onClose} title="Photo info" size="lg">
      <div class="max-h-[75vh] overflow-y-auto px-4 md:px-6 py-4 space-y-4 text-sm text-text-secondary">
        <Show when={props.photo}>
          {(photo) => (
            <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
              <dt class="text-text-muted">File</dt>
              <dd class="text-text-primary break-all">{photo().fileName}</dd>
              <dt class="text-text-muted">Format</dt>
              <dd class="text-text-primary">
                {formatLabel(photo().format, photo().fileName)} · {formatBytes(photo().fileSize)}
              </dd>
              <dt class="text-text-muted">Shown at</dt>
              <dd class="text-text-primary">
                {photo().width} × {photo().height} px
                <Show when={photo().fromPreview}>
                  <span class="text-text-muted"> — the camera’s embedded JPEG preview</span>
                </Show>
              </dd>
            </dl>
          )}
        </Show>

        <Loading fallback={<p class="text-xs text-text-muted animate-pulse">Reading the photo’s metadata…</p>}>
          <Show
            when={groups().length > 0}
            fallback={
              <p class="text-xs">
                This file carries no EXIF or other metadata. Screenshots, and photos saved from chat apps or social media, usually have it stripped — the
                original from the camera roll will still have it.
              </p>
            }
          >
            <div class="flex flex-wrap items-center gap-2">
              <input
                type="search"
                placeholder={`Search ${tagCount()} tags…`}
                value={query()}
                onInput={(e) => setQuery(e.currentTarget.value)}
                class="flex-1 min-w-[12rem] bg-bg-tertiary border border-white/10 rounded-lg px-3 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent-blue/50 focus:border-accent-blue"
              />
              <Button size="sm" variant="secondary" onClick={copyAll}>
                {copied() ? 'Copied' : 'Copy all'}
              </Button>
            </div>
            <p class="flex items-center gap-1.5 text-[11px] text-text-muted">
              <span class="w-1.5 h-1.5 rounded-full bg-accent-blue shrink-0" />
              Tags I read for the field of view, orientation and camera lookup.
            </p>

            <Show when={visible().length > 0} fallback={<p class="text-xs text-text-muted">No tags match “{query()}”.</p>}>
              <div class="space-y-2">
                <For each={visible()}>
                  {(group) => (
                    <section class="rounded-lg border border-white/10 overflow-hidden">
                      <button
                        class="w-full flex items-center gap-2 px-3 py-2 text-left bg-white/[0.03] hover:bg-white/[0.06] transition-colors"
                        onClick={() => setToggled((t) => ({ ...t, [group.id]: !isOpen(group) }))}
                        aria-expanded={isOpen(group) ? 'true' : 'false'}
                      >
                        <svg
                          class={`w-3.5 h-3.5 text-text-muted transition-transform ${isOpen(group) ? 'rotate-90' : ''}`}
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
                        </svg>
                        <span class="text-xs font-medium text-text-primary">{group.label}</span>
                        <span class="text-[11px] text-text-muted">
                          {group.entries.length} {group.entries.length === 1 ? 'tag' : 'tags'}
                        </span>
                      </button>
                      <Show when={isOpen(group)}>
                        <div class="px-3 py-2 space-y-2">
                          <Show when={group.note}>
                            <p class="text-[11px] text-text-muted">{group.note}</p>
                          </Show>
                          <dl class="grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs">
                            <For each={group.entries}>
                              {(entry) => (
                                <>
                                  <dt class="flex items-start gap-1.5 font-mono text-[11px] text-text-muted break-all">
                                    <span
                                      class={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${entry.used ? 'bg-accent-blue' : 'bg-transparent'}`}
                                      title={entry.used ? 'Pinpoint reads this tag' : undefined}
                                    />
                                    {entry.tag}
                                  </dt>
                                  <dd class="text-text-primary break-words select-text tabular-nums">{entry.value}</dd>
                                </>
                              )}
                            </For>
                          </dl>
                        </div>
                      </Show>
                    </section>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </Loading>
      </div>
    </Modal>
  );
}
