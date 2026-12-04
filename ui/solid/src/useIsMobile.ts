import { createSignal, onCleanup, onMount } from 'solid-js';

const MOBILE_BREAKPOINT = 768;

/**
 * Reactive hook that tracks whether the viewport is mobile-sized.
 * Uses matchMedia for efficient updates without polling.
 */
export function useIsMobile() {
  const [isMobile, setIsMobile] = createSignal(typeof window !== 'undefined' ? window.innerWidth < MOBILE_BREAKPOINT : false);

  onMount(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mql.matches);
    mql.addEventListener('change', handler);
    onCleanup(() => mql.removeEventListener('change', handler));
  });

  return isMobile;
}

/**
 * Detects if the device supports touch (for long-press context menu, etc.)
 */
export function useIsTouch() {
  const [isTouch, setIsTouch] = createSignal(typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0));

  onMount(() => {
    setIsTouch('ontouchstart' in window || navigator.maxTouchPoints > 0);
  });

  return isTouch;
}
