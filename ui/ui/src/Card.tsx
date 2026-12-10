import type { JSX } from '@solidjs/web';
import { createSignal, Show, untrack } from 'solid-js';
import { uiStorage } from './platform';

const COLLAPSE_STORAGE_PREFIX = 'tpg_collapse_';

interface CardProps {
  title?: string;
  icon?: JSX.Element;
  headerRight?: JSX.Element;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  storageKey?: string;
  keepMounted?: boolean;
  collapsedContent?: JSX.Element;
  /** Visual nesting level: 1 = top-level section (brighter), 2 = nested sub-section (subtler) */
  level?: 1 | 2;
  /**
   * Self-contained panel for full-page layouts: own rounding + border, like
   * the round bar. The default is the sidebar look — full-bleed via -mx-4, which
   * assumes a px-4 ancestor and breaks anywhere else.
   */
  standalone?: boolean;
  class?: string;
  children: JSX.Element;
}

// uiStorage never throws: a storage that fails is reported by the platform, and reads as empty.
function loadCollapseState(key: string, defaultValue: boolean): boolean {
  const stored = uiStorage.getItem(COLLAPSE_STORAGE_PREFIX + key);
  return stored !== null ? stored === 'true' : defaultValue;
}

function saveCollapseState(key: string, collapsed: boolean) {
  uiStorage.setItem(COLLAPSE_STORAGE_PREFIX + key, String(collapsed));
}

/** Open (or fold) a remembered card before its page mounts: a link that says "change it there" lands on it open. */
export function setCardCollapsed(storageKey: string, collapsed: boolean): void {
  saveCollapseState(storageKey, collapsed);
}

export function Card(props: CardProps) {
  // `defaultCollapsed` is a default: read once, as the card is made, and never followed, so a
  // caller's computed default can't fold or open the card under the person who toggled it.
  const fallback = untrack(() => props.defaultCollapsed ?? false);
  // What's remembered under the key, or that default. A new `storageKey` is another thing to
  // remember and takes its own state; nothing else overwrites a toggle.
  const [collapsed, setCollapsed] = createSignal(() => (props.storageKey ? loadCollapseState(props.storageKey, fallback) : fallback));

  function toggleCollapse() {
    const newState = !collapsed();
    setCollapsed(newState);
    if (props.storageKey) {
      saveCollapseState(props.storageKey, newState);
    }
  }

  const level = () => props.level ?? (props.icon ? 2 : 1);

  return (
    <div class={`${props.standalone ? 'rounded-xl border border-white/10 bg-bg-tertiary/30 overflow-hidden' : '-mx-4'} ${props.class ?? ''}`}>
      <Show when={props.title}>
        <div
          class={`
            flex items-center justify-between px-4 py-2.5 border-b border-white/5
            ${level() === 1 ? 'bg-white/[0.08]' : 'bg-white/[0.04]'}
            ${props.collapsible ? 'cursor-pointer hover:bg-white/[0.07] transition-colors' : ''}
          `}
          onClick={() => props.collapsible && toggleCollapse()}
        >
          <div class="flex items-center gap-2">
            {props.icon}
            <h3 class={`text-sm font-semibold ${level() === 1 ? 'text-text-primary' : 'text-text-secondary'}`}>{props.title}</h3>
          </div>
          <div class="flex items-center gap-2">
            {props.headerRight}
            <Show when={props.collapsible}>
              <svg
                class={`w-4 h-4 text-text-muted transition-transform ${collapsed() ? '-rotate-90' : ''}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
              </svg>
            </Show>
          </div>
        </div>
      </Show>
      {props.keepMounted ? (
        <div class={`px-4 py-3 ${collapsed() ? 'hidden' : ''}`}>{props.children}</div>
      ) : (
        <Show when={!collapsed()}>
          <div class="px-4 py-3">{props.children}</div>
        </Show>
      )}
      <Show when={collapsed()}>{props.collapsedContent}</Show>
    </div>
  );
}
