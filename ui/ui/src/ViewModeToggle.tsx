/**
 * ViewModeToggle - Toggle button group for switching between view modes
 *
 * A compact toggle for switching between different view modes (e.g., results/midpoints/voronoi).
 * Extracts duplicated pattern from Calculator.tsx and Analysis.tsx
 *
 * @see REFACTORING_ROADMAP.md Task 2.2
 */

import { For } from 'solid-js';

export interface ViewMode {
  id: string;
  label: string;
}

export interface ViewModeToggleProps<T extends string = string> {
  /** Available modes */
  modes: ViewMode[];
  /** The active mode's id: the value (`activeMode={mode()}`), as every prop is. */
  activeMode: T;
  /** Called when mode changes */
  onModeChange: (mode: T) => void;
  /** Accent color for active state */
  color?: 'blue' | 'green' | 'purple' | 'orange';
  /** Size variant */
  size?: 'sm' | 'md';
  /** Additional class for container */
  class?: string;
}

const colorClasses = {
  blue: 'bg-accent-blue text-white',
  green: 'bg-accent-green text-white',
  purple: 'bg-accent-purple text-white',
  orange: 'bg-accent-orange text-white',
};

const sizeClasses = {
  sm: 'px-2 py-1 text-[10px]',
  md: 'px-3 py-1.5 text-xs',
};

export function ViewModeToggle<T extends string = string>(props: ViewModeToggleProps<T>) {
  const colorClass = () => colorClasses[props.color ?? 'blue'];
  const sizeClass = () => sizeClasses[props.size ?? 'md'];

  return (
    <div class={`flex gap-1 p-1 bg-bg-tertiary rounded-lg ${props.class ?? ''}`}>
      <For each={props.modes}>
        {(mode) => (
          <button
            type="button"
            class={`flex-1 rounded-md transition-all ${sizeClass()} ${
              props.activeMode === mode.id ? colorClass() : 'text-text-secondary hover:text-text-primary hover:bg-white/5'
            }`}
            onClick={() => props.onModeChange(mode.id as T)}
          >
            {mode.label}
          </button>
        )}
      </For>
    </div>
  );
}
