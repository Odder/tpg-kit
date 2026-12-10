/**
 * OfflineVerify.tsx — the downloadable, self-contained Fair Draw verifier.
 *
 * Bundled into a single verify.html (all JS/CSS inlined) so anyone can save it
 * BEFORE a draw and trust that the verification code can't be swapped later. It
 * imports the exact same @tpg-kit/fairdraw + generator as the live site, so it runs
 * the identical algorithm — never a reimplementation.
 *
 * Non-technical first: a state-driven status hero tells the visitor exactly
 * where things stand (waiting → live progress → verified), with the full
 * technical proof one expander away. When there's no connection the page shows
 * a clear AIRGAP MODE badge — running offline is a feature here, not an error.
 *
 * Router-free, store-free, MapLibre-free: the map is a light inline SVG so the
 * file stays small and works offline.
 */

import type { JSX } from '@solidjs/web';
import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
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
import { getContract } from './stored-draws';
import { describeContract, workOutContract } from '@tpg-kit/fairdraw';
import { verifyRoundForTime, QUICKNET } from '@tpg-kit/fairdraw';
import { ManualBeacon } from '@tpg-kit/widgets';
import { AirgapBadge } from '@tpg-kit/widgets';
import { EntropyProgress } from '@tpg-kit/widgets';
import { WORLD_OUTLINE_PATH, WORLD_OUTLINE_W, WORLD_OUTLINE_H } from './world-outline';
import { greatCircleSegments } from '@tpg-kit/geo';
import type { Coordinate } from '@tpg-kit/base';
import type { GeneratedTarget } from '@tpg-kit/targets';

type StepStatus = 'pending' | 'ok' | 'fail';
interface Step { label: string; status: StepStatus; }

const RED = '#ef4444';
const BLUE = '#3b82f6';

/**
 * Something from outside as a contract: its first fields, then everything the page works out from a
 * contract as it shows it (workOutContract), once, before the page takes it. Throws for what isn't
 * one, in the caller's `try`, where the page says so in its own words. Thrown while the page renders
 * instead, it would stop Solid for good, with nothing on screen.
 */
function asContract(value: unknown): FairDrawContract {
  const c = value as FairDrawContract | null;
  if (!c?.generation || !c?.target?.drawTimeUtc) throw new Error('Not a Fair Draw contract.');
  workOutContract(c);
  return c;
}

/** The page's line for a text, a file or a link that holds no contract. */
const invalidContract = (e: unknown) => `Invalid contract JSON: ${(e as Error).message}`;

/**
 * What's baked into the file itself, parsed — the verify page fills the
 * #fairdraw-contract placeholder at download time, so the saved file verifies
 * that exact draw with no network beyond drand. Null for a file nobody filled
 * (the placeholder is `null`).
 */
function readEmbedded(): unknown {
  const text = document.getElementById('fairdraw-contract')?.textContent;
  return text ? JSON.parse(text) : null;
}

/**
 * What the file opens with: the contract baked into it, else the one in its address
 * (`#contract=<base64>`), and a draw's code (`?c=` / `#c=`). Each contract is worked out before it
 * is taken, as a paste is. One that isn't a contract is left out, and the next source is tried; with
 * no contract from either, `error` is the page's line for the last one that wasn't.
 */
function readParams(): { code: string | null; contract: FairDrawContract | null; error: string | null } {
  const search = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  const code = search.get('c') ?? hash.get('c');
  const b64 = search.get('contract') ?? hash.get('contract');
  let error: string | null = null;
  try {
    const embedded = readEmbedded();
    if (embedded !== null) return { code, contract: asContract(embedded), error: null };
  } catch (e) { error = invalidContract(e); }
  try {
    if (b64) return { code, contract: asContract(JSON.parse(decodeURIComponent(escape(atob(b64))))), error: null };
  } catch (e) { error = invalidContract(e); }
  return { code, contract: null, error };
}

/** Equirectangular lng/lat → x/y in a WxH viewport. */
const projX = (lng: number, w: number) => ((lng + 180) / 360) * w;
const projY = (lat: number, h: number) => ((90 - lat) / 180) * h;

/** A line target's great-circle path as SVG polyline point strings (split at the antimeridian). */
function arcPolylines(a: Coordinate, b: Coordinate, w: number, h: number): string[] {
  return greatCircleSegments(a, b, { minPoints: 64 }).map(seg =>
    seg.map(([lng, lat]) => `${projX(lng, w).toFixed(1)},${projY(lat, h).toFixed(1)}`).join(' ')
  );
}

function MiniMap(props: { targets: GeneratedTarget[]; example: boolean }) {
  const W = WORLD_OUTLINE_W, H = WORLD_OUTLINE_H;
  const color = () => (props.example ? BLUE : RED);
  return (
    <div class="relative">
      <svg viewBox={`0 0 ${W} ${H}`} class="w-full rounded-lg bg-[#0b1020] border border-white/10">
        {/* land silhouette — baked in, no tiles to fetch offline */}
        <path d={WORLD_OUTLINE_PATH} fill="#1b2a4a" stroke="#2c3f66" stroke-width="0.5" />
        {/* graticule */}
        <For each={[-120, -60, 0, 60, 120]}>{lng => <line x1={projX(lng, W)} y1={0} x2={projX(lng, W)} y2={H} stroke="#1e2a44" stroke-width="1" />}</For>
        <For each={[-60, -30, 0, 30, 60]}>{lat => <line x1={0} y1={projY(lat, H)} x2={W} y2={projY(lat, H)} stroke="#1e2a44" stroke-width="1" />}</For>
        <line x1={projX(0, W)} y1={0} x2={projX(0, W)} y2={H} stroke="#2a3a5a" stroke-width="1" />
        <line x1={0} y1={projY(0, H)} x2={W} y2={projY(0, H)} stroke="#2a3a5a" stroke-width="1" />
        {/* line targets follow the real great-circle geodesic */}
        <For each={props.targets.filter(t => t.lineEnd)}>
          {t => (
            <For each={arcPolylines(t.coord, t.lineEnd!, W, H)}>
              {pts => <polyline points={pts} fill="none" stroke={color()} stroke-width="1.5" opacity="0.8" />}
            </For>
          )}
        </For>
        {/* target dots */}
        <For each={props.targets.flatMap(t => (t.lineEnd ? [t.coord, t.lineEnd] : [t.coord]))}>
          {c => <circle cx={projX(c.lng, W)} cy={projY(c.lat, H)} r="4" fill={color()} stroke="#fff" stroke-width="1" />}
        </For>
      </svg>
      <Show when={props.example}>
        <div class="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div class="text-white/15 font-black uppercase tracking-widest -rotate-[24deg] text-center leading-none"
               style={{ 'font-size': 'clamp(1.5rem, 7vw, 4rem)' }}>
            Example<br />not the real round
          </div>
        </div>
      </Show>
      <Show when={!props.example && props.targets.length > 0}>
        <div class="absolute top-2 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-accent-green/90 text-black text-[11px] font-semibold px-2.5 py-0.5 rounded-full shadow">
          ✓ Verified — the real round
        </div>
      </Show>
    </div>
  );
}

/** A soft section box. */
function Section(props: { children: JSX.Element; class?: string }) {
  return <div class={`rounded-xl bg-bg-secondary/50 border border-white/10 p-3.5 ${props.class ?? ''}`}>{props.children}</div>;
}

export function OfflineVerify() {
  const initial = readParams();
  const [contract, setContract] = createSignal<FairDrawContract | null>(initial.contract);
  const [error, setError] = createSignal<string | null>(initial.error);
  const [pasteText, setPasteText] = createSignal('');

  // Offline awareness: if there's no connection we can't fetch drand, so drop
  // straight into the manual "paste the round yourself" flow rather than failing.
  const [online, setOnline] = createSignal(navigator.onLine);
  const [manualMode, setManualMode] = createSignal(!navigator.onLine);
  const goOnline = () => setOnline(true);
  const goOffline = () => { setOnline(false); setManualMode(true); };
  onSettled(() => {
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => { window.removeEventListener('online', goOnline); window.removeEventListener('offline', goOffline); };
  });

  const [nowMs, setNowMs] = createSignal(Date.now());
  onSettled(() => {
    const clock = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(clock);
  });

  const [steps, setSteps] = createSignal<Step[]>([]);
  const [verifying, setVerifying] = createSignal(false);
  const [fetchProgress, setFetchProgress] = createSignal<{ done: number; total: number } | null>(null);
  const [targets, setTargets] = createSignal<GeneratedTarget[] | null>(null);
  const [example, setExample] = createSignal<GeneratedTarget[] | null>(null);
  const [beacon, setBeacon] = createSignal<{ round: number; randomness: string[]; derivedSeed: string; relays: string[] } | null>(null);
  const [failReason, setFailReason] = createSignal<string | null>(null);

  // Load by code if provided (fetches the immutable public contract). The last question asked is the
  // one whose answer lands: `asked` counts them, and a paste the page takes while the read is on its
  // way is newer, so the read's answer (a draw, none, or a failure) is then dropped.
  let asked = 0;
  if (!initial.contract && initial.code) {
    const question = ++asked;
    void getContract(initial.code)
      // Worked out before it's taken (as a paste is, below): a stored draw that isn't a contract ends in the catch.
      .then(c => { if (asked !== question) return; if (!c) return void setError(`No draw found for code "${initial.code}".`); workOutContract(c); setContract(c); setError(null); })
      .catch(e => { if (asked === question) setError(`Couldn't load the draw: ${(e as Error).message}`); });
  }

  const specHash = createMemo(() => { const c = contract(); return c ? contractHash(c).hex : null; });
  const rounds = createMemo(() => { const c = contract(); return c ? contractRounds(c) : []; });
  const round = () => rounds()[0] ?? null;
  const anchorRound = () => rounds()[rounds().length - 1] ?? null;
  const roundCount = () => rounds().length;
  // Draw completes only once the LAST (anchor) round is published.
  const drawMs = () => { const c = contract(); return c ? beaconReadyTime(c, QUICKNET) * 1000 : NaN; };
  const ready = () => !!contract() && drawMs() - nowMs() <= 0;
  const countdown = () => {
    const ms = Math.max(0, drawMs() - nowMs());
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const p = (n: number) => n.toString().padStart(2, '0');
    return d > 0 ? `${d}d ${p(h)}:${p(m)}:${p(sec)}` : `${p(h)}:${p(m)}:${p(sec)}`;
  };

  function loadPasted() {
    try {
      // Worked out before it's taken (asContract): a text with a contract's first fields that isn't
      // one throws here, in this try, where the page says so. Taken, it is a newer question than the
      // code's read, if that is still on its way.
      const c = asContract(JSON.parse(pasteText()));
      asked++;
      setContract(c); setError(null);
    } catch (e) { setError(invalidContract(e)); }
  }

  const setStep = (i: number, patch: Partial<Step>) => setSteps(p => p.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));

  async function verify(c: FairDrawContract, manualRandomness?: string[]) {
    const useManual = manualRandomness != null;
    setVerifying(true); setTargets(null); setError(null); setFailReason(null);
    const rs = contractRounds(c);
    const r = rs[0];
    const anchor = rs[rs.length - 1]; // the draw-time round (window ends here)
    const many = rs.length > 1;
    const roundLabel = many ? `rounds ${r}–${anchor}` : `round ${anchor}`;
    const drawUnix = Math.floor(Date.parse(c.target.drawTimeUtc) / 1000);
    setSteps([
      { label: many ? `Round ${anchor} is the draw-time round, mixed with the ${rs.length - 1} before it` : `Round ${anchor} is the first drand round at/after the draw time`, status: 'pending' },
      { label: useManual ? `Randomness you provided (${rs.length} round${many ? 's' : ''})` : `Fetch ${roundLabel} from relays`, status: 'pending' },
      { label: `Derive the seed${many ? ` (${rs.length} rounds)` : ''}`, status: 'pending' },
      { label: 'Recompute the targets', status: 'pending' },
    ]);
    try {
      setStep(0, { status: verifyRoundForTime(anchor, drawUnix, QUICKNET).valid ? 'ok' : 'fail' });
      let randomness: string[]; let relays: string[] = [];
      if (useManual) {
        randomness = manualRandomness!;
        setStep(1, { status: 'ok' });
      } else {
        try {
          const res = await fetchContractBeacon(c, { fetch: (url) => fetch(url), onProgress: (done, total) => setFetchProgress({ done, total }) });
          randomness = res.randomness; relays = res.relays;
        } catch {
          // No connection / relays unreachable → hand off to the manual flow.
          setStep(1, { status: 'fail', label: "Couldn't reach drand — enter the randomness manually below" });
          setManualMode(true);
          setVerifying(false);
          setFetchProgress(null);
          return;
        }
        setStep(1, { status: 'ok', label: `${roundLabel} agreed by ${relays.length} relays` });
      }
      const derivedSeed = bytesToHex(deriveContractSeed(c, randomness));
      setStep(2, { status: 'ok' });
      const result = await runContract(c, randomness);
      setStep(3, { status: 'ok' });
      setBeacon({ round: r, randomness, derivedSeed, relays });
      setTargets(result); setExample(null);
    } catch (e) {
      setSteps(p => p.map(s => (s.status === 'pending' ? { ...s, status: 'fail' } : s)));
      setFailReason((e as Error).message);
    } finally { setVerifying(false); setFetchProgress(null); }
  }

  // Automatic mode: the draw time has passed, there's a connection, and the randomness isn't being
  // entered by hand. The memo holds the contract while it's on (and null otherwise), so the clock's
  // ticks don't reach the effect.
  const automatic = createMemo(() => (ready() && online() && !manualMode() ? contract() : null));
  // The first time automatic mode is on, the file runs the verification itself, once for the page's
  // life: autoRan is the latch, a plain variable. What a run writes (verifying, the targets) is not
  // asked here: the effect would run again for its own run's writes. And it has nothing to say at that
  // moment: before the first automatic run only a run by hand can be going or done, a run by hand
  // needs manual mode, and "back to automatic" is offered only while nothing runs and nothing is drawn.
  let autoRan = false;
  createEffect(automatic, (c) => {
    if (c && !autoRan) {
      autoRan = true; void verify(c);
    }
  });

  async function runExample() {
    const c = contract(); if (!c) return;
    const fakes = rounds().map(() => bytesToHex(crypto.getRandomValues(new Uint8Array(32))));
    const ex = await runContract(c, fakes);
    setTargets(null); setExample(ex);
  }

  const shown = () => targets() ?? example();
  const isExample = () => !targets() && !!example();
  const failed = () => !verifying() && !targets() && (failReason() !== null);

  return (
    // Same two-column shape as the live verify page: the story on the left,
    // the map owning the right — so the saved file feels like the same tool.
    <div class="min-h-screen bg-bg-primary text-text-primary flex flex-col md:flex-row">
      {/* ══ Left column — the story ══ */}
      <div class="w-full md:w-[430px] md:h-screen md:overflow-y-auto md:flex-shrink-0 border-r border-white/10 p-4 space-y-3">
        {/* Header */}
        <header class="space-y-0.5 pb-1">
          <h1 class="text-lg font-semibold flex items-center gap-2">
            <svg class="w-5 h-5 text-accent-green flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
            </svg>
            Fair Draw
            <span class="px-2 py-0.5 rounded-full bg-accent-blue/15 text-accent-blue text-[10px] font-semibold uppercase tracking-wide"
                  title="You're running your own saved copy — its code froze at download">
              Local
            </span>
          </h1>
          <p class="text-xs text-text-muted">
            This file's code froze the moment you saved it — nobody can swap it out later. It recomputes
            the round on your device from public randomness. Same inputs, same result — always.
          </p>
        </header>

        {/* Airgap badge — shown whenever offline, however far away the draw is */}
        <Show when={!online()}>
          <AirgapBadge />
        </Show>

        <Show when={error()}>
          <div class="text-xs text-accent-red bg-accent-red/10 border border-accent-red/30 rounded-lg px-3 py-2">{error()}</div>
        </Show>

        {/* No contract → paste */}
        <Show when={!contract()}>
          <Section>
            <div class="space-y-2">
              <p class="text-xs text-text-secondary">
                Paste the draw's contract to verify it (or open this file via a draw's verify link).
              </p>
              <textarea class="w-full h-40 px-3 py-2 bg-bg-tertiary border border-white/10 rounded-lg text-xs font-mono"
                        placeholder="Paste Fair Draw contract JSON…" value={pasteText()} onInput={e => setPasteText(e.currentTarget.value)} />
              <button class="w-full py-2 rounded-lg bg-accent-blue text-white text-sm font-medium" onClick={loadPasted}>Load contract</button>
            </div>
          </Section>
        </Show>

        <Show when={contract()}>
          {c => (
            <>
              {/* ── STATUS HERO ── */}
              <Section class={targets() ? '!border-accent-green/40 !bg-accent-green/5' : failed() ? '!border-accent-red/40 !bg-accent-red/5' : ''}>
                <Show
                  when={ready()}
                  fallback={
                    <div class="space-y-3">
                      <div class="text-center py-1">
                        <div class="text-[11px] text-text-muted uppercase tracking-wide">Draw locked · fires in</div>
                        <div class="text-4xl font-mono tabular-nums py-0.5">{countdown()}</div>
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
                          This device just recomputed all {drawn().length} target{drawn().length === 1 ? '' : 's'} from the
                          public randomness — they match exactly what the committed rules dictate.
                        </p>
                      </div>
                    </div>
                    )}
                  </Show>

                  {/* Verifying */}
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
                      <p class="text-[11px] text-text-secondary">{failReason()}</p>
                      <button class="w-full py-1.5 rounded-lg bg-bg-tertiary border border-white/10 text-xs" onClick={() => { setSteps([]); setFailReason(null); }}>
                        Try again
                      </button>
                    </div>
                  </Show>

                  {/* Ready, idle */}
                  <Show when={!targets() && !verifying() && !failed()}>
                    <Show
                      when={manualMode()}
                      fallback={
                        <div class="space-y-1.5">
                          <button class="w-full py-2 rounded-lg bg-accent-blue text-white text-sm font-medium" onClick={() => verify(c())}>
                            Verify the draw
                          </button>
                          <button class="w-full text-[11px] text-text-muted hover:text-accent-blue" onClick={() => setManualMode(true)}>
                            No connection? Enter the randomness yourself
                          </button>
                        </div>
                      }
                    >
                      <ManualBeacon rounds={rounds()} chainHash={c().beacon.chainHash} offline={!online()} busy={verifying()} onVerify={r => verify(c(), r)} />
                      <Show when={online()}>
                        <button class="w-full text-[11px] text-text-muted hover:text-accent-blue pt-1" onClick={() => { setManualMode(false); setSteps([]); }}>
                          ← back to automatic
                        </button>
                      </Show>
                    </Show>
                  </Show>
                </Show>
              </Section>

              {/* The coordinates as text — the map is a rendering, this is the data */}
              <Show when={shown()}>
                {ts => (
                  <div class="space-y-1.5">
                    <div class="text-xs font-semibold text-text-secondary">
                      {isExample() ? 'Example coordinates — not the real round' : 'Drawn coordinates'}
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
                            <a class="text-accent-blue hover:underline flex-shrink-0" target="_blank" rel="noopener"
                               href={`https://www.google.com/maps?q=${t.coord.lat},${t.coord.lng}`}>map ↗</a>
                          </div>
                        )}
                      </For>
                    </div>
                  </div>
                )}
              </Show>

              {/* What's being drawn + try it out */}
              <div class="space-y-3">
                <Section>
                  <div class="space-y-2">
                    <div class="text-xs font-semibold text-text-secondary">What this draw generates</div>
                    <ul class="text-xs space-y-1">
                      <For each={describeContract(c())}>{b => <li class="flex gap-2"><span class="text-accent-blue flex-shrink-0">•</span><span>{b}</span></li>}</For>
                    </ul>
                    <div class="text-[11px] text-text-muted pt-1.5 border-t border-white/5 space-y-0.5">
                      <div>Draws <span class="text-text-secondary">{new Date(drawMs()).toUTCString()}</span></div>
                      <div>Powered by {roundCount() > 1 ? `${roundCount()} rolls` : 'one roll'} of the drand public beacon</div>
                      <div>Draw note: <span class="text-text-secondary">{c().seed || '(none)'}</span></div>
                    </div>
                  </div>
                </Section>
                <Section>
                  <div class="space-y-2">
                    <div class="text-xs font-semibold text-text-secondary">Curious what it could look like?</div>
                    <p class="text-[11px] text-text-muted">
                      Run the same rules with made-up randomness to feel the distribution — clearly watermarked,
                      never the real round.
                    </p>
                    <button class="w-full py-1.5 rounded-lg bg-bg-tertiary border border-white/10 text-xs" onClick={() => void runExample()}>
                      Show an example draw
                    </button>
                  </div>
                </Section>
              </div>

              {/* How is this fair? */}
              <details class="rounded-xl bg-bg-secondary/30 border border-white/10 px-3.5 py-2.5">
                <summary class="cursor-pointer text-xs font-semibold text-text-secondary">How can I trust this?</summary>
                <ol class="mt-2 space-y-2 text-[11px] text-text-secondary">
                  <li class="flex gap-2">
                    <span class="text-accent-blue font-semibold flex-shrink-0">1.</span>
                    <span><span class="text-text-primary">The rules were locked first.</span> The draw above was committed — and fingerprinted — before the draw time. Changing even one number changes the fingerprint.</span>
                  </li>
                  <li class="flex gap-2">
                    <span class="text-accent-blue font-semibold flex-shrink-0">2.</span>
                    <span><span class="text-text-primary">The dice are public.</span> The randomness comes from drand, a beacon run by independent organisations (Cloudflare, EPFL and others). Nobody can predict or steer it.</span>
                  </li>
                  <li class="flex gap-2">
                    <span class="text-accent-blue font-semibold flex-shrink-0">3.</span>
                    <span><span class="text-text-primary">This file is yours.</span> You saved it before the draw; its code can't change. It recomputes the coordinates locally — in airgap mode it makes zero network requests.</span>
                  </li>
                </ol>
              </details>

              {/* The full proof */}
              <details class="rounded-xl bg-bg-secondary/30 border border-white/10 px-3.5 py-2.5">
                <summary class="cursor-pointer text-xs font-semibold text-text-secondary">The full proof (technical)</summary>
                <div class="mt-2 space-y-3 text-[11px]">
                  <div class="space-y-1">
                    <div class="text-text-secondary font-medium">Commitment (spec hash)</div>
                    <div class="font-mono break-all text-text-muted">{specHash()}</div>
                  </div>
                  <div class="space-y-1">
                    <div class="text-text-secondary font-medium">Beacon rounds</div>
                    <div class="text-text-muted">
                      {roundCount() > 1
                        ? `${roundCount()} consecutive rounds, ${round()}–${anchorRound()} — the last one is the draw-time round`
                        : `round ${anchorRound()}`}
                      {' · '}chain <span class="font-mono">{c().beacon.chainHash.slice(0, 12)}…</span>
                    </div>
                    <a class="text-accent-blue hover:underline" target="_blank" rel="noopener"
                       href={`https://api.drand.sh/v2/chains/${c().beacon.chainHash}/rounds/${anchorRound()}`}>
                      Fetch round {anchorRound()} raw ↗
                    </a>
                  </div>
                  <Show when={steps().length > 0}>
                    <div class="space-y-1">
                      <div class="text-text-secondary font-medium">Verification steps</div>
                      <ul class="space-y-1">
                        {/* A step is its place in the list: a row stays, and its mark and its words follow the step. */}
                        <For each={steps()} keyed={false}>
                          {s => (
                            <li class="flex items-start gap-2">
                              <span class={s().status === 'ok' ? 'text-accent-green' : s().status === 'fail' ? 'text-accent-red' : 'text-text-muted'}>
                                {s().status === 'ok' ? '✓' : s().status === 'fail' ? '✗' : '○'}
                              </span>
                              <span class="text-text-secondary">{s().label}</span>
                            </li>
                          )}
                        </For>
                      </ul>
                    </div>
                  </Show>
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
                  <div class="space-y-1">
                    <div class="text-text-secondary font-medium">Full contract (canonical JSON)</div>
                    <pre class="p-2 bg-bg-primary rounded text-[10px] overflow-x-auto whitespace-pre-wrap break-all max-h-48 overflow-y-auto">{canonicalize(c())}</pre>
                  </div>
                </div>
              </details>
            </>
          )}
        </Show>
      </div>

      {/* ══ Map column — the world is always there; targets land on it ══ */}
      <div class="flex-1 min-h-[320px] md:h-screen flex items-center justify-center p-4">
        <div class="w-full max-w-5xl">
          <MiniMap targets={shown() ?? []} example={isExample()} />
        </div>
      </div>
    </div>
  );
}
