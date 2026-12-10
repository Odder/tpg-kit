import type { JSX } from '@solidjs/web';
import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show } from 'solid-js';
import { useSearchParams } from '@solidjs/router';
import { Map } from '@tpg-kit/map';
import { BatchedMarkerLayer, type MarkerDefinition } from '@tpg-kit/map';
import { BatchedArcLayer, type ArcDefinition } from '@tpg-kit/map';
import { Button } from '@tpg-kit/ui';
import { copyToClipboard } from '@tpg-kit/browser';
import { siteApi, siteFetch } from '@tpg-kit/shell/api';
import { generationNeedsBoundaries } from '@tpg-kit/targets';
import {
  type FairDrawContract,
  contractHash,
  contractRounds,
  runContract,
  deriveContractSeed,
  fetchContractBeacon,
  beaconReadyTime,
} from '@tpg-kit/fairdraw';
import { canonicalize } from '@tpg-kit/fairdraw';
import { bytesToHex } from '@tpg-kit/fairdraw';
import { describeContract, workOutContract } from '@tpg-kit/fairdraw';
import { ManualBeacon } from '@tpg-kit/widgets';
import { AirgapBadge } from '@tpg-kit/widgets';
import { EntropyProgress } from '@tpg-kit/widgets';
import { verifyRoundForTime, QUICKNET } from '@tpg-kit/fairdraw';
import type { GeneratedTarget } from '@tpg-kit/targets';
import type { Coordinate } from '@tpg-kit/base';
import { boundariesUrlFor, installedSite } from '@tpg-kit/shell';

/**
 * The country boundaries a draw is committed against, in the site's data folder: the shell's URL,
 * the one its boundaries loader reads (D31).
 */
function boundariesUrl(): string {
  const url = boundariesUrlFor(installedSite());
  if (url === null) throw new Error("couldn't fetch the boundaries dataset (this site serves no data folder)");
  return url;
}

type StepStatus = 'pending' | 'ok' | 'fail';
interface Step { label: string; status: StepStatus; }
const NO_STEPS: Step[] = [];

/** A verification's raw values, for the proof. */
interface Beacon { round: number; randomness: string[]; relays: string[]; derivedSeed: string; }

/**
 * Everything the page works out for one draw: its run and checklist, its verdict and targets, its
 * example draw and where the map flies. The page makes one for each contract it takes, by link or by
 * paste, so a new draw starts from nothing, and nothing worked out for one draw shows under another.
 */
function drawState(contract: FairDrawContract) {
  const [steps, setSteps] = createSignal<Step[]>([]);
  const [verifying, setVerifying] = createSignal(false);
  const [fetchProgress, setFetchProgress] = createSignal<{ done: number; total: number } | null>(null);
  const [targets, setTargets] = createSignal<GeneratedTarget[] | null>(null);
  const [beacon, setBeacon] = createSignal<Beacon | null>(null);
  const [failReason, setFailReason] = createSignal<string | null>(null);
  // Try-it-out (example, watermarked) state
  const [exampleTargets, setExampleTargets] = createSignal<GeneratedTarget[] | null>(null);
  const [flyBounds, setFlyBounds] = createSignal<[Coordinate, Coordinate] | null>(null);
  return {
    contract,
    steps, setSteps,
    verifying, setVerifying,
    fetchProgress, setFetchProgress,
    targets, setTargets,
    beacon, setBeacon,
    failReason, setFailReason,
    exampleTargets, setExampleTargets,
    flyBounds, setFlyBounds,
    /** The page has run this draw by itself: once, the first time automatic mode is on for it. */
    autoRan: false,
    /** The page has moved on to another draw, or gone: a run for this one changes nothing of the page's own. */
    gone: false,
  };
}
type DrawState = ReturnType<typeof drawState>;

const TARGET_RED = '#ef4444';
const EXAMPLE_BLUE = '#3b82f6';

/** Bounding box (SW, NE) around a set of targets, padded, for flyTo. */
function boundsOf(targets: GeneratedTarget[]): [Coordinate, Coordinate] | null {
  const coords = targets.flatMap(t => (t.lineEnd ? [t.coord, t.lineEnd] : [t.coord]));
  if (coords.length === 0) return null;
  const lats = coords.map(c => c.lat), lngs = coords.map(c => c.lng);
  const pad = 4;
  return [
    { lat: Math.max(-85, Math.min(...lats) - pad), lng: Math.max(-179.9, Math.min(...lngs) - pad) },
    { lat: Math.min(85, Math.max(...lats) + pad), lng: Math.min(179.9, Math.max(...lngs) + pad) },
  ];
}

function markersFor(targets: GeneratedTarget[], color: string): MarkerDefinition[] {
  const out: MarkerDefinition[] = [];
  targets.forEach((t, i) => {
    out.push({ id: `t${i}`, point: t.coord, color, size: 7 });
    if (t.lineEnd) out.push({ id: `t${i}b`, point: t.lineEnd, color, size: 7 });
  });
  return out;
}
function arcsFor(targets: GeneratedTarget[], color: string): ArcDefinition[] {
  return targets.filter(t => t.lineEnd).map(t => ({ start: t.coord, end: t.lineEnd!, color }));
}

/** A soft section box for the left column. */
function Section(props: { children: JSX.Element; class?: string }) {
  return <div class={`rounded-xl bg-bg-secondary/50 border border-white/10 p-3.5 ${props.class ?? ''}`}>{props.children}</div>;
}

export function Verify() {
  const [params] = useSearchParams();
  /** The link's draw code (`?c=`), followed while the page stays. */
  const code = () => (params.c ? String(params.c) : null);
  // The draw the page shows: the link's, once its read answers, or a paste. A new code is another
  // draw: the page starts from nothing, and from no line about the old one, until it answers.
  const [contract, setContract] = createSignal<FairDrawContract | null>(() => {
    code();
    return null;
  });
  const [loadError, setLoadError] = createSignal<string | null>(() => {
    code();
    return null;
  });
  const [pasteOpen, setPasteOpen] = createSignal(false);
  const [pasteText, setPasteText] = createSignal('');
  const [copied, setCopied] = createSignal<string | null>(null);

  const [nowMs, setNowMs] = createSignal(Date.now());
  onSettled(() => {
    const clock = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(clock);
  });

  // Offline awareness — no connection → the manual "paste the round" flow. The
  // AirgapBadge shows immediately whenever we're offline, however far off the draw.
  const [online, setOnline] = createSignal(navigator.onLine);
  const [manualMode, setManualMode] = createSignal(!navigator.onLine);
  const goOnline = () => setOnline(true);
  const goOffline = () => { setOnline(false); setManualMode(true); };
  onSettled(() => {
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => { window.removeEventListener('online', goOnline); window.removeEventListener('offline', goOffline); };
  });

  function flashCopy(what: string, text: string) {
    void copyToClipboard(text).then(ok => {
      if (!ok) return;
      setCopied(what);
      setTimeout(() => setCopied(null), 1500);
    });
  }

  // ── Load the contract (by code, or pasted) ──
  // The code is the link's `?c=`. The last question asked, by link or by paste, is the one whose answer
  // lands: `asked` counts them, and a code's read that answers after a newer one (the link changed
  // while it loaded, or the page took a paste) is dropped, whatever it answers.
  let asked = 0;
  async function loadByCode(code: string) {
    const question = ++asked;
    try {
      const c = await siteApi().fairdraw.get(code);
      if (asked !== question) return;
      if (!c) { setLoadError(`No draw found for code "${code}".`); return; }
      // Worked out before it's taken (as a paste is, below): a stored draw that isn't a contract ends
      // in the catch, and the page says it couldn't load the draw.
      workOutContract(c);
      setContract(c);
      // A paste refused while the draw loaded asked nothing: its line goes with the draw's arrival.
      setLoadError(null);
    } catch (e) {
      if (asked === question) setLoadError(`Couldn't load the draw: ${(e as Error).message}`);
    }
  }
  createEffect(code, (asking) => {
    if (asking) void loadByCode(asking);
  });

  function loadPasted() {
    try {
      const c = JSON.parse(pasteText()) as FairDrawContract;
      if (!c?.generation || !c?.target?.drawTimeUtc) throw new Error('Not a Fair Draw contract.');
      // What the page works out from a contract as it shows it, once, before the contract is taken: a
      // text with a contract's first fields that isn't one throws here, in this try, where the page
      // says so. Thrown while the page renders, it would end in the shell's error notice (and, with
      // nothing above it, stop Solid for good).
      workOutContract(c);
      // Taken: a newer question than a link's draw still on its way.
      asked++;
      setContract(c);
      setLoadError(null);
      setPasteOpen(false);
    } catch (e) {
      setLoadError(`Invalid contract JSON: ${(e as Error).message}`);
    }
  }

  // ── Derived facts about the loaded contract ──
  const specHash = createMemo(() => { const c = contract(); return c ? contractHash(c).hex : null; });
  /** Optional expected hash from the share link — proves the stored contract wasn't swapped. */
  const expectedHash = () => (params.h ? String(params.h) : null);
  const hashMatches = () => { const e = expectedHash(); const s = specHash(); return e && s ? e === s : null; };
  const rounds = createMemo(() => { const c = contract(); return c ? contractRounds(c) : []; });
  const round = () => rounds()[0] ?? null;
  const anchorRound = () => rounds()[rounds().length - 1] ?? null;
  const roundCount = () => rounds().length;
  // The draw completes only once the LAST (anchor) round is published.
  const drawEpochMs = () => { const c = contract(); return c ? beaconReadyTime(c, QUICKNET) * 1000 : NaN; };
  const msUntilDraw = () => drawEpochMs() - nowMs();
  const ready = () => { const c = contract(); return !!c && msUntilDraw() <= 0; };
  const countdown = () => {
    const ms = Math.max(0, msUntilDraw());
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const p = (n: number) => n.toString().padStart(2, '0');
    return d > 0 ? `${d}d ${p(h)}:${p(m)}:${p(sec)}` : `${p(h)}:${p(m)}:${p(sec)}`;
  };

  // ── What the page works out for the draw it shows ──
  // Made anew for each contract the page takes. The page follows `?c=`, so a new draw can arrive while
  // it stays: everything worked out for the old one (a run, a verdict, the latch) stays with the old
  // one. A run holds the state it started with, so a run that ends after its draw has gone writes
  // there, where nothing reads it.
  const draw = createMemo(() => {
    const c = contract();
    if (!c) return null;
    const d = drawState(c);
    onCleanup(() => {
      d.gone = true;
    });
    return d;
  });
  const steps = () => draw()?.steps() ?? NO_STEPS;
  const verifying = () => draw()?.verifying() ?? false;
  const fetchProgress = () => draw()?.fetchProgress() ?? null;
  const targets = () => draw()?.targets() ?? null;
  const beacon = () => draw()?.beacon() ?? null;
  const failReason = () => draw()?.failReason() ?? null;
  const exampleTargets = () => draw()?.exampleTargets() ?? null;
  const flyBounds = () => draw()?.flyBounds() ?? null;

  // ── The real verification: recompute the draw from the beacon ──
  async function runVerification(d: DrawState, manualRandomness?: string[]) {
    const { contract: c, setSteps, setVerifying, setFetchProgress, setTargets, setBeacon, setFailReason, setExampleTargets, setFlyBounds } = d;
    const setStep = (i: number, patch: Partial<Step>) => setSteps(prev => prev.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));
    const useManual = manualRandomness != null;
    setVerifying(true);
    setTargets(null);
    setFailReason(null);
    const drawUnix = Math.floor(Date.parse(c.target.drawTimeUtc) / 1000);
    const rs = contractRounds(c);
    const r = rs[0];
    const anchor = rs[rs.length - 1]; // the draw-time round (window ends here)
    const many = rs.length > 1;
    const roundLabel = many ? `rounds ${r}–${anchor}` : `round ${anchor}`;
    setSteps([
      { label: many ? `Round ${anchor} is the draw-time round, mixed with the ${rs.length - 1} before it` : `Round ${anchor} is the first drand round at/after the draw time`, status: 'pending' },
      { label: useManual ? `Randomness you provided (${rs.length} round${many ? 's' : ''})` : `Fetch ${roundLabel} from independent relays`, status: 'pending' },
      { label: 'Recompute the commitment (spec hash)', status: 'pending' },
      { label: `Derive the seed from the beacon${many ? ` (${rs.length} rounds)` : ''}`, status: 'pending' },
      { label: 'Recompute the targets deterministically', status: 'pending' },
    ]);
    try {
      // 1. Round selection — the anchor must be the first round at/after draw time.
      const sel = verifyRoundForTime(anchor, drawUnix, QUICKNET);
      setStep(0, { status: sel.valid ? 'ok' : 'fail' });
      if (!sel.valid) throw new Error('Round selection did not satisfy the round rule.');

      // 2. Beacon randomness (all rounds, with live progress)
      let randomness: string[];
      let relays: string[] = [];
      if (useManual) {
        randomness = manualRandomness!;
        setStep(1, { status: 'ok', label: `Randomness you provided (${rs.length} round${many ? 's' : ''})` });
      } else {
        try {
          const res = await fetchContractBeacon(c, { fetch: (url) => siteFetch()(url), onProgress: (done, total) => setFetchProgress({ done, total }) });
          randomness = res.randomness;
          relays = res.relays;
        } catch {
          // Relays unreachable (offline / blocked) → fall back to the manual flow, unless the page
          // has moved on to another draw: then this run's draw is gone, and so is what it says.
          setStep(1, { status: 'fail', label: "Couldn't reach drand — enter the randomness manually below" });
          if (!d.gone) setManualMode(true);
          setVerifying(false);
          setFetchProgress(null);
          return;
        }
        setStep(1, { status: 'ok', label: `${roundLabel} agreed by ${relays.length} relays` });
      }

      // 3. Commitment
      const hash = contractHash(c).hex;
      const exp = expectedHash();
      setStep(2, { status: exp && exp !== hash ? 'fail' : 'ok', label: exp ? (exp === hash ? 'Commitment matches the shared fingerprint' : 'Commitment does NOT match — contract was altered') : 'Commitment (spec hash) computed' });
      if (exp && exp !== hash) throw new Error('The contract does not match the committed fingerprint.');

      // 4 + 5. Derive + recompute
      const derivedSeed = bytesToHex(deriveContractSeed(c, randomness));
      setStep(3, { status: 'ok' });
      const result = await runContract(c, randomness);
      setStep(4, { status: 'ok' });

      setBeacon({ round: r, randomness, relays, derivedSeed });
      setTargets(result);
      setExampleTargets(null);
      setFlyBounds(boundsOf(result));
    } catch (e) {
      setSteps(prev => prev.map(s => (s.status === 'pending' ? { ...s, status: 'fail' } : s)));
      setFailReason((e as Error).message);
    } finally {
      setVerifying(false);
      setFetchProgress(null);
    }
  }

  // Automatic mode: the draw time has passed, there's a connection, and the randomness isn't being
  // entered by hand. The memo holds the draw's state while it's on (and null otherwise), so the
  // clock's ticks don't reach the effect.
  const automatic = createMemo(() => (ready() && online() && !manualMode() ? draw() : null));
  // The first time automatic mode is on for a draw, the page runs its verification itself, once:
  // autoRan, a plain flag on the draw's own state, is the latch, so a new draw runs once in its turn.
  // What a run writes (verifying, the targets) is not asked here: the effect would run again for its
  // own run's writes. And it has nothing to say at that moment: before a draw's first automatic run
  // only a run by hand can be going or done for it, a run by hand needs manual mode, and "back to
  // automatic" is offered only while nothing runs and nothing is drawn.
  createEffect(automatic, (d) => {
    if (d && !d.autoRan) {
      d.autoRan = true;
      void runVerification(d);
    }
  });

  // ── Try it out (example distribution, watermarked) ──
  async function runExample(d: DrawState) {
    // Fake beacons — one random 32-byte value per round, clearly NOT the real draw.
    const randomBeacons = contractRounds(d.contract).map(() => bytesToHex(crypto.getRandomValues(new Uint8Array(32))));
    const ex = await runContract(d.contract, randomBeacons);
    d.setTargets(null);
    d.setExampleTargets(ex);
    d.setFlyBounds(boundsOf(ex));
  }

  const shownTargets = () => targets() ?? exampleTargets();
  const isExample = () => !targets() && !!exampleTargets();

  /** The drawn coordinates as plain text (for Copy all). */
  const coordListText = (ts: GeneratedTarget[]) =>
    ts.map((t, i) =>
      `${i + 1}. ${t.coord.lat.toFixed(5)}, ${t.coord.lng.toFixed(5)}`
      + (t.lineEnd ? ` -> ${t.lineEnd.lat.toFixed(5)}, ${t.lineEnd.lng.toFixed(5)}` : '')
      + (t.radius != null ? ` (r ${Math.round(t.radius)} km)` : '')
    ).join('\n');
  const failed = () => !verifying() && !targets() && (failReason() !== null || steps().some(s => s.status === 'fail'));

  /**
   * Download the single-file offline verifier with the LOADED contract baked
   * into its #fairdraw-contract placeholder — and, for draws that sample
   * within country boundaries, the boundaries dataset too. The saved file then
   * verifies this exact draw from disk with no network beyond drand. Without a
   * loaded contract it downloads the blank verifier, which accepts a paste.
   */
  const [preparingDownload, setPreparingDownload] = createSignal(false);

  /** Swap a named JSON placeholder for its payload (older files: inject before the app root). */
  function injectJson(html: string, id: string, json: string): string {
    // <-escape so the payload can never terminate the script tag early.
    const filled = `<script id="${id}" type="application/json">${json.replace(/</g, '\\u003c')}</script>`;
    const placeholder = new RegExp(`<script id="${id}" type="application/json">null</script>`.replace(/[/]/g, '\\/'));
    // A replacer, not a string: a `$&` or `$'` in the payload (a draw's note) goes in as written.
    return placeholder.test(html)
      ? html.replace(placeholder, () => filled)
      : html.replace('<div id="root">', () => `${filled}<div id="root">`);
  }

  async function downloadVerifier() {
    // The draw on screen at the click, and its code: the file is that draw's, whatever the link says by the time it's ready.
    const c = contract();
    const linkCode = code();
    setPreparingDownload(true);
    try {
      const res = await fetch('/verify.html');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let html = await res.text();
      let name = 'verify.html';
      if (c) {
        html = injectJson(html, 'fairdraw-contract', JSON.stringify(c));
        // Boundaries draws must verify airgapped too — bake the dataset in
        // (also pins the exact bytes the draw was committed against).
        if (generationNeedsBoundaries(c.generation)) {
          const data = await fetch(boundariesUrl());
          if (!data.ok) throw new Error(`couldn't fetch the boundaries dataset (HTTP ${data.status})`);
          html = injectJson(html, 'fairdraw-dataset', await data.text());
        }
        name = `fair-draw-${linkCode ?? contractHash(c).hex.slice(0, 8)}.html`;
      }
      const blob = new Blob([html], { type: 'text/html' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setLoadError(`Couldn't prepare the offline verifier: ${(e as Error).message}`);
    } finally {
      setPreparingDownload(false);
    }
  }

  return (
    <div class="h-full flex flex-col md:flex-row bg-bg-primary text-text-primary">
      {/* ══ Left column — the story ══ */}
      <div class="w-full md:w-[430px] md:h-full overflow-y-auto border-r border-white/10 p-4 space-y-3">
        {/* Header */}
        <div class="flex items-start justify-between gap-2">
          <div class="space-y-0.5">
            <h1 class="text-lg font-semibold flex items-center gap-2">
              <svg class="w-5 h-5 text-accent-green flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
              </svg>
              Fair Draw
            </h1>
            <p class="text-[11px] text-text-muted">
              Locked in advance, drawn by public randomness — check it yourself.
            </p>
          </div>
          <button
            class="flex-shrink-0 inline-flex items-center gap-1 text-[11px] text-accent-blue hover:underline pt-1 disabled:opacity-60"
            disabled={preparingDownload()}
            title={contract()
              ? 'A single self-contained file with THIS draw (and any map data it needs) baked in — verifies it without trusting this site; only drand is contacted'
              : 'A single self-contained file — verify any draw without trusting this site'}
            onClick={() => void downloadVerifier()}
          >
            {preparingDownload() ? 'Preparing…' : <>Offline verifier{contract() ? ' (this draw)' : ''} ↓</>}
          </button>
        </div>

        {/* Airgap — always visible when offline, no matter the countdown */}
        <Show when={!online()}>
          <AirgapBadge />
        </Show>

        <Show when={loadError()}>
          <div class="text-xs text-accent-red bg-accent-red/10 border border-accent-red/30 rounded-lg px-3 py-2">{loadError()}</div>
        </Show>

        {/* ── No contract yet → friendly intro + paste ── */}
        <Show when={!contract()}>
          <Section>
            <div class="space-y-2.5">
              <p class="text-xs text-text-secondary">
                This page checks that a TPG round was drawn fairly. Open a draw's verify link — or paste
                its contract below — and I'll recompute the coordinates myself, on your device.
              </p>
              <Button size="sm" variant="secondary" fullWidth onClick={() => setPasteOpen(v => !v)}>
                {pasteOpen() ? 'Hide paste' : 'Paste a draw contract'}
              </Button>
              <Show when={pasteOpen()}>
                <textarea
                  class="w-full h-40 px-3 py-2 bg-bg-tertiary border border-white/10 rounded-lg text-xs font-mono"
                  placeholder="Paste the Fair Draw contract JSON…"
                  value={pasteText()}
                  onInput={e => setPasteText(e.currentTarget.value)}
                />
                <Button size="sm" fullWidth onClick={loadPasted}>Load contract</Button>
              </Show>
            </div>
          </Section>
        </Show>

        <Show when={draw()}>
          {d => {
            const c = () => d().contract;
            return (
            <>
              {/* ── STATUS HERO — the one thing a non-technical visitor needs ── */}
              <Section class={targets() ? '!border-accent-green/40 !bg-accent-green/5' : failed() ? '!border-accent-red/40 !bg-accent-red/5' : ''}>
                <Show
                  when={ready()}
                  fallback={
                    /* Waiting: countdown + live entropy arrival */
                    <div class="space-y-3">
                      <div class="text-center py-1">
                        <div class="text-[11px] text-text-muted uppercase tracking-wide">Draw locked · fires in</div>
                        <div class="text-3xl font-mono tabular-nums text-text-primary py-0.5">{countdown()}</div>
                        <p class="text-[11px] text-text-muted">
                          The randomness this draw will use doesn't exist anywhere yet — the result is still unwritten.
                        </p>
                      </div>
                      <EntropyProgress rounds={rounds()} nowMs={nowMs()} />
                    </div>
                  }
                >
                  {/* Verified */}
                  <Show when={targets()}>
                    {(drawn) => (
                    <div class="flex items-start gap-3">
                      <div class="w-10 h-10 rounded-full bg-accent-green/15 flex items-center justify-center flex-shrink-0">
                        <svg class="w-6 h-6 text-accent-green" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7" />
                        </svg>
                      </div>
                      <div class="space-y-0.5">
                        <div class="text-sm font-semibold text-accent-green">Verified fair</div>
                        <p class="text-[11px] text-text-secondary">
                          Your device just recomputed all {drawn().length} target{drawn().length === 1 ? '' : 's'} from the
                          public randomness — they match exactly what the committed rules dictate.
                        </p>
                      </div>
                    </div>
                    )}
                  </Show>

                  {/* Verifying (live progress) */}
                  <Show when={verifying()}>
                    <div class="space-y-2.5">
                      <div class="flex items-center gap-2">
                        <div class="w-4 h-4 border-2 border-accent-blue border-t-transparent rounded-full animate-spin flex-shrink-0" />
                        <span class="text-xs text-text-secondary">Verifying the draw…</span>
                      </div>
                      <EntropyProgress rounds={rounds()} nowMs={nowMs()} fetching={fetchProgress()} />
                    </div>
                  </Show>

                  {/* Failed */}
                  <Show when={failed()}>
                    <div class="space-y-1.5">
                      <div class="flex items-center gap-2">
                        <span class="text-accent-red text-lg leading-none">✗</span>
                        <span class="text-sm font-semibold text-accent-red">Something doesn't add up</span>
                      </div>
                      <p class="text-[11px] text-text-secondary">{failReason() ?? 'A verification step failed — see the full proof below.'}</p>
                      <Button size="sm" variant="secondary" fullWidth onClick={() => { d().setSteps([]); d().setFailReason(null); }}>
                        Try again
                      </Button>
                    </div>
                  </Show>

                  {/* Ready, idle: auto / manual entry points */}
                  <Show when={!targets() && !verifying() && !failed()}>
                    <Show
                      when={manualMode()}
                      fallback={
                        <div class="space-y-1.5">
                          <Button fullWidth onClick={() => runVerification(d())}>Verify the draw</Button>
                          <button class="w-full text-[11px] text-text-muted hover:text-accent-blue" onClick={() => setManualMode(true)}>
                            No connection? Enter the randomness yourself
                          </button>
                        </div>
                      }
                    >
                      <ManualBeacon rounds={rounds()} chainHash={c().beacon.chainHash} offline={!online()} busy={verifying()} onVerify={r => runVerification(d(), r)} />
                      <Show when={online()}>
                        <button class="w-full text-[11px] text-text-muted hover:text-accent-blue pt-1" onClick={() => { setManualMode(false); d().setSteps([]); }}>
                          ← back to automatic
                        </button>
                      </Show>
                    </Show>
                  </Show>
                </Show>
              </Section>

              {/* ── What's being drawn (plain words) ── */}
              <Section>
                <div class="space-y-2">
                  <div class="text-xs font-semibold text-text-secondary">What this draw generates</div>
                  <ul class="text-xs text-text-primary space-y-1">
                    <For each={describeContract(c())}>
                      {b => (
                        <li class="flex gap-2">
                          <span class="text-accent-blue flex-shrink-0">•</span>
                          <span>{b}</span>
                        </li>
                      )}
                    </For>
                  </ul>
                  <div class="text-[11px] text-text-muted pt-1.5 border-t border-white/5 space-y-0.5">
                    <div>Draws <span class="text-text-secondary">{new Date(drawEpochMs()).toUTCString()}</span></div>
                    <div>
                      Powered by {roundCount() > 1 ? `${roundCount()} rolls` : 'one roll'} of the{' '}
                      <a href="https://drand.love" target="_blank" rel="noopener" class="text-accent-blue hover:underline">drand</a>{' '}
                      public randomness beacon
                    </div>
                    <div>Draw note: <span class="text-text-secondary">{c().seed || '(none)'}</span></div>
                  </div>
                </div>
              </Section>

              {/* ── Try it out ── */}
              <Section>
                <div class="space-y-2">
                  <div class="text-xs font-semibold text-text-secondary">Curious what it could look like?</div>
                  <p class="text-[11px] text-text-muted">
                    Run the same rules with made-up randomness to feel the distribution. The map gets a big
                    "example" watermark — it's never the real round.
                  </p>
                  <Button size="sm" variant="secondary" fullWidth onClick={() => void runExample(d())}>Show an example draw</Button>
                </div>
              </Section>

              {/* ── How is this fair? (plain-words explainer) ── */}
              <details class="rounded-xl bg-bg-secondary/30 border border-white/10 px-3.5 py-2.5">
                <summary class="cursor-pointer text-xs font-semibold text-text-secondary">How can I trust this?</summary>
                <ol class="mt-2 space-y-2 text-[11px] text-text-secondary">
                  <li class="flex gap-2">
                    <span class="text-accent-blue font-semibold flex-shrink-0">1.</span>
                    <span><span class="text-text-primary">The rules were locked first.</span> Everything above was committed — and fingerprinted — before the draw time. Changing even one number changes the fingerprint.</span>
                  </li>
                  <li class="flex gap-2">
                    <span class="text-accent-blue font-semibold flex-shrink-0">2.</span>
                    <span><span class="text-text-primary">The dice are public.</span> The randomness comes from drand, a beacon run by independent organisations (Cloudflare, EPFL and others). No single person or organisation can predict or steer it.</span>
                  </li>
                  <li class="flex gap-2">
                    <span class="text-accent-blue font-semibold flex-shrink-0">3.</span>
                    <span><span class="text-text-primary">You don't have to take anyone's word.</span> This page recomputes the coordinates on <em>your</em> device from those two ingredients. Same inputs, same result — always. You can even save this page before the draw and run it offline.</span>
                  </li>
                </ol>
              </details>

              {/* ── The full proof (for auditors) ── */}
              <details class="rounded-xl bg-bg-secondary/30 border border-white/10 px-3.5 py-2.5">
                <summary class="cursor-pointer text-xs font-semibold text-text-secondary">The full proof (technical)</summary>
                <div class="mt-2 space-y-3 text-[11px]">
                  {/* Commitment */}
                  <div class="space-y-1">
                    <div class="text-text-secondary font-medium">Commitment (spec hash)</div>
                    <div class="font-mono break-all text-text-muted">{specHash()}</div>
                    <Show when={hashMatches() !== null}>
                      <div class={hashMatches() ? 'text-accent-green' : 'text-accent-red'}>
                        {hashMatches() ? '✓ matches the fingerprint in the share link' : '✗ does NOT match the fingerprint in the share link'}
                      </div>
                    </Show>
                  </div>

                  {/* Rounds */}
                  <div class="space-y-1">
                    <div class="text-text-secondary font-medium">Beacon rounds</div>
                    <div class="text-text-muted">
                      {roundCount() > 1
                        ? `${roundCount()} consecutive rounds, ${round()}–${anchorRound()} — the last one is the draw-time round`
                        : `round ${anchorRound()}`}
                      {' · '}chain <span class="font-mono">{c().beacon.chainHash.slice(0, 12)}…</span>
                    </div>
                  </div>

                  {/* Checklist */}
                  <Show when={steps().length > 0}>
                    <div class="space-y-1">
                      <div class="text-text-secondary font-medium">Verification steps</div>
                      <ul class="space-y-1">
                        {/* A step is its place in the list: a row stays, and its mark and its words follow the step. */}
                        <For each={steps()} keyed={false}>
                          {s => (
                            <li class="flex items-start gap-2">
                              <span class={`mt-0.5 ${s().status === 'ok' ? 'text-accent-green' : s().status === 'fail' ? 'text-accent-red' : 'text-text-muted'}`}>
                                {s().status === 'ok' ? '✓' : s().status === 'fail' ? '✗' : '○'}
                              </span>
                              <span class="text-text-secondary">{s().label}</span>
                            </li>
                          )}
                        </For>
                      </ul>
                    </div>
                  </Show>

                  {/* Raw beacon values */}
                  <Show when={beacon()}>
                    {b => (
                      <div class="space-y-1">
                        <div class="text-text-secondary font-medium">Raw values</div>
                        <div class="text-text-muted">Beacon randomness ({b().randomness.length} round{b().randomness.length === 1 ? '' : 's'}):</div>
                        <div class="font-mono break-all text-text-muted max-h-24 overflow-y-auto">
                          <For each={b().randomness}>{(r, i) => <div>{rounds()[i()]}: {r}</div>}</For>
                        </div>
                        <div class="text-text-muted pt-1">Derived seed ({b().derivedSeed.length / 2} bytes):</div>
                        <div class="font-mono break-all text-text-muted max-h-16 overflow-y-auto">{b().derivedSeed}</div>
                      </div>
                    )}
                  </Show>

                  {/* Independent fetch */}
                  <div class="space-y-1">
                    <div class="text-text-secondary font-medium">Fetch a round yourself</div>
                    <div class="font-mono break-all text-text-muted">
                      curl https://api.drand.sh/v2/chains/{c().beacon.chainHash}/rounds/{anchorRound()}
                    </div>
                  </div>

                  {/* Canonical JSON */}
                  <div class="space-y-1">
                    <div class="text-text-secondary font-medium">Full contract (canonical JSON)</div>
                    <pre class="p-2 bg-bg-primary rounded text-[10px] overflow-x-auto whitespace-pre-wrap break-all max-h-48 overflow-y-auto">{canonicalize(c())}</pre>
                    <button class="text-accent-blue hover:underline" onClick={() => flashCopy('json', canonicalize(c()))}>
                      {copied() === 'json' ? 'Copied!' : 'Copy JSON'}
                    </button>
                  </div>
                </div>
              </details>

              {/* The coordinates as text — the map is a rendering, this is the data */}
              <Show when={shownTargets()}>
                {ts => (
                  <Section>
                    <div class="space-y-1.5">
                      <div class="flex items-center justify-between gap-2">
                        <div class="text-xs font-semibold text-text-secondary">
                          {isExample() ? 'Example coordinates — not the real round' : 'Drawn coordinates'}
                        </div>
                        <button
                          class="text-[11px] text-accent-blue hover:underline flex-shrink-0"
                          onClick={() => flashCopy('coords', coordListText(ts()))}
                        >
                          {copied() === 'coords' ? 'Copied!' : 'Copy all'}
                        </button>
                      </div>
                      <div class="rounded-lg border border-white/10 divide-y divide-white/5 max-h-56 overflow-y-auto">
                        <For each={ts()}>
                          {(t, i) => (
                            <div class="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
                              <span class="font-mono">
                                {i() + 1}. {t.coord.lat.toFixed(5)}, {t.coord.lng.toFixed(5)}
                                <Show when={t.lineEnd}>{le => <> → {le().lat.toFixed(5)}, {le().lng.toFixed(5)}</>}</Show>
                                <Show when={t.radius != null}> · r {Math.round(t.radius!)} km</Show>
                              </span>
                              <a
                                class="text-accent-blue hover:underline flex-shrink-0"
                                target="_blank" rel="noopener"
                                href={`https://www.google.com/maps?q=${t.coord.lat},${t.coord.lng}`}
                              >map ↗</a>
                            </div>
                          )}
                        </For>
                      </div>
                    </div>
                  </Section>
                )}
              </Show>
            </>
            );
          }}
        </Show>
      </div>

      {/* ══ Map column ══ */}
      <div class="relative flex-1 min-h-[300px]">
        <Map flyToBounds={flyBounds()} showNavigationControl={true}>
          <Show when={shownTargets()}>
            {ts => (
              <>
                <BatchedArcLayer id="verify-arcs" arcs={arcsFor(ts(), isExample() ? EXAMPLE_BLUE : TARGET_RED)} width={2} opacity={0.8} />
                <BatchedMarkerLayer id="verify-markers" markers={markersFor(ts(), isExample() ? EXAMPLE_BLUE : TARGET_RED)} />
              </>
            )}
          </Show>
        </Map>

        {/* Verified ribbon on the map itself */}
        <Show when={targets()}>
          <div class="absolute top-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-accent-green/90 text-black text-xs font-semibold px-3 py-1 rounded-full shadow-lg">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7" />
            </svg>
            Verified
          </div>
        </Show>

        {/* EXAMPLE watermark — impossible to miss in a screenshot */}
        <Show when={isExample()}>
          <div class="pointer-events-none absolute inset-0 overflow-hidden flex items-center justify-center">
            <div class="text-white/15 font-black uppercase tracking-widest -rotate-[30deg] text-center leading-none select-none"
                 style={{ 'font-size': 'clamp(2rem, 9vw, 7rem)' }}>
              Example<br />not the real round
            </div>
          </div>
          <div class="absolute top-3 left-1/2 -translate-x-1/2 bg-accent-orange/90 text-black text-xs font-semibold px-3 py-1 rounded-full shadow-lg">
            Example draw — random seed, not the committed round
          </div>
        </Show>
      </div>
    </div>
  );
}

export default Verify;
