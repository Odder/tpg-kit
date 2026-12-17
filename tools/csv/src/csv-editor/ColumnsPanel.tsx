import { createMemo, createSignal, For, Show } from 'solid-js';
import type { Roles } from '@tpg-kit/import';
import type { DatasetEditor } from './editor';
import { Icon, IconButton, SECTION_LABEL } from './ui';

type Role = 'name' | 'lat' | 'lng' | 'coord' | 'keep';

const ROLE_LABEL: Record<Role, string> = {
  name: 'Name',
  lat: 'Latitude',
  lng: 'Longitude',
  coord: 'Coordinates',
  keep: 'Just data',
};

/**
 * Which column plays which part. The same panel reviews a fresh import and
 * edits columns later — every change applies live, so the dots on the map
 * are the preview.
 */
export function ColumnsPanel(props: { ed: DatasetEditor }) {
  const ed = props.ed;
  const [renamingCol, setRenamingCol] = createSignal<number | null>(null);

  const info = createMemo(() => {
    ed.version();
    const w = ed.current();
    if (!w) return null;
    const { ds } = w;
    const cols = ds.headers.map((header, c) => {
      const col = ds.cols[c];
      let sample = '';
      for (let r = 0; r < col.length && r < 2000; r++) {
        if (col[r]) {
          sample = col[r];
          break;
        }
      }
      return { c, header, sample, role: roleOf(ds.roles, c) };
    });
    return { cols, roles: ds.roles, counts: ed.counts() };
  });

  const imp = () => {
    const i = ed.lastImport();
    return i && i.datasetId === ed.current()?.ds.id ? i : null;
  };

  function assign(c: number, role: Role) {
    const w = ed.current();
    if (!w) return;
    const r: Roles = { ...w.ds.roles };
    // a column plays one part; a part belongs to one column
    for (const k of ['name', 'lat', 'lng', 'coord'] as const) if (r[k] === c) r[k] = null;
    if (role !== 'keep') r[role] = c;
    if (role === 'coord') r.lat = r.lng = null;
    if (role === 'lat' || role === 'lng') r.coord = null;
    ed.changeRoles(r);
  }

  function swap() {
    const w = ed.current();
    if (!w) return;
    const { roles } = w.ds;
    ed.changeRoles({ ...roles, lat: roles.lng, lng: roles.lat });
  }

  const others = () => ed.index().filter((m) => m.id !== ed.current()?.ds.id);

  return (
    <Show when={info()}>
      {(i) => (
        <div class="flex flex-col min-h-0 flex-1">
          <div class="flex items-center gap-2 px-3 pt-1 pb-2 shrink-0">
            <span class={SECTION_LABEL}>{imp() ? `Columns · ${imp()!.filename}` : 'Columns'}</span>
            <IconButton icon="close" title="Close" class="ml-auto" onClick={() => ed.setColumnsOpen(false)} />
          </div>

          <div class="overflow-y-auto min-h-0 flex-1 px-3 space-y-3 pb-3">
            <Show when={imp()?.report.confidence === 'unsure'}>
              <div class="rounded-lg border border-accent-orange/35 bg-accent-orange/5 px-3 py-2 text-xs text-text-secondary">
                <span class="text-accent-orange font-medium">I'm not sure about this one.</span>{' '}
                {imp()?.report.reason ?? 'Check that the dots landed where they should.'} Pick the right columns below. The map updates as you go.
              </div>
            </Show>

            <div class="divide-y divide-white/5">
              {/* A column is its place in the file, and every change to the dataset makes these anew: a row stays, its select and its rename box with it. */}
              <For each={i().cols} keyed={false}>
                {(col) => {
                  // The rename box takes the column's name, not the row's object: the object is new at
                  // every change to the dataset, and writing the same name again would wipe what's typed.
                  const header = createMemo(() => col().header);
                  return (
                    <div class="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-x-2 gap-y-0.5 py-2 items-center">
                      <Show
                        when={renamingCol() !== col().c}
                        fallback={
                          <input
                            ref={(el) =>
                              queueMicrotask(() => {
                                el.focus();
                                el.select();
                              })
                            }
                            class="bg-bg-tertiary border border-accent-green/60 rounded px-1.5 py-0.5 text-sm text-text-primary focus:outline-none min-w-0"
                            value={header()}
                            aria-label="Column name"
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.currentTarget.blur();
                              if (e.key === 'Escape') setRenamingCol(null);
                            }}
                            onBlur={(e) => {
                              if (renamingCol() === col().c) ed.renameColumn(col().c, e.currentTarget.value);
                              setRenamingCol(null);
                            }}
                          />
                        }
                      >
                        <button
                          type="button"
                          class="text-sm text-text-primary truncate text-left hover:underline decoration-white/30"
                          title="Rename column"
                          onClick={() => setRenamingCol(col().c)}
                        >
                          {col().header}
                        </button>
                      </Show>
                      <select
                        class={`row-span-2 bg-bg-tertiary border rounded-md px-1.5 py-1.5 md:py-1 text-xs text-text-primary focus:outline-none focus:border-accent-green/60 ${
                          col().role === 'keep' ? 'border-white/10' : 'border-accent-green/40'
                        }`}
                        value={col().role}
                        aria-label={`What ${col().header} holds`}
                        onChange={(e) => assign(col().c, e.currentTarget.value as Role)}
                      >
                        <For each={Object.keys(ROLE_LABEL) as Role[]}>{(r) => <option value={r}>{ROLE_LABEL[r]}</option>}</For>
                      </select>
                      <span class="text-[11px] font-mono text-text-muted truncate" title={col().sample}>
                        {col().sample || 'empty'}
                      </span>
                    </div>
                  );
                }}
              </For>
            </div>

            <Show when={i().roles.lat !== null && i().roles.lng !== null}>
              <button type="button" class="flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary" onClick={swap}>
                <Icon name="swap" class="w-3.5 h-3.5" /> Swap latitude and longitude
              </button>
            </Show>

            <div class="rounded-lg bg-white/[0.03] border border-white/5 px-3 py-2 space-y-1 text-xs">
              <div class="flex items-center gap-2 text-text-primary">
                <span class="w-2 h-2 rounded-full bg-accent-green" />
                {(i().counts.rows - i().counts.noLocation).toLocaleString('en-US')} rows on the map
              </div>
              <Show when={i().counts.noLocation > 0}>
                <div class="flex items-center gap-2 text-text-secondary">
                  <span class="w-2 h-2 rounded-full bg-accent-orange" />
                  {i().counts.noLocation.toLocaleString('en-US')} without a location. They stay in the data, under the No location filter.
                </div>
              </Show>
            </div>
          </div>

          <div class="px-3 py-2.5 border-t border-white/10 space-y-2 shrink-0">
            <button
              type="button"
              class="w-full py-2 rounded-lg bg-accent-green text-[#052e14] text-sm font-semibold hover:bg-accent-green/90 transition-colors"
              onClick={() => {
                ed.setColumnsOpen(false);
                ed.setLastImport(null);
              }}
            >
              Done
            </button>
            <Show when={imp() && others().length > 0}>
              <label class="flex items-center gap-2 text-xs text-text-muted">
                <span class="shrink-0">Or add these rows to</span>
                <select
                  class="flex-1 min-w-0 bg-bg-tertiary border border-white/10 rounded-md px-1.5 py-1 text-xs text-text-primary focus:outline-none"
                  value=""
                  onChange={(e) => {
                    const target = e.currentTarget.value;
                    if (target) void ed.mergeInto(ed.current()!.ds.id, target);
                  }}
                >
                  <option value="">choose a dataset…</option>
                  <For each={others()}>{(m) => <option value={m.id}>{m.name}</option>}</For>
                </select>
              </label>
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
}

function roleOf(roles: Roles, c: number): Role {
  if (roles.name === c) return 'name';
  if (roles.lat === c) return 'lat';
  if (roles.lng === c) return 'lng';
  if (roles.coord === c) return 'coord';
  return 'keep';
}
