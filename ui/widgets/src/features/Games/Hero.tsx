import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';
import { A } from '@solidjs/router';

interface HeroProps {
  eyebrow?: string;
  title: string;
  subtitle?: JSX.Element;
  /** Optional back link shown above the title. */
  backHref?: string;
  backLabel?: string;
  right?: JSX.Element;
  children?: JSX.Element;
}

/**
 * Showcase section header — a soft gold glow over the dark theme. Reused across
 * every Games page so the section reads as one "broadcast" surface.
 */
export function Hero(props: HeroProps) {
  return (
    <div class="relative overflow-hidden border-b border-white/10">
      {/* ambient glow */}
      <div
        class="absolute inset-0 pointer-events-none opacity-70"
        style={{
          background:
            'radial-gradient(60% 120% at 15% -20%, rgb(var(--tpg-accent-yellow) / 0.18), transparent 60%), radial-gradient(50% 120% at 95% 0%, rgb(var(--tpg-accent-purple) / 0.10), transparent 55%)',
        }}
      />
      <div class="relative max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <Show when={props.backHref}>
          <A href={props.backHref!} class="inline-flex items-center gap-1.5 text-xs text-text-muted hover:text-text-secondary transition-colors mb-3">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
            </svg>
            {props.backLabel ?? 'Back'}
          </A>
        </Show>
        <div class="flex items-start justify-between gap-4 flex-wrap">
          <div class="min-w-0">
            <Show when={props.eyebrow}>
              <div class="text-[11px] font-semibold uppercase tracking-[0.2em] text-accent-yellow/90 mb-1">{props.eyebrow}</div>
            </Show>
            <h1 class="text-2xl sm:text-3xl font-bold text-text-primary tracking-tight">{props.title}</h1>
            <Show when={props.subtitle}>
              <div class="mt-1.5 text-sm text-text-secondary">{props.subtitle}</div>
            </Show>
          </div>
          <Show when={props.right}>
            <div class="shrink-0">{props.right}</div>
          </Show>
        </div>
        {props.children}
      </div>
    </div>
  );
}
