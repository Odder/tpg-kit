import { createMemo, createSignal, For, Show } from 'solid-js';
import { Map as MapComponent, type ClickedPoint, type TargetLabel } from '@tpg-kit/map';
import { MarkerLayer, BatchedMarkerLayer, BatchedArcLayer, KmlOverlayLayer, type MarkerDefinition, type ArcDefinition } from '@tpg-kit/map';
import { Card, CollapsibleSidebar } from '@tpg-kit/ui';
import { installedSite } from '@tpg-kit/shell';
import { usePageTitle } from '@tpg-kit/solid';
import { formatDistance } from '@tpg-kit/shell/settings';
import type { Coordinate, Point } from '@tpg-kit/geo';
import {
  parseGameDocuments,
  colorMap,
  roundMarkers,
  roundLeaderboard,
  roundBounds,
  targetGeoJSON,
  pointTargets,
  targetSummary,
  seasonGroups,
  EXAMPLES,
  type StdGame,
  type StdParticipant,
  type StdPhoto,
  type SubmissionMarker,
} from '@tpg-kit/game-state';

const TARGET_RED = '#ef4444';

function fmtDateTime(s: string | null | undefined): string {
  if (!s) return '—';
  const d = new Date(s);
  return isNaN(d.getTime()) ? s : d.toLocaleString();
}

export function TrackerGameState() {
  usePageTitle('Tracker · Game State', installedSite().name);

  const [draft, setDraft] = createSignal('');
  const [committed, setCommitted] = createSignal('');
  const [showLines, setShowLines] = createSignal(true);
  // The marker right-clicked on the map — fed to the Map's built-in context menu.
  const [clickedPoint, setClickedPoint] = createSignal<ClickedPoint | null>(null);

  const result = createMemo(() => parseGameDocuments(committed()));
  const games = createMemo(() => result().games);

  // ── Selection: game, then round-by-index (round ids aren't guaranteed unique). ──
  // The game on show: the one picked while the documents still hold it, else the first of them.
  const [gameId, setGameId] = createSignal<string | null>((picked) => {
    const gs = games();
    if (!gs.length) return null;
    return picked != null && gs.some((g) => g.id === picked) ? picked : gs[0].id;
  });
  const game = createMemo<StdGame | null>(() => games().find((g) => g.id === gameId()) ?? null);

  // The round on show: the first again when the game changes.
  const [roundIdx, setRoundIdx] = createSignal(() => {
    game();
    return 0;
  });
  const round = createMemo(() => game()?.rounds[roundIdx()] ?? null);
  /** The game, when it has rounds to step through. */
  const stepped = createMemo(() => {
    const g = game();
    return g && g.rounds.length > 0 ? g : null;
  });

  const colors = createMemo(() => (game() ? colorMap(game()!) : new Map<string, string>()));
  const names = createMemo(() => {
    const m = new Map<string, string>();
    game()?.participants.forEach((p) => m.set(p.id, p.name));
    return m;
  });

  const markers = createMemo<SubmissionMarker[]>(() => (round() ? roundMarkers(round()!, colors(), names()) : []));
  const leaderboard = createMemo(() => (round() ? roundLeaderboard(round()!, colors(), names()) : []));
  const hasScores = createMemo(() => round()?.submissions.some((s) => typeof s.score === 'number') ?? false);

  const targetGeo = createMemo<GeoJSON.FeatureCollection>(() => (round() ? targetGeoJSON(round()!) : { type: 'FeatureCollection', features: [] }));
  const targetPoints = createMemo(() => (round() ? pointTargets(round()!) : []));

  const bounds = createMemo(() => (round() ? roundBounds(round()!, markers()) : null));

  const subMarkers = createMemo<MarkerDefinition[]>(() =>
    markers().map((m) => ({ id: m.id, point: m.coord, color: m.color, size: m.aggregate && m.photos.length > 1 ? 8 : 6 })),
  );
  const arcs = createMemo<ArcDefinition[]>(() => {
    if (!showLines()) return [];
    return markers()
      .filter((m) => m.nearest && (m.distanceKm ?? 0) > 0.0001)
      .map((m) => ({ start: m.coord, end: m.nearest!, color: m.color, opacity: 0.45 }));
  });

  // Aggregate (e.g. midpoint) submissions collapse to one marker, but we still
  // surface each member's photo location and connect it to the aggregate point
  // with a spoke — the same A↔B picture the Midpoint page draws.
  const aggregateMarkers = createMemo(() => markers().filter((m) => m.aggregate && m.photos.length > 1));
  interface PhotoPin {
    id: string;
    coord: Coordinate;
    color: string;
    photo: StdPhoto;
    parent: SubmissionMarker;
  }
  const photoPins = createMemo<PhotoPin[]>(() => {
    const pins: PhotoPin[] = [];
    for (const m of aggregateMarkers()) {
      m.photos.forEach((ph, i) => pins.push({ id: `${m.id}#p${i}`, coord: ph.at, color: m.color, photo: ph, parent: m }));
    }
    return pins;
  });
  const photoMarkers = createMemo<MarkerDefinition[]>(() => photoPins().map((p) => ({ id: p.id, point: p.coord, color: p.color, size: 4, opacity: 0.7 })));
  const memberSpokes = createMemo<ArcDefinition[]>(() =>
    aggregateMarkers().flatMap((m) => m.photos.map((ph) => ({ start: m.coord, end: ph.at, color: m.color, opacity: 0.7 }))),
  );
  const photoPinById = (id: string) => photoPins().find((p) => p.id === id) ?? null;
  const markerById = (id: string) => markers().find((m) => m.id === id) ?? null;

  // ── Context-menu wiring: feed each marker's metadata into the Map's built-in
  //    context menu (right-click / tap), exactly like the other map pages. ──
  const participantById = createMemo(() => {
    const m = new Map<string, StdParticipant>();
    game()?.participants.forEach((p) => m.set(p.id, p));
    return m;
  });
  const rankByParticipant = createMemo(() => {
    const m = new Map<string, number>();
    leaderboard().forEach((row, i) => m.set(row.submission.by, i + 1));
    return m;
  });
  // Targets the context menu measures distance to. Lines/areas are expanded into
  // segments so its built-in distance read-out stays accurate (min over segments).
  const targetLabels = createMemo<TargetLabel[]>(() => {
    const r = round();
    if (!r) return [];
    const out: TargetLabel[] = [];
    r.targets.forEach((t, ti) => {
      const label = r.targets.length > 1 ? `target ${ti + 1}` : 'target';
      if (t.type === 'point') {
        out.push({ coord: t.at, label, mode: 'point' });
        return;
      }
      const pts = t.type === 'line' ? t.path : [...t.area, t.area[0]];
      for (let i = 0; i + 1 < pts.length; i++) out.push({ coord: pts[i], lineEnd: pts[i + 1], label, mode: 'line' });
    });
    return out;
  });

  function baseMeta(): Record<string, string | number> {
    const g = game();
    const meta: Record<string, string | number> = {};
    if (g?.title) meta.game = g.title;
    if (g?.season != null) meta.season = g.season;
    meta.round = roundIdx() + 1;
    return meta;
  }
  function submissionClicked(sm: SubmissionMarker): ClickedPoint {
    const meta = baseMeta();
    const part = participantById().get(sm.participantId);
    if (typeof sm.score === 'number') meta.score = sm.score;
    if (part?.members?.length) meta.members = part.members.join(', ');
    if (sm.aggregate) meta.aggregate = sm.aggregate;
    if (sm.photos.length === 1 && sm.photos[0].url) meta.photo = sm.photos[0].url;
    const point: Point = { lat: sm.coord.lat, lng: sm.coord.lng, metadata: meta };
    return {
      coord: sm.coord,
      point,
      listType: 'A',
      isIgnored: false,
      customName: sm.participantName,
      customColor: sm.color,
      rank: rankByParticipant().get(sm.participantId),
    };
  }
  function photoClicked(pin: PhotoPin): ClickedPoint {
    const meta = baseMeta();
    meta.team = pin.parent.participantName;
    if (pin.photo.url) meta.photo = pin.photo.url;
    const point: Point = { lat: pin.coord.lat, lng: pin.coord.lng, metadata: meta };
    return {
      coord: pin.coord,
      point,
      listType: 'A',
      isIgnored: false,
      customName: pin.photo.by ?? 'Member',
      customColor: pin.color,
    };
  }

  // ── Input handlers ──
  function render() {
    setCommitted(draft());
    setClickedPoint(null);
  }
  function clearAll() {
    setDraft('');
    setCommitted('');
    setClickedPoint(null);
  }
  function loadExample(yaml: string) {
    setDraft(yaml);
    setCommitted(yaml);
    setClickedPoint(null);
  }

  const groups = createMemo(() => seasonGroups(games()));

  return (
    <div class="h-full flex">
      <CollapsibleSidebar storageKey="tracker-game-state">
        <div class="px-4 py-3 space-y-2">
          {/* ── Paste / load ── */}
          <Card title="Game-state file" storageKey="tgs-input" collapsible>
            <p class="text-[11px] text-text-muted mb-2">
              Paste a TPG game-state document (YAML or JSON, multiple allowed with <span class="font-mono">---</span>).
            </p>
            <textarea
              class="w-full h-40 bg-bg-tertiary border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent-purple/50 resize-y"
              placeholder="tpgVersion: '0.2.0'&#10;id: 'game_001'&#10;title: 'My Game'&#10;…"
              value={draft()}
              onInput={(e) => setDraft(e.currentTarget.value)}
            />
            <div class="flex items-center gap-2 mt-2">
              <button
                class="flex-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-purple hover:bg-accent-purple/80 text-white transition-colors disabled:opacity-40"
                onClick={render}
                disabled={!draft().trim()}
              >
                Render
              </button>
              <button class="px-3 py-1.5 rounded-lg text-xs font-medium text-text-muted hover:text-accent-red transition-colors" onClick={clearAll}>
                Clear
              </button>
            </div>
            <div class="mt-3">
              <div class="text-[10px] font-semibold text-text-muted uppercase tracking-wider mb-1.5">Examples</div>
              <div class="grid grid-cols-2 gap-1.5">
                <For each={EXAMPLES}>
                  {(ex) => (
                    <button
                      class="text-left px-2.5 py-1.5 rounded-lg bg-bg-tertiary/50 hover:bg-bg-tertiary border border-white/5 transition-colors"
                      onClick={() => loadExample(ex.yaml)}
                      title={ex.hint}
                    >
                      <div class="text-xs text-text-primary font-medium">{ex.label}</div>
                      <div class="text-[10px] text-text-muted truncate">{ex.hint}</div>
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Card>

          {/* ── Parse problems ── */}
          <Show when={result().errors.length > 0}>
            <div class="rounded-lg border border-accent-red/30 bg-accent-red/10 px-3 py-2">
              <div class="text-xs font-semibold text-accent-red mb-1">Couldn't read the document</div>
              <ul class="text-[11px] text-text-secondary space-y-0.5 list-disc list-inside">
                <For each={result().errors}>{(e) => <li>{e}</li>}</For>
              </ul>
            </div>
          </Show>

          <Show when={games().length > 0}>
            <Show when={result().warnings.length > 0}>
              <Card title={`Warnings (${result().warnings.length})`} storageKey="tgs-warnings" collapsible defaultCollapsed level={2}>
                <ul class="text-[11px] text-text-muted space-y-0.5 list-disc list-inside">
                  <For each={result().warnings}>{(w) => <li>{w}</li>}</For>
                </ul>
              </Card>
            </Show>

            {/* ── Game picker (only when several were pasted) ── */}
            <Show when={games().length > 1}>
              <Card title={`Games (${games().length})`} storageKey="tgs-games">
                <div class="space-y-2">
                  <For each={groups()}>
                    {(grp) => (
                      <div>
                        <div class="text-[10px] font-semibold text-text-muted uppercase tracking-wider mb-1">{grp.label}</div>
                        <div class="space-y-1">
                          <For each={grp.games}>
                            {(g) => (
                              <button
                                class={`w-full text-left px-2.5 py-1.5 rounded-lg border transition-colors ${
                                  g.id === gameId() ? 'bg-accent-purple/15 border-accent-purple/30' : 'bg-bg-tertiary/40 border-white/5 hover:bg-bg-tertiary/70'
                                }`}
                                onClick={() => setGameId(g.id)}
                              >
                                <div class="text-xs text-text-primary font-medium truncate">{g.title}</div>
                                <div class="text-[10px] text-text-muted">
                                  {g.mode} · {g.rounds.length} rounds
                                </div>
                              </button>
                            )}
                          </For>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              </Card>
            </Show>

            {/* ── Game metadata ── */}
            <Show when={game()}>
              {(g) => (
                <Card title={g().title} storageKey="tgs-meta">
                  <div class="flex flex-wrap items-center gap-1.5 mb-2">
                    <span class="text-[10px] font-medium px-2 py-0.5 rounded bg-accent-purple/15 text-accent-purple uppercase tracking-wide">{g().mode}</span>
                    <Show when={g().season != null}>
                      <span class="text-[10px] font-medium px-2 py-0.5 rounded bg-white/5 text-text-secondary">
                        Season {g().season}
                        {g().subSeason ? ` · ${g().subSeason}` : ''}
                      </span>
                    </Show>
                    <Show when={g().endsAt === null}>
                      <span class="text-[10px] font-medium px-2 py-0.5 rounded bg-accent-green/15 text-accent-green">In progress</span>
                    </Show>
                  </div>
                  <dl class="text-[11px] space-y-0.5">
                    <div class="flex justify-between gap-2">
                      <dt class="text-text-muted">Rounds</dt>
                      <dd class="text-text-secondary">{g().rounds.length}</dd>
                    </div>
                    <div class="flex justify-between gap-2">
                      <dt class="text-text-muted">Participants</dt>
                      <dd class="text-text-secondary">{g().participants.length}</dd>
                    </div>
                    <div class="flex justify-between gap-2">
                      <dt class="text-text-muted">Starts</dt>
                      <dd class="text-text-secondary">{fmtDateTime(g().startsAt)}</dd>
                    </div>
                    <div class="flex justify-between gap-2">
                      <dt class="text-text-muted">Ends</dt>
                      <dd class="text-text-secondary">{fmtDateTime(g().endsAt)}</dd>
                    </div>
                    <div class="flex justify-between gap-2">
                      <dt class="text-text-muted">Standard</dt>
                      <dd class="text-text-secondary font-mono">v{g().tpgVersion}</dd>
                    </div>
                  </dl>
                </Card>
              )}
            </Show>

            {/* ── Participants legend ── */}
            <Show when={game()}>
              {(g) => (
                <Card title="Participants" storageKey="tgs-participants" collapsible>
                  <div class="space-y-1.5">
                    <For each={g().participants}>
                      {(p) => (
                        <div class="flex items-start gap-2">
                          <span class="w-3 h-3 rounded-full shrink-0 mt-0.5" style={{ 'background-color': colors().get(p.id) }} />
                          <div class="min-w-0">
                            <div class="text-sm text-text-primary truncate">{p.name}</div>
                            <Show when={p.members && p.members.length > 0}>
                              <div class="text-[10px] text-text-muted truncate">{p.members!.join(', ')}</div>
                            </Show>
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </Card>
              )}
            </Show>

            {/* ── Round stepper ── */}
            <Show when={stepped()}>
              {(g) => (
                <Card
                  title="Rounds"
                  storageKey="tgs-rounds"
                  headerRight={
                    <span class="text-[11px] text-text-muted">
                      {roundIdx() + 1} / {g().rounds.length}
                    </span>
                  }
                >
                  <div class="flex items-center gap-2 mb-2">
                    <button
                      class="px-2 py-1 rounded-md text-xs bg-bg-tertiary hover:bg-bg-tertiary/70 text-text-secondary disabled:opacity-30"
                      onClick={() => setRoundIdx((i) => Math.max(0, i - 1))}
                      disabled={roundIdx() === 0}
                    >
                      ‹ Prev
                    </button>
                    <button
                      class="px-2 py-1 rounded-md text-xs bg-bg-tertiary hover:bg-bg-tertiary/70 text-text-secondary disabled:opacity-30"
                      onClick={() => {
                        const last = g().rounds.length - 1;
                        setRoundIdx((i) => Math.min(last, i + 1));
                      }}
                      disabled={roundIdx() >= g().rounds.length - 1}
                    >
                      Next ›
                    </button>
                  </div>
                  <div class="space-y-1">
                    <For each={g().rounds}>
                      {(r, i) => (
                        <button
                          class={`w-full text-left px-2.5 py-1.5 rounded-lg border transition-colors ${
                            i() === roundIdx() ? 'bg-accent-purple/15 border-accent-purple/30' : 'bg-bg-tertiary/40 border-white/5 hover:bg-bg-tertiary/70'
                          }`}
                          onClick={() => setRoundIdx(i())}
                        >
                          <div class="flex items-center justify-between gap-2">
                            <span class="text-xs text-text-primary font-medium truncate">{r.title}</span>
                            <Show when={r.submissions.length === 0}>
                              <span class="text-[9px] text-text-muted shrink-0">pending</span>
                            </Show>
                          </div>
                          <div class="text-[10px] text-text-muted">
                            {targetSummary(r)} · {r.submissions.length} subs
                          </div>
                        </button>
                      )}
                    </For>
                  </div>
                </Card>
              )}
            </Show>

            {/* ── Round leaderboard / submissions ── */}
            <Show when={round()}>
              <Card
                title={hasScores() ? 'Leaderboard' : 'Submissions'}
                storageKey="tgs-leaderboard"
                headerRight={
                  <label class="flex items-center gap-1.5 text-[10px] text-text-muted cursor-pointer" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" class="accent-accent-purple" checked={showLines()} onChange={(e) => setShowLines(e.currentTarget.checked)} />
                    Lines
                  </label>
                }
              >
                <Show when={leaderboard().length > 0} fallback={<p class="text-xs text-text-muted">No submissions in this round yet.</p>}>
                  <div class="space-y-1">
                    <For each={leaderboard()}>
                      {(row, i) => (
                        <div class="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-bg-tertiary/40">
                          <span class="text-[11px] text-text-muted w-4 text-right shrink-0">{i() + 1}</span>
                          <span class="w-2.5 h-2.5 rounded-full shrink-0" style={{ 'background-color': row.color }} />
                          <span class="text-sm text-text-primary truncate flex-1">{row.participantName}</span>
                          <Show when={row.distanceKm != null}>
                            <span class="text-[10px] text-text-muted shrink-0">{formatDistance(row.distanceKm!)}</span>
                          </Show>
                          <Show when={typeof row.submission.score === 'number'}>
                            <span class="text-xs font-semibold text-text-secondary shrink-0 w-10 text-right">{row.submission.score}</span>
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
                <Show when={!hasScores() && leaderboard().length > 0}>
                  <p class="text-[10px] text-text-muted mt-2">Sorted by distance to target — the standard leaves scoring to each game.</p>
                </Show>
              </Card>
            </Show>
          </Show>

          <Show when={games().length === 0 && result().errors.length === 0}>
            <div class="rounded-lg border border-white/5 bg-bg-tertiary/30 px-3 py-3">
              <p class="text-xs text-text-secondary">Paste a game-state file above, or load an example to see targets, submissions and rounds on the map.</p>
            </div>
          </Show>
        </div>
      </CollapsibleSidebar>

      {/* ── Map ── */}
      <div class="flex-1 relative">
        <MapComponent
          flyToBounds={bounds()}
          flyToMaxZoom={9}
          targets={targetLabels()}
          clickedPoint={clickedPoint()}
          onContextMenuClose={() => setClickedPoint(null)}
        >
          {/* Line + area targets */}
          <KmlOverlayLayer id="tgs-targets" data={targetGeo()} />

          {/* Spokes from each aggregate marker to its member photos (Midpoint-style) */}
          <Show when={memberSpokes().length > 0}>
            <BatchedArcLayer id="tgs-spokes" arcs={memberSpokes()} width={1} opacity={0.7} resolution={24} />
          </Show>

          {/* Distance lines from each submission to its nearest target */}
          <Show when={arcs().length > 0}>
            <BatchedArcLayer id="tgs-arcs" arcs={arcs()} width={1.5} opacity={0.45} resolution={32} />
          </Show>

          {/* Individual member photo locations for aggregate submissions */}
          <Show when={photoMarkers().length > 0}>
            <BatchedMarkerLayer
              id="tgs-photos"
              markers={photoMarkers()}
              strokeWidth={1}
              onContextMenu={(m) => {
                const p = photoPinById(m.id);
                if (p) setClickedPoint(photoClicked(p));
              }}
            />
          </Show>

          {/* Submission markers (per participant colour) */}
          <BatchedMarkerLayer
            id="tgs-submissions"
            markers={subMarkers()}
            onContextMenu={(m) => {
              const sm = markerById(m.id);
              if (sm) setClickedPoint(submissionClicked(sm));
            }}
          />

          {/* Point targets on top, prominent red */}
          <Show when={targetPoints().length > 0}>
            <MarkerLayer id="tgs-target-points" points={targetPoints()} color={TARGET_RED} size={8} strokeWidth={2} />
          </Show>
        </MapComponent>

        {/* Hint when nothing is loaded */}
        <Show when={games().length === 0}>
          <div class="absolute top-3 left-1/2 -translate-x-1/2 pointer-events-none z-10">
            <div class="bg-bg-secondary/85 border border-white/10 rounded-lg px-3 py-1.5">
              <p class="text-xs text-text-muted">Load a game-state file to plot it.</p>
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
}

export default TrackerGameState;
