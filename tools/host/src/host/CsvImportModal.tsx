import { type Accessor, createMemo, createSignal, For, Show } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import { formatCoordinate } from '@tpg-kit/geo';
import {
  inferColumnRoles,
  buildCsvMessages,
  type ColumnRole,
  type DelimitedTable,
} from '@tpg-kit/import';
import type { ParsedThreadMessage } from '@tpg-kit/import';
import { FlagName } from '@tpg-kit/ui';

const ROLE_OPTIONS: { value: ColumnRole; label: string }[] = [
  { value: 'name', label: 'Player' },
  { value: 'coord', label: 'Coordinate' },
  { value: 'lat', label: 'Latitude' },
  { value: 'lng', label: 'Longitude' },
  { value: 'ignore', label: 'Ignore' },
];

const ROLE_CELL: Record<ColumnRole, string> = {
  name: 'text-accent-blue',
  coord: 'text-accent-green',
  lat: 'text-accent-green',
  lng: 'text-accent-green',
  ignore: 'text-text-muted',
};

const ROLE_HEAD: Record<ColumnRole, string> = {
  name: 'bg-accent-blue/10',
  coord: 'bg-accent-green/10',
  lat: 'bg-accent-green/10',
  lng: 'bg-accent-green/10',
  ignore: '',
};

const PREVIEW_ROWS = 6;

/**
 * Confirm-the-mapping step for a structured (spreadsheet/CSV/TSV) paste. We show
 * the detected columns over a small table preview and let the host fix which
 * column is the player and which holds the coordinate before importing.
 */
export function CsvImportModal(props: {
  open: boolean;
  table: Accessor<DelimitedTable | null>;
  onClose: () => void;
  onImport: (messages: ParsedThreadMessage[]) => void;
}) {
  // The plan, inferred again each time a new table is handed in, and the host's to change after.
  const [roles, setRoles] = createSignal<ColumnRole[]>(() => {
    const t = props.table();
    return t ? inferColumnRoles(t) : [];
  });

  const hasCoordPlan = createMemo(() => {
    const r = roles();
    return r.includes('coord') || (r.includes('lat') && r.includes('lng'));
  });

  const result = createMemo(() => {
    const t = props.table();
    if (!t || !hasCoordPlan()) return null;
    return buildCsvMessages(t, roles());
  });

  function setRole(index: number, role: ColumnRole) {
    setRoles(prev => {
      const next = prev.slice();
      if (role !== 'ignore') {
        // Singular roles live on one column; coord and lat/lng are rival plans.
        for (let c = 0; c < next.length; c++) {
          if (next[c] === role) next[c] = 'ignore';
          else if (role === 'coord' && (next[c] === 'lat' || next[c] === 'lng')) next[c] = 'ignore';
          else if ((role === 'lat' || role === 'lng') && next[c] === 'coord') next[c] = 'ignore';
        }
      }
      next[index] = role;
      return next;
    });
  }

  function doImport() {
    const t = props.table();
    if (!t || !hasCoordPlan()) return;
    const { messages } = buildCsvMessages(t, roles());
    if (messages.length === 0) return;
    props.onImport(messages);
    props.onClose();
  }

  const cols = () => Array.from({ length: props.table()?.ncols ?? 0 }, (_, c) => c);
  const role = (c: number) => roles()[c] ?? 'ignore';

  return (
    <Modal isOpen={props.open} onClose={props.onClose} title="Map your columns" size="lg">
      <Show when={props.table()}>
        {t => (
          <div class="p-4 md:p-6 space-y-4">
            <p class="text-xs text-text-muted">
              Found {t().rows.length} row{t().rows.length === 1 ? '' : 's'} of
              {' '}{t().delimiter === '\t' ? 'tab' : t().delimiter === ',' ? 'comma' : t().delimiter}-separated data.
              Tell me which column is the player and which holds the coordinate — a full
              {' '}<span class="font-mono">lat, lng</span> in one column, or split into Latitude and Longitude.
            </p>

            {/* Table preview with a role selector per column */}
            <div class="overflow-x-auto rounded-lg border border-white/10">
              <table class="w-full text-xs border-collapse">
                <thead>
                  <tr>
                    <For each={cols()}>
                      {c => (
                        <th class={`px-2 py-2 text-left align-top border-b border-white/10 ${ROLE_HEAD[role(c)]}`}>
                          <select
                            class="w-full px-1.5 py-1 bg-bg-tertiary border border-white/10 rounded text-[11px] font-medium text-text-primary focus:outline-none focus:border-accent-blue/50"
                            value={role(c)}
                            onChange={e => setRole(c, e.currentTarget.value as ColumnRole)}
                          >
                            <For each={ROLE_OPTIONS}>
                              {opt => <option value={opt.value}>{opt.label}</option>}
                            </For>
                          </select>
                          <Show when={t().headers?.[c]}>
                            <div class="mt-1 text-[10px] text-text-muted truncate max-w-[10rem]" title={t().headers![c]}>
                              {t().headers![c]}
                            </div>
                          </Show>
                        </th>
                      )}
                    </For>
                  </tr>
                </thead>
                <tbody>
                  <For each={t().rows.slice(0, PREVIEW_ROWS)}>
                    {row => (
                      <tr class="border-b border-white/5 last:border-0">
                        <For each={cols()}>
                          {c => (
                            <td class={`px-2 py-1.5 font-mono whitespace-nowrap truncate max-w-[12rem] ${ROLE_CELL[role(c)]}`}
                                title={row[c]}>
                              {row[c] || '—'}
                            </td>
                          )}
                        </For>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
              <Show when={t().rows.length > PREVIEW_ROWS}>
                <div class="px-2 py-1 text-[10px] text-text-muted border-t border-white/5">
                  + {t().rows.length - PREVIEW_ROWS} more row{t().rows.length - PREVIEW_ROWS === 1 ? '' : 's'}
                </div>
              </Show>
            </div>

            {/* Validation / preview line */}
            <Show
              when={hasCoordPlan()}
              fallback={
                <div class="text-[11px] text-accent-orange">
                  Pick a <span class="font-medium">Coordinate</span> column, or both a
                  {' '}<span class="font-medium">Latitude</span> and a <span class="font-medium">Longitude</span>.
                </div>
              }
            >
              <Show when={result()}>
                {r => (
                  <div class="text-[11px] text-text-muted">
                    <Show when={r().messages.length > 0}>
                      First row reads as{' '}
                      <span class="text-text-secondary"><FlagName text={r().messages[0].username} /></span>{' → '}
                      <span class="font-mono">
                        {formatCoordinate(r().messages[0].entries[0].coord.lat, r().messages[0].entries[0].coord.lng, 4)}
                      </span>.
                    </Show>
                    <Show when={r().skipped > 0}>
                      {' '}<span class="text-accent-orange">{r().skipped} row{r().skipped === 1 ? '' : 's'} have no readable coordinate and will be skipped.</span>
                    </Show>
                  </div>
                )}
              </Show>
            </Show>

            <div class="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="ghost" onClick={props.onClose}>Cancel</Button>
              <Button size="sm" disabled={!result() || result()!.imported === 0} onClick={doImport}>
                Import <Show when={result()}>{r => <>{r().imported} submission{r().imported === 1 ? '' : 's'}</>}</Show>
              </Button>
            </div>
          </div>
        )}
      </Show>
    </Modal>
  );
}
