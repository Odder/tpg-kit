// Celebration confetti for concluded boards — a staged sequence, not one bang.
//
// Fired from the PODIUM (the anchor element): side cannons at its base, a
// gold burst over the champion, follow-up pops, and a final flourish. Zero
// dependencies: a fixed fullscreen canvas (through a Portal — lb-reveal leaves
// a transform on the tab's ancestor, which would trap position:fixed) runs one
// rAF loop until the last particle settles, then removes itself. Fires once
// per page load per board (module-level guard, so hopping between tabs doesn't
// re-explode) and never for viewers who asked for reduced motion.

import { Portal } from '@solidjs/web';
import { createSignal, onSettled, Show } from 'solid-js';

/** Site palette + gold — reads as celebration, not noise. */
const COLORS = ['#fbbf24', '#f59e0b', '#3b82f6', '#a855f7', '#22c55e', '#ef4444', '#ec4899', '#eab308'];
/** Gold-heavy mix for the burst over the winner. */
const GOLDS = ['#fbbf24', '#f59e0b', '#fde68a', '#eab308', '#fff7cc'];

const DELAY_MS = 700;
const MAX_RUNTIME_MS = 9000;

/** Boards celebrated this page load (keyed by the snapshot's bake stamp). */
const fired = new Set<number>();

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  rot: number;
  vrot: number;
  color: string;
  /** ms of life left — drives the individual fade-out. */
  life: number;
}

interface Burst {
  /** ms after the sequence starts. */
  at: number;
  x: number;
  y: number;
  /** Launch direction (radians; -PI/2 = straight up). */
  angle: number;
  /** Half-cone around the angle. */
  spread: number;
  count: number;
  power: number;
  colors: string[];
}

function spawn(particles: Particle[], b: Burst) {
  for (let i = 0; i < b.count; i++) {
    const angle = b.angle + (Math.random() - 0.5) * 2 * b.spread;
    const speed = b.power * (0.5 + Math.random() * 0.75);
    particles.push({
      x: b.x,
      y: b.y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      w: 5 + Math.random() * 5,
      h: 3 + Math.random() * 4,
      rot: Math.random() * Math.PI,
      vrot: (Math.random() - 0.5) * 0.5,
      color: b.colors[Math.floor(Math.random() * b.colors.length)],
      life: 2600 + Math.random() * 1400,
    });
  }
}

/**
 * The celebration script, staged around the podium's on-screen box: cannons at
 * its feet, gold over the champion's (centre) step, echoes, then a finale.
 */
function schedule(rect: { left: number; right: number; top: number; bottom: number }): Burst[] {
  const cx = (rect.left + rect.right) / 2;
  const width = rect.right - rect.left;
  const UP = -Math.PI / 2;
  return [
    // Opening: both cannons at the podium's base, angled up-and-inwards.
    { at: 0, x: rect.left + width * 0.06, y: rect.bottom, angle: UP + 0.5, spread: 0.35, count: 80, power: 19, colors: COLORS },
    { at: 0, x: rect.right - width * 0.06, y: rect.bottom, angle: UP - 0.5, spread: 0.35, count: 80, power: 19, colors: COLORS },
    // Gold shower over the champion.
    { at: 500, x: cx, y: rect.top + 30, angle: UP, spread: Math.PI, count: 110, power: 11, colors: GOLDS },
    // Echo pops over the silver and bronze steps.
    { at: 1050, x: rect.left + width * 0.25, y: rect.top + 60, angle: UP, spread: 0.9, count: 45, power: 10, colors: COLORS },
    { at: 1250, x: rect.right - width * 0.25, y: rect.top + 60, angle: UP, spread: 0.9, count: 45, power: 10, colors: COLORS },
    // Second cannon volley, a little softer.
    { at: 1900, x: rect.left + width * 0.06, y: rect.bottom, angle: UP + 0.45, spread: 0.3, count: 55, power: 16, colors: COLORS },
    { at: 1900, x: rect.right - width * 0.06, y: rect.bottom, angle: UP - 0.45, spread: 0.3, count: 55, power: 16, colors: COLORS },
    // Finale: one big gold-and-everything burst above it all.
    { at: 2800, x: cx, y: rect.top, angle: UP, spread: Math.PI, count: 140, power: 14, colors: [...COLORS, ...GOLDS] },
  ];
}

export function Confetti(props: { fireKey: number; anchor?: () => HTMLElement | null | undefined }) {
  let canvas: HTMLCanvasElement | undefined;
  let raf = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // Already celebrated this page load (or reduced motion) → render nothing at
  // all, not even the inert canvas. Decided once, as the tab settles: fine,
  // since a remount is exactly the "came back to the tab" case.
  const [celebrating, setCelebrating] = createSignal(false);

  // The sequence is a timer and one rAF loop, outside Solid: started here,
  // stopped with the tab.
  onSettled(() => {
    if (fired.has(props.fireKey) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    fired.add(props.fireKey);
    setCelebrating(true);

    timer = setTimeout(() => {
      const el = canvas;
      if (!el) return;
      const ctx = el.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = window.innerWidth;
      const H = window.innerHeight;
      el.width = W * dpr;
      el.height = H * dpr;
      ctx.scale(dpr, dpr);

      // Stage the sequence around the podium; fall back to the lower half of
      // the viewport when the anchor isn't there (shouldn't happen, but a
      // missing ref must not cancel the party).
      const box = props.anchor?.()?.getBoundingClientRect();
      const rect =
        box && box.width > 0
          ? { left: Math.max(0, box.left), right: Math.min(W, box.right), top: Math.max(0, box.top), bottom: Math.min(H, box.bottom) }
          : { left: 0, right: W, top: H * 0.35, bottom: H };
      const bursts = schedule(rect);

      const particles: Particle[] = [];
      const start = performance.now();
      let nextBurst = 0;
      let last = start;

      const tick = (now: number) => {
        const elapsed = now - start;
        const dt = Math.min(32, now - last);
        last = now;

        while (nextBurst < bursts.length && bursts[nextBurst].at <= elapsed) {
          spawn(particles, bursts[nextBurst]);
          nextBurst++;
        }

        ctx.clearRect(0, 0, W, H);
        let alive = 0;
        for (const p of particles) {
          p.life -= dt;
          if (p.life <= 0 || p.y > H + 30) continue;
          alive++;
          p.vy += 0.42 * (dt / 16.7); // gravity
          p.vx *= 0.985; // drag
          p.vy *= 0.985;
          p.vx += Math.sin((p.rot + p.y) * 0.05) * 0.06; // flutter
          p.x += p.vx * (dt / 16.7);
          p.y += p.vy * (dt / 16.7);
          p.rot += p.vrot;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.globalAlpha = Math.min(1, p.life / 700); // each piece fades out on its own
          ctx.fillStyle = p.color;
          // Spin around the long axis: scale the height for a tumbling look.
          ctx.fillRect(-p.w / 2, (-p.h / 2) * Math.cos(p.rot * 3), p.w, p.h * Math.cos(p.rot * 3));
          ctx.restore();
        }

        const done = nextBurst >= bursts.length && alive === 0;
        if (done || elapsed > MAX_RUNTIME_MS) {
          el.remove();
          return;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, DELAY_MS);

    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  });

  return (
    <Show when={celebrating()}>
      <Portal>
        <canvas ref={canvas} class="fixed inset-0 z-50 pointer-events-none" style={{ width: '100vw', height: '100vh' }} aria-hidden="true" />
      </Portal>
    </Show>
  );
}
