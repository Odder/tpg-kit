// The host tool's one confirm: what's about to happen, said before it happens.
//
// The round bar's steps (start, end, post results, the next round, unlock…) and
// what Communications sends through the TPG bot all ask through this. It shows
// the exact words that go in the thread, the facts that matter (targets, the end
// time in plain words, a round it closes first), anything worth knowing as a
// warning, and, when it can't go at all, why — with the button off.

import type { JSX } from '@solidjs/web';
import { createSignal, For, Show } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import { splitDiscordMessages } from '@tpg-kit/format';
import { readableMentions } from '../stores/host-bot';
import { DiscordPreview } from './DiscordPreview';

export interface ConfirmRequest {
  title: string;
  /** What happens, in a sentence or two, then any facts. */
  body: () => JSX.Element;
  /** Worth knowing, but nothing stops. */
  problems?: () => readonly string[];
  /** Why it can't go: the button is off, and this says so. */
  blocked?: () => string | null;
  /** Still working out what would happen (asking the bot). */
  loading?: () => boolean;
  confirmLabel: string;
  danger?: boolean;
  /** Runs on confirm. The dialog stays open, busy, until it's done. */
  run: () => Promise<unknown> | unknown;
}

export function ConfirmDialog(props: { request: ConfirmRequest | null; onClose: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const blocked = () => props.request?.blocked?.() ?? null;
  const loading = () => props.request?.loading?.() ?? false;

  async function confirm() {
    const request = props.request;
    if (!request || busy() || loading() || blocked()) return;
    setBusy(true);
    try {
      await request.run();
    } finally {
      setBusy(false);
      props.onClose();
    }
  }

  return (
    <Modal isOpen={!!props.request} onClose={() => !busy() && props.onClose()} title={props.request?.title} size="sm">
      <Show when={props.request}>
        {(request) => (
          <div class="px-4 md:px-6 py-4 space-y-3">
            <Show when={!loading()} fallback={<p class="text-sm text-text-muted">Asking the TPG bot what it would do…</p>}>
              <div class="space-y-3 text-sm text-text-secondary">{request().body()}</div>
              <Show when={(request().problems?.() ?? []).length > 0}>
                <ul class="space-y-1">
                  <For each={request().problems?.() ?? []}>
                    {(problem) => (
                      <li class="flex items-start gap-1.5 text-xs text-accent-orange">
                        <WarnIcon />
                        <span>{problem}</span>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
              <Show when={blocked()}>
                {(why) => (
                  <p class="flex items-start gap-1.5 px-3 py-2 rounded-lg bg-accent-red/10 border border-accent-red/30 text-xs text-accent-red">
                    <WarnIcon />
                    <span>{why()}</span>
                  </p>
                )}
              </Show>
            </Show>
            <div class="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="secondary" disabled={busy()} onClick={props.onClose}>
                Cancel
              </Button>
              <Button size="sm" variant={request().danger ? 'danger' : 'primary'} disabled={busy() || loading() || !!blocked()} onClick={() => void confirm()}>
                {busy() ? 'Working on it…' : request().confirmLabel}
              </Button>
            </div>
          </div>
        )}
      </Show>
    </Modal>
  );
}

function WarnIcon() {
  return (
    <svg class="w-3.5 h-3.5 mt-px flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M12 9v2m0 4h.01M5.07 19h13.86a2 2 0 001.74-3L13.74 4a2 2 0 00-3.48 0L3.33 16a2 2 0 001.74 3z"
      />
    </svg>
  );
}

/** The exact words that go in the thread, as Discord shows them: mentions by name, not by number. */
export function PostPreview(props: { text: string; label: string }) {
  return (
    <div class="space-y-1">
      <p class="text-xs text-text-muted">{props.label}</p>
      <div class="max-h-64 overflow-y-auto rounded-lg">
        <DiscordPreview parts={splitDiscordMessages(readableMentions(props.text))} />
      </div>
    </div>
  );
}

/** A plain fact under the main sentence: "3 targets", "It ends by itself on…". */
export function Fact(props: { children: JSX.Element }) {
  return (
    <p class="flex items-start gap-1.5 text-xs text-text-secondary">
      <svg class="w-3.5 h-3.5 mt-px flex-shrink-0 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
      </svg>
      <span>{props.children}</span>
    </p>
  );
}

// ─── Time in plain words ─────────────────────────────────────

/** "2 h 10 min", "3 days", "under a minute". */
export function spanWords(ms: number): string {
  const minutes = Math.round(Math.abs(ms) / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    const rest = minutes % 60;
    return rest ? `${hours} h ${rest} min` : `${hours} h`;
  }
  const days = Math.round(hours / 24);
  return `${days} days`;
}

/** "Sat 14 Nov, 18:00", in the host's own time. */
export function whenWords(at: string | number): string {
  const time = typeof at === 'number' ? at : new Date(at).getTime();
  if (!Number.isFinite(time)) return '';
  return new Date(time).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
