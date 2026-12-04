// One colouring model for both the map and the network view: what colour each
// person is drawn in, and how strongly, for whatever's being looked at.
//
// Data colours are validated for the dark surface (dataviz validator):
// - islands: three categorical slots, then everything else folds into one
//   neutral — a map is an all-pairs chart, so more hues wouldn't stay apart;
// - hops: one blue ordinal ramp, light (near) to dark (far).

import { createMemo } from 'solid-js';
import type { Connections } from './state';

export const ISLAND_COLORS = ['#3987e5', '#d95926', '#199e70'];
export const OTHER_ISLAND = '#9a9aa6';
export const LONER = '#55555f';
/** Hops 1, 2, 3, 4, 5, 6+ from someone. */
export const RIPPLE = ['#cde2fb', '#9ec5f4', '#6da7ec', '#3987e5', '#256abf', '#184f95'];
export const SELF = '#ffffff';
export const FROM_COLOR = '#3987e5';
export const TO_COLOR = '#d95926';
export const CHAIN_COLOR = '#e2e8f0';
export const CONNECTOR_COLOR = '#d95926';
/** Status "critical" — the people a connector's absence would strand. */
export const STRANDED_COLOR = '#d03b3b';

export const rippleColor = (hops: number) => (hops <= 0 ? SELF : RIPPLE[Math.min(hops, RIPPLE.length) - 1]);
export const islandColor = (k: number, size: number) => (size <= 1 ? LONER : k < ISLAND_COLORS.length ? ISLAND_COLORS[k] : OTHER_ISLAND);

export interface Paint {
  color: string[];
  /** 0 hides the person entirely. */
  alpha: Float32Array;
  /** People drawn on top / labelled in the network view. */
  emphasis: Set<number>;
  /**
   * The same for map points, where it differs: a person with hundreds of
   * guesses would flood the map in a colour meant to mark one network node.
   */
  pointColor: string[];
  pointAlpha: Float32Array;
}

export function createPaint(c: Connections) {
  // The connector list streams in; only repaint when its membership changes.
  const keyPeople = createMemo(() => (c.connectors()?.ranked ?? []).map((r) => r.person), [], {
    equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]),
  });

  return createMemo<Paint | null>(() => {
    const b = c.graph();
    const p = c.people();
    if (!b || !p) return null;
    const n = p.count;
    const color = new Array<string>(n);
    const alpha = new Float32Array(n);
    const emphasis = new Set<number>();
    let pointColor = color,
      pointAlpha = alpha;
    const view = c.view();

    // With one island in focus the rest go grey, not just faint: thousands of
    // overlapping faint points add up to solid colour again.
    const islands = (focus: number | null) => {
      for (let v = 0; v < n; v++) {
        const k = b.label[v];
        const on = focus === null || k === focus;
        color[v] = on ? islandColor(k, b.sizes[k]) : LONER;
        alpha[v] = on ? 1 : 0.25;
        if (focus !== null && on) emphasis.add(v);
      }
    };

    if (view === 'path') {
      const from = c.from(),
        chain = c.chain(),
        ripple = c.ripple();
      if (from !== null && c.to() !== null) {
        for (let v = 0; v < n; v++) {
          color[v] = LONER;
          alpha[v] = 0.25;
        }
        // The network shows everyone on any of the chains, faintly; the map only
        // the chain on show (their guesses would flood it).
        pointColor = color.slice();
        pointAlpha = alpha.slice();
        for (const layer of c.space()?.layers ?? [])
          for (const v of layer) {
            color[v] = CHAIN_COLOR;
            alpha[v] = 0.5;
          }
        const to = c.to()!;
        for (const [cs, as] of [
          [color, alpha],
          [pointColor, pointAlpha],
        ] as const) {
          for (const v of chain ?? []) {
            cs[v] = CHAIN_COLOR;
            as[v] = 0.9;
          }
          cs[from] = FROM_COLOR;
          as[from] = 1;
          cs[to] = TO_COLOR;
          as[to] = 1;
        }
        for (const v of chain ?? []) emphasis.add(v);
        emphasis.add(from).add(to);
      } else if (from !== null && ripple) {
        for (let v = 0; v < n; v++) {
          const h = ripple[v];
          color[v] = h < 0 ? LONER : rippleColor(h);
          alpha[v] = h < 0 ? 0.3 : 1;
        }
        emphasis.add(from);
      } else {
        islands(null);
      }
    } else if (view === 'islands' || view === 'longest') {
      islands(view === 'islands' ? c.spotlight() : c.island());
    } else {
      // Connectors: the island in neutral, its key people in orange, and —
      // with one selected — who'd be stranded without them.
      const k = c.island();
      for (let v = 0; v < n; v++) {
        color[v] = OTHER_ISLAND;
        alpha[v] = b.label[v] === k ? 0.45 : 0.08;
      }
      const sel = c.connector();
      if (sel !== null) {
        for (const v of c.stranded()) {
          color[v] = STRANDED_COLOR;
          alpha[v] = 1;
        }
      }
      // On the map the connectors stay neutral (they'd paint whole countries);
      // in the network each one is a single orange node.
      pointColor = color.slice();
      pointAlpha = alpha.slice();
      for (const v of keyPeople()) {
        if (v === sel) continue;
        color[v] = CONNECTOR_COLOR;
        alpha[v] = 1;
        emphasis.add(v);
      }
      if (sel !== null) {
        color[sel] = pointColor[sel] = SELF;
        alpha[sel] = pointAlpha[sel] = 1;
        emphasis.add(sel);
      }
    }
    return { color, alpha, emphasis, pointColor, pointAlpha };
  });
}
