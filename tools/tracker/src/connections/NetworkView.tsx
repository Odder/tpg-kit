// The network workspace: players as dots, meetings as lines, laid out by a
// force simulation. The continent settles into one big tangle with islands
// drifting around it; chains, ripples and connectors light up the same way they
// do on the map. Loners are left out — they'd only be dust.
//
// Canvas 2D, drawn by hand: a few thousand nodes and tens of thousands of
// links redraw in a few milliseconds, which SVG can't do.

import { createEffect, createMemo, createSignal, onSettled, Show } from 'solid-js';
import { forceSimulation, forceLink, forceManyBody, forceX, forceY, type Simulation, type SimulationNodeDatum } from 'd3-force';
import { useConnections } from './state';
import { createPaint, CHAIN_COLOR } from './paint';

interface Node extends SimulationNodeDatum {
  p: number;
  r: number;
}
interface Link {
  source: Node | number;
  target: Node | number;
}

const BG = '#0f0f1a';

export function NetworkView() {
  const c = useConnections();
  const paint = createPaint(c);
  let wrap!: HTMLDivElement;
  let canvas!: HTMLCanvasElement;
  const [hover, setHover] = createSignal<Node | null>(null);
  const [mouse, setMouse] = createSignal({ x: 0, y: 0 });

  // View transform (screen = world * k + offset) and whether the user has taken over.
  let k = 1,
    tx = 0,
    ty = 0;
  let follow = true;
  let width = 0,
    height = 0,
    dpr = 1;
  let sim: Simulation<Node, Link> | null = null;
  let nodes: Node[] = [];
  /** Handles of the people `nodes` were laid out for. */
  let layoutKeys: string[] = [];
  let links: { s: Node; t: Node }[] = [];
  const nodeOf = new Map<number, Node>();
  let frame = 0;
  let dirty = true;

  // ─── Layout ───
  // The graph to lay out, with the handles of the people it numbers (a graph is only ever on show
  // for the people now in play).
  const graphData = createMemo(() => {
    const b = c.graph();
    if (!b) return null;
    const keep: number[] = [];
    for (let v = 0; v < b.label.length; v++) if (b.sizes[b.label[v]] > 1) keep.push(v);
    return { b, keep, keys: c.people()?.keys ?? [] };
  });

  // The simulation and the canvas are outside Solid: the effects here hand them what changed, and
  // the frame loop below draws from what Solid shows at that moment.
  createEffect(
    () => graphData(),
    (data) => {
      sim?.stop();
      if (!data) return;
      const { b, keep, keys } = data;
      // Reuse positions from the previous layout so a new radius morphs rather
      // than starts over. Keyed by handle: a new minimum renumbers everyone.
      const prev = new Map(nodes.map((n) => [layoutKeys[n.p], n]));
      layoutKeys = keys;
      nodes = keep.map((p) => {
        const old = prev.get(keys[p]);
        const deg = b.offsets[p + 1] - b.offsets[p];
        return { p, r: Math.min(9, 1.8 + Math.sqrt(deg) * 0.45), x: old?.x, y: old?.y };
      });
      nodeOf.clear();
      for (const n of nodes) nodeOf.set(n.p, n);
      const raw: Link[] = [];
      for (const n of nodes) {
        for (let e = b.offsets[n.p]; e < b.offsets[n.p + 1]; e++) {
          const w = b.adj[e];
          if (n.p < w) raw.push({ source: n, target: nodeOf.get(w)! });
        }
      }
      sim = forceSimulation<Node, Link>(nodes)
        .force('link', forceLink<Node, Link>(raw).distance(18))
        .force('charge', forceManyBody<Node>().strength(-22).distanceMax(400).theta(0.9))
        .force('x', forceX<Node>(0).strength(0.045))
        .force('y', forceY<Node>(0).strength(0.045))
        .alpha(prev.size ? 0.5 : 1)
        .alphaDecay(0.028)
        .stop();
      links = raw.map((l) => ({ s: l.source as Node, t: l.target as Node }));
      follow = true;
      dirty = true;
    },
  );

  // ─── Rendering ───
  function fit(only?: Node[], animate = false) {
    const list = only?.length ? only : nodes;
    if (!list.length || !width) return;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const n of list) {
      x0 = Math.min(x0, n.x!);
      x1 = Math.max(x1, n.x!);
      y0 = Math.min(y0, n.y!);
      y1 = Math.max(y1, n.y!);
    }
    const pad = 40;
    const nk = Math.min(4, (width - 2 * pad) / Math.max(1, x1 - x0), (height - 2 * pad) / Math.max(1, y1 - y0));
    const nx = width / 2 - ((x0 + x1) / 2) * nk;
    const ny = height / 2 - ((y0 + y1) / 2) * nk;
    if (!animate) {
      k = nk;
      tx = nx;
      ty = ny;
      dirty = true;
      return;
    }
    const [k0, x0t, y0t] = [k, tx, ty];
    const start = performance.now();
    const step = () => {
      const t = Math.min(1, (performance.now() - start) / 450);
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      k = k0 + (nk - k0) * e;
      tx = x0t + (nx - x0t) * e;
      ty = y0t + (ny - y0t) * e;
      dirty = true;
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function draw() {
    const ctx = canvas.getContext('2d');
    const pt = paint();
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, width, height);
    if (!pt) return;
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * tx, dpr * ty);

    // Links: faint, dimmer still when something's highlighted.
    const quiet = pt.emphasis.size > 0 || c.view() !== 'islands';
    ctx.lineWidth = 0.6 / k;
    ctx.strokeStyle = quiet ? 'rgba(148,163,184,0.045)' : 'rgba(148,163,184,0.09)';
    ctx.beginPath();
    for (const l of links) {
      if (pt.alpha[l.s.p] < 0.3 && pt.alpha[l.t.p] < 0.3) continue;
      ctx.moveTo(l.s.x!, l.s.y!);
      ctx.lineTo(l.t.x!, l.t.y!);
    }
    ctx.stroke();

    // Every shortest chain faintly, then the one on show on top.
    const chain = c.view() === 'path' ? c.chain() : null;
    const chainLinks = chain ? (c.space()?.links ?? []) : [];
    if (chainLinks.length) {
      ctx.strokeStyle = 'rgba(226,232,240,0.35)';
      ctx.lineWidth = 1 / k;
      ctx.beginPath();
      for (const [u, v] of chainLinks) {
        const s = nodeOf.get(u),
          t = nodeOf.get(v);
        if (!s || !t) continue;
        ctx.moveTo(s.x!, s.y!);
        ctx.lineTo(t.x!, t.y!);
      }
      ctx.stroke();
    }
    if (chain && chain.length > 1) {
      ctx.strokeStyle = CHAIN_COLOR;
      ctx.lineWidth = 2 / k;
      ctx.beginPath();
      chain.forEach((p, i) => {
        const n = nodeOf.get(p);
        if (!n) return;
        if (i === 0) ctx.moveTo(n.x!, n.y!);
        else ctx.lineTo(n.x!, n.y!);
      });
      ctx.stroke();
    }

    // Nodes: faint first, emphasised last.
    const drawNode = (n: Node, scale = 1) => {
      ctx.globalAlpha = pt.alpha[n.p];
      ctx.fillStyle = pt.color[n.p];
      ctx.beginPath();
      ctx.arc(n.x!, n.y!, (n.r * scale) / Math.sqrt(k), 0, Math.PI * 2);
      ctx.fill();
    };
    for (const n of nodes) if (!pt.emphasis.has(n.p) && pt.alpha[n.p] > 0) drawNode(n);
    for (const n of nodes) if (pt.emphasis.has(n.p)) drawNode(n, 1.8);
    ctx.globalAlpha = 1;

    // Labels for the people the story is about, plus whoever's hovered.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = '11px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const label = (n: Node, strong: boolean) => {
      const x = n.x! * k + tx,
        y = n.y! * k + ty;
      const text = c.nameOf(n.p);
      ctx.lineWidth = 3;
      ctx.strokeStyle = BG;
      ctx.strokeText(text, x + 8, y);
      ctx.fillStyle = strong ? '#f1f5f9' : '#94a3b8';
      ctx.fillText(text, x + 8, y);
    };
    const labelled = pt.emphasis.size <= 40 ? [...pt.emphasis] : [];
    for (const p of labelled) {
      const n = nodeOf.get(p);
      if (n) label(n, false);
    }
    const h = hover() ?? (c.hovered() !== null ? (nodeOf.get(c.hovered()!) ?? null) : null);
    if (h) {
      const x = h.x! * k + tx,
        y = h.y! * k + ty;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, h.r * 1.8 * Math.sqrt(k) + 3, 0, Math.PI * 2);
      ctx.stroke();
      label(h, true);
    }
  }

  function loop() {
    frame = requestAnimationFrame(loop);
    if (sim && sim.alpha() > sim.alphaMin()) {
      sim.tick(2);
      if (follow) fit();
      dirty = true;
    }
    if (dirty) {
      dirty = false;
      draw();
    }
  }

  // Repaint whenever what's highlighted changes.
  createEffect(
    () => {
      paint();
      c.chain();
      c.space();
      c.hovered();
      hover();
    },
    () => {
      dirty = true;
    },
  );

  // Zoom to whatever the story is about, once the layout has a shape.
  const focusOn = (people: Iterable<number>) => {
    const list = [...people].map((p) => nodeOf.get(p)).filter((n): n is Node => !!n);
    if (list.length && nodes[0]?.x !== undefined) {
      follow = false;
      fit(list, true);
    }
  };
  createEffect(
    () => c.chain(),
    (ch) => {
      if (ch) focusOn(ch);
    },
    { defer: true },
  );
  createEffect(
    () => {
      const k = c.view() === 'islands' ? c.spotlight() : null;
      const b = c.graph();
      if (k === null || !b) return null;
      const m: number[] = [];
      for (let v = 0; v < b.label.length; v++) if (b.label[v] === k) m.push(v);
      return m;
    },
    (members) => {
      if (members) focusOn(members);
    },
    { defer: true },
  );
  createEffect(
    () => {
      const sel = c.connector();
      return { sel, around: sel === null ? [] : [sel, ...c.stranded()] };
    },
    (next, before) => {
      // For a connector just taken out: not again when only who it strands was worked out anew.
      if (next.sel !== null && next.sel !== before?.sel) focusOn(next.around);
    },
    { defer: true },
  );

  // ─── Interaction ───
  function nodeAt(sx: number, sy: number): Node | null {
    const pt = paint();
    let best: Node | null = null,
      bestD = 12 * 12;
    for (const n of nodes) {
      if (pt && pt.alpha[n.p] < 0.15) continue;
      const dx = n.x! * k + tx - sx,
        dy = n.y! * k + ty - sy;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  let drag: { x: number; y: number; tx: number; ty: number; moved: boolean } | null = null;
  function onPointerDown(e: PointerEvent) {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.offsetX, y: e.offsetY, tx, ty, moved: false };
  }
  function onPointerMove(e: PointerEvent) {
    setMouse({ x: e.offsetX, y: e.offsetY });
    if (drag) {
      const dx = e.offsetX - drag.x,
        dy = e.offsetY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.moved) {
        tx = drag.tx + dx;
        ty = drag.ty + dy;
        follow = false;
        dirty = true;
      }
      return;
    }
    setHover(nodeAt(e.offsetX, e.offsetY));
  }
  function onPointerUp(e: PointerEvent) {
    if (drag && !drag.moved) {
      const n = nodeAt(e.offsetX, e.offsetY);
      if (n) c.pick(n.p);
    }
    drag = null;
  }
  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const f = Math.exp(-e.deltaY * 0.0015);
    const nk = Math.max(0.05, Math.min(30, k * f));
    tx = e.offsetX - ((e.offsetX - tx) * nk) / k;
    ty = e.offsetY - ((e.offsetY - ty) * nk) / k;
    k = nk;
    follow = false;
    dirty = true;
  }

  onSettled(() => {
    const resize = () => {
      dpr = window.devicePixelRatio || 1;
      width = wrap.clientWidth;
      height = wrap.clientHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      if (follow) fit();
      dirty = true;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();
    canvas.addEventListener('wheel', onWheel, { passive: false });
    frame = requestAnimationFrame(loop);
    return () => {
      ro.disconnect();
      canvas.removeEventListener('wheel', onWheel);
      cancelAnimationFrame(frame);
      sim?.stop();
    };
  });

  return (
    <div ref={wrap} class="absolute inset-0 overflow-hidden" style={{ background: BG }}>
      <canvas
        ref={canvas}
        class={`block touch-none ${hover() ? 'cursor-pointer' : 'cursor-grab'}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
      />
      <Show when={hover()}>
        {(h) => (
          <div
            class="absolute pointer-events-none z-10 px-2 py-1 rounded-md bg-bg-secondary/95 border border-white/10 text-[11px] text-text-secondary whitespace-nowrap"
            style={{ left: `${mouse().x + 14}px`, top: `${mouse().y + 14}px` }}
          >
            <span class="text-text-primary font-medium">{c.nameOf(h().p)}</span> · {c.degree(h().p)} contacts
          </div>
        )}
      </Show>
      <button
        class="absolute bottom-3 right-3 z-10 px-2.5 py-1 rounded-md text-[11px] bg-bg-secondary/90 border border-white/10 text-text-secondary hover:text-text-primary"
        onClick={() => {
          follow = true;
          fit(undefined, true);
        }}
      >
        Fit
      </button>
    </div>
  );
}
