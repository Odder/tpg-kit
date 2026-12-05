import type { JSX } from '@solidjs/web';
import { splitProps } from 'solid-js';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary: 'bg-accent-blue hover:bg-accent-blue/80 text-white focus:ring-accent-blue/50',
  secondary: 'bg-bg-tertiary hover:bg-bg-tertiary/80 text-text-primary border border-white/10 focus:ring-white/20',
  ghost: 'bg-transparent hover:bg-white/5 text-text-secondary focus:ring-white/20',
  danger: 'bg-accent-red hover:bg-accent-red/80 text-white focus:ring-accent-red/50',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-sm',
  md: 'px-4 py-2 text-sm',
  lg: 'px-6 py-3 text-base',
};

export function Button(props: ButtonProps) {
  const [local, rest] = splitProps(props, ['variant', 'size', 'fullWidth', 'class', 'children']);

  const variant = () => local.variant ?? 'primary';
  const size = () => local.size ?? 'md';

  return (
    <button
      class={`
        ${variantClasses[variant()]}
        ${sizeClasses[size()]}
        ${local.fullWidth ? 'w-full' : ''}
        rounded-lg font-medium transition-all duration-200
        focus:outline-none focus:ring-2
        disabled:opacity-50 disabled:cursor-not-allowed
        ${local.class ?? ''}
      `}
      {...rest}
    >
      {local.children}
    </button>
  );
}
