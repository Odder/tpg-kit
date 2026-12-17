import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { loadLiveLink } from '../live-link';
import type { DatasetEditor } from './editor';
import { Icon, IconButton, MenuItem, Popover, relativeTime, SECTION_LABEL } from './ui';

export interface ImportActions {
  chooseFile: () => void;
  pasteText: () => void;
  fromPlayer: () => void;
}

/** Dataset title (doubles as the switcher), status line, and the + / export / ⋯ actions. */
export function DatasetHeader(props: { ed: DatasetEditor; actions: ImportActions; compact?: boolean }) {
  const ed = props.ed;
  const [switcherOpen, setSwitcherOpen] = createSignal(false);
  const [addOpen, setAddOpen] = createSignal(false);
  const [moreOpen, setMoreOpen] = createSignal(false);
  const ds = () => ed.ds();
  let renameCancelled = false;
  const navigate = useNavigate();

  // Is this dataset what My CSV publishes? Re-checked when you come back to the tab.
  const [linkCheck, setLinkCheck] = createSignal(0);
  onSettled(() => {
    const recheck = () => setLinkCheck((n) => n + 1);
    window.addEventListener('focus', recheck);
    return () => window.removeEventListener('focus', recheck);
  });
  const liveOnMyCsv = () => {
    linkCheck();
    ed.index();
    const id = ds()?.id;
    return !!id && loadLiveLink()?.datasetId === id;
  };

  // The name box's text: the dataset's name until someone types. It starts over each time the box
  // opens and with the name itself; a change that leaves the name alone (a sync landing, a sheet
  // read) leaves a half-typed name alone too.
  const savedName = createMemo(() => ds()?.name ?? '');
  const [nameDraft, setNameDraft] = createSignal(() => {
    ed.renaming();
    return savedName();
  });

  const status = () => {
    ed.version();
    const c = ed.counts();
    const d = ds();
    if (!d) return '';
    const save = ed.saveState() === 'saving' ? 'Saving…' : ed.saveState() === 'failed' ? 'Not saved' : 'Saved';
    return `${c.rows.toLocaleString('en-US')} ${c.rows === 1 ? 'point' : 'points'} · ${d.headers.length} columns · ${save}`;
  };

  const importItems = (close: () => void) => (
    <>
      <MenuItem
        icon="upload"
        label="Import a file…"
        hint="CSV · KML · GeoJSON"
        onClick={() => {
          close();
          props.actions.chooseFile();
        }}
      />
      <MenuItem
        icon="paste"
        label="Paste text…"
        hint="Ctrl V"
        onClick={() => {
          close();
          props.actions.pasteText();
        }}
      />
      <MenuItem
        icon="user"
        label="From a player or community CSV…"
        onClick={() => {
          close();
          props.actions.fromPlayer();
        }}
      />
      <MenuItem
        icon="swap"
        label="Tracker player, kept in sync…"
        onClick={() => {
          close();
          ed.setLinkOpen('new');
        }}
      />
      <MenuItem
        icon="sheet"
        label="Google Sheet, kept in sync…"
        onClick={() => {
          close();
          ed.setSheetLinkOpen(true);
        }}
      />
      <MenuItem
        icon="file"
        label="New empty dataset"
        onClick={() => {
          close();
          void ed.createEmpty();
        }}
      />
      <div class="border-t border-white/10 my-1" />
      <MenuItem
        icon="duplicate"
        label="From the old editor…"
        hint={ed.legacy().length ? `${ed.legacy().filter((l) => l.state === 'copied').length}/${ed.legacy().length} copied` : undefined}
        onClick={() => {
          close();
          ed.setLegacyOpen(true);
        }}
      />
    </>
  );

  return (
    <div class="px-3 pt-2.5 pb-2">
      <div class="flex items-center gap-1">
        <div class="relative min-w-0 flex-1">
          <Show
            when={!ed.renaming()}
            fallback={
              <input
                ref={(el) =>
                  queueMicrotask(() => {
                    renameCancelled = false;
                    el.focus();
                    el.select();
                  })
                }
                class="w-full bg-bg-tertiary border border-accent-green/60 rounded-md px-2 py-0.5 text-[15px] font-semibold text-text-primary focus:outline-none"
                value={nameDraft()}
                aria-label="Dataset name"
                onInput={(e) => setNameDraft(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') ed.rename(e.currentTarget.value);
                  if (e.key === 'Escape') {
                    renameCancelled = true;
                    ed.setRenaming(false);
                  }
                }}
                onBlur={(e) => !renameCancelled && ed.rename(e.currentTarget.value)}
              />
            }
          >
            <button
              type="button"
              class="flex items-center gap-1 max-w-full text-left rounded-md px-1 -mx-1 py-0.5 hover:bg-white/5"
              title="Switch dataset (double-click to rename)"
              onClick={() => setSwitcherOpen((o) => !o)}
              onDblClick={() => {
                setSwitcherOpen(false);
                ed.setRenaming(true);
              }}
            >
              <span class="text-[15px] font-semibold text-text-primary truncate">{ds()?.name ?? 'Datasets'}</span>
              <Icon name="chevron" class="w-3.5 h-3.5 text-text-muted shrink-0" />
            </button>
          </Show>
          <Popover open={switcherOpen()} onClose={() => setSwitcherOpen(false)} class="left-0 top-full mt-1 w-72 max-w-[85vw]">
            <div class={`${SECTION_LABEL} px-2.5 pt-1.5 pb-1`}>Your datasets</div>
            <div class="max-h-72 overflow-y-auto">
              <For each={ed.index()}>
                {(m) => (
                  <button
                    type="button"
                    class={`w-full flex items-center gap-2 px-2.5 py-2 md:py-1.5 rounded-lg text-left transition-colors ${
                      m.id === ds()?.id ? 'bg-accent-blue/15' : 'hover:bg-white/10'
                    }`}
                    onClick={() => {
                      setSwitcherOpen(false);
                      void ed.open(m.id);
                    }}
                  >
                    <span class="flex-1 min-w-0">
                      <span class="block text-text-primary truncate">{m.name}</span>
                      <span class="block text-[11px] text-text-muted">
                        {m.rows.toLocaleString('en-US')} points · edited {relativeTime(m.modifiedAt)}
                      </span>
                    </span>
                  </button>
                )}
              </For>
            </div>
            <div class="border-t border-white/10 mt-1 pt-1">{importItems(() => setSwitcherOpen(false))}</div>
          </Popover>
        </div>
        <div class="relative flex items-center">
          <IconButton icon="plus" title="Add data" onClick={() => setAddOpen((o) => !o)} active={addOpen()} />
          <Popover open={addOpen()} onClose={() => setAddOpen(false)} class="right-0 top-full mt-1 w-72">
            {importItems(() => setAddOpen(false))}
          </Popover>
        </div>
        <Show when={ds()}>
          <IconButton icon="download" title="Export CSV" onClick={() => ed.exportCsv()} />
          <div class="relative flex items-center">
            <IconButton icon="more" title="More" onClick={() => setMoreOpen((o) => !o)} active={moreOpen()} />
            <Popover open={moreOpen()} onClose={() => setMoreOpen(false)} class="right-0 top-full mt-1 w-56">
              <MenuItem
                icon="pencil"
                label="Rename"
                onClick={() => {
                  setMoreOpen(false);
                  ed.setRenaming(true);
                }}
              />
              <MenuItem
                icon="columns"
                label="Columns…"
                onClick={() => {
                  setMoreOpen(false);
                  ed.setColumnsOpen(true);
                }}
              />
              <Show
                when={ds()?.link}
                fallback={
                  <MenuItem
                    icon="swap"
                    label="Keep in sync with a tracker player…"
                    onClick={() => {
                      setMoreOpen(false);
                      ed.setLinkOpen('link');
                    }}
                  />
                }
              >
                <MenuItem
                  icon="swap"
                  label="Sync with the tracker now"
                  onClick={() => {
                    setMoreOpen(false);
                    ed.syncNow();
                  }}
                />
                <MenuItem
                  icon="close"
                  label="Stop syncing with the tracker"
                  onClick={() => {
                    setMoreOpen(false);
                    ed.unlinkPlayer();
                  }}
                />
              </Show>
              <Show when={ds()?.sheet}>
                <MenuItem
                  icon="refresh"
                  label="Refresh from the sheet"
                  onClick={() => {
                    setMoreOpen(false);
                    ed.refreshSheetNow();
                  }}
                />
                <MenuItem
                  icon="external"
                  label="Open the sheet"
                  onClick={() => {
                    setMoreOpen(false);
                    window.open(ds()!.sheet!.url, '_blank', 'noopener');
                  }}
                />
                <MenuItem
                  icon="close"
                  label="Stop following the sheet"
                  onClick={() => {
                    setMoreOpen(false);
                    ed.unlinkSheet();
                  }}
                />
              </Show>
              <MenuItem
                icon="duplicate"
                label="Duplicate"
                onClick={() => {
                  setMoreOpen(false);
                  void ed.duplicate();
                }}
              />
              <MenuItem
                icon="fit"
                label="Zoom to all points"
                onClick={() => {
                  setMoreOpen(false);
                  ed.fitTo(ed.current()!);
                }}
              />
              <MenuItem
                icon="download"
                label="Export CSV"
                onClick={() => {
                  setMoreOpen(false);
                  ed.exportCsv();
                }}
              />
              <MenuItem
                icon="upload"
                label={liveOnMyCsv() ? 'Open My CSV' : 'Publish to My CSV…'}
                hint={liveOnMyCsv() ? 'live' : undefined}
                onClick={() => {
                  setMoreOpen(false);
                  ed.flushSaves();
                  navigate(liveOnMyCsv() ? '/csv/mine' : `/csv/mine?dataset=${ds()!.id}&publish=1`);
                }}
              />
              <div class="border-t border-white/10 my-1" />
              <MenuItem
                icon="trash"
                label="Delete dataset"
                tone="danger"
                onClick={() => {
                  setMoreOpen(false);
                  void ed.removeDataset(ds()!.id);
                }}
              />
            </Popover>
          </div>
        </Show>
      </div>
      <Show when={ds() && !props.compact}>
        <div class={`text-[11px] mt-0.5 ${ed.saveState() === 'failed' ? 'text-accent-red' : 'text-text-muted'}`}>
          {status()}
          <Show when={ds()?.link}>
            {(link) => (
              <>
                {' · '}
                <span class="text-accent-cyan" title={`Follows ${link().playerName}'s tracker points — last synced ${relativeTime(link().syncedAt)}`}>
                  {ed.syncing() ? 'Syncing with the tracker…' : `Synced with ${link().playerName}`}
                </span>
              </>
            )}
          </Show>
          {/* "Live on My CSV" lives in the bar at the bottom of the rail (MyCsvBar). */}
        </div>
      </Show>
      {/* A sheet-linked dataset says so up front — and that your own work is safe. */}
      <Show when={ds()?.sheet}>
        {(sheet) => (
          <div class="mt-2 flex items-center gap-2 rounded-lg border border-accent-green/30 bg-accent-green/[0.07] px-2.5 py-1.5">
            <Icon name="sheet" class="w-3.5 h-3.5 text-accent-green shrink-0" />
            <div class="min-w-0 flex-1 leading-tight">
              <div class="text-xs text-text-primary">Follows a Google Sheet</div>
              <div class="text-[11px] text-text-muted truncate">{(ed.version(), `Read ${relativeTime(sheet().readAt)}`)} · your edits and additions stay</div>
            </div>
            <button
              type="button"
              class="shrink-0 px-2 py-1 rounded-md text-[11px] font-medium text-text-primary bg-white/10 hover:bg-white/15 disabled:opacity-50"
              disabled={ed.sheetBusy()}
              onClick={() => ed.refreshSheetNow()}
            >
              {ed.sheetBusy() ? 'Reading…' : 'Refresh'}
            </button>
          </div>
        )}
      </Show>
    </div>
  );
}
