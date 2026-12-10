import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Main label to the right of the track. */
  label?: JSX.Element | string;
  /** Muted helper line under the label. */
  description?: JSX.Element | string;
  size?: 'sm' | 'md';
  disabled?: boolean;
}

/**
 * An iOS-style toggle — friendlier than a bare checkbox for on/off choices.
 * The whole row is clickable; label and description are optional.
 */
export function Switch(props: SwitchProps) {
  const sm = () => (props.size ?? 'sm') === 'sm';
  return (
    <label class={`flex items-start gap-2.5 select-none ${props.disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>
      <button
        type="button"
        role="switch"
        aria-checked={props.checked ? 'true' : 'false'}
        disabled={props.disabled}
        onClick={() => props.onChange(!props.checked)}
        class={`
          relative flex-shrink-0 rounded-full transition-colors duration-150 mt-0.5
          ${sm() ? 'w-8 h-[18px]' : 'w-10 h-[22px]'}
          ${props.checked ? 'bg-accent-blue' : 'bg-white/15'}
        `}
      >
        <span
          class={`
            absolute top-[2px] rounded-full bg-white shadow transition-all duration-150
            ${sm() ? 'w-[14px] h-[14px]' : 'w-[18px] h-[18px]'}
            ${props.checked ? (sm() ? 'left-[16px]' : 'left-[20px]') : 'left-[2px]'}
          `}
        />
      </button>
      {/* No onClick here — the <label> forwards clicks to the button for us. */}
      <Show when={props.label || props.description}>
        <span class="space-y-0.5 min-w-0">
          <Show when={props.label}>
            <span class="block text-xs text-text-secondary">{props.label}</span>
          </Show>
          <Show when={props.description}>
            <span class="block text-[11px] text-text-muted">{props.description}</span>
          </Show>
        </span>
      </Show>
    </label>
  );
}
