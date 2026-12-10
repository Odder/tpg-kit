import type { JSX } from '@solidjs/web';
import { For } from 'solid-js';

interface Tab {
  id: string;
  label: string;
  icon?: JSX.Element;
}

interface TabsProps {
  tabs: Tab[];
  /** The active tab's id: the value (`activeTab={tab()}`), as every prop is. */
  activeTab: string;
  onTabChange: (id: string) => void;
  size?: 'sm' | 'md';
}

export function Tabs(props: TabsProps) {
  const size = () => props.size ?? 'md';

  return (
    <div class="flex flex-wrap gap-1 p-1 bg-bg-tertiary/50 rounded-lg">
      <For each={props.tabs}>
        {(tab) => (
          <button
            class={`
              flex items-center gap-2 rounded-md font-medium transition-all
              ${size() === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm'}
              ${props.activeTab === tab.id ? 'bg-accent-blue text-white shadow-md' : 'text-text-secondary hover:text-text-primary hover:bg-white/5'}
            `}
            onClick={() => props.onTabChange(tab.id)}
          >
            {tab.icon}
            {tab.label}
          </button>
        )}
      </For>
    </div>
  );
}
