import type { JSX } from '@solidjs/web';
import { type Accessor, createContext, createSignal, onSettled, type Setter, Show, useContext } from 'solid-js';
import { useIsMobile } from '@tpg-kit/solid';
import { useServices, type WidgetStorage } from '../../services';

export type AccentColor = 'green' | 'blue' | 'orange';

export interface LeaderboardContextValue {
  selectedIndex: Accessor<number | null>;
  select: (index: number | null) => void;
  highlightCount: number;
  accentColor: AccentColor;
}

// No default: a read outside a Leaderboard throws, and Solid's error carries this name.
const LeaderboardContext = createContext<LeaderboardContextValue>(undefined, {
  name: 'the leaderboard: useLeaderboard must be used within a Leaderboard component',
});

/** The leaderboard an item is in. It throws outside one. */
export function useLeaderboard(): LeaderboardContextValue {
  return useContext(LeaderboardContext);
}

// ---- Height persistence ----

const HEIGHT_STORAGE_PREFIX = 'tpg_lb_height_';

function loadHeight(key: string, fallback: number, storage: WidgetStorage): number {
  try {
    const stored = storage.getItem(HEIGHT_STORAGE_PREFIX + key);
    if (stored !== null) {
      const val = parseInt(stored);
      if (val > 0) return val;
    }
  } catch {}
  return fallback;
}

function saveHeight(key: string, height: number, storage: WidgetStorage) {
  try {
    storage.setItem(HEIGHT_STORAGE_PREFIX + key, String(Math.round(height)));
  } catch {}
}

// ---- Leaderboard component ----

const DEFAULT_HEIGHT = 480;
const MIN_HEIGHT_DEFAULT = 120;

export interface LeaderboardProps {
  selectedIndex: Accessor<number | null>;
  setSelectedIndex: Setter<number | null> | Setter<number>;
  /** Number of top items to highlight (default: 5) */
  highlightCount?: number;
  /** Accent color for highlights and selection (default: 'green') */
  accentColor?: AccentColor;
  /** Initial height in pixels (default: 480) */
  initialHeight?: number;
  /** Minimum height for resize in pixels (default: 120) */
  minHeight?: number;
  /** Key for persisting resized height, in the services' storage (as tpg_lb_height_<key>) */
  heightStorageKey?: string;
  /** Total items available (enables "Show more" button when > visibleCount) */
  totalCount?: number;
  /** Number of items currently rendered */
  visibleCount?: number;
  /** Called when user clicks "Show more" */
  onShowMore?: () => void;
  children: JSX.Element;
}

export function Leaderboard(props: LeaderboardProps) {
  const isMobile = useIsMobile();
  const { storage } = useServices();
  const minH = () => props.minHeight ?? MIN_HEIGHT_DEFAULT;

  // Seeded from what's remembered, or from the initial height: it follows those props until it's dragged.
  const [height, setHeight] = createSignal(() =>
    props.heightStorageKey ? loadHeight(props.heightStorageKey, props.initialHeight ?? DEFAULT_HEIGHT, storage) : (props.initialHeight ?? DEFAULT_HEIGHT),
  );
  const [isDragging, setIsDragging] = createSignal(false);

  // The drag in progress, outside Solid: a move and the release can come before the next flush,
  // so they read where the drag is from here and never from the signals they just wrote.
  let drag: { startY: number; startH: number; height: number } | null = null;

  const onPointerMove = (e: PointerEvent) => {
    if (!drag) return;
    drag.height = Math.max(minH(), drag.startH + (e.clientY - drag.startY));
    setHeight(drag.height);
  };

  const onPointerUp = () => {
    if (!drag) return;
    const released = drag.height;
    drag = null;
    setIsDragging(false);
    if (props.heightStorageKey) {
      saveHeight(props.heightStorageKey, released, storage);
    }
  };

  onSettled(() => {
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    return () => {
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', onPointerUp);
    };
  });

  const handlePointerDown = (e: PointerEvent) => {
    e.preventDefault();
    const startH = height();
    drag = { startY: e.clientY, startH, height: startH };
    setIsDragging(true);
  };

  const contextValue: LeaderboardContextValue = {
    selectedIndex: () => props.selectedIndex(),
    select: (index) => (props.setSelectedIndex as Setter<number | null>)(index),
    get highlightCount() {
      return props.highlightCount ?? 5;
    },
    get accentColor() {
      return props.accentColor ?? 'green';
    },
  };

  const hasMore = () => props.totalCount !== undefined && props.visibleCount !== undefined && props.visibleCount < props.totalCount;

  const remaining = () => (props.totalCount ?? 0) - (props.visibleCount ?? 0);

  return (
    <LeaderboardContext value={contextValue}>
      {/* Scrollable list — on mobile, natural height (no fixed px); on desktop, resizable */}
      <div
        class={`space-y-0.5 ${isMobile() ? '' : 'overflow-y-auto'} ${isDragging() ? 'select-none' : ''}`}
        style={isMobile() ? undefined : { height: `${height()}px` }}
      >
        {props.children}

        {/* Show more button */}
        <Show when={hasMore() && props.onShowMore}>
          <button
            class="w-full py-2 text-xs text-text-muted hover:text-text-primary hover:bg-white/5 rounded-lg transition-colors"
            onClick={() => props.onShowMore?.()}
          >
            Showing {props.visibleCount} of {props.totalCount} — Show {Math.min(remaining(), 20)} more
          </button>
        </Show>
      </div>

      {/* Resize handle — desktop only */}
      <Show when={!isMobile()}>
        <div
          class={`flex items-center justify-center h-3 cursor-ns-resize group ${isDragging() ? 'bg-white/10' : 'hover:bg-white/5'} transition-colors rounded-b`}
          onPointerDown={handlePointerDown}
        >
          <div class={`w-8 h-0.5 rounded-full ${isDragging() ? 'bg-white/40' : 'bg-white/15 group-hover:bg-white/30'} transition-colors`} />
        </div>
      </Show>
    </LeaderboardContext>
  );
}
