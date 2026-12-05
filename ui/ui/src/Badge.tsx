import type { JSX } from '@solidjs/web';

type BadgeVariant = 'default' | 'success' | 'warning' | 'danger' | 'info';

interface BadgeProps {
  variant?: BadgeVariant;
  children: JSX.Element;
  class?: string;
}

const variantClasses: Record<BadgeVariant, string> = {
  default: 'bg-bg-tertiary text-text-secondary',
  success: 'bg-accent-green/20 text-accent-green',
  warning: 'bg-accent-orange/20 text-accent-orange',
  danger: 'bg-accent-red/20 text-accent-red',
  info: 'bg-accent-blue/20 text-accent-blue',
};

export function Badge(props: BadgeProps) {
  const variant = () => props.variant ?? 'default';

  return (
    <span
      class={`
        inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium
        ${variantClasses[variant()]}
        ${props.class ?? ''}
      `}
    >
      {props.children}
    </span>
  );
}
