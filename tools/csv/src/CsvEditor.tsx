/**
 * /csv/editor — the CSV editor, built around big datasets.
 *
 * Map full-bleed, one glass rail on the right (dataset switcher, search,
 * problem filters, virtualized list), the selected point's inline editor in
 * the bottom strip. On phones: a dataset bar on top and a bottom sheet.
 *
 * Data lives in IndexedDB via lib/datasets. Files from the old editor
 * (localStorage `tpg_editor_files`) are copied over once and left in place.
 */
import { createMemo, createSignal, onSettled, Show } from 'solid-js';
import { Map as MapComponent } from '@tpg-kit/map';
import { ShardedPointLayer } from '@tpg-kit/map';
import { DraggableMarker } from '@tpg-kit/map';
import { MapZoomProbe } from '@tpg-kit/map';
import type { ClickedEditorPoint, ContextMenuExtraOption } from '@tpg-kit/map';
import { DataSourcePicker } from '@tpg-kit/widgets';
import { Modal } from '@tpg-kit/ui';
import { useIsMobile } from '@tpg-kit/solid';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import { initWasm } from '@tpg-kit/geo-wasm';
import { preloadBoundaries } from '@tpg-kit/import';
import { indexOfId, isPlaced, pointAt } from '@tpg-kit/import';
import { withTrackerRounds } from '@tpg-kit/import';
import { mapTheme } from '@tpg-kit/shell/settings';
import { createDatasetEditor } from './csv-editor/editor';
import { DatasetHeader, type ImportActions } from './csv-editor/DatasetHeader';
import { PointsBrowser } from './csv-editor/PointsBrowser';
import { PointEditor } from './csv-editor/PointEditor';
import { ColumnsPanel } from './csv-editor/ColumnsPanel';
import { LegacyPanel } from './csv-editor/LegacyPanel';
import { AddPointBar } from './csv-editor/AddPointBar';
import { PlayerLinkPanel } from './csv-editor/PlayerLinkPanel';
import { Icon, Kbd, PANEL, SECTION_LABEL } from './csv-editor/ui';
import { MyCsvBar } from './csv-editor/MyCsvBar';
import { SheetLinkPanel } from './csv-editor/SheetLinkPanel';
import { takeEditorHandoff } from './handoff';
import { useSearchParams } from '@solidjs/router';

const ACCEPT = '.csv,.tsv,.txt,.kml,.geojson,.json,text/csv,text/plain,application/json';

export function CsvEditor() {
  usePageTitle('CSV Editor', installedSite().name);
  const ed = createDatasetEditor();
  const isMobile = useIsMobile();
  // ?dataset=<id> opens that dataset; ?for=mycsv means My CSV sent you here,
  // so the rail offers to publish once the columns look right.
  const [params] = useSearchParams();
  const forMyCsv = () => params.for === 'mycsv';

  const [clickedPoint, setClickedPoint] = createSignal<ClickedEditorPoint | null>(null);
  const [dragging, setDragging] = createSignal(false);
  const [pasteOpen, setPasteOpen] = createSignal(false);
  const [playerOpen, setPlayerOpen] = createSignal(false);
  const [sheetOpen, setSheetOpen] = createSignal(false);
  let fileInput!: HTMLInputElement;

  const actions: ImportActions = {
    chooseFile: () => fileInput.click(),
    pasteText: () => setPasteOpen(true),
    fromPlayer: () => setPlayerOpen(true),
  };

  const hasDatasets = () => ed.index().length > 0 || !!ed.current();

  const selectedCoord = createMemo(() => {
    ed.version();
    const w = ed.current();
    const r = ed.selectedRow();
    if (!w || r === -1 || !isPlaced(w, r)) return null;
    return { lat: w.lat[r], lng: w.lng[r] };
  });

  // ── map context menu ───────────────────────────────────────────────

  const menuExtras = (): ContextMenuExtraOption[] => {
    if (clickedPoint()) return [];
    const w = ed.current();
    if (!w) {
      return [{ label: 'Start a dataset here', icon: '📍', action: (c) => void ed.createEmpty().then(() => ed.addPointAt(c)), divider: true }];
    }
    const items: ContextMenuExtraOption[] = [{ label: `Add a point to ${w.ds.name}`, icon: '📍', action: (c) => ed.addPointAt(c), divider: true }];
    const id = ed.selectedId();
    if (id !== null) items.push({ label: 'Move selected point here', icon: '📌', action: (c) => ed.moveTo(id, c) });
    return items;
  };

  function onPointContextMenu(id: number) {
    const w = ed.current();
    if (!w) return;
    const r = indexOfId(w, id);
    if (r === -1) return;
    // the menu lists the tracker's rounds just like the point panel does
    const [point] = withTrackerRounds([pointAt(w, r)], ed.trackerRounds());
    setClickedPoint({ coord: { lat: point.lat, lng: point.lng }, point, index: r });
  }

  // ── files, paste, keys ─────────────────────────────────────────────

  function importFiles(files: FileList | File[]) {
    for (const f of Array.from(files)) void ed.importSource(f, f.name);
  }

  const isEditable = (t: EventTarget | null) =>
    t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);

  onSettled(() => {
    void initWasm();
    preloadBoundaries();
    void ed.init({ datasetId: typeof params.dataset === 'string' ? params.dataset : undefined }).then(() => {
      // Whatever My CSV handed over: a file to check, a sheet to link, or the
      // published points to start a dataset from.
      const h = takeEditorHandoff();
      if (h?.kind === 'file') void ed.importSource(h.file, h.file.name, { checkColumns: true });
      else if (h?.kind === 'sheet') ed.setSheetLinkOpen(true);
      else if (h?.kind === 'points') void ed.importPoints(h.points, h.name);
    });

    const onPaste = (e: ClipboardEvent) => {
      if (isEditable(e.target) || pasteOpen() || playerOpen()) return;
      const files = e.clipboardData?.files;
      if (files && files.length) {
        e.preventDefault();
        return importFiles(files);
      }
      const text = e.clipboardData?.getData('text') ?? '';
      if (!text.trim()) return;
      e.preventDefault();
      ed.pasteText(text);
    };

    let dragDepth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth++;
      setDragging(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      setDragging(false);
      if (e.dataTransfer?.files.length) importFiles(e.dataTransfer.files);
    };

    const onKey = (e: KeyboardEvent) => {
      if (pasteOpen() || playerOpen() || ed.legacyOpen() || ed.linkOpen() || ed.sheetLinkOpen()) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (isEditable(e.target)) return; // let inputs undo their own typing
        e.preventDefault();
        void ed.undo();
        return;
      }
      // Alt+↑/↓ moves the selected point up or down the file — the keyboard twin of dragging.
      if (e.altKey && !mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !isEditable(e.target)) {
        const sel = ed.selectedId();
        const w = ed.current();
        if (sel === null || !w || !ed.canReorder()) return;
        e.preventDefault();
        ed.reorderPoint(sel, indexOfId(w, sel) + (e.key === 'ArrowDown' ? 1 : -1));
        return;
      }
      if (isEditable(e.target) || mod || e.altKey) return;
      const id = ed.selectedId();
      switch (e.key) {
        case 'Escape':
          if (ed.columnsOpen()) ed.setColumnsOpen(false);
          else ed.select(null);
          break;
        case 'Delete':
        case 'Backspace':
          if (id !== null) {
            e.preventDefault();
            const w = ed.current()!;
            const r = indexOfId(w, id);
            // keep the list flow for cleanup runs, but don't throw the map around
            // (the step answers what it selected: the same point means there was no next one)
            if (ed.stepSelection(1, { fly: false }) === id) ed.select(null);
            ed.deletePoints([id], `Deleted ${pointAt(w, r).description ?? 'a point'}`);
          }
          break;
        case 'ArrowDown':
        case 'ArrowUp':
          if (!ed.current()) return;
          e.preventDefault();
          ed.stepSelection(e.key === 'ArrowDown' ? 1 : -1);
          break;
        case 'p':
        case 'P':
          if (ed.current()) {
            e.preventDefault();
            ed.setColumnsOpen(false);
            ed.addField.ask();
          }
          break;
        case 'Enter':
        case 'e':
        case 'E':
          if (id !== null) {
            e.preventDefault();
            ed.select(id, { focusName: true });
          }
          break;
      }
    };

    const onHide = () => ed.flushSaves();
    const onVisibility = () => document.visibilityState === 'hidden' && ed.flushSaves();

    document.addEventListener('paste', onPaste);
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    document.addEventListener('keydown', onKey);
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      ed.flushSaves();
      document.removeEventListener('paste', onPaste);
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  });

  // ── pieces ─────────────────────────────────────────────────────────

  const welcome = () => (
    <div class="px-4 pb-4 pt-1 space-y-3 text-sm">
      <p class="text-text-primary font-medium">Bring your points in</p>
      <p class="text-text-secondary">
        <Show when={!isMobile()} fallback={<>Import a CSV, KML or GeoJSON file, or paste a table copied from a spreadsheet. </>}>
          Drop a CSV, KML or GeoJSON anywhere on this page, or paste a table or a coordinate with <Kbd>Ctrl V</Kbd>.{' '}
        </Show>
        I'll work out which columns hold the position and the name, and you can change my guess whenever you like.
      </p>
      <div class="grid gap-2">
        <button
          type="button"
          class="flex items-center justify-center gap-2 py-2 rounded-lg bg-accent-green text-[#052e14] font-semibold hover:bg-accent-green/90"
          onClick={actions.chooseFile}
        >
          <Icon name="upload" class="w-4 h-4" /> Choose a file
        </button>
        <div class="grid grid-cols-2 gap-2">
          <button type="button" class="py-2 rounded-lg bg-white/5 border border-white/10 text-text-primary hover:bg-white/10" onClick={actions.fromPlayer}>
            From a player…
          </button>
          <button
            type="button"
            class="py-2 rounded-lg bg-white/5 border border-white/10 text-text-primary hover:bg-white/10"
            onClick={() => void ed.createEmpty()}
          >
            Start empty
          </button>
        </div>
      </div>
      <p class="text-xs text-text-muted">
        Everything stays in this browser. Or {isMobile() ? 'long-press' : 'right-click'} the map to start a dataset right there.
      </p>
    </div>
  );

  const railBody = (rowHeight: number) => (
    <Show when={ed.current()} fallback={<Show when={!ed.opening()}>{welcome()}</Show>}>
      <Show when={!ed.columnsOpen()} fallback={<ColumnsPanel ed={ed} />}>
        <PointsBrowser ed={ed} rowHeight={rowHeight} />
      </Show>
    </Show>
  );

  const toast = () => (
    <Show when={ed.toast()}>
      {(t) => (
        <div class="pointer-events-auto flex items-center gap-3 bg-text-primary text-bg-primary rounded-full shadow-2xl pl-4 pr-1.5 py-1.5 text-xs font-medium max-w-[calc(100vw-2rem)]">
          <span class="truncate">{t().text}</span>
          <Show when={t().undo} fallback={<span class="pr-2" />}>
            <button
              type="button"
              class="shrink-0 bg-bg-primary text-text-primary rounded-full px-3 py-1 font-semibold hover:bg-bg-tertiary"
              onClick={() => void ed.undo()}
            >
              Undo
            </button>
          </Show>
        </div>
      )}
    </Show>
  );

  const busy = () => (
    <Show when={ed.busy() || (ed.opening() && 'Opening dataset…')}>
      {(label) => (
        <div class={`${PANEL} flex items-center gap-2 px-3 py-2 text-xs text-text-secondary`}>
          <span class="w-3 h-3 rounded-full border-2 border-accent-green border-t-transparent animate-spin" />
          {label()}
        </div>
      )}
    </Show>
  );

  return (
    <div class="h-full relative labs-full-view overflow-hidden">
      <style>{`.labs-full-view .maplibregl-ctrl-bottom-right { margin-bottom: 16px; margin-right: 8px; }`}</style>
      <input
        ref={fileInput}
        type="file"
        accept={ACCEPT}
        multiple
        class="hidden"
        onChange={(e) => {
          if (e.currentTarget.files?.length) importFiles(e.currentTarget.files);
          e.currentTarget.value = '';
        }}
      />

      <MapComponent
        flyTo={ed.fly()}
        flyToBounds={ed.fitBounds()}
        showNavigationControl={false}
        clickedEditorPoint={clickedPoint()}
        listAName={ed.ds()?.name}
        onEditPoint={(r) => {
          const w = ed.current();
          if (w) ed.select(w.ids[r], { focusName: true });
        }}
        onDeletePoint={(r) => {
          const w = ed.current();
          if (w) ed.deletePoints([w.ids[r]], `Deleted ${pointAt(w, r).description ?? 'a point'}`);
        }}
        contextMenuExtraOptions={menuExtras()}
        onContextMenuClose={() => setClickedPoint(null)}
      >
        <ShardedPointLayer
          id="datasets-poc"
          ref={(api) => ed.bindLayer(api)}
          color={mapTheme().colorA}
          onClick={(id) => {
            ed.select(id);
            if (isMobile() && id !== null) setSheetOpen(true);
          }}
          onContextMenu={(id) => onPointContextMenu(id)}
        />
        <MapZoomProbe onZoom={ed.setMapZoom} />
        <Show when={selectedCoord()}>
          {(c) => (
            <DraggableMarker
              coord={c()}
              color={mapTheme().colorA}
              onDragEnd={(to) => {
                const id = ed.selectedId();
                if (id !== null) ed.moveTo(id, to);
              }}
            />
          )}
        </Show>
      </MapComponent>

      {/* ══ DESKTOP ══ */}
      <Show when={!isMobile()}>
        <div class={`${PANEL} absolute right-2 top-2 bottom-14 z-20 w-[22rem] max-w-[calc(100vw-1rem)] flex flex-col overflow-visible`}>
          <DatasetHeader ed={ed} actions={actions} />
          <div class="flex flex-col min-h-0 flex-1 overflow-hidden rounded-b-xl">{railBody(46)}</div>
          <Show when={ed.current() && !ed.columnsOpen()}>
            <div class="px-3 pt-2 pb-1.5 border-t border-white/10 shrink-0 space-y-1">
              <AddPointBar ed={ed} showShortcut />
              <div class="text-[11px] text-text-muted whitespace-nowrap overflow-hidden px-1">
                or right-click the map · <Kbd>Del</Kbd> delete · <Kbd>Ctrl Z</Kbd> undo
              </div>
            </div>
          </Show>
          <MyCsvBar ed={ed} forMyCsv={forMyCsv()} />
        </div>

        <div class="absolute top-3 left-3 right-[23.5rem] z-30 flex flex-col items-center gap-2 pointer-events-none">
          {busy()}
          {toast()}
        </div>

        <Show when={ed.selectedRow() !== -1}>
          <div class="absolute bottom-6 left-3 right-[23.5rem] z-20 flex justify-center pointer-events-none">
            <div class={`${PANEL} pointer-events-auto w-full max-w-3xl`}>
              <PointEditor ed={ed} layout="strip" />
            </div>
          </div>
        </Show>
      </Show>

      {/* ══ MOBILE ══ */}
      <Show when={isMobile()}>
        <div class={`${PANEL} absolute left-2 right-2 top-14 z-20`}>
          <DatasetHeader ed={ed} actions={actions} compact />
        </div>
        <div class="absolute left-2 right-2 top-28 z-30 flex flex-col items-center gap-2 pointer-events-none">
          {busy()}
          {toast()}
        </div>
        <div class="absolute inset-x-0 bottom-0 z-20">
          <div class="bg-bg-secondary/95 backdrop-blur-md border-t border-white/10 rounded-t-2xl shadow-2xl flex flex-col">
            <button type="button" class="w-full px-4 pt-2 pb-2" onClick={() => setSheetOpen((o) => !o)} aria-label={sheetOpen() ? 'Collapse' : 'Expand'}>
              <div class="mx-auto w-9 h-1 rounded-full bg-white/20 mb-2" />
              <div class="flex items-center gap-2">
                <span class={SECTION_LABEL}>
                  <Show when={ed.current()} fallback="Datasets">
                    {ed.counts().rows.toLocaleString('en-US')} points
                  </Show>
                </span>
                <span class="ml-auto text-[11px] text-text-muted">{sheetOpen() ? 'Hide' : 'Show list'}</span>
              </div>
            </button>
            <Show when={sheetOpen() || !hasDatasets()}>
              <div class="h-[42vh] flex flex-col min-h-0">
                <Show
                  when={ed.selectedRow() !== -1 && !ed.columnsOpen()}
                  fallback={
                    <>
                      {railBody(56)}
                      <Show when={ed.current() && !ed.columnsOpen()}>
                        <div class="px-3 py-2 border-t border-white/10 shrink-0">
                          <AddPointBar ed={ed} />
                        </div>
                      </Show>
                      <MyCsvBar ed={ed} forMyCsv={forMyCsv()} />
                    </>
                  }
                >
                  <div class="overflow-y-auto">
                    <PointEditor ed={ed} layout="sheet" onBack={() => ed.select(null)} />
                  </div>
                </Show>
              </div>
            </Show>
          </div>
        </div>
      </Show>

      {/* Drop anywhere */}
      <Show when={dragging()}>
        <div class="absolute inset-2 z-50 rounded-2xl border-2 border-dashed border-accent-green/70 bg-bg-primary/70 backdrop-blur-sm flex items-center justify-center pointer-events-none">
          <div class="text-center">
            <Icon name="upload" class="w-8 h-8 mx-auto text-accent-green" />
            <div class="mt-2 text-lg font-semibold text-text-primary">Drop to import</div>
            <div class="text-sm text-text-secondary">CSV, TSV, KML or GeoJSON · each file becomes a dataset</div>
          </div>
        </div>
      </Show>

      <Modal isOpen={pasteOpen()} onClose={() => setPasteOpen(false)} title="Paste text" size="sm">
        <PasteForm
          onSubmit={(text) => {
            setPasteOpen(false);
            ed.pasteText(text);
          }}
          hasDataset={!!ed.current()}
        />
      </Modal>

      <Modal
        isOpen={ed.linkOpen() !== null}
        onClose={() => ed.setLinkOpen(null)}
        title={ed.linkOpen() === 'new' ? 'Start from a tracker player' : 'Keep in sync with a tracker player'}
        size="sm"
      >
        <PlayerLinkPanel ed={ed} mode={ed.linkOpen() ?? 'link'} />
      </Modal>

      <Modal isOpen={ed.sheetLinkOpen()} onClose={() => ed.setSheetLinkOpen(false)} title="Google Sheet, kept in sync" size="sm">
        <SheetLinkPanel ed={ed} checkColumns={forMyCsv()} onDone={() => ed.setSheetLinkOpen(false)} />
      </Modal>

      <Modal isOpen={ed.legacyOpen()} onClose={() => ed.setLegacyOpen(false)} title="From the old editor" size="sm">
        <LegacyPanel ed={ed} onOpen={() => ed.setLegacyOpen(false)} />
      </Modal>

      <Modal isOpen={playerOpen()} onClose={() => setPlayerOpen(false)} title="From a player or community CSV" size="sm">
        <div class="px-4 md:px-6 pb-5 space-y-3">
          <p class="text-sm text-text-secondary">Pick someone's points and I'll copy them into a new dataset you can edit.</p>
          <DataSourcePicker
            onDataLoaded={(points, _source, name) => {
              if (points.length === 0) return;
              setPlayerOpen(false);
              void ed.importPoints(points, name);
            }}
          />
        </div>
      </Modal>
    </div>
  );
}

function PasteForm(props: { onSubmit: (text: string) => void; hasDataset: boolean }) {
  const [text, setText] = createSignal('');
  let box!: HTMLTextAreaElement;
  return (
    <div class="px-4 md:px-6 pb-5 space-y-3">
      <p class="text-sm text-text-secondary">
        A table copied from a spreadsheet, CSV text, or a list of coordinates becomes a new dataset.
        <Show when={props.hasDataset}> A single coordinate or Maps link adds a point to the open one.</Show>
      </p>
      <textarea
        ref={(el) => {
          box = el;
          queueMicrotask(() => el.focus());
        }}
        class="w-full h-40 bg-bg-tertiary border border-white/10 rounded-lg p-3 font-mono text-xs text-text-primary focus:outline-none focus:border-accent-green/60"
        placeholder={'name,lat,lng\nEiffel Tower,48.8584,2.2945'}
        value={text()}
        onInput={(e) => setText(e.currentTarget.value)}
      />
      <button
        type="button"
        class="w-full py-2 rounded-lg bg-accent-green text-[#052e14] text-sm font-semibold disabled:opacity-40"
        disabled={!text().trim()}
        onClick={() => props.onSubmit(box.value)}
      >
        Import
      </button>
    </div>
  );
}

export default CsvEditor;
