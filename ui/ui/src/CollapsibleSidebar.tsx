import type { JSX } from '@solidjs/web';
import { createEffect, createSignal, onSettled, Show, untrack } from 'solid-js';
import { useIsMobile } from '@tpg-kit/solid';
import { uiStorage } from './platform';

interface CollapsibleSidebarProps {
  children: JSX.Element;
  storageKey?: string;
  defaultCollapsed?: boolean;
}

// Bottom sheet snap points as % of viewport height
const SNAP_PEEK = 0.08; // ~8vh — handle + hint text
const SNAP_HALF = 0.45; // 45vh
const SNAP_FULL = 0.85; // 85vh (leave room for nav)

/**
 * Desktop: collapsible left sidebar (unchanged behavior).
 * Mobile: bottom sheet with drag handle, three snap points (peek / half / full).
 */
export function CollapsibleSidebar(props: CollapsibleSidebarProps) {
  const isMobile = useIsMobile();

  // ─── Desktop state ───
  // `defaultCollapsed` is a default: read once, as the sidebar is made, and never followed, so a
  // caller's computed default can't fold or open it under the person who toggled it.
  const fallback = untrack(() => props.defaultCollapsed ?? false);
  const remembered = (storageKey: string | undefined): boolean => {
    if (storageKey) {
      const stored = uiStorage.getItem(`tpg_sidebar_${storageKey}`);
      if (stored !== null) return stored === 'true';
    }
    return fallback;
  };

  // What's remembered under the key, or that default. A new `storageKey` is another thing to
  // remember and takes its own state; nothing else overwrites a toggle.
  const [collapsed, setCollapsed] = createSignal(() => remembered(props.storageKey));

  createEffect(
    () => [props.storageKey, collapsed()] as const,
    ([storageKey, isCollapsed]) => {
      if (storageKey) {
        uiStorage.setItem(`tpg_sidebar_${storageKey}`, String(isCollapsed));
      }
    },
  );

  // ─── Mobile bottom sheet state ───
  const [sheetHeight, setSheetHeight] = createSignal(SNAP_PEEK);
  const [isDragging, setIsDragging] = createSignal(false);
  let dragStartY = 0;
  let dragStartHeight = 0;
  let sheetRef: HTMLDivElement | undefined;

  const snapTo = (target: number) => {
    setSheetHeight(target);
  };

  let hintVisibleAtDragStart = false;

  const handleTouchStart = (e: TouchEvent) => {
    // Only start drag from the handle area or the sheet header
    const target = e.target as HTMLElement;
    if (!target.closest('[data-sheet-handle]')) return;

    hintVisibleAtDragStart = isPeeking();
    setIsDragging(true);
    dragStartY = e.touches[0].clientY;
    dragStartHeight = sheetHeight();
    e.preventDefault();
  };

  const handleTouchMove = (e: TouchEvent) => {
    if (!isDragging()) return;
    const deltaY = dragStartY - e.touches[0].clientY;
    const vh = window.innerHeight;
    const newHeight = Math.max(SNAP_PEEK, Math.min(SNAP_FULL, dragStartHeight + deltaY / vh));
    setSheetHeight(newHeight);
    e.preventDefault();
  };

  const handleTouchEnd = () => {
    if (!isDragging()) return;
    setIsDragging(false);

    const h = sheetHeight();
    // Snap to nearest point
    const snaps = [SNAP_PEEK, SNAP_HALF, SNAP_FULL];
    const nearest = snaps.reduce((prev, curr) => (Math.abs(curr - h) < Math.abs(prev - h) ? curr : prev));
    snapTo(nearest);
  };

  onSettled(() => {
    // Attach touch listeners to document for drag continuity
    const moveHandler = (e: TouchEvent) => handleTouchMove(e);
    const endHandler = () => handleTouchEnd();
    document.addEventListener('touchmove', moveHandler, { passive: false });
    document.addEventListener('touchend', endHandler);
    return () => {
      document.removeEventListener('touchmove', moveHandler);
      document.removeEventListener('touchend', endHandler);
    };
  });

  const isPeeking = () => sheetHeight() <= SNAP_PEEK + 0.02;
  // Show hint text in peek state. During drag, preserve whatever state it had
  // when the drag started — so it doesn't appear if it wasn't there, and doesn't
  // vanish mid-gesture if it was.
  const showHintText = () => (isDragging() ? hintVisibleAtDragStart : isPeeking());

  const toggleSheet = () => {
    const h = sheetHeight();
    if (h <= SNAP_PEEK) snapTo(SNAP_HALF);
    else if (h >= SNAP_FULL - 0.05) snapTo(SNAP_PEEK);
    else snapTo(SNAP_FULL);
  };

  return (
    <>
      {/* ─── Desktop sidebar ─── */}
      <Show when={!isMobile()}>
        <div class="relative flex-shrink-0 flex">
          <div
            class={`bg-bg-secondary border-r border-white/10 transition-all duration-300 ease-in-out ${
              collapsed() ? 'w-0 overflow-hidden' : 'w-[23rem] overflow-y-auto'
            }`}
          >
            <div class={`w-[23rem] ${collapsed() ? 'opacity-0' : 'opacity-100'} transition-opacity duration-200`}>{props.children}</div>
          </div>
          <button
            class="flex-shrink-0 self-center -ml-px z-20 flex items-center justify-center w-5 h-12 bg-bg-secondary border border-white/10 border-l-0 rounded-r-md transition-all hover:bg-bg-tertiary hover:border-white/20"
            onClick={() => setCollapsed((prev) => !prev)}
            title={collapsed() ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <svg
              class={`w-3 h-3 text-text-muted transition-transform duration-300 ${collapsed() ? 'rotate-0' : 'rotate-180'}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      </Show>

      {/* ─── Mobile bottom sheet ─── */}
      <Show when={isMobile()}>
        <div
          ref={sheetRef}
          class="fixed bottom-0 left-0 right-0 z-40 bg-bg-secondary border-t border-white/10 rounded-t-2xl shadow-2xl"
          style={{
            height: `${sheetHeight() * 100}vh`,
            transition: isDragging() ? 'none' : 'height 0.3s cubic-bezier(0.32, 0.72, 0, 1)',
          }}
          onTouchStart={handleTouchStart}
        >
          {/* Drag handle — fills entire peek area so there's no exposed content underneath */}
          <div
            data-sheet-handle
            class="flex flex-col items-center justify-center cursor-grab active:cursor-grabbing touch-none select-none"
            style={{ height: isPeeking() ? '100%' : 'auto', 'padding-top': isPeeking() ? '0' : '0.75rem', 'padding-bottom': isPeeking() ? '0' : '0.5rem' }}
            onClick={toggleSheet}
          >
            <div class="w-12 h-1.5 rounded-full bg-white/30" />
            {/* Hint text — stays in DOM during drag so the touch target isn't destroyed mid-gesture */}
            <div
              class="flex items-center gap-1.5 mt-2 transition-opacity duration-150"
              style={{ opacity: showHintText() ? '1' : '0', height: showHintText() ? 'auto' : '0', overflow: 'hidden' }}
            >
              <svg class="w-3.5 h-3.5 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15l7-7 7 7" />
              </svg>
              <span class="text-[11px] text-text-muted font-medium">Swipe up for controls</span>
            </div>
          </div>

          {/* Sheet content — always mounted so components initialize, but hidden when peeking to prevent touch stealing */}
          <div
            class="overflow-y-auto overscroll-contain pb-safe"
            style={{
              height: isPeeking() ? '0' : `calc(${sheetHeight() * 100}vh - 3rem)`,
              overflow: isPeeking() ? 'hidden' : undefined,
              visibility: isPeeking() ? 'hidden' : 'visible',
            }}
          >
            {props.children}
          </div>
        </div>
      </Show>
    </>
  );
}
