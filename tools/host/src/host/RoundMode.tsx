import { dynamic } from '@solidjs/web';
import { type Accessor, createEffect, createMemo, createSignal, For, lazy, Loading, onSettled, Show, snapshot } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import { Switch } from '@tpg-kit/ui';
import { TargetCard } from '@tpg-kit/widgets';
import {
  working,
  setGeneration,
  roundTargets,
  setRoundTargets,
  applyGeneratedTargets,
  setGenProgress,
  generationForDraw,
  carriedIntoRound,
  selectedGenerator,
  viewedRound,
  isViewedRoundLocked,
  setRoundTimes,
  fairDrawState,
  setFairDraw,
  commitFairDraw,
  applyFairDrawResult,
  buildFairDrawContract,
  defaultFairDrawTime,
  claimContext,
} from '../stores/host';
import { hostTargets } from '../stores/host';
import { generateTargets, prepareGeneration } from '@tpg-kit/targets';
import { contractHash, runContract, deriveContractSeed, fetchContractBeacon, requiredRounds, entropyLeadSeconds } from '@tpg-kit/fairdraw';
import { roundToTime, timeToRound, QUICKNET } from '@tpg-kit/fairdraw';
import { bytesToHex } from '@tpg-kit/fairdraw';
import { GeneratorPicker } from './GeneratorPicker';
import { isLocalhost } from '@tpg-kit/shell/env';
import { flagEnabled } from '@tpg-kit/shell/flags';
import { installedRegistry, toolLinkOptions } from '@tpg-kit/shell';
import { siteFetch } from '@tpg-kit/shell/api';
import { distanceUnit, formatDistance } from '@tpg-kit/shell/settings';
import { areaLabel, buildTargetsMapUrl } from '@tpg-kit/format';
import { copyToClipboard } from '@tpg-kit/browser';
import { formatCoordinate, googleMapsUrl, distance } from '@tpg-kit/geo';
import { identifyLocationsBatch } from '@tpg-kit/import';
import type { Coordinate } from '@tpg-kit/geo';
import type { GeneratedTarget } from '@tpg-kit/targets';
import type { FairDrawContract } from '@tpg-kit/fairdraw';
import type { FairDrawCommitment } from '@tpg-kit/scoring';

interface RoundModeProps {
  onFlyTo: (bounds: [Coordinate, Coordinate]) => void;
  pickTargetId: Accessor<string | null>;
  pickField: Accessor<'coord' | 'lineEnd' | null>;
  onPickTarget: (id: string, field: 'coord' | 'lineEnd') => void;
  onCancelPick: () => void;
}

const inputClass =
  'w-full px-3 py-2 bg-bg-tertiary border border-white/10 rounded-lg text-sm text-text-primary focus:outline-none focus:border-accent-blue/50';

function locKey(c: Coordinate): string {
  return `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`;
}

/** Fill in reverse-geocoded locations once they resolve. */
async function enrichTargets(targets: GeneratedTarget[]): Promise<void> {
  const claim = claimContext();
  const coords = targets.flatMap(t => (t.lineEnd ? [t.coord, t.lineEnd] : [t.coord]));
  try {
    const locations = await identifyLocationsBatch(coords);
    const formatted = (c: Coordinate) => locations.get(locKey(c))?.formatted ?? 'Ocean';
    // Only apply if the round hasn't been regenerated in the meantime — and
    // only to the competition these targets were drawn for.
    if (!claim.held() || roundTargets() !== targets) return;
    setRoundTargets(targets.map(t => ({
      ...t,
      location: formatted(t.coord),
      lineEndLocation: t.lineEnd ? formatted(t.lineEnd) : undefined,
    })));
  } catch {}
}

/**
 * The round workspace: pick a generator, run it (or draw provably-fairly),
 * adjust the round target, and set up future rounds ahead of time.
 */
export function RoundMode(props: RoundModeProps) {
  const [generating, setGenerating] = createSignal(false);
  // The site's round action (ToolSlots.roundAction), when a tool gives one: the private Rig (D56, D65).
  // A public build has none, so nothing shows there.
  const roundAction = installedRegistry().slots.roundAction;
  const RoundAction = roundAction ? lazy(roundAction.load) : undefined;
  const RoundActionButton = dynamic(() => RoundAction);
  const [error, setError] = createSignal<string | null>(null);
  const [copied, setCopied] = createSignal<string | null>(null);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;

  function flashCopied(what: string) {
    setCopied(what);
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => setCopied(null), 1500);
  }

  /** How far back the carry-over looks (0 once it's off: its line may render once more as it goes). */
  const carryLookback = () => working.generation.carryOver?.lookback ?? 0;

  const genNoun = () => {
    const base = working.generation.targetMode === 'line' ? 'line'
      : working.generation.targetMode === 'circle' ? 'circle' : 'point';
    return working.generation.targetCount === 1 ? base : `${base}s`;
  };

  /** "starts Jun 12, 18:00 · ends Jun 14, 18:00" for the collapsed timing card. */
  const timingSummary = () => {
    const r = viewedRound();
    const fmt = (s?: string) => {
      const ms = s ? Date.parse(s) : NaN;
      return Number.isFinite(ms)
        ? new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
        : null;
    };
    const bits: string[] = [];
    const start = fmt(r?.startTime), end = fmt(r?.endTime);
    if (start) bits.push(`starts ${start}`);
    if (end) bits.push(`ends ${end}`);
    return bits.length ? bits.join(' · ') : 'not set';
  };

  // ─── Generation ───

  function flyToTargets(targets: GeneratedTarget[]) {
    const coords = targets.flatMap(t => (t.lineEnd ? [t.coord, t.lineEnd] : [t.coord]));
    if (coords.length === 0) return;
    const lats = coords.map(c => c.lat);
    const lngs = coords.map(c => c.lng);
    const pad = 3;
    props.onFlyTo([
      { lat: Math.max(-85, Math.min(...lats) - pad), lng: Math.max(-179.9, Math.min(...lngs) - pad) },
      { lat: Math.min(85, Math.max(...lats) + pad), lng: Math.min(179.9, Math.max(...lngs) + pad) },
    ]);
  }

  async function handleGenerate() {
    setError(null);
    setGenerating(true);
    setGenProgress({ done: 0, total: working.generation.targetCount });
    // A draw belongs to the competition it was started from. Generation can run
    // for seconds; if the host switches away meanwhile, drop the result rather
    // than dropping another competition's targets into their round.
    const claim = claimContext();
    try {
      const targets = await generateTargets(
        await generationForDraw(),
        (done, total) => setGenProgress({ done, total }),
        { unit: distanceUnit() },
      );
      if (!claim.held()) return;
      applyGeneratedTargets(targets);
      flyToTargets(targets);
      void enrichTargets(targets);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGenerating(false);
      setGenProgress(null);
    }
  }

  async function handleReroll(index: number) {
    setError(null);
    const claim = claimContext();
    const minSep = working.generation.minSeparationKm;
    const gen = { ...(await generationForDraw()), targetCount: 1 };
    const others = roundTargets().filter((_, i) => i !== index);
    try {
      for (let attempt = 0; attempt < 30; attempt++) {
        const [candidate] = await generateTargets(gen, undefined, { unit: distanceUnit() });
        if (!claim.held()) return;
        if (minSep > 0 && others.some(o => distance(o.coord, candidate.coord) < minSep)) continue;
        const next = roundTargets().slice();
        next[index] = candidate;
        applyGeneratedTargets(next);
        void enrichTargets(next);
        return;
      }
      setError('Could not re-roll that target with the current separation constraint.');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // ─── Fair Draw (provably-fair generation) ───
  // Behind the `fairDraw` flag (src/lib/flags.ts). These three derived values are
  // the choke point the whole feature hangs off — the card, the Generate button's
  // draw mode, the auto-fire effect and the result's verify link all read them —
  // so gating here is what hides the feature. A context that already has Fair
  // Draw state keeps it untouched in storage, ready for the flag coming back.
  const fairAvailable = () => flagEnabled('fairDraw');
  const fd = () => fairDrawState();
  const fairOn = () => fairAvailable() && fd().enabled;
  const committed = () => (fairOn() ? fd().committed : undefined);
  const fairResult = () => (fairOn() ? fd().result : undefined);
  /** A drawn fair round is LOCKED: no manual generate / re-roll, or the shared
   *  verify link silently breaks. Turning Fair Draw off is an explicit opt-out. */
  const fairLocked = () => fairOn() && !!fairResult();
  const [committing, setCommitting] = createSignal(false);
  /** Live "gathering randomness" progress while the multi-round beacon is fetched. */
  const [drawProgress, setDrawProgress] = createSignal<{ done: number; total: number } | null>(null);

  // A 1 Hz clock drives the countdown + the "time has come" enable/auto-fire.
  const [nowMs, setNowMs] = createSignal(Date.now());
  onSettled(() => {
    const clock = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(clock);
  });

  /** Live commitment hash of the CURRENT settings — for drift detection. */
  const liveHash = createMemo(() => {
    const s = fd();
    if (!s.enabled || !s.drawTimeUtc || !s.seed.trim()) return null;
    try { return contractHash(buildFairDrawContract()).hex; } catch { return null; }
  });
  /** True when settings changed since the host committed (draw would differ). */
  const drifted = () => {
    const c = committed(); const h = liveHash();
    return !!c && !!h && c.specHash !== h;
  };

  /** The drand round the currently-picked draw time resolves to (preview + commit). */
  const previewRound = createMemo(() => {
    const t = Date.parse(fd().drawTimeUtc);
    return Number.isFinite(t) ? timeToRound(Math.floor(t / 1000), QUICKNET) : null;
  });
  /** Scheduled UTC of the round that will be used (committed, else the preview). */
  const roundTimeUtc = () => {
    const r = committed()?.roundNumber ?? previewRound();
    return r ? new Date(roundToTime(r, QUICKNET) * 1000).toUTCString() : null;
  };

  /** Rounds the CURRENT settings need for full entropy (previewed before commit). */
  const roundsNeeded = createMemo(() => requiredRounds(working.generation));
  /** Rounds actually in play: the committed count, else the live preview. */
  const shownRounds = () => committed()?.roundCount ?? roundsNeeded();

  /** Epoch ms the draw completes — the anchor (draw-time) round's time. */
  const drawEpochMs = () =>
    committed() ? roundToTime(committed()!.roundNumber, QUICKNET) * 1000 : NaN;
  const msUntilDraw = () => drawEpochMs() - nowMs();
  const drawReady = () => !!committed() && msUntilDraw() <= 0;
  const countdownText = () => {
    const ms = Math.max(0, msUntilDraw());
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const p = (n: number) => n.toString().padStart(2, '0');
    return h > 0 ? `${p(h)}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
  };

  function toggleFairDraw(on: boolean) {
    setFairDraw(on
      ? {
          enabled: true,
          // The round's own start time is the natural draw moment.
          drawTimeUtc: fd().drawTimeUtc || viewedRound()?.startTime || defaultFairDrawTime(),
          seed: fd().seed || defaultSeed(),
        }
      : { enabled: false });
  }

  /** A friendly default seed: "{competition} — Round {n}". */
  function defaultSeed(): string {
    return `${working.name?.trim() || 'TPG'} — Round ${viewedRound()?.index ?? 1}`;
  }

  async function handleCommit() {
    setError(null);
    setCommitting(true);
    try {
      // Dry-run the generation setup first: impossible settings (an inverted
      // length range, an empty region selection, broken GeoJSON, a carry-over
      // rule that leaves nowhere to land…) must fail HERE, not at draw time
      // when the commitment is already public.
      await prepareGeneration(await generationForDraw());
      await commitFairDraw();
    } catch (e) {
      setError(`Couldn't commit the draw: ${(e as Error).message}`);
    } finally {
      setCommitting(false);
    }
  }

  /** The round's contract, or why it can't be built: read where the draw is asked for. */
  const contractOrError = (): FairDrawContract | Error => {
    try {
      return buildFairDrawContract();
    } catch (e) {
      return e as Error;
    }
  };

  /** The Generate button's draw. */
  function handleFairDrawGenerate() {
    const c = committed();
    if (!c) return;
    if (drifted()) {
      setError('Settings changed since you committed — re-commit before the draw.');
      return;
    }
    void runFairDraw(c, contractOrError(), working.generation.targetCount);
  }

  /**
   * Runs a committed draw. Everything it needs comes in as arguments, read by whoever asked: the
   * button's handler, or the first half of the effect that fires it by itself.
   */
  async function runFairDraw(c: FairDrawCommitment, built: FairDrawContract | Error, count: number) {
    setError(null);
    setGenerating(true);
    setGenProgress({ done: 0, total: count });
    // The beacon proof is a public claim about THIS competition's round, so it
    // is written back by id even if the host has switched away by the time the
    // draw lands. The targets only make sense on screen, so those are dropped.
    const claim = claimContext();
    try {
      if (built instanceof Error) throw built;
      const contract = built;
      const { randomness, relays } = await fetchContractBeacon(contract, {
        fetch: (url) => siteFetch()(url),
        onProgress: (done, total) => setDrawProgress({ done, total }),
      });
      setDrawProgress(null);
      const targets = await runContract(contract, randomness, (done, total) => setGenProgress({ done, total }));
      applyFairDrawResult({
        round: c.roundNumber,
        roundCount: c.roundCount,
        beaconRandomness: randomness[0],
        derivedSeed: bytesToHex(deriveContractSeed(contract, randomness)),
        matchingRelays: relays,
        generatedAt: Date.now(),
      }, claim.id, claim.roundId);
      if (!claim.held()) return;
      applyGeneratedTargets(targets);
      flyToTargets(targets);
      void enrichTargets(targets);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGenerating(false);
      setGenProgress(null);
      setDrawProgress(null);
    }
  }

  // Auto-fire the draw once the committed round's time arrives — exactly once per
  // commitment (tracked by code, so a re-commit arms a fresh auto-fire).
  let firedForCode: string | null = null;
  createEffect(
    () => {
      const c = committed();
      // Fired for this commitment already: nothing to build. After a draw that failed this runs at
      // every tick of the clock (drawReady reads it), and would build the contract again each second.
      if (!(fairOn() && c && drawReady() && !fairResult() && !generating() && !drifted()) || firedForCode === c.code) return null;
      return { commitment: snapshot(c), contract: contractOrError(), count: working.generation.targetCount };
    },
    (armed) => {
      if (!armed || firedForCode === armed.commitment.code) return;
      firedForCode = armed.commitment.code;
      void runFairDraw(armed.commitment, armed.contract, armed.count);
    },
  );

  /** "View on map" link encoding all generated targets (opens the current site). */
  const mapUrl = createMemo(() =>
    roundTargets().length > 0
      ? buildTargetsMapUrl(roundTargets(), working.generation, window.location.origin, toolLinkOptions())
      : ''
  );

  return (
    <>
      {/* ─── Which generator makes this round ─── */}
      <Card
        title="Generator"
        collapsible
        storageKey="host_round_generator"
        headerRight={<span class="text-[11px] text-text-muted truncate max-w-[10rem]">{selectedGenerator()?.name}</span>}
      >
        <div class="space-y-1.5">
          <GeneratorPicker class={inputClass} />
          <div class="flex items-center justify-between text-[11px]">
            <span class="text-text-muted truncate">{areaLabel(working.generation)}</span>
            <a href="/host/generators" class="text-accent-blue hover:text-accent-blue/80 flex-shrink-0">
              Edit generators →
            </a>
          </div>
          {/* What this round is steering clear of — silent magic otherwise.
              Red icon to match the field on the map, muted text so a normal
              state doesn't read as a warning. */}
          <Show when={carriedIntoRound().length > 0}>
            <div class="flex items-center gap-1.5 text-[11px] text-text-muted">
              <svg class="w-3.5 h-3.5 flex-shrink-0 text-accent-red" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 12a9 9 0 1018 0 9 9 0 00-18 0zm5 0h8" />
              </svg>
              <span class="truncate">
                Avoiding {carriedIntoRound().length} target{carriedIntoRound().length === 1 ? '' : 's'} from the
                last {carryLookback()} round{carryLookback() === 1 ? '' : 's'}
              </span>
            </div>
          </Show>
        </div>
      </Card>

      {/* ─── Round timing — start/draw + end, on the round itself ─── */}
      <Card
        title="Round timing"
        collapsible
        defaultCollapsed
        storageKey="host_round_timing"
        headerRight={<span class="text-[11px] text-text-muted truncate max-w-[10rem]">{timingSummary()}</span>}
      >
        <div class="space-y-2">
          <div class="grid grid-cols-2 gap-2">
            <label class="block">
              <span class="text-[11px] text-text-muted">Starts / draws</span>
              <input
                type="datetime-local"
                class={inputClass}
                disabled={isViewedRoundLocked()}
                value={viewedRound()?.startTime ?? ''}
                onInput={e => { const r = viewedRound(); if (r) setRoundTimes(r.id, { startTime: e.currentTarget.value }); }}
              />
            </label>
            <label class="block">
              <span class="text-[11px] text-text-muted">Ends</span>
              <input
                type="datetime-local"
                class={inputClass}
                disabled={isViewedRoundLocked()}
                value={viewedRound()?.endTime ?? ''}
                onInput={e => { const r = viewedRound(); if (r) setRoundTimes(r.id, { endTime: e.currentTarget.value }); }}
              />
            </label>
          </div>
          <p class="text-[11px] text-text-muted">
            The end time feeds the {'{end}'} token in announcements (Communications page).
          </p>
        </div>
      </Card>

      {/* ─── Fair Draw (provably-fair, opt-in) — behind the `fairDraw` flag ─── */}
      <Show when={fairAvailable()}>
        <Card
          title="Fair Draw"
          collapsible
          defaultCollapsed
          storageKey="host_gen_fairdraw"
          headerRight={
            <span class={`text-[11px] ${fairOn() ? (committed() ? 'text-accent-green' : 'text-accent-orange') : 'text-text-muted'}`}>
              {fairOn() ? (fairResult() ? 'drawn ✓' : committed() ? 'committed' : 'on') : 'off'}
            </span>
          }
        >
          <div class="space-y-3">
            <Switch
              checked={fairOn()}
              onChange={toggleFairDraw}
              label="Draw this round provably-fairly"
              description={
                <>
                  Lock the settings in advance, then the coordinates draw themselves at a set time from
                  public <a href="https://drand.love" target="_blank" rel="noopener" class="text-accent-blue hover:underline">drand</a> randomness
                  no one controls. Anyone can verify nothing was tampered with.
                </>
              }
            />

            <Show when={fairOn()}>
              <div class="space-y-3">
                {/* Step 1 — pick the moment */}
                <div class="space-y-2 pl-3 border-l-2 border-accent-blue/25">
                  <div class="text-[11px] font-semibold text-accent-blue uppercase tracking-wide">Step 1 · Pick the moment</div>
                  <label class="block">
                    <span class="text-[11px] text-text-muted">Draw time (your local time)</span>
                    <input
                      type="datetime-local"
                      class={inputClass}
                      value={fd().drawTimeUtc}
                      onInput={e => setFairDraw({ drawTimeUtc: e.currentTarget.value })}
                    />
                  </label>
                  <label class="block">
                    <span class="text-[11px] text-text-muted">Draw note (public — makes this draw unique)</span>
                    <input
                      type="text"
                      class={inputClass}
                      placeholder="e.g. TPG Season 3 — Round 5"
                      value={fd().seed}
                      onInput={e => setFairDraw({ seed: e.currentTarget.value })}
                    />
                  </label>
                  <Show when={roundTimeUtc()}>
                    <p class="text-[11px] text-text-muted">
                      Draws at <span class="text-text-secondary">{roundTimeUtc()}</span>.
                    </p>
                  </Show>
                  <Show when={shownRounds() > 1}>
                    <p class="text-[11px] text-text-muted">
                      The draw will take around ~{entropyLeadSeconds(shownRounds())} seconds.
                    </p>
                  </Show>
                </div>

                {/* Step 2 — commit & share */}
                <div class="space-y-2 pl-3 border-l-2 border-accent-blue/25">
                  <div class="text-[11px] font-semibold text-accent-blue uppercase tracking-wide">Step 2 · Commit &amp; share</div>
                  <Show
                    when={!drifted() && committed()}
                    fallback={
                      <div class="space-y-1.5">
                        <Show when={drifted()}>
                          <p class="text-[11px] text-accent-orange">
                            Settings changed since you committed — commit again so the shared link matches what will be drawn.
                          </p>
                        </Show>
                        <Button
                          fullWidth
                          variant="secondary"
                          disabled={committing() || !fd().seed.trim() || !Number.isFinite(Date.parse(fd().drawTimeUtc))}
                          onClick={handleCommit}
                        >
                          {committing() ? 'Committing…' : drifted() ? 'Re-commit settings' : 'Commit & get verify link'}
                        </Button>
                        <p class="text-[11px] text-text-muted">
                          Commit locks these exact settings into a shareable link + fingerprint. Post it
                          <span class="text-text-secondary"> before</span> the draw time so players can verify.
                        </p>
                      </div>
                    }
                  >
                    {/* Committed: the verify link is the whole point — share it */}
                    {(commitment) => (
                    <div class="space-y-2 rounded-lg bg-bg-tertiary/40 border border-white/10 p-2.5">
                      <div class="flex items-center gap-2">
                        <svg class="w-4 h-4 text-accent-green flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span class="text-xs text-text-secondary">Committed — share the verify link:</span>
                      </div>
                      <div class="flex items-center gap-1.5">
                        <input readonly class={`${inputClass} text-[11px]`} value={commitment().url} />
                        <Button size="sm" variant="secondary" onClick={() => { void copyToClipboard(commitment().url).then(ok => ok && flashCopied('fair-url')); }}>
                          <Show when={copied() === 'fair-url'} fallback="Copy">Copied!</Show>
                        </Button>
                      </div>
                    </div>
                    )}
                  </Show>
                </div>

                {/* Step 3 — it draws itself */}
                <div class="space-y-2 pl-3 border-l-2 border-accent-blue/25">
                  <div class="text-[11px] font-semibold text-accent-blue uppercase tracking-wide">Step 3 · It draws itself</div>
                  <Show
                    when={fairResult()}
                    fallback={
                      <Show
                        when={committed()}
                        fallback={<p class="text-[11px] text-text-muted">Commit first — then the round generates automatically at the moment you picked.</p>}
                      >
                        <Show
                          when={drawProgress()}
                          fallback={
                            <p class="text-[11px] text-text-muted">
                              {drawReady()
                                ? 'The moment has arrived — drawing now.'
                                : <>Draws automatically in <span class="text-text-secondary font-mono tabular-nums">{countdownText()}</span> — keep this tab open, or come back and hit Generate.</>}
                            </p>
                          }
                        >
                          {p => (
                            <div class="space-y-1">
                              <div class="flex items-center justify-between text-[11px]">
                                <span class="text-text-muted">Gathering randomness</span>
                                <span class="text-text-secondary tabular-nums">{p().done}/{p().total} rounds</span>
                              </div>
                              <div class="h-1.5 rounded-full bg-white/10 overflow-hidden">
                                <div class="h-full rounded-full bg-accent-green transition-all duration-200" style={{ width: `${Math.round((p().done / p().total) * 100)}%` }} />
                              </div>
                            </div>
                          )}
                        </Show>
                      </Show>
                    }
                  >
                    {_res => (
                      <div class="flex items-center gap-2 rounded-lg bg-bg-primary/60 border border-white/10 p-2.5 text-[11px]">
                        <svg class="w-4 h-4 text-accent-green flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span class="text-text-secondary flex-1">Drawn ✓ — anyone can check it themselves.</span>
                        <a href={committed()?.url} target="_blank" rel="noopener" class="text-accent-blue hover:underline flex-shrink-0">
                          Verify ↗
                        </a>
                      </div>
                    )}
                  </Show>
                </div>
              </div>
            </Show>
          </div>
        </Card>
      </Show>

      {/* ─── Results ─── */}
      <Show when={roundTargets().length > 0}>
        <Card title={`Generated (${roundTargets().length})`} collapsible storageKey="host_gen_results">
          <div class="space-y-2">
            <Show when={fairResult()}>
              <a
                href={committed()?.url}
                target="_blank"
                rel="noopener"
                class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-accent-green/10 text-accent-green text-xs font-medium hover:bg-accent-green/15 transition-colors"
              >
                <svg class="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Provably fair — Verify ↗
              </a>
            </Show>
            <Show when={mapUrl()}>
              <a
                href={mapUrl()}
                target="_blank"
                rel="noopener"
                class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-accent-blue/10 text-accent-blue text-xs font-medium hover:bg-accent-blue/15 transition-colors"
              >
                <svg class="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" />
                </svg>
                View all on the map ↗
              </a>
            </Show>
            <For each={roundTargets()}>
              {(target, index) => (
                <div class="px-3 py-2 bg-bg-tertiary/50 rounded-lg space-y-1">
                  <div class="flex items-center justify-between gap-2">
                    <div class="min-w-0">
                      <div class="font-mono text-xs text-text-primary truncate">
                        {formatCoordinate(target.coord.lat, target.coord.lng, 6)}
                      </div>
                      <Show when={target.location}>
                        <div class="text-[11px] text-text-muted truncate">{target.location}</div>
                      </Show>
                      <Show when={target.radius != null}>
                        <div class="text-[11px] text-text-muted">r = {formatDistance(target.radius!, { decimals: 0 })}</div>
                      </Show>
                    </div>
                    <div class="flex items-center gap-1 flex-shrink-0">
                      <button
                        class="p-1.5 rounded text-text-muted hover:text-text-primary hover:bg-white/10"
                        title="Copy coordinates"
                        onClick={async () => {
                          const text = target.lineEnd
                            ? `${formatCoordinate(target.coord.lat, target.coord.lng, 6)} → ${formatCoordinate(target.lineEnd.lat, target.lineEnd.lng, 6)}`
                            : formatCoordinate(target.coord.lat, target.coord.lng, 6);
                          if (await copyToClipboard(text)) flashCopied(`target-${index()}`);
                        }}
                      >
                        <Show
                          when={copied() === `target-${index()}`}
                          fallback={
                            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                            </svg>
                          }
                        >
                          <svg class="w-3.5 h-3.5 text-accent-green" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
                          </svg>
                        </Show>
                      </button>
                      <a
                        class="p-1.5 rounded text-text-muted hover:text-text-primary hover:bg-white/10"
                        href={googleMapsUrl(target.coord.lat, target.coord.lng)}
                        target="_blank"
                        rel="noopener"
                        title="Open in Google Maps"
                      >
                        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                        </svg>
                      </a>
                      {/* Re-rolling a fair-drawn target would silently break the shared
                          verify link (the set no longer matches the committed contract),
                          so the button only exists for manual rounds. */}
                      <Show when={!fairLocked()}>
                        <button
                          class="p-1.5 rounded text-text-muted hover:text-text-primary hover:bg-white/10"
                          title="Re-roll this target"
                          onClick={() => void handleReroll(index())}
                        >
                          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                          </svg>
                        </button>
                      </Show>
                    </div>
                  </div>
                  <Show when={target.lineEnd}>
                    {lineEnd => (
                      <div class="pl-2 border-l-2 border-white/10">
                        <div class="font-mono text-xs text-text-secondary truncate">
                          → {formatCoordinate(lineEnd().lat, lineEnd().lng, 6)}
                        </div>
                        <Show when={target.lineEndLocation}>
                          <div class="text-[11px] text-text-muted truncate">{target.lineEndLocation}</div>
                        </Show>
                      </div>
                    )}
                  </Show>
                </div>
              )}
            </For>
            <div class="text-[11px] text-text-muted">Area: {areaLabel(working.generation)}</div>
          </div>
        </Card>
      </Show>

      {/* ─── Round target — the authoritative scoring targets ─── */}
      <TargetCard
        title="Round Target"
        storageKey="host_sub_targets"
        targets={hostTargets.targets}
        onUpdateTarget={hostTargets.updateTargetInput}
        onUpdateTargetLineEnd={hostTargets.updateTargetLineEnd}
        onAddTarget={hostTargets.addTarget}
        onRemoveTarget={hostTargets.removeTarget}
        onClearAll={hostTargets.clearTargets}
        activePickTargetId={props.pickTargetId()}
        activePickField={props.pickField()}
        onPickTarget={props.onPickTarget}
        onCancelPick={props.onCancelPick}
        showModeSelector
        targetMode={hostTargets.targetMode}
        onTargetModeChange={mode => {
          hostTargets.setTargetMode(mode);
          hostTargets.saveTargetModeSettings();
        }}
        circleRadius={hostTargets.circleRadius}
        onCircleRadiusChange={radius => {
          hostTargets.setCircleRadius(radius);
          hostTargets.saveTargetModeSettings();
        }}
        onBulkImport={hostTargets.bulkImportTargets}
      />

      {/* ─── Sticky Generate action (count next to it) ─── */}
      <div class="sticky bottom-0 z-10 -mx-4 px-4 pt-2 pb-3 bg-bg-secondary/95 backdrop-blur border-t border-white/10 space-y-2">
        <div class="flex items-end gap-2">
          <label class="block w-16 flex-shrink-0">
            <span class="text-[11px] text-text-muted">Count</span>
            <input
              type="number" min="1" max="100"
              class={inputClass}
              value={working.generation.targetCount}
              onInput={e => setGeneration('targetCount', Math.max(1, Math.min(100, Number(e.currentTarget.value) || 1)))}
            />
          </label>
          <Button
            class="flex-1"
            onClick={() => (fairOn() && committed() ? handleFairDrawGenerate() : void handleGenerate())}
            disabled={
              generating()
              // A locked round is frozen — unlock it (the round bar) to regenerate.
              || isViewedRoundLocked()
              || (working.generation.area === 'countries' && (working.generation.datasetScope ?? 'inside') === 'inside' && working.generation.countryCodes.length === 0)
              // Fair Draw: only ever the deterministic reveal — armed by a commit,
              // gated by the draw time, and done once the result exists.
              || (fairOn() && (!committed() || drifted() || !drawReady() || !!fairResult()))
            }
          >
            <Show
              when={!generating()}
              fallback={
                <span>
                  {fairOn()
                    ? drawProgress()
                      ? `Gathering randomness ${drawProgress()!.done}/${drawProgress()!.total}…`
                      : 'Drawing…'
                    : 'Generating…'}
                </span>
              }
            >
              <Show when={fairOn()} fallback={<>Generate {working.generation.targetCount} {genNoun()}</>}>
                <Show when={!fairResult()} fallback={<>Drawn ✓</>}>
                  <Show when={committed()} fallback={<>Commit to arm the draw</>}>
                    <Show when={!drifted()} fallback={<>Re-commit — settings changed</>}>
                      <Show when={drawReady()} fallback={<>Draws in {countdownText()}</>}>
                        Draw now
                      </Show>
                    </Show>
                  </Show>
                </Show>
              </Show>
            </Show>
          </Button>
          {/* A power tool's button (the Rig, which exports input.json for the native solver) —
              dev-only, never shown on the public deployment. */}
          <Show when={RoundAction && isLocalhost()}>
            <Loading>
              <RoundActionButton
                busy={generating()}
                onApply={(targets: GeneratedTarget[]) => {
                  applyGeneratedTargets(targets);
                  flyToTargets(targets);
                  void enrichTargets(targets);
                }}
              />
            </Loading>
          </Show>
        </div>
        <Show when={error()}>
          <div class="text-xs text-accent-red">{error()}</div>
        </Show>
      </div>
    </>
  );
}
