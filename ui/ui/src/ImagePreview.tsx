import { createSignal, createEffect, Show } from 'solid-js';

export interface ImagePreviewProps {
  url: string;
  /** Extra classes for the <img> (e.g. a tighter max-height). */
  class?: string;
  alt?: string;
}

/**
 * Renders an image from a URL with graceful failure: if the image can't load
 * (dead link, or the URL isn't actually an image), the component renders
 * nothing — so this doubles as the real "is it an image?" test. Clicking opens
 * the full-size original in a new tab.
 */
export function ImagePreview(props: ImagePreviewProps) {
  const [failed, setFailed] = createSignal(false);
  const [loaded, setLoaded] = createSignal(false);

  // Reset load state when pointed at a different URL (the component instance can
  // be reused across selections).
  createEffect(() => {
    props.url;
    setFailed(false);
    setLoaded(false);
  });

  return (
    <Show when={!failed()}>
      <button
        type="button"
        class="block w-full overflow-hidden rounded-md border border-white/10 bg-bg-tertiary/40 hover:border-white/25 transition-colors"
        title="Open image in new tab"
        onClick={(e) => {
          e.stopPropagation();
          window.open(props.url, '_blank', 'noopener,noreferrer');
        }}
      >
        <img
          src={props.url}
          alt={props.alt ?? 'Preview'}
          loading="lazy"
          referrerpolicy="no-referrer"
          class={`w-full object-contain max-h-40 ${loaded() ? '' : 'opacity-0'} ${props.class ?? ''}`}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      </button>
    </Show>
  );
}
