/**
 * CoordinateInput - Coordinate input field with map picker button
 *
 * Combines text input with a "pick from map" toggle button.
 * Extracts duplicated pattern from Calculator.tsx and Analysis.tsx
 *
 * @see REFACTORING_ROADMAP.md Task 2.1
 */

import type { JSX } from '@solidjs/web';
import { splitProps } from 'solid-js';
import { Input } from '@tpg-kit/ui';

export interface CoordinateInputProps {
  /** Current input value */
  value: string;
  /** Called when input value changes */
  onInput: (value: string) => void;
  /** Label for the input field */
  label?: string;
  /** Placeholder text */
  placeholder?: string;
  /** Whether "pick from map" mode is active */
  isPickMode?: boolean;
  /** Called when pick mode is toggled */
  onPickModeToggle?: () => void;
  /** Text shown when pick mode is active */
  pickModeActiveText?: string;
  /** Text shown when pick mode is inactive */
  pickModeInactiveText?: string;
  /** Color for active pick mode (default: red for target) */
  pickModeColor?: 'red' | 'blue' | 'purple' | 'green';
  /** Show the pick from map button */
  showPickButton?: boolean;
  /** Additional class for the container */
  class?: string;
}

const pickModeColorClasses = {
  red: 'bg-accent-red text-white',
  blue: 'bg-accent-blue text-white',
  purple: 'bg-accent-purple text-white',
  green: 'bg-accent-green text-white',
};

export function CoordinateInput(props: CoordinateInputProps) {
  const [local, rest] = splitProps(props, [
    'value',
    'onInput',
    'label',
    'placeholder',
    'isPickMode',
    'onPickModeToggle',
    'pickModeActiveText',
    'pickModeInactiveText',
    'pickModeColor',
    'showPickButton',
    'class',
  ]);

  const handleInput: JSX.EventHandler<HTMLInputElement, InputEvent> = (e) => {
    local.onInput(e.currentTarget.value);
  };

  const activeText = () => local.pickModeActiveText ?? 'Click map to set...';
  const inactiveText = () => local.pickModeInactiveText ?? 'Pick from map';
  const showButton = () => local.showPickButton !== false && local.onPickModeToggle;
  const colorClass = () => pickModeColorClasses[local.pickModeColor ?? 'red'];

  return (
    <div class={local.class}>
      <div class={showButton() ? 'flex items-end gap-1' : ''}>
        <div class={showButton() ? 'flex-1' : ''}>
          <Input label={local.label ?? ''} placeholder={local.placeholder ?? 'lat, lng'} value={local.value} onInput={handleInput} {...rest} />
        </div>

        {showButton() && (
          <button
            type="button"
            class={`flex-shrink-0 p-2 rounded-lg transition-all ${
              local.isPickMode ? colorClass() : 'bg-bg-tertiary text-text-secondary hover:text-text-primary hover:bg-bg-tertiary/80'
            }`}
            onClick={local.onPickModeToggle}
            title={local.isPickMode ? activeText() : inactiveText()}
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
              />
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}
