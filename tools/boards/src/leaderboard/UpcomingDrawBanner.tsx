import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { siteApi, siteFetch } from '@tpg-kit/shell/api';
import { link, toolLinkOptions } from '@tpg-kit/shell';
import { runContract, fetchContractBeacon, type FairDrawContract } from '@tpg-kit/fairdraw';
import { EntropyProgress } from '@tpg-kit/widgets';
import { buildTargetsMapUrl } from '@tpg-kit/format';
import { formatCoordinate, googleMapsUrl } from '@tpg-kit/geo';
import { copyToClipboard } from '@tpg-kit/browser';
import type { GeneratedTarget } from '@tpg-kit/targets';
import type { UpcomingDraw } from '@tpg-kit/board';
import { formatDistance } from '@tpg-kit/shell/settings';

/**
 * The public board's live pulse for a committed Fair Draw round.
 *
 * Before the draw time: a ticking countdown (pure client-side clock math — no
 * polling). The moment it hits zero the board REVEALS THE DRAW ITSELF: it
 * fetches the committed contract + the public beacon and recomputes the targets
 * right here — the identical deterministic pipeline the verifier runs — so
 * players see what they're aiming at the second it exists, without waiting for
 * the host to republish. Once the host does republish with the scored round,
 * `upcoming` leaves the snapshot and this component disappears.
 */
export function UpcomingDrawBanner(props: { upcoming: UpcomingDraw }) {
  const [nowMs, setNowMs] = createSignal(Date.now());

  const drawMs = () => Date.parse(props.upcoming.drawTimeUtc);
  const msLeft = () => drawMs() - nowMs();

  // ── The live reveal ──
  const [phase, setPhase] = createSignal<'waiting' | 'drawing' | 'drawn' | 'unavailable'>('waiting');
  const [progress, setProgress] = createSignal<{ done: number; total: number } | null>(null);
  const [contract, setContract] = createSignal<FairDrawContract | null>(null);
  const [targets, setTargets] = createSignal<GeneratedTarget[]>([]);
  const [copied, setCopied] = createSignal(false);
  let disposed = false;
  // The clock is a timer, outside Solid: started once the banner is up, stopped with it (and a reveal
  // on its way then drops what it finds).
  onSettled(() => {
    const clock = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      clearInterval(clock);
      disposed = true;
    };
  });

  const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

  async function reveal(code: string) {
    setPhase('drawing');
    try {
      const c = await siteApi().fairdraw.get(code);
      if (!c) throw new Error('contract unavailable');
      setContract(c);
      // The last rounds land right at the draw time — retry briefly to ride out
      // clock skew and relay propagation instead of flashing a failure.
      let randomness: string[] | null = null;
      for (let attempt = 0; attempt < 8 && !disposed; attempt++) {
        try {
          const res = await fetchContractBeacon(c, { fetch: (url) => siteFetch()(url), onProgress: (done, total) => setProgress({ done, total }) });
          randomness = res.randomness;
          break;
        } catch {
          await sleep(3000);
        }
      }
      if (!randomness) throw new Error('beacon unavailable');
      const drawn = await runContract(c, randomness);
      if (disposed) return;
      setTargets(drawn);
      setPhase('drawn');
    } catch {
      if (!disposed) setPhase('unavailable');
    } finally {
      setProgress(null);
    }
  }

  // Fire the reveal the moment the countdown crosses zero (or immediately, when
  // the page is opened after the draw time). Exactly once.
  let started = false;
  const due = createMemo(() => msLeft() <= 0);
  createEffect(
    () => (due() ? props.upcoming.code : undefined),
    (code) => {
      if (code && !started) {
        started = true;
        void reveal(code);
      }
    },
  );

  /** Adaptive: "3d 04:12:09" → "04:12:09" → "12:09". */
  const countdown = () => {
    const s = Math.max(0, Math.floor(msLeft() / 1000));
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const p = (n: number) => n.toString().padStart(2, '0');
    if (d > 0) return `${d}d ${p(h)}:${p(m)}:${p(sec)}`;
    if (h > 0) return `${p(h)}:${p(m)}:${p(sec)}`;
    return `${p(m)}:${p(sec)}`;
  };

  /** The draw's page on verify (link()): none when the site has no verify, and the link's words show as text. */
  const verifyHref = () => link('verify:verify', { c: props.upcoming.code! }) ?? undefined;

  const targetText = (t: GeneratedTarget) =>
    `${formatCoordinate(t.coord.lat, t.coord.lng, 5)}${t.lineEnd ? ` → ${formatCoordinate(t.lineEnd.lat, t.lineEnd.lng, 5)}` : ''}${t.radius != null ? ` (r ${formatDistance(t.radius, { decimals: 0 })})` : ''}`;

  async function copyAll() {
    if (await copyToClipboard(targets().map(targetText).join('\n'))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  }

  const mapUrl = () => {
    const c = contract();
    return c && targets().length > 0 ? buildTargetsMapUrl(targets(), c.generation, window.location.origin, toolLinkOptions()) : '';
  };

  return (
    <div class="lb-reveal rounded-xl border border-accent-blue/25 bg-accent-blue/[0.07] px-3.5 py-2.5" style={{ '--lb-delay': '60ms' }}>
      {/* ── Waiting: the ticking countdown ── */}
      <Show when={msLeft() > 0}>
        <div class="flex items-center justify-between gap-3">
          <span class="flex items-center gap-2.5 min-w-0">
            <span class="lb-live shrink-0" />
            <span class="text-xs text-text-secondary truncate">
              Next round draws in{' '}
              <span class="font-mono tabular-nums text-text-primary font-semibold">{countdown()}</span>
            </span>
          </span>
          <Show when={props.upcoming.code}>
            <a
              class="shrink-0 text-[11px] text-accent-blue hover:underline"
              href={verifyHref()}
              target="_blank" rel="noopener"
              title="See exactly what will be drawn — and check it yourself"
            >
              See the setup ↗
            </a>
          </Show>
        </div>
      </Show>

      <Show when={msLeft() <= 0}>
        {/* ── Drawing: live progress the moment the timer hits zero ── */}
        <Show when={phase() === 'drawing'}>
          <div class="space-y-1.5">
            <div class="flex items-center gap-2.5">
              <div class="w-3.5 h-3.5 border-2 border-accent-blue border-t-transparent rounded-full animate-spin shrink-0" />
              <span class="text-xs text-text-secondary">Drawing the round from public randomness…</span>
            </div>
            <Show when={progress()}>
              <EntropyProgress rounds={[]} nowMs={nowMs()} fetching={progress()} />
            </Show>
          </div>
        </Show>

        {/* ── Drawn: the targets, the moment they exist ── */}
        <Show when={phase() === 'drawn'}>
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs text-text-secondary">
                <span class="text-accent-green font-semibold">Next round's coords are up</span>
                <span class="text-text-muted"> — this is what you're aiming for next.</span>
              </span>
              <div class="flex items-center gap-2 shrink-0 text-[11px]">
                <button class="text-accent-blue hover:underline" onClick={() => void copyAll()}>
                  {copied() ? 'Copied!' : 'Copy'}
                </button>
                <Show when={mapUrl()}>
                  <a class="text-accent-blue hover:underline" href={mapUrl()} target="_blank" rel="noopener">Map ↗</a>
                </Show>
                <Show when={props.upcoming.code}>
                  <a class="text-text-muted hover:text-accent-blue" href={verifyHref()} target="_blank" rel="noopener">
                    verify
                  </a>
                </Show>
              </div>
            </div>
            <div class="rounded-lg bg-bg-primary/50 border border-white/10 divide-y divide-white/5">
              <For each={targets()}>
                {(t, i) => (
                  <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
                    <span class="font-mono text-text-primary truncate">
                      <Show when={targets().length > 1}><span class="text-text-muted">{i() + 1}. </span></Show>
                      {targetText(t)}
                    </span>
                    <a class="text-accent-blue hover:underline shrink-0 text-[11px]" href={googleMapsUrl(t.coord.lat, t.coord.lng)} target="_blank" rel="noopener">
                      maps ↗
                    </a>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>

        {/* ── Unavailable: quiet fallback, never a broken-looking board ── */}
        <Show when={phase() === 'unavailable' || (phase() === 'waiting' && !props.upcoming.code)}>
          <div class="flex items-center gap-2.5">
            <span class="lb-live shrink-0" />
            <span class="text-xs text-text-secondary">
              The next round has been drawn — results land here shortly.
              <Show when={props.upcoming.code}>
                {' '}<a class="text-accent-blue hover:underline" href={verifyHref()} target="_blank" rel="noopener">Watch the draw ↗</a>
              </Show>
            </span>
          </div>
        </Show>
      </Show>
    </div>
  );
}
