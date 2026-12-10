// Tracker Explorer (/tracker/explore): every tracked submission as a data
// explorer. One search narrows the map and the panel; chips say where you are
// and the back arrow goes up a level. The panel shows a round, a player, two
// players or a spot when the query comes down to one, and lists by player,
// game or place otherwise. Proximity's layout: the map full-bleed, the panel
// in a right rail; a top bar and a bottom sheet on phones.

import type { JSX } from '@solidjs/web';
import { createEffect, createMemo, createSignal, For, onSettled, Show, until } from 'solid-js';
import { Map as MapComponent, MapDisplayOptions, LayerIcons } from '@tpg-kit/map';
import { BatchedArcLayer, PinLayer } from '@tpg-kit/map';
import type { ClickedPoint, ContextMenuExtraOption, TargetLabel } from '@tpg-kit/map';
import { useMapContext } from '@tpg-kit/map';
import { installedSite } from '@tpg-kit/shell';
import { usePageTitle } from '@tpg-kit/solid';
import { usePageShare } from '@tpg-kit/solid';
import { useIsMobile } from '@tpg-kit/solid';
import { copyToClipboard } from '@tpg-kit/browser';
import { formatDistance } from '@tpg-kit/shell/settings';
import { frameOf, fieldFrame, type MapFrame } from '@tpg-kit/geo';
import { initTracker, trackerReady } from '@tpg-kit/shell/tracker';
import { mapTheme } from '@tpg-kit/shell/settings';
import { COLOUR_MODES, PLAIN, haversineKm, roundStandings, shortRound, shortSeason, usesOf, selectionCsv, csvFileName, type ColourMode, type Query, type Table } from '@tpg-kit/explorer';
import { toCsv } from '@tpg-kit/import';
import type { PointOccurrence } from '@tpg-kit/import';
import type { Coordinate } from '@tpg-kit/geo';
import { createExplorer } from './state';
import { SubmissionLayer } from './SubmissionLayer';
import { HighlightLayer, type Mark } from './HighlightLayer';
import { SearchBox, Chips, DEFAULT_RADIUS_KM, queryWords, type MapView } from './Search';
import { Content } from './Content';
import type { Pointing } from './Views';
import { DetailStrip } from './DetailStrip';
import { ICONS, Icon, IconButton, PANEL, km, ordinal, plural } from './ui';

/** Ring at most this many dots for a hovered player or round. */
const MAX_MARKS = 3000;
/** Frame at most this many submissions (evenly spaced) — enough to find the shape. */
const FRAME_SAMPLE = 4000;
/** Above this many submissions the dots draw fainter, so density still reads. */
const DENSE = 20000;

/** Reports where the map is looking, for "this map view" and "around the centre". */
function ViewProbe(props: { onView: (v: MapView) => void }) {
  const { map, isReady } = useMapContext();
  createEffect(
    () => {
      const m = map();
      return m && isReady() ? m : null;
    },
    (m) => {
      if (!m) return;
      const report = () => {
        const b = m.getBounds();
        const c = m.getCenter();
        const wrap = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;
        const wide = b.getEast() - b.getWest() >= 360;
        props.onView({
          centre: { lat: c.lat, lng: wrap(c.lng) },
          zoom: m.getZoom(),
          bounds: wide
            ? { west: -180, south: b.getSouth(), east: 180, north: b.getNorth() }
            : { west: wrap(b.getWest()), south: b.getSouth(), east: wrap(b.getEast()), north: b.getNorth() },
        });
      };
      report();
      m.on('moveend', report);
      return () => m.off('moveend', report);
    },
  );
  return null;
}

/** The middle of a set of points on the sphere (the normalised mean of unit vectors). */
function sphericalMean(pts: Coordinate[]): Coordinate {
  let x = 0, y = 0, z = 0;
  const rad = Math.PI / 180;
  for (const p of pts) {
    const la = p.lat * rad, ln = p.lng * rad;
    x += Math.cos(la) * Math.cos(ln); y += Math.cos(la) * Math.sin(ln); z += Math.sin(la);
  }
  return { lat: Math.atan2(z, Math.hypot(x, y)) / rad, lng: Math.atan2(y, x) / rad };
}

/** The core of a set of points around their middle, so a few far-off ones don't zoom out to the planet. */
function coreFrame(pts: Coordinate[]): MapFrame | null {
  if (!pts.length) return null;
  const mid = sphericalMean(pts);
  return fieldFrame([], pts.map(p => ({ coord: p, distanceKm: haversineKm(mid.lat, mid.lng, p.lat, p.lng) })), { minPad: 1 });
}

type Pointed = { kind: 'person' | 'round' | 'row'; id: number } | { kind: 'rows'; ids: number[] };
/** The camera, and the query and the tracker's rows it was last worked out for. */
interface Framing {
  frame: MapFrame | null;
  query: Query;
  table: Table | null;
}
const sameQuery = (a: Query, b: Query) => a === b || JSON.stringify(a) === JSON.stringify(b);

export function TrackerExplorer() {
  usePageTitle('Tracker · Explore', installedSite().name);
  // Whether the tracker has been asked for its data: only then can the page say there is none.
  const [loaded, setLoaded] = createSignal(false);
  onSettled(() => { void initTracker().finally(() => setLoaded(true)); });

  const ex = createExplorer();
  const isMobile = useIsMobile();

  // A new table renumbers rows; a new query keeps the pick only while it's
  // still in the selection. Each of the three is a signal that works itself out
  // again when the rows or the selection change, and is set by hand in between.
  // The pick is kept with the rows that number it.
  const [pick, setPick] = createSignal<{ row: number; table: Table | null } | null>(held => {
    const t = ex.table(), sel = ex.selection();
    if (!held || held.table !== t) return null;
    return sel && !sel.rows.includes(held.row) ? null : held;
  });
  const picked = createMemo(() => pick()?.row ?? null);
  const setPicked = (row: number | null) => void setPick(row === null ? null : { row, table: ex.table() });
  const [pointed, setPointed] = createSignal<Pointed | null>(() => { ex.table(); ex.selection(); return null; });
  const [hover, setHover] = createSignal<{ row: number; at: { x: number; y: number } } | null>(() => { ex.table(); return null; });
  const [mapView, setMapView] = createSignal<MapView | null>(null);
  const [folded, setFolded] = createSignal(false);
  const [sheetOpen, setSheetOpen] = createSignal(false);
  const [showSubmissions, setShowSubmissions] = createSignal(true);
  const [toast, setToast] = createSignal<string | null>(null);
  // The submission right-clicked, for the map's own point menu.
  const [clicked, setClicked] = createSignal<{ row: number; point: ClickedPoint } | null>(null);

  const flash = (msg: string) => { setToast(msg); setTimeout(() => setToast(null), 1600); };
  const copyLink = () => void copyToClipboard(window.location.href).then(ok => flash(ok ? 'Link copied' : "Couldn't copy the link"));
  usePageShare(copyLink);

  // ── What you're looking at, as a CSV: every submission the query matches ──
  const canDownload = () => {
    const sel = ex.selection();
    return !!sel && !sel.waiting && sel.rows.length > 0;
  };
  const downloadTitle = () => {
    const sel = ex.selection();
    return canDownload() ? `Download these ${plural(sel!.rows.length, 'submission', 'submissions')} as a CSV` : 'Nothing to download yet';
  };
  const downloadCsv = async () => {
    if (!canDownload()) return;
    if (ex.placesState() === 'loading') {
      flash('Working out countries first…');
      // Once the countries are worked out (or can't be), for the Country column.
      await until(() => ex.placesState() !== 'loading');
    }
    const t = ex.table(), sel = ex.selection();
    if (!t || !sel || !canDownload()) return;
    const { headers, cols } = selectionCsv(t, sel, ex.places());
    const url = URL.createObjectURL(new Blob([toCsv(headers, cols)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = csvFileName(queryWords(ex, sel.query));
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    flash(`Downloaded ${plural(sel.rows.length, 'submission', 'submissions')}`);
  };
  const downloadButton = () => <IconButton d={ICONS.download} title={downloadTitle()} disabled={!canDownload()} onClick={() => void downloadCsv()} />;

  /** The camera on one submission, no further out than the map already is. */
  const frameOn = (row: number): MapFrame => {
    const t = ex.table()!;
    return { bounds: null, flyTo: { center: { lat: t.lat[row], lng: t.lng[row] }, zoom: Math.max(mapView()?.zoom ?? 0, 7) } };
  };

  // ── Camera: frame the selection on arrival and whenever the query changes ──
  // (As the page opens too: the table is often in before the page mounts, and a link
  // must open on its view.) The frame is kept with the query and the rows it was
  // worked out for, so it moves when one of those does and not when the countries
  // come in or the map is dragged; a click sets it in between (a submission picked
  // from a list, a player looked at).
  const [framing, setFraming] = createSignal<Framing>(held => {
    const q = ex.query(), t = ex.table();
    if (held && held.table === t && sameQuery(held.query, q)) return held;
    const kept: Framing = { frame: held?.frame ?? null, query: q, table: t };
    const sel = ex.selection(), v = ex.view();
    if (!t || !sel || sel.waiting) return kept;
    const to = (frame: MapFrame | null): Framing => ({ ...kept, frame });
    const area = sel.query.area;
    if (area?.kind === 'view') return kept; // that's where you already are
    if (v.kind === 'round' && t.rounds[v.round].target) {
      const st = roundStandings(t, v.round);
      return to(fieldFrame([t.rounds[v.round].target!], st.map(s => ({ coord: { lat: t.lat[s.row], lng: t.lng[s.row] }, distanceKm: s.dist }))));
    }
    if (area?.kind === 'circle') {
      const dLat = area.km / 111;
      const dLng = dLat / Math.max(0.2, Math.cos((area.lat * Math.PI) / 180));
      return to(frameOf([{ lat: area.lat - dLat, lng: area.lng - dLng }, { lat: area.lat + dLat, lng: area.lng + dLng }], { minPad: 0.05 }));
    }
    // Games named: their targets are what it's about (a few players submitting
    // from far away mustn't pull a Japan season out to the planet).
    if (sel.query.games.length) {
      const targets = [...sel.hitRounds].map(r => t.rounds[r].target).filter((x): x is Coordinate => !!x);
      if (targets.length) return to(coreFrame(targets));
    }
    const rows = sel.rows;
    if (!rows.length) return kept;
    const step = Math.max(1, Math.floor(rows.length / FRAME_SAMPLE));
    const pts: Coordinate[] = [];
    for (let k = 0; k < rows.length; k += step) pts.push({ lat: t.lat[rows[k]], lng: t.lng[rows[k]] });
    return to(coreFrame(pts));
  });
  const frame = createMemo(() => framing().frame);

  const point: Pointing = {
    person: p => setPointed(p == null ? null : { kind: 'person', id: p }),
    round: r => setPointed(r == null ? null : { kind: 'round', id: r }),
    row: row => setPointed(row == null ? null : { kind: 'row', id: row }),
    rows: ids => setPointed(ids == null ? null : { kind: 'rows', ids }),
    pick: (row, fly) => {
      setPicked(row);
      if (fly) {
        const on = frameOn(row);
        setFraming(f => ({ ...f, frame: on }));
      }
      if (isMobile()) setSheetOpen(false);
    },
    picked,
    unpick: () => setPicked(null),
  };

  /** This submission's player, everything they've played, with the submission picked. */
  const lookAt = (row: number) => {
    const t = ex.table()!;
    const query: Query = { players: [t.persons[t.person[row]].key], games: [], area: null };
    // A pick that comes with its own query frames itself: the frame is written with the query it's
    // for, so that query, when it lands, finds its frame made and keeps it instead of its usual one.
    setFraming({ frame: frameOn(row), query, table: t });
    ex.replaceQuery(query);
    setPicked(row);
  };

  const openRound = (r: number) => {
    const t = ex.table()!;
    const R = t.rounds[r];
    ex.setQuery({ games: [{ game: t.games[R.game], season: R.season, round: R.round }], area: null });
  };

  // ── Highlights ──
  const marks = createMemo<Mark[]>(() => {
    const p = pointed(), t = ex.table(), sel = ex.selection();
    if (!p || !t || !sel || p.kind === 'row') return [];
    if (p.kind === 'rows') return p.ids.slice(0, MAX_MARKS).map(id => ({ lat: t.lat[id], lng: t.lng[id], colour: ex.rowColour(id) }));
    const out: Mark[] = [];
    for (const id of sel.rows) {
      if (p.kind === 'person' ? t.person[id] !== p.id : t.round[id] !== p.id) continue;
      out.push({ lat: t.lat[id], lng: t.lng[id], colour: ex.rowColour(id) });
      if (out.length >= MAX_MARKS) break;
    }
    return out;
  });
  const focusRows = createMemo(() => {
    const rows = new Set<number>();
    const p = pointed();
    if (p?.kind === 'row') rows.add(p.id);
    const h = hover();
    if (h) rows.add(h.row);
    const pk = picked();
    if (pk !== null) rows.add(pk);
    return [...rows];
  });
  const focusMarks = createMemo<Mark[]>(() => {
    const t = ex.table();
    return t ? focusRows().filter(id => id < t.n).map(id => ({ lat: t.lat[id], lng: t.lng[id], colour: ex.rowColour(id) })) : [];
  });

  // ── The round's target, and a line to it from the submission pointed at ──
  const viewRound = () => { const v = ex.view(); return v.kind === 'round' ? v.round : -1; };
  const targetPin = createMemo(() => {
    const t = ex.table(), r = viewRound();
    return t && r >= 0 && t.rounds[r].target ? [t.rounds[r].target!] : [];
  });
  const targetLines = createMemo(() => {
    const t = ex.table(), r = viewRound();
    if (!t || r < 0 || !t.rounds[r].scored) return [];
    const target = t.rounds[r].target!;
    return focusRows().filter(id => id < t.n && t.round[id] === r).map(id => ({ start: { lat: t.lat[id], lng: t.lng[id] }, end: target, color: ex.rowColour(id) }));
  });

  // ── The point menu: where a submission's spot was used, as on Analysis ──
  const occurrence = (t: Table, id: number): PointOccurrence => {
    const R = t.rounds[t.round[id]];
    return { type: 'tracker', game: t.games[R.game], season: R.season, round: R.round, server: t.servers[t.server[id]] ?? '' };
  };
  const onContext = (row: number) => {
    const t = ex.table();
    if (!t) return;
    const lat = t.lat[row], lng = t.lng[row];
    setClicked({
      row,
      point: {
        coord: { lat, lng },
        point: { lat, lng, occurrences: usesOf(t, row).map(id => occurrence(t, id)) },
        listType: 'A',
        isIgnored: false,
        customName: t.persons[t.person[row]].name,
        customColor: ex.rowColour(row),
      },
    });
  };
  const targetLabels = (): TargetLabel[] => targetPin().map(coord => ({ coord, label: 'the target' }));

  const menuExtras = (): ContextMenuExtraOption[] => {
    const out: ContextMenuExtraOption[] = [];
    const c = clicked(), t = ex.table();
    if (c && t) {
      const key = t.persons[t.person[c.row]].key;
      const q = ex.query();
      const already = q.players.length === 1 && q.players[0] === key && !q.games.length && !q.area;
      if (!already) out.push({ label: `Look at ${t.persons[t.person[c.row]].name}`, icon: '◉', action: () => lookAt(c.row) });
    }
    out.push({ label: 'Explore around here', icon: '◎', action: co => ex.setQuery({ area: { kind: 'circle', lat: co.lat, lng: co.lng, km: DEFAULT_RADIUS_KM } }) });
    return out;
  };

  const layerOptions = () => [
    {
      id: 'submissions',
      label: 'Submissions',
      checked: showSubmissions(),
      onChange: setShowSubmissions,
      icon: LayerIcons.points,
      color: PLAIN,
      subSettings: [
        {
          type: 'select' as const,
          label: 'Colour',
          value: ex.state().colour,
          options: COLOUR_MODES.map(m => ({ label: m.label, value: m.id })),
          onChange: (v: string | number | boolean) => ex.setColour(v as ColourMode),
        },
      ],
    },
  ];

  const summary = () => {
    const sel = ex.selection();
    if (!sel) return '';
    if (sel.waiting) return 'Working out countries…';
    return `${plural(sel.persons, 'player', 'players')} · ${plural(sel.rows.length, 'submission', 'submissions')} · ${plural(sel.rounds, 'round', 'rounds')}`;
  };

  const legend = (): JSX.Element => {
    const l = ex.paint()?.legend;
    if (!l || l.kind === 'none' || !showSubmissions()) return null;
    if (l.kind === 'ramp') {
      return (
        <div class={`${PANEL} px-3 py-2 space-y-1 text-[10px] text-text-muted`}>
          <div class="h-1.5 w-40 rounded-full" style={{ background: `linear-gradient(to right, ${l.stops.map(s => s[1]).join(', ')})` }} />
          <div class="flex justify-between w-40 font-mono"><For each={l.stops} keyed={false}>{s => <span>{s()[0] ? formatDistance(s()[0]) : '0'}</span>}</For></div>
        </div>
      );
    }
    // One entry says nothing the chip doesn't.
    if (l.items.length + l.more < 2) return null;
    // Short labels (R1, R2…) sit in a row; names stack.
    const inline = l.items.every(e => e.label.length <= 4);
    return (
      <div class={`${PANEL} px-3 py-2 max-w-[14rem] ${inline ? 'flex flex-wrap gap-x-3 gap-y-1' : 'space-y-1'}`}>
        {/* Worked out anew with the paint (and the table): an entry is kept by its place in the legend. */}
        <For each={l.items} keyed={false}>
          {e => (
            <div class="flex items-center gap-1.5 text-[11px] text-text-secondary min-w-0">
              <span class="w-2 h-2 rounded-full shrink-0" style={{ background: e().colour }} />
              <span class="truncate">{e().label}</span>
            </div>
          )}
        </For>
        <Show when={l.more > 0}><div class="text-[10px] text-text-muted">and {l.more} more</div></Show>
      </div>
    );
  };

  // The dot under the cursor, in words.
  const tooltip = (): JSX.Element => {
    const h = hover(), t = ex.table();
    // Not under an open point menu, which says it all already.
    if (!h || !t || h.row >= t.n || isMobile() || clicked()) return null;
    const R = t.rounds[t.round[h.row]];
    const pl = t.placing[h.row], d = t.dist[h.row];
    const uses = usesOf(t, h.row).length;
    const flip = h.at.x > window.innerWidth - 420;
    return (
      <div
        class={`${PANEL} absolute z-30 pointer-events-none px-2.5 py-1.5 text-xs max-w-[16rem]`}
        style={{ top: `${h.at.y + 14}px`, ...(flip ? { right: `${window.innerWidth - h.at.x + 14}px` } : { left: `${h.at.x + 14}px` }) }}
      >
        <div class="font-medium text-text-primary truncate">{t.persons[t.person[h.row]].name}</div>
        <div class="text-text-muted truncate">
          {t.games[R.game]} · {shortSeason(R.season)} · {shortRound(R.round)}
          <Show when={!Number.isNaN(pl)}> · {ordinal(pl)}</Show>
          <Show when={!Number.isNaN(d)}> · {km(d)}</Show>
        </div>
        <Show when={uses > 1}>
          <div class="text-accent-purple">Used in {uses} rounds · right-click for all</div>
        </Show>
      </div>
    );
  };

  const head = (
    <div class="p-2.5 space-y-2">
      <SearchBox ex={ex} mapView={mapView} />
      <Chips ex={ex} mapView={mapView} />
    </div>
  );

  const pickedStrip = (): JSX.Element => {
    const r = picked(), t = ex.table(), v = ex.view();
    // On their player's view the panel already shows the submission in full.
    if (r !== null && t && r < t.n && v.kind === 'player' && v.person === t.person[r] && !isMobile()) return null;
    return r !== null && t && r < t.n ? <DetailStrip ex={ex} row={r} onClose={() => setPicked(null)} onOpenRound={openRound} onLookAt={lookAt} /> : null;
  };

  return (
    <div class="h-full relative explorer-full-view">
      <style>{`.explorer-full-view .maplibregl-ctrl-bottom-right { margin-bottom: 16px; margin-right: 8px; }`}</style>
      <MapComponent
        flyToBounds={frame()?.bounds ?? null}
        flyTo={frame()?.flyTo ?? null}
        showNavigationControl={false}
        onMapClick={() => setPicked(null)}
        contextMenuExtraOptions={menuExtras()}
        clickedPoint={clicked()?.point ?? null}
        onContextMenuClose={() => setClicked(null)}
        targets={targetLabels()}
      >
        <ViewProbe onView={setMapView} />
        <MapDisplayOptions layers={layerOptions()} />
        <SubmissionLayer
          table={ex.table()}
          paint={ex.paint()}
          dense={(ex.selection()?.rows.length ?? 0) > DENSE}
          visible={showSubmissions()}
          onPick={row => point.pick(row)}
          onContext={onContext}
          onHover={(row, at) => setHover(row === null || !at ? null : { row, at })}
        />
        <HighlightLayer marks={marks()} focus={focusMarks()} />
        <BatchedArcLayer id="explorer-target-line" arcs={targetLines()} width={2} opacity={0.9} dashArray={[2, 2]} />
        <PinLayer id="explorer-target" points={targetPin()} color={mapTheme().targetColor} height={34} />
      </MapComponent>

      {tooltip()}

      {/* Nothing imported yet */}
      <Show when={loaded() && !trackerReady()}>
        <div class="absolute inset-0 z-30 flex items-center justify-center p-4 pointer-events-none">
          <div class={`${PANEL} pointer-events-auto max-w-sm px-5 py-4 space-y-3`}>
            <div class="text-sm font-semibold text-text-primary">No tracker data yet</div>
            <p class="text-xs text-text-secondary">The Explorer reads the tracker data you've imported. Import it once and everything here works offline.</p>
            <a href="/tracker/settings" class="inline-block px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-purple hover:bg-accent-purple/80 text-white transition-colors">
              Go to import settings
            </a>
          </div>
        </div>
      </Show>

      <Show when={toast()}>
        <div class="absolute top-3 left-1/2 -translate-x-1/2 z-40 bg-bg-secondary/95 border border-white/10 text-xs text-text-primary px-4 py-1.5 rounded-full shadow-2xl">
          {toast()}
        </div>
      </Show>

      <Show when={trackerReady()}>
        {/* ══ DESKTOP: one panel in the right rail ══ */}
        <Show when={!isMobile()}>
          <div class="absolute right-2 top-2 bottom-14 z-20 w-[22rem] max-w-[calc(100vw-1rem)] flex flex-col pointer-events-none">
            <div class={`${PANEL} pointer-events-auto flex flex-col max-h-full min-h-0`}>
              {head}
              <div class="flex items-center gap-1 pl-3.5 pr-1.5 py-1 border-t border-white/10 text-[11px] text-text-muted">
                <span class="truncate">{summary()}</span>
                <span class="ml-auto flex items-center shrink-0">
                  {downloadButton()}
                  <IconButton d={ICONS.share} title="Copy a link to this view" onClick={copyLink} />
                  <IconButton d={folded() ? ICONS.chevronDown : ICONS.chevronUp} title={folded() ? 'Show the results' : 'Hide the results'} onClick={() => setFolded(f => !f)} />
                </span>
              </div>
              <Show when={!folded()}>
                <div class="overflow-y-auto min-h-0 flex-1 border-t border-white/10">
                  <Content ex={ex} point={point} />
                </div>
              </Show>
              <Show when={ex.indexOutdated()}>
                <p class="px-3.5 py-2 border-t border-white/10 text-[11px] text-text-muted">
                  Your tracker data predates round details, so hosts are missing and decoy rounds get distances.{' '}
                  <a href="/tracker/settings" class="text-accent-purple hover:underline">Re-import</a> to fix both.
                </p>
              </Show>
            </div>
          </div>

          <div class="absolute left-2 bottom-[4.5rem] z-10">{legend()}</div>
          <div class="absolute bottom-6 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100vw-25rem)]">{pickedStrip()}</div>
        </Show>

        {/* ══ PHONE: the search on top, the results in a bottom sheet ══ */}
        <Show when={isMobile()}>
          <div class={`absolute left-2 right-2 top-14 z-20 ${PANEL}`}>{head}</div>
          <div class="absolute inset-x-0 bottom-0 z-20">
            <Show when={!sheetOpen()}><div class="px-2 pb-2 overflow-x-auto">{pickedStrip()}</div></Show>
            <div class="bg-bg-secondary/95 backdrop-blur-md border-t border-white/10 rounded-t-2xl shadow-2xl">
              <button type="button" class="w-full pt-2 pb-1" aria-label={sheetOpen() ? 'Hide the results' : 'Show the results'} onClick={() => setSheetOpen(o => !o)}>
                <div class="mx-auto w-9 h-1 rounded-full bg-white/20" />
              </button>
              <div class="flex items-center gap-1 pl-4 pr-2 pb-1.5">
                <button type="button" class="flex-1 min-w-0 flex items-center gap-2 py-1 text-left" onClick={() => setSheetOpen(o => !o)}>
                  <span class="text-[11px] text-text-secondary truncate">{summary()}</span>
                  <Icon d={sheetOpen() ? ICONS.chevronDown : ICONS.chevronUp} class="ml-auto w-3.5 h-3.5 text-text-muted" />
                </button>
                {downloadButton()}
              </div>
              <Show when={sheetOpen()}>
                <div class="h-[50vh] overflow-y-auto border-t border-white/10">
                  <Content ex={ex} point={point} />
                </div>
              </Show>
            </div>
          </div>
        </Show>
      </Show>
    </div>
  );
}
