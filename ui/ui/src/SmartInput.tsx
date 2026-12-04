/**
 * SmartInput — the app's "one input, many sources" primitive.
 *
 * A single text input with a Portal dropdown of selectable rows, grouped by
 * section, with keyboard navigation. The parent decides what the current text
 * *means* by mapping the raw text to rows (search results, parse actions,
 * recent entries, …). Paste is captured from the clipboard directly, so
 * multi-line pastes reach the parser intact even though the input flattens
 * newlines for display.
 *
 * Interaction contract (established by the dataset omnibox and Target card):
 * focus/typing opens the dropdown; Escape closes; ArrowUp/Down + Enter
 * navigate; Enter with nothing highlighted runs the first row only when
 * there's text; running any row clears the input and closes the dropdown;
 * outside-close is detected on *mousedown* (a row click may swap the dropdown
 * content and detach the clicked node before a click listener runs).
 */
import { createSignal, createMemo, createEffect, For, Show, onCleanup, type JSX } from 'solid-js';
import { Portal } from 'solid-js/web';
import { FlagText } from './FlagText';
import { MobileSearchOverlay } from './MobileSearchOverlay';
import { useIsMobile } from '@tpg-kit/solid';
import { listKey, SMART_INPUT_KEYS } from '@tpg-kit/base';

export interface SmartInputRow {
  /** Group heading; rows with the same section render under one heading. */
  section: string;
  label: string;
  /** Label may start with a flag emoji — render through FlagText. */
  flagged?: boolean;
  sub?: string;
  run: () => void;
  /** Inline × on the row (e.g. remove a recent entry). Doesn't clear/close. */
  onRemove?: () => void;
}

const ACCENTS = {
  blue: { ring: 'focus:ring-accent-blue/50', highlight: 'bg-accent-blue/15' },
  orange: { ring: 'focus:ring-accent-orange/40', highlight: 'bg-accent-orange/15' },
  green: { ring: 'focus:ring-accent-green/40', highlight: 'bg-accent-green/15' },
  purple: { ring: 'focus:ring-accent-purple/40', highlight: 'bg-accent-purple/15' },
} as const;

export interface SmartInputProps {
  placeholder: string;
  accent?: keyof typeof ACCENTS;
  /**
   * Map the current raw text (full pasted text, not the flattened display
   * value) to selectable rows. Called in a reactive scope — reading signals
   * (search indexes, async match results) retriggers correctly.
   */
  rows: (rawText: string) => SmartInputRow[];
  /** Shown under the rows (guidance, empty states, loading). */
  hint?: (rawText: string) => JSX.Element | string | null;
  /** Raw text changed — for parents running async matchers over it. */
  onRawText?: (rawText: string) => void;
  /** Dropdown opened — lazy-load whatever the rows need. */
  onOpen?: () => void;
}

export function SmartInput(props: SmartInputProps) {
  const accent = () => ACCENTS[props.accent ?? 'blue'];

  // On phones the anchored dropdown becomes a full-screen search overlay —
  // same treatment as the dataset omnibox and Target card (an anchored
  // dropdown inside the bottom sheet loses to the on-screen keyboard).
  const isMobile = useIsMobile();

  const [query, setQuery] = createSignal('');
  const [rawText, setRawTextSignal] = createSignal('');
  let justPasted = false;

  const [open, setOpen] = createSignal(false);
  const [highlightIndex, setHighlightIndex] = createSignal(-1);
  const [dropdownPosition, setDropdownPosition] = createSignal({ top: 0, left: 0, width: 0 });
  let wrapRef: HTMLDivElement | undefined;
  let overlayInputRef: HTMLInputElement | undefined;
  let dropdownRef: HTMLDivElement | undefined;

  function setRawText(text: string) {
    setRawTextSignal(text);
    props.onRawText?.(text);
  }

  const rows = createMemo(() => props.rows(rawText()));

  function clearAndClose() {
    setQuery('');
    setRawText('');
    setOpen(false);
    setHighlightIndex(-1);
  }

  function runRow(row: SmartInputRow) {
    row.run();
    clearAndClose();
  }

  function openDropdown() {
    setOpen(true);
    props.onOpen?.();
  }

  /** Mobile: open the full-screen overlay from the (input-less) tap target. */
  function openMobileSearch() {
    openDropdown();
    // Solid mounts the overlay synchronously — focusing here stays inside the
    // tap gesture, which is what makes iOS show the keyboard.
    overlayInputRef?.focus();
  }

  function handleInput(value: string) {
    setQuery(value);
    if (justPasted) justPasted = false;
    else setRawText(value);
    setHighlightIndex(-1);
    setOpen(true);
  }

  function handlePaste(e: ClipboardEvent) {
    const text = e.clipboardData?.getData('text/plain');
    if (text) {
      justPasted = true;
      setRawText(text);
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    const isOpen = open();
    const list = isOpen ? rows() : [];
    const action = listKey(e.key, { open: isOpen, highlight: highlightIndex(), count: list.length, hasText: !!rawText().trim() }, SMART_INPUT_KEYS);
    if (action.kind === 'ignore') return;
    e.preventDefault();
    switch (action.kind) {
      case 'close':
        setOpen(false);
        setHighlightIndex(-1);
        break;
      case 'move':
        setHighlightIndex(action.highlight);
        break;
      case 'run':
        runRow(list[action.index]);
        break;
    }
  }

  function updateDropdownPosition() {
    if (wrapRef) {
      const rect = wrapRef.getBoundingClientRect();
      setDropdownPosition({ top: rect.bottom + 4, left: rect.left, width: rect.width });
    }
  }

  function handleOutside(e: MouseEvent) {
    const target = e.target as Node;
    if (wrapRef && !wrapRef.contains(target) && dropdownRef && !dropdownRef.contains(target)) {
      setOpen(false);
      setHighlightIndex(-1);
    }
  }

  createEffect(() => {
    if (open() && !isMobile()) {
      updateDropdownPosition();
      document.addEventListener('mousedown', handleOutside);
      window.addEventListener('scroll', updateDropdownPosition, true);
      window.addEventListener('resize', updateDropdownPosition);
    } else {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('scroll', updateDropdownPosition, true);
      window.removeEventListener('resize', updateDropdownPosition);
    }
    onCleanup(() => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('scroll', updateDropdownPosition, true);
      window.removeEventListener('resize', updateDropdownPosition);
    });
  });

  const hint = () => props.hint?.(rawText()) ?? null;

  /**
   * The dropdown's row list — shared between the desktop Portal dropdown and
   * the mobile overlay. `large` bumps rows to touch-target heights and keeps
   * the remove buttons visible (there's no hover on touch).
   */
  function RowsList(p: { large?: boolean }) {
    const rowPad = p.large ? 'px-3 py-2.5 min-h-[44px]' : 'px-3 py-1.5';
    return (
      <>
        <For each={rows()}>
          {(row, i) => (
            <>
              <Show when={i() === 0 || rows()[i() - 1].section !== row.section}>
                <div class="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted">{row.section}</div>
              </Show>
              <div
                class={`group flex items-center gap-2 ${rowPad} cursor-pointer transition-colors ${
                  highlightIndex() === i() ? accent().highlight : 'hover:bg-white/5'
                }`}
                onClick={() => runRow(row)}
                onMouseEnter={() => setHighlightIndex(i())}
              >
                <div class="flex-1 min-w-0">
                  <div class="text-sm text-text-primary truncate">
                    <Show when={row.flagged} fallback={row.label}>
                      <FlagText text={row.label} />
                    </Show>
                  </div>
                  <Show when={row.sub}>
                    <div class="text-[11px] text-text-muted truncate">{row.sub}</div>
                  </Show>
                </div>
                <Show when={row.onRemove}>
                  <button
                    type="button"
                    class={`text-text-muted hover:text-accent-red flex-shrink-0 transition-opacity ${
                      p.large ? 'p-2 opacity-100' : 'p-1 opacity-0 group-hover:opacity-100'
                    }`}
                    title="Remove"
                    onClick={(e) => {
                      e.stopPropagation();
                      row.onRemove!();
                    }}
                  >
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </Show>
              </div>
            </>
          )}
        </For>
        <Show when={hint()}>
          <div class="px-3 py-2.5 text-xs text-text-muted">{hint()}</div>
        </Show>
      </>
    );
  }

  return (
    <>
      <Show
        when={!isMobile()}
        fallback={
          /* Mobile: an input-less tap target — the real input lives in the
             full-screen overlay, so the keyboard never opens down here in the
             bottom sheet. */
          <div
            role="button"
            tabindex="0"
            class="flex items-center gap-2 w-full bg-bg-tertiary border border-white/10 rounded-lg px-3 py-2.5 min-h-[44px] text-sm text-text-muted cursor-pointer active:bg-bg-tertiary/70 transition-colors"
            onClick={openMobileSearch}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openMobileSearch();
              }
            }}
          >
            <svg class="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
            <span class="truncate">{props.placeholder}</span>
          </div>
        }
      >
        <div class="relative" ref={wrapRef}>
          <span class="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </span>
          <input
            type="text"
            class={`w-full bg-bg-tertiary border border-white/10 rounded-lg pl-8 pr-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 ${accent().ring}`}
            placeholder={props.placeholder}
            value={query()}
            onInput={(e) => handleInput((e.target as HTMLInputElement).value)}
            onPaste={handlePaste}
            onFocus={openDropdown}
            onClick={openDropdown}
            onKeyDown={handleKeyDown}
          />
        </div>
      </Show>

      {/* Desktop dropdown via Portal — inputs live inside clipping panels */}
      <Show when={open() && !isMobile()}>
        <Portal>
          <div
            ref={dropdownRef}
            class="fixed z-[9999] bg-bg-secondary border border-white/10 rounded-lg shadow-2xl max-h-80 overflow-y-auto overscroll-contain"
            style={{
              top: `${dropdownPosition().top}px`,
              left: `${dropdownPosition().left}px`,
              width: `${dropdownPosition().width}px`,
            }}
          >
            <RowsList />
          </div>
        </Portal>
      </Show>

      {/* Mobile full-screen search overlay — the input is pinned to the top
          so the keyboard can only ever cover results, never the field. */}
      <MobileSearchOverlay
        open={open() && isMobile()}
        onClose={clearAndClose}
        placeholder={props.placeholder}
        query={query()}
        onInput={handleInput}
        onPaste={handlePaste}
        onKeyDown={handleKeyDown}
        ringClass={accent().ring}
        inputRef={(el) => (overlayInputRef = el)}
      >
        <RowsList large />
      </MobileSearchOverlay>
    </>
  );
}
