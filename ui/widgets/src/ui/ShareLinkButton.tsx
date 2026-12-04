// A one-tap "here's the link to this page" button.
//
// Why it exists: installed as a PWA there is no address bar, so on a phone
// there's no way to grab the URL of the page you're looking at. This puts it
// one tap away.
//
// It opens the phone's native share sheet when the browser has one, and falls
// back to copying the link to the clipboard everywhere else (desktop). The
// label says which of the two you'll get, so nothing is a surprise.

import { Show, createSignal } from 'solid-js';
import { copyToClipboard } from '@tpg-kit/browser';

interface ShareLinkButtonProps {
  /** The link to hand over. Defaults to the page you're on. */
  url?: string;
  /** Title offered to the native share sheet. */
  title?: string;
  /** Override the label. Defaults to "Share" or "Copy link". */
  label?: string;
  /** Extra classes — e.g. `w-full` to stretch it. */
  class?: string;
}

const canShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

export function ShareLinkButton(props: ShareLinkButtonProps) {
  const [copied, setCopied] = createSignal(false);

  const url = () => props.url ?? window.location.href;
  const label = () => props.label ?? (canShare() ? 'Share' : 'Copy link');

  async function copy() {
    if (!(await copyToClipboard(url()))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleClick() {
    if (canShare()) {
      try {
        await navigator.share({ title: props.title, url: url() });
        return;
      } catch (e) {
        // Backed out of the share sheet — leave them alone.
        if (e instanceof Error && e.name === 'AbortError') return;
        // Anything else (share refused here): copying still works.
      }
    }
    await copy();
  }

  return (
    <button
      class={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border transition-colors ${
        copied() ? 'border-accent-green/30 bg-accent-green/10 text-accent-green' : 'border-white/10 bg-bg-secondary hover:bg-white/5 text-text-primary'
      } ${props.class ?? ''}`}
      onClick={() => void handleClick()}
      title="Grab a link to this page"
    >
      <Show
        when={copied()}
        fallback={
          <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
            />
          </svg>
        }
      >
        <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
        </svg>
      </Show>
      {copied() ? 'Link copied' : label()}
    </button>
  );
}
