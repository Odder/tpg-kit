import type { JSX } from '@solidjs/web';
import { omit } from 'solid-js';

interface InputProps extends JSX.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
}

export function Input(props: InputProps) {
  const rest = omit(props, 'label', 'error', 'class');

  return (
    <div class="space-y-1">
      {props.label && <label class="block text-xs font-medium text-text-secondary">{props.label}</label>}
      <input
        class={`
          w-full bg-bg-tertiary border rounded-lg
          px-3 py-2 text-sm text-text-primary
          placeholder:text-text-muted
          focus:outline-none focus:ring-2 focus:ring-accent-blue/50
          transition-colors
          ${props.error ? 'border-accent-red' : 'border-white/10 focus:border-accent-blue'}
          ${props.class ?? ''}
        `}
        {...rest}
      />
      {props.error && <p class="text-xs text-accent-red">{props.error}</p>}
    </div>
  );
}
