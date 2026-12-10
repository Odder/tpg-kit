// Score breakdowns — "where did these points come from?" — on any score on the
// board. At rest a score only gains a hairline underline in its rules' colours;
// hovering it (desktop) or tapping it (phone, as a bottom sheet) opens the
// receipt: the rules that made this one score, with why, and a link to the
// Scoring page for how scoring works.
//
// The numbers come from lib/leaderboard/breakdown (a replay through the real
// engine). No data → the score renders exactly as before.

import { type JSX, Portal } from '@solidjs/web';
import { createEffect, createSignal, For, onSettled, Show } from 'solid-js';
import { useNavigate, useParams } from '@solidjs/router';
import type { Breakdown } from '@tpg-kit/board';
import { fmtNum, signed } from '@tpg-kit/scoring';

const POP_WIDTH = 300;
/** Phones and tablets get a bottom sheet instead of a hover card. */
const touchFirst = () => typeof window !== 'undefined' && !!window.matchMedia?.('(hover: none)').matches;

/** The score's rules as a hairline under it (positive parts only). */
export function BreakdownUnderline(props: { data: Breakdown }) {
  const parts = () => props.data.lines.filter((l) => l.points > 0);
  const sum = () => parts().reduce((s, l) => s + l.points, 0) || 1;
  // The lines are worked out anew with the board (a post that lands on a live board): a segment is kept by
  // its place in the line.
  return (
    <span class="lb-bd-under" aria-hidden="true">
      <For each={parts()} keyed={false}>
        {(l) => <span style={{ width: `${(l().points / sum()) * 100}%`, background: l().color }} />}
      </For>
    </span>
  );
}

/**
 * Wrap any score: with a breakdown it becomes the trigger (underline + hover /
 * tap / Enter), without one it renders its children untouched.
 */
export function BreakdownTrigger(props: { data: Breakdown | null | undefined; underline?: boolean; class?: string; children: JSX.Element }) {
  return (
    <Show when={props.data} fallback={props.children}>
      {(d) => (
        <Trigger data={d()} underline={props.underline ?? true} class={props.class}>
          {props.children}
        </Trigger>
      )}
    </Show>
  );
}

function Trigger(props: { data: Breakdown; underline: boolean; class?: string; children: JSX.Element }) {
  const navigate = useNavigate();
  const params = useParams<{ slug: string }>();
  const [open, setOpen] = createSignal<null | 'pop' | 'sheet'>(null);
  const [pos, setPos] = createSignal({ left: 0, top: 0, above: false });
  let el!: HTMLSpanElement;
  let card: HTMLDivElement | undefined;
  let pinned = false;
  let openTimer: ReturnType<typeof setTimeout> | undefined;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  const clearTimers = () => {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
  };

  function place() {
    const r = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.right - POP_WIDTH, window.innerWidth - POP_WIDTH - 8));
    const roomBelow = window.innerHeight - r.bottom;
    const above = roomBelow < 340 && r.top > roomBelow;
    setPos({ left, top: above ? r.top - 8 : r.bottom + 8, above });
  }
  function show(mode: 'pop' | 'sheet') {
    clearTimers();
    if (mode === 'pop') place();
    setOpen(mode);
  }
  function hide() {
    clearTimers();
    pinned = false;
    setOpen(null);
  }

  // Desktop hover: open after a beat, close after a beat (so the pointer can
  // cross into the card to use its link). A click pins it open.
  const hoverIn = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    clearTimers();
    if (!open()) openTimer = setTimeout(() => show('pop'), 140);
  };
  const hoverOut = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || pinned) return;
    clearTimers();
    closeTimer = setTimeout(hide, 180);
  };
  const click = (e: MouseEvent) => {
    // The score often sits inside a clickable row — this click is the score's.
    e.stopPropagation();
    e.preventDefault();
    if (open() && pinned) return hide();
    pinned = true;
    show(touchFirst() ? 'sheet' : 'pop');
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (open()) hide();
      else {
        pinned = true;
        show('pop');
      }
    } else if (e.key === 'Escape') hide();
  };

  // While open: Escape, a press elsewhere, or (hover card) any scroll closes it.
  createEffect(open, (mode) => {
    if (!mode) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (el.contains(t) || card?.contains(t)) return;
      hide();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };
    const onScroll = (e: Event) => {
      if (mode === 'pop' && !card?.contains(e.target as Node)) hide();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  });
  onSettled(() => clearTimers);

  // A click in the card that closes it ends there. The card is in a Portal, so its events go on to the
  // trigger, and the trigger's own click would find the card still open (the write shows at the next
  // flush) and pin it open again.
  const close = (e: MouseEvent) => {
    e.stopPropagation();
    hide();
  };
  const explain = (e: MouseEvent) => {
    close(e);
    navigate(`/leaderboard/${params.slug}/scoring`);
  };

  return (
    <span
      ref={el}
      class={[`lb-bd-trigger ${props.class ?? ''}`, { 'lb-bd-open': !!open() }]}
      role="button"
      tabindex="0"
      aria-haspopup="dialog"
      aria-expanded={open() ? 'true' : 'false'}
      aria-label={`${props.data.title}: ${fmtNum(props.data.total)} points — where they come from`}
      onPointerEnter={hoverIn}
      onPointerLeave={hoverOut}
      onClick={click}
      onKeyDown={key}
    >
      {props.children}
      <Show when={props.underline}>
        <BreakdownUnderline data={props.data} />
      </Show>
      <Show when={open()}>
        <Portal>
          <Show
            when={open() === 'sheet'}
            fallback={
              <div
                ref={card}
                class="lb-bd-pop"
                role="dialog"
                aria-label={props.data.title}
                style={{ left: `${pos().left}px`, top: `${pos().top}px`, width: `${POP_WIDTH}px`, transform: pos().above ? 'translateY(-100%)' : undefined }}
                onPointerEnter={clearTimers}
                onPointerLeave={hoverOut}
              >
                <BreakdownCard data={props.data} onExplain={explain} />
              </div>
            }
          >
            <div class="lb-bd-scrim" onClick={close} />
            <div ref={card} class="lb-bd-sheet" role="dialog" aria-label={props.data.title}>
              <div class="lb-bd-handle" />
              <BreakdownCard data={props.data} onExplain={explain} large />
            </div>
          </Show>
        </Portal>
      </Show>
    </span>
  );
}

/** The receipt itself: one score, and only the rules that made it. */
export function BreakdownCard(props: { data: Breakdown; onExplain?: (e: MouseEvent) => void; large?: boolean }) {
  const parts = () => props.data.lines.filter((l) => l.points > 0);
  const sum = () => parts().reduce((s, l) => s + l.points, 0) || 1;
  return (
    <div class={['lb-bd-card', { 'lb-bd-card-lg': props.large }]}>
      <div class="lb-bd-head">
        <span class="truncate">{props.data.title}</span>
        <b>{fmtNum(props.data.total)}</b>
      </div>
      <Show when={parts().length > 1}>
        <div class="lb-bd-bar" aria-hidden="true">
          <For each={parts()}>{(l) => <span style={{ width: `${(l.points / sum()) * 100}%`, background: l.color }} />}</For>
        </div>
      </Show>
      <div class="lb-bd-lines">
        <For each={props.data.lines} fallback={<span class="lb-bd-why">No rule gave points here.</span>}>
          {(l) => (
            <div class="lb-bd-line">
              <i class="lb-sc-dot" style={{ background: l.color }} />
              <span class="lb-bd-name">
                {l.name}
                <Show when={l.byHand}>
                  <span class="lb-bd-hand"> · by hand</span>
                </Show>
              </span>
              <span class="lb-bd-pts">{signed(l.points)}</span>
              <Show when={l.why}>
                <span class="lb-bd-why">{l.why}</span>
              </Show>
            </div>
          )}
        </For>
      </div>
      <Show when={props.onExplain}>
        <button class="lb-bd-explain" onClick={(e) => props.onExplain?.(e)}>
          How scoring works →
        </button>
      </Show>
    </div>
  );
}
