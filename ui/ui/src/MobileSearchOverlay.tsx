/**
 * MobileSearchOverlay — full-screen search takeover for phones.
 *
 * Smart inputs (the dataset omnibox, the Target card) render an anchored
 * Portal dropdown on desktop; inside the mobile bottom sheet that pattern
 * loses to the on-screen keyboard (fixed positioning tracks the layout
 * viewport, and there's no room below the input anyway). On phones they open
 * this overlay instead: the input is pinned to the top so the keyboard can
 * only ever cover results, rows fill the screen, and the list is
 * bottom-padded past the keyboard (measured via visualViewport) so the last
 * row always scrolls into view.
 *
 * The parent keeps ALL state (query, rows, open) — this is chrome only. Grab
 * the input element via `inputRef` and focus it inside the opening tap handler,
 * after a `flush()` (the Portal mounts when Solid flushes): iOS only shows the
 * keyboard for focus calls made within a user gesture.
 */
import { type JSX, Portal } from '@solidjs/web';
import { createEffect, createSignal, Show } from 'solid-js';

export interface MobileSearchOverlayProps {
  open: boolean;
  onClose: () => void;
  placeholder: string;
  query: string;
  onInput: (value: string) => void;
  onPaste?: (e: ClipboardEvent) => void;
  onKeyDown?: (e: KeyboardEvent) => void;
  /** Focus-ring class for the input (defaults to the blue accent). */
  ringClass?: string;
  /** Optional right-side header action (upload, crosshair, …). */
  action?: JSX.Element;
  /** Receives the overlay's input element on mount — focus it in the opening gesture. */
  inputRef?: (el: HTMLInputElement) => void;
  children: JSX.Element;
}

export function MobileSearchOverlay(props: MobileSearchOverlayProps) {
  let inputEl: HTMLInputElement | undefined;

  // How much of the layout viewport the on-screen keyboard covers (iOS keeps
  // `position: fixed` elements pinned to the layout viewport, so the keyboard
  // just paints over the bottom of the overlay).
  const [keyboardInset, setKeyboardInset] = createSignal(0);
  createEffect(
    () => props.open,
    (open) => {
      if (!open) {
        setKeyboardInset(0);
        return;
      }
      const vv = window.visualViewport;
      if (!vv) return;
      const update = () => setKeyboardInset(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
      update();
      vv.addEventListener('resize', update);
      vv.addEventListener('scroll', update);
      return () => {
        vv.removeEventListener('resize', update);
        vv.removeEventListener('scroll', update);
      };
    },
  );

  return (
    <Show when={props.open}>
      <Portal>
        <div class="fixed inset-0 z-[9999] bg-bg-primary flex flex-col">
          {/* Header: back + input + optional action */}
          <div class="pt-safe bg-bg-secondary border-b border-white/10">
            <div class="flex items-center gap-1.5 px-2 py-2">
              <button
                class="p-2.5 rounded-lg text-text-secondary active:text-text-primary active:bg-white/10 transition-colors flex-shrink-0"
                aria-label="Back"
                onClick={() => props.onClose()}
              >
                <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M19 12H5m7 7-7-7 7-7" />
                </svg>
              </button>
              <div class="relative flex-1">
                <input
                  ref={(el) => {
                    inputEl = el;
                    props.inputRef?.(el);
                  }}
                  type="text"
                  /* text-base (16px) — anything smaller makes iOS want to
                     zoom the page on focus */
                  class={`w-full bg-bg-tertiary border border-white/10 rounded-lg pl-3 pr-9 py-2.5 text-base text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 ${
                    props.ringClass ?? 'focus:ring-accent-blue/50'
                  }`}
                  placeholder={props.placeholder}
                  value={props.query}
                  onInput={(e) => props.onInput((e.target as HTMLInputElement).value)}
                  onPaste={(e) => props.onPaste?.(e)}
                  onKeyDown={(e) => props.onKeyDown?.(e)}
                />
                <Show when={props.query}>
                  <button
                    class="absolute right-1 top-1/2 -translate-y-1/2 p-2 rounded text-text-muted active:text-text-primary"
                    aria-label="Clear search"
                    onClick={() => {
                      props.onInput('');
                      inputEl?.focus();
                    }}
                  >
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round">
                      <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                  </button>
                </Show>
              </div>
              {props.action}
            </div>
          </div>

          {/* Results — bottom-padded past the keyboard so the last rows can
              always scroll into view. */}
          <div class="flex-1 overflow-y-auto overscroll-contain" style={{ 'padding-bottom': `calc(${keyboardInset()}px + env(safe-area-inset-bottom, 0px))` }}>
            {props.children}
          </div>
        </div>
      </Portal>
    </Show>
  );
}
