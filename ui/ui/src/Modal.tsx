import { type JSX, Portal } from '@solidjs/web';
import { createEffect, Show } from 'solid-js';
import { useIsMobile } from '@tpg-kit/solid';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: JSX.Element;
  size?: 'sm' | 'md' | 'lg' | 'full';
}

const sizeClasses = {
  sm: 'max-w-md',
  md: 'max-w-2xl',
  lg: 'max-w-4xl',
  full: 'max-w-[95vw] max-h-[95vh]',
};

export function Modal(props: ModalProps) {
  const size = () => props.size ?? 'md';
  const isMobile = useIsMobile();

  // Handle escape key
  createEffect(
    () => props.isOpen,
    (isOpen) => {
      if (!isOpen) return;

      const handleEscape = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          props.onClose();
        }
      };

      document.addEventListener('keydown', handleEscape);
      document.body.style.overflow = 'hidden';

      return () => {
        document.removeEventListener('keydown', handleEscape);
        document.body.style.overflow = '';
      };
    },
  );

  return (
    <Show when={props.isOpen}>
      <Portal>
        <div class="fixed inset-0 z-50 flex items-end md:items-center justify-center md:p-4">
          {/* Backdrop */}
          <div class="absolute inset-0 bg-black/60 backdrop-blur-sm animate-fade-in" onClick={() => props.onClose()} />

          {/* Modal content — full-width bottom sheet on mobile, centered dialog on desktop */}
          <div
            role="dialog"
            aria-modal="true"
            aria-label={props.title}
            class={`
              relative w-full
              ${isMobile() ? 'rounded-t-2xl max-h-[90vh] animate-slide-up' : `${sizeClasses[size()]} rounded-xl animate-fade-in`}
              bg-bg-secondary border border-white/10 shadow-2xl
            `}
          >
            {/* Header */}
            <Show when={props.title}>
              <div class="flex items-center justify-between px-4 md:px-6 py-3 md:py-4 border-b border-white/10">
                <h2 class="text-base md:text-lg font-semibold text-text-primary">{props.title}</h2>
                <button class="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors" onClick={() => props.onClose()}>
                  <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </Show>

            {/* Drag handle for mobile */}
            <Show when={isMobile() && !props.title}>
              <div class="flex justify-center pt-2 pb-1">
                <div class="w-10 h-1 rounded-full bg-white/20" />
              </div>
            </Show>

            {/* Body. On phones MapPreviewModal's map height (@tpg-kit/widgets) follows this scroll
                area's height and pb-safe: max-h-[calc(90vh-4rem)] less the bottom inset (D55). */}
            <div class={`${props.title ? '' : 'pt-4'} ${isMobile() ? 'overflow-y-auto max-h-[calc(90vh-4rem)] pb-safe' : ''}`}>{props.children}</div>
          </div>
        </div>
      </Portal>
    </Show>
  );
}
