// Picker for choosing which editor dataset to publish to My CSV.
//
// Datasets are listed from the dataset index, points loaded on demand. Picking
// one enables the live link — the page that owns this picker watches the
// dataset's `modifiedAt` and re-publishes on change. Files and Google Sheets
// don't come in here: My CSV hands them to the editor, so they get its column
// check (which column names each point) before they're published.
//
// On selection, the picker calls `onPick` with the canonical CSV text and a
// human label. Validation/canonicalization happens here so the host page
// only ever receives a clean payload.

import { createSignal, For, onSettled, Show } from 'solid-js';
import { InternalLink } from '../InternalLink';
import { validateCommunityCsv } from '@tpg-kit/import';
import { pointsToPublishCsv } from '@tpg-kit/import';
import { useServices } from '../services';
import type { DatasetMeta } from '@tpg-kit/import';

export interface PublishPick {
  /** Canonical, validated CSV string ready to upload. */
  canonicalCsv: string;
  /** Number of data rows in the canonical CSV. */
  rowCount: number;
  /** Human label (filename, dataset name, etc). */
  label: string;
  /** If picked from the CSV editor, the dataset ID — used for live-linking. */
  datasetId: string | null;
}

interface PublishFromEditorPickerProps {
  onPick: (pick: PublishPick) => void;
  /** A dataset to put first (arriving from the editor's "Publish to My CSV"). */
  highlightDatasetId?: string | null;
}

export function PublishFromEditorPicker(props: PublishFromEditorPickerProps) {
  const {
    sources: { loadDatasetIndex, loadDatasetPoints, migrateLegacyFiles },
    link,
  } = useServices();
  const [errors, setErrors] = createSignal<string[]>([]);
  const [datasets, setDatasets] = createSignal<DatasetMeta[]>(loadDatasetIndex());
  const [loadingDataset, setLoadingDataset] = createSignal<string | null>(null);

  const orderedDatasets = () => {
    const list = datasets();
    const hi = props.highlightDatasetId;
    const first = hi ? list.filter((d) => d.id === hi) : [];
    return [...first, ...list.filter((d) => d.id !== hi)];
  };

  const handlePickDataset = async (meta: DatasetMeta) => {
    setErrors([]);
    setLoadingDataset(meta.id);
    try {
      const points = await loadDatasetPoints(meta.id);
      if (!points || points.length === 0) {
        setErrors([points ? 'That dataset has no points with a location.' : "That dataset couldn't be opened."]);
        return;
      }
      const result = validateCommunityCsv(pointsToPublishCsv(points));
      if (!result.ok) {
        setErrors(result.errors);
        return;
      }
      props.onPick({ canonicalCsv: result.canonicalCsv, rowCount: result.rowCount, label: meta.name, datasetId: meta.id });
    } finally {
      setLoadingDataset(null);
    }
  };

  // Keep the list fresh (edits in another tab, old editor files being copied over).
  onSettled(() => {
    void migrateLegacyFiles().then(() => setDatasets(loadDatasetIndex()));
    const pollInterval = window.setInterval(() => {
      const fresh = loadDatasetIndex();
      const sig = (list: DatasetMeta[]) => list.map((d) => `${d.id}:${d.modifiedAt}`).join(',');
      if (sig(fresh) !== sig(datasets())) setDatasets(fresh);
    }, 2000);
    return () => window.clearInterval(pollInterval);
  });

  return (
    <div class="space-y-4">
      <div>
        <Show
          when={datasets().length > 0}
          fallback={
            <p class="text-xs text-text-muted">
              No datasets yet.{' '}
              <InternalLink href={link('csv:editor')} class="text-accent-green hover:underline">
                Open the editor
              </InternalLink>{' '}
              to make one.
            </p>
          }
        >
          <p class="text-[11px] text-text-muted mb-2">Stays live: edits to the dataset re-publish on their own while this page is open.</p>
          <div class="space-y-1.5">
            {/* The list is read anew from the index (after the old files are copied in, and at every change the
                poll sees): a dataset is kept by its id, so its button stays, with the focus on it. */}
            <For each={orderedDatasets()} keyed={(d) => d.id}>
              {(meta) => (
                <button
                  class={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-md border transition-colors text-left disabled:opacity-50 ${
                    meta().id === props.highlightDatasetId
                      ? 'border-accent-green/50 bg-accent-green/5 hover:bg-accent-green/10'
                      : 'border-white/10 bg-bg-primary/50 hover:bg-white/5 hover:border-white/20'
                  }`}
                  disabled={loadingDataset() !== null}
                  onClick={() => void handlePickDataset(meta())}
                >
                  <div class="min-w-0">
                    <div class="text-sm text-text-primary truncate">{meta().name}</div>
                    <div class="text-[11px] text-text-muted">{meta().placed.toLocaleString('en-US')} points</div>
                  </div>
                  <span class="text-xs text-accent-green flex-shrink-0">{loadingDataset() === meta().id ? 'Loading…' : 'Pick →'}</span>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>

      <Show when={errors().length > 0}>
        <div class="rounded-md border border-accent-red/30 bg-accent-red/5 p-3">
          <div class="text-xs font-semibold text-accent-red mb-1">Could not use that CSV:</div>
          <ul class="text-xs text-text-secondary space-y-0.5 list-disc list-inside">
            <For each={errors()}>{(err) => <li>{err}</li>}</For>
          </ul>
        </div>
      </Show>
    </div>
  );
}
