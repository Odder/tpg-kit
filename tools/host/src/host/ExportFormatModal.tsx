import { createSignal, createMemo, For, Show, type Accessor } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import { TemplateEditor, type ChipFormatGroup } from './TemplateEditor';
import { working, exportFormat, setExportFormat, allExportFormats, saveExportFormatAs, deleteSavedExportFormat } from '../stores/host';
import {
  hostLeaderboardCustom,
  baseVariableName,
  detectDelimiter,
  applyGroupOption,
  activeGroupValue,
  exportVariables,
  EXPORT_SEPARATORS,
  DEFAULT_EXPORT_FORMAT,
  SAMPLE_EXPORT_ROWS,
  defaultExportContext,
} from '@tpg-kit/format';
import { distanceUnit } from '@tpg-kit/shell/settings';
import type { HostLeaderboardRow } from '@tpg-kit/scoring';

interface ExportFormatModalProps {
  open: boolean;
  onClose: () => void;
  /** Live leaderboard rows — used for the preview when any exist. */
  rows: Accessor<HostLeaderboardRow[]>;
}

type Field = 'row' | 'header';

/** Renders one preview line with tabs drawn as a faint guide so columns read. */
function PreviewLine(props: { text: string }) {
  const segments = () => props.text.split('\t');
  return (
    <div class="whitespace-pre-wrap break-words">
      <For each={segments()}>
        {(seg, i) => (
          <>
            <Show when={i() > 0}>
              <span class="text-accent-blue/40 select-none">⇥</span>
            </Show>
            {seg}
          </>
        )}
      </For>
    </div>
  );
}

export function ExportFormatModal(props: ExportFormatModalProps) {
  const [tableView, setTableView] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [saveName, setSaveName] = createSignal('');

  const fmt = exportFormat;
  const patch = (field: Field, value: string) => setExportFormat({ ...fmt(), [field]: value });

  /** The saved/preset format currently loaded (matched by content), if any. */
  const selectedId = createMemo(() => {
    const f = fmt();
    return allExportFormats().find((x) => x.format.row === f.row && x.format.header === f.header)?.id ?? null;
  });

  function confirmSave() {
    const name = saveName().trim();
    if (!name) return;
    saveExportFormatAs(name);
    setSaving(false);
    setSaveName('');
  }

  // The palette adapts to the current scoring mode so the source-picker reads
  // correctly (e.g. "Closest" rather than "Midpoint" in closest play).
  const scorer = () => working.scoring.scorer;
  const variables = createMemo(() => exportVariables(scorer()));

  /** Adapt the export registry's modifier groups to the engine's format panel. */
  function formatsFor(token: string): ChipFormatGroup[] | null {
    const name = baseVariableName(token);
    const v = variables().find((x) => baseVariableName(x.token) === name);
    if (!v?.groups?.length) return null;
    return v.groups.map((group) => ({
      name: group.name,
      options: group.options,
      active: (t: string) => activeGroupValue(t, group),
      apply: (t: string, value: string) => applyGroupOption(t, group, value),
    }));
  }

  const previewRows = createMemo(() => {
    const live = props.rows();
    return live.length > 0 ? live.slice(0, 4) : SAMPLE_EXPORT_ROWS;
  });
  const usingSample = () => props.rows().length === 0;

  const previewLines = createMemo(() => hostLeaderboardCustom(previewRows(), fmt(), defaultExportContext({ unit: distanceUnit() })).split('\n'));
  const delimiter = createMemo(() => detectDelimiter(previewLines().join('\n')));
  const hasHeader = () => fmt().header.trim().length > 0;
  const headerCells = createMemo(() => (hasHeader() ? previewLines()[0].split(delimiter()!) : null));
  const bodyLines = createMemo(() => (hasHeader() ? previewLines().slice(1) : previewLines()));
  const showTable = () => tableView() && delimiter() !== null;

  return (
    <Modal isOpen={props.open} onClose={props.onClose} title="Export format" size="lg">
      <div class="p-4 md:p-6 space-y-5 max-h-[80vh] overflow-y-auto">
        {/* Saved formats */}
        <div>
          <div class="flex items-center justify-between mb-2">
            <div class="text-xs font-medium text-text-secondary">Saved formats</div>
            <Show
              when={saving()}
              fallback={
                <button
                  class="flex items-center gap-1 text-[11px] text-accent-blue hover:text-accent-blue/80 transition-colors"
                  onClick={() => {
                    setSaveName('');
                    setSaving(true);
                  }}
                >
                  <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
                  </svg>
                  Save current as…
                </button>
              }
            >
              <div class="flex items-center gap-1">
                <input
                  ref={(el) => queueMicrotask(() => el.focus())}
                  class="w-36 px-2 py-1 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary
                         placeholder:text-text-muted focus:outline-none focus:border-accent-blue/50"
                  placeholder="Format name"
                  value={saveName()}
                  onInput={(e) => setSaveName(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') confirmSave();
                    else if (e.key === 'Escape') {
                      setSaving(false);
                      setSaveName('');
                    }
                  }}
                />
                <Button size="sm" disabled={!saveName().trim()} onClick={confirmSave}>
                  Save
                </Button>
                <button
                  class="p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10"
                  title="Cancel"
                  onClick={() => {
                    setSaving(false);
                    setSaveName('');
                  }}
                >
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </Show>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <For each={allExportFormats()}>
              {(f) => (
                <div
                  class={`inline-flex items-center rounded-lg border text-xs font-medium transition-colors ${
                    selectedId() === f.id
                      ? 'border-accent-blue/60 bg-accent-blue/15 text-text-primary'
                      : 'border-white/10 text-text-secondary hover:text-text-primary hover:bg-white/5'
                  }`}
                >
                  <button class="pl-2.5 pr-2 py-1" onClick={() => setExportFormat({ ...f.format })}>
                    {f.name}
                  </button>
                  <Show when={!f.builtIn}>
                    <button
                      class="pr-2 pl-0.5 py-1 text-text-muted hover:text-accent-red"
                      title={`Delete "${f.name}"`}
                      onClick={() => deleteSavedExportFormat(f.id)}
                    >
                      <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </Show>
                </div>
              )}
            </For>
          </div>
        </div>

        {/* The shared template-editor engine, configured for the export format */}
        <TemplateEditor
          scorer={scorer()}
          formatsFor={formatsFor}
          variables={variables()}
          separators={EXPORT_SEPARATORS}
          fields={[
            {
              id: 'header',
              label: 'Header row',
              labelHint: 'optional, leave blank for none',
              value: fmt().header,
              onInput: (v) => patch('header', v),
              placeholder: 'No header',
            },
            {
              id: 'row',
              label: 'Row template',
              labelHint: 'one line per player',
              value: fmt().row,
              onInput: (v) => patch('row', v),
              placeholder: 'Click a variable below to build your row…',
            },
          ]}
        />

        {/* Preview */}
        <div>
          <div class="flex items-center justify-between mb-2">
            <div class="flex items-center gap-2">
              <div class="text-xs font-medium text-text-secondary">Preview</div>
              <Show when={usingSample()}>
                <span class="text-[10px] text-text-muted">sample data</span>
              </Show>
            </div>
            <Show when={delimiter() !== null}>
              <div class="flex gap-0.5 p-0.5 bg-bg-tertiary/60 rounded-lg">
                <For
                  each={
                    [
                      { id: false, label: 'Text' },
                      { id: true, label: 'Table' },
                    ] as const
                  }
                >
                  {(opt) => (
                    <button
                      class={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors ${
                        tableView() === opt.id ? 'bg-accent-blue text-white' : 'text-text-secondary hover:text-text-primary'
                      }`}
                      onClick={() => setTableView(opt.id)}
                    >
                      {opt.label}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>

          <Show
            when={showTable()}
            fallback={
              <div
                class="px-3 py-2 bg-bg-primary border border-white/10 rounded-lg text-[11px] font-mono
                          text-text-primary overflow-x-auto space-y-0.5"
              >
                <For each={previewLines()}>{(line) => <PreviewLine text={line} />}</For>
              </div>
            }
          >
            <div class="bg-bg-primary border border-white/10 rounded-lg overflow-x-auto">
              <table class="w-full text-[11px] font-mono border-collapse">
                <Show when={headerCells()}>
                  <thead>
                    <tr>
                      <For each={headerCells()!}>
                        {(cell) => <th class="text-left font-semibold text-text-secondary border border-white/10 px-2 py-1 whitespace-nowrap">{cell}</th>}
                      </For>
                    </tr>
                  </thead>
                </Show>
                <tbody>
                  <For each={bodyLines()}>
                    {(line) => (
                      <tr>
                        <For each={line.split(delimiter()!)}>
                          {(cell) => <td class="border border-white/10 px-2 py-1 text-text-primary whitespace-nowrap">{cell}</td>}
                        </For>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>
          </Show>
        </div>

        {/* Footer actions */}
        <div class="flex items-center justify-between pt-1">
          <button class="text-[11px] text-text-muted hover:text-text-secondary" onClick={() => setExportFormat({ ...DEFAULT_EXPORT_FORMAT })}>
            Reset to default
          </button>
          <Button size="sm" onClick={props.onClose}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  );
}
