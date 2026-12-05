import type { JSX } from '@solidjs/web';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { countCells, hashSpeed, type CellCount, type HashSpeed, type SearchRun } from './hash-client';
import { CELL_AREA_M2 } from '@tpg-kit/hash';
import type { Work } from '@tpg-kit/hash';
import { formatDistance } from '@tpg-kit/shell/settings';

/** The page's own hashing (scoring the photos, on the main thread): one batch of rankings. */
export interface ScoringRun {
  photos: number;
  ms: number;
  work: Work;
  /** performance.now() when the batch's last ranking finished. */
  end: number;
}

const PANEL = 'bg-bg-secondary/90 backdrop-blur-md border border-white/10 rounded-xl shadow-2xl';
const SECTION_LABEL = 'text-[10px] font-semibold uppercase tracking-wider text-text-muted';

const PREFIX = ['', 'k', 'M', 'G', 'T', 'P', 'E'];
/** Three figures and an SI prefix: 12.5 M. */
function si(n: number): string {
  if (!(n >= 1)) return n > 0 ? n.toPrecision(2) : '0';
  let v = n;
  let i = 0;
  while (v >= 999.5 && i < PREFIX.length - 1) {
    v /= 1000;
    i++;
  }
  if (i === 0) return String(Math.round(n));
  return `${v >= 99.95 ? v.toFixed(0) : v >= 9.995 ? v.toFixed(1) : v.toFixed(2)} ${PREFIX[i]}`;
}
const time = (ms: number) => (ms < 1 ? '<1 ms' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s`);
const perSec = (n: number, ms: number) => (ms > 0 ? n / (ms / 1000) : 0);
const exact = (n: number) => Math.round(n).toLocaleString();
const figures = (n: number) => n.toLocaleString(undefined, { maximumSignificantDigits: 3 });
const area = (m2: number) => (m2 < 1e4 ? `${figures(m2)} m²` : m2 < 1e6 ? `${figures(m2 / 1e4)} ha` : `${figures(m2 / 1e6)} km²`);

/** The radii every cell is counted within, km (plus the max-points radius). */
const COUNT_KM = [0.1, 0.2, 5];

function Row(props: { label: string; title?: string; children: JSX.Element }) {
  return (
    <div class="flex items-baseline gap-2" title={props.title}>
      <span class="w-20 shrink-0 text-text-muted">{props.label}</span>
      <span class="min-w-0 tabular-nums text-text-primary">{props.children}</span>
    </div>
  );
}

/** A search's line: what it searched, the tree it walked, how long it took. */
function SearchRow(props: { label: string; run: SearchRun }) {
  return (
    <Row
      label={props.label}
      title={`${exact(props.run.work.searches)} searches over ${exact(props.run.work.searched)} cells, ${exact(props.run.work.nodes)} nodes, ${time(props.run.ms)} in a worker (${time(props.run.wallMs)} with the wait for one)`}
    >
      {si(props.run.work.searched)} cells · {si(props.run.work.nodes)} nodes · {time(props.run.ms)}
    </Row>
  );
}

/**
 * How fast the hashing on screen is going: the latest run of field tiles
 * (forward, cell by cell, zoomed in; reverse, by branch and bound, further
 * out), the latest searches, and the page's own scoring of the photos.
 * Collapsed, one line. Reads the hash client's counters four times a second.
 * On request, once: every cell on Earth whose hash lands within 100 m, 200 m
 * and 5 km of the target.
 */
export function HashSpeedPanel(props: {
  open: boolean;
  onToggle: () => void;
  scoring: () => ScoringRun | null;
  targets: () => { lat: number; lng: number }[];
  /** The max-points radius, km: counted too. */
  maxKm: () => number;
}) {
  const [snap, setSnap] = createSignal<HashSpeed>(hashSpeed());
  const [now, setNow] = createSignal(performance.now());
  onMount(() => {
    const tick = setInterval(() => {
      setSnap(hashSpeed());
      setNow(performance.now());
    }, 250);
    onCleanup(() => clearInterval(tick));
  });

  const run = () => snap().run;
  const wall = () => {
    const r = run();
    return r ? (r.end ?? now()) - r.start : 0;
  };
  const busy = () => snap().busy > 0 || snap().queued > 0;
  /** Input cells the run answered for, hashed or searched: one figure across zoom levels. */
  const cells = (w: Work) => w.hashed + w.searched;

  // every cell in reach: counted on request, kept while the targets stay
  const targetsKey = () =>
    props
      .targets()
      .map((t) => `${t.lat},${t.lng}`)
      .join('|');
  const [counts, setCounts] = createSignal<{ key: string; kms: number[]; rows: (CellCount | null)[]; failed: boolean } | null>(null);
  const shownCounts = () => {
    const c = counts();
    return c && c.key === targetsKey() ? c : null;
  };
  const counting = () => {
    const c = shownCounts();
    return !!c && !c.failed && c.rows.some((r) => r === null);
  };
  function countAll() {
    const key = targetsKey();
    const targets = props.targets();
    const kms = [...new Set([...COUNT_KM, props.maxKm()])].sort((a, b) => a - b);
    setCounts({ key, kms, rows: kms.map(() => null), failed: false });
    kms.forEach((km, i) => {
      countCells(targets, km)
        .then((c) => setCounts((prev) => (prev?.key === key ? { ...prev, rows: prev.rows.map((r, j) => (j === i ? c : r)) } : prev)))
        .catch((e) => {
          console.warn('[hash] cell count failed:', e);
          setCounts((prev) => (prev?.key === key ? { ...prev, failed: true } : prev));
        });
    });
  }

  const summary = () => {
    const r = run();
    if (!r || r.tiles === 0) return busy() ? 'working…' : 'no tiles yet';
    return `${r.tiles} tiles in ${time(wall())} · ${si(perSec(cells(r.work), wall()))} cells/s`;
  };

  return (
    <div class={`${PANEL} pointer-events-auto overflow-hidden max-w-full ${props.open ? 'w-80' : 'w-fit'}`}>
      <button
        type="button"
        class="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-white/5 transition-colors"
        onClick={() => props.onToggle()}
        title={props.open ? 'Collapse' : 'How fast the hashing is going'}
      >
        <svg
          class={`w-3.5 h-3.5 shrink-0 ${busy() ? 'text-accent-orange animate-pulse' : 'text-text-muted'}`}
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          viewBox="0 0 24 24"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
        </svg>
        <span class={`${SECTION_LABEL} whitespace-nowrap`}>Hash speed</span>
        <Show when={!props.open}>
          <span class="text-[11px] text-text-secondary tabular-nums truncate">{summary()}</span>
        </Show>
        <svg
          class={`w-3.5 h-3.5 text-text-muted ml-auto shrink-0 transition-transform ${props.open ? 'rotate-90' : ''}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
        </svg>
      </button>

      <Show when={props.open}>
        <div class="px-3 pb-3 space-y-2.5 text-[11px] max-h-[60vh] overflow-y-auto">
          <div class="flex items-center gap-1.5 text-text-muted">
            <span class={`w-1.5 h-1.5 rounded-full ${busy() ? 'bg-accent-orange' : 'bg-white/20'}`} />
            {snap().busy} of {snap().workers} worker{snap().workers === 1 ? '' : 's'} busy
            <Show when={snap().queued > 0}> · {snap().queued} queued</Show>
          </div>

          <Show when={run()}>
            {(r) => (
              <div class="space-y-0.5">
                <div class={SECTION_LABEL}>Latest tiles {r().end === null ? '· drawing' : ''}</div>
                <Row
                  label="Tiles"
                  title="Tiles computed back to back. Dropped: asked for, then no longer needed by the time a worker was free (the map moved on)."
                >
                  {r().tiles} in {time(wall())}
                  <Show when={r().dropped > 0}>
                    <span class="text-text-muted"> · {r().dropped} dropped</span>
                  </Show>
                </Row>
                <Show when={r().tiles > 0}>
                  <Row label="Per tile" title="A worker's time on one tile: finding the best hash for every block, then colouring the two images.">
                    {time(r().hashMs / r().tiles)} hashing · {time(r().drawMs / r().tiles)} colouring
                  </Row>
                  <Row label="In parallel" title="Worker time over the time on screen: how many workers were busy at once, on average.">
                    {((r().hashMs + r().drawMs) / Math.max(1, wall())).toFixed(1)}× on {snap().workers} worker{snap().workers === 1 ? '' : 's'}
                  </Row>
                </Show>
                <Show when={r().work.hashed > 0}>
                  <Row
                    label="Hashed"
                    title={`${exact(r().work.hashed)} cells put through the hash one by one (zoomed in, with the fudge). Each worker: ${si(perSec(r().work.hashed, r().hashMs))} a second.`}
                  >
                    {si(r().work.hashed)} cells · {si(perSec(r().work.hashed, wall()))}/s
                  </Row>
                </Show>
                <Show when={r().work.searches > 0}>
                  <Row
                    label="Searched"
                    title={`${exact(r().work.searched)} cells, each search proving the best hash in its box without hashing them one by one: what hashing them would have taken. Each worker: ${si(perSec(r().work.searched, r().hashMs))} a second.`}
                  >
                    {si(r().work.searched)} cells · {si(perSec(r().work.searched, wall()))}/s
                  </Row>
                  <Row label="Search tree" title={`${exact(r().work.searches)} branch-and-bound searches, ${exact(r().work.nodes)} nodes visited.`}>
                    {si(r().work.searches)} searches · {si(perSec(r().work.nodes, wall()))} nodes/s
                  </Row>
                </Show>
              </div>
            )}
          </Show>

          <Show when={snap().best || snap().near}>
            <div class="space-y-0.5">
              <div class={SECTION_LABEL}>Searches</div>
              <Show when={snap().best}>{(b) => <SearchRow label="Best spot" run={b()} />}</Show>
              <Show when={snap().near}>{(n) => <SearchRow label="Near photos" run={n()} />}</Show>
            </div>
          </Show>

          <Show when={props.scoring()}>
            {(s) => (
              <div class="space-y-0.5">
                <div class={SECTION_LABEL}>Scoring</div>
                <Row
                  label="Photos"
                  title="Scoring runs on the page itself: each photo's submissions (6, 7, 8 places) and every cell within the fudge, hashed once and kept. The time includes finding those cells and measuring each to the target."
                >
                  {exact(s().photos)} in {time(s().ms)}
                </Row>
                <Row label="Hashed" title={`${exact(s().work.hashed)} hashes`}>
                  <Show when={s().work.hashed > 0} fallback={<span class="text-text-muted">all hashed already</span>}>
                    {si(s().work.hashed)} · {si(perSec(s().work.hashed, s().ms))}/s
                  </Show>
                </Row>
              </div>
            )}
          </Show>

          <div class="space-y-1">
            <div class="flex items-center gap-2">
              <span class={SECTION_LABEL}>Every cell in reach</span>
              <button
                type="button"
                class="ml-auto text-[10px] px-1.5 py-0.5 rounded bg-accent-orange/20 text-accent-orange hover:bg-accent-orange/30 transition-colors disabled:opacity-50"
                disabled={counting() || props.targets().length === 0}
                onClick={countAll}
              >
                {counting() ? 'Counting…' : shownCounts() ? 'Count again' : 'Count'}
              </button>
            </div>
            <Show
              when={shownCounts()}
              fallback={
                <div class="text-text-muted leading-snug">Every cell on Earth whose hash lands within 100 m, 200 m or 5 km of the target, counted exactly.</div>
              }
            >
              {(c) => (
                <>
                  <div class="grid grid-cols-[auto_1fr_auto] gap-x-3 gap-y-0.5 tabular-nums">
                    <span class="text-text-muted">Within</span>
                    <span class="text-text-muted text-right">Cells</span>
                    <span class="text-text-muted text-right">Hashes</span>
                    <For each={c().kms}>
                      {(km, i) => {
                        const row = () => c().rows[i()];
                        return (
                          <>
                            <span class="text-text-muted whitespace-nowrap">
                              {formatDistance(km)}
                              <Show when={km === props.maxKm()}>
                                <span class="text-accent-green"> max</span>
                              </Show>
                            </span>
                            <span
                              class="text-right text-text-primary"
                              title={row() ? `${area(row()!.cells * CELL_AREA_M2)} of cells · counted in ${time(row()!.ms)}` : undefined}
                            >
                              {row() ? exact(row()!.cells) : c().failed ? '—' : '…'}
                            </span>
                            <span class="text-right text-text-secondary">{row() ? exact(row()!.outputs) : ''}</span>
                          </>
                        );
                      }}
                    </For>
                  </div>
                  <Show when={c().failed}>
                    <div class="text-accent-orange">The count failed — see the console.</div>
                  </Show>
                  <p class="text-[10px] leading-snug text-text-muted">
                    Exact, not sampled: every hash comes from exactly 8 input words, each a cell east and west, so a hash in the circle is 16 cells. Together
                    they cover the circle's own area (a cell is {figures(CELL_AREA_M2)} m²): the hash moves every spot but keeps area.
                  </p>
                </>
              )}
            </Show>
          </div>

          <div class="space-y-0.5">
            <div class={SECTION_LABEL}>Since opening</div>
            <Row label="Tiles">{exact(snap().total.tiles)}</Row>
            <Show when={snap().total.work.hashed > 0}>
              <Row label="Hashed" title={`${exact(snap().total.work.hashed)} cells`}>
                {si(snap().total.work.hashed)} cells
              </Row>
            </Show>
            <Show when={snap().total.work.searched > 0}>
              <Row label="Searched" title={`${exact(snap().total.work.searched)} cells, ${exact(snap().total.work.searches)} searches`}>
                {si(snap().total.work.searched)} cells
              </Row>
            </Show>
          </div>

          <p class="text-[10px] leading-snug text-text-muted">
            Hashed: cells put through the hash one by one. Searched: cells a search settled at once — the hash is linear, so a whole box of cells can be ruled
            in or out without hashing each.
          </p>
        </div>
      </Show>
    </div>
  );
}
