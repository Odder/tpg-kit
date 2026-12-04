import { createSignal, Show } from 'solid-js';
import { Button } from '@tpg-kit/ui';
import { working } from '../stores/host';
import { republishLiveBoard } from '../lib/leaderboard/republish';
import { link } from '@tpg-kit/shell';

/** "3m ago" / "2h ago" — a coarse, non-ticking last-updated hint. */
function timeAgo(ms: number): string {
  const secs = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (secs < 45) return 'just now';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

/**
 * One-click "push the current submissions to the already-published board". Reused
 * on both the Leaderboard and Submissions pages so the update UX lives in one
 * place. Renders nothing unless this competition has a live (non-final) board.
 */
export function LiveBoardUpdateButton(props: { class?: string; compact?: boolean }) {
  const [updating, setUpdating] = createSignal(false);
  const [note, setNote] = createSignal<{ ok: boolean; text: string } | null>(null);
  let noteTimer: ReturnType<typeof setTimeout> | undefined;

  /** Show only while the board is live — a finished (final) board isn't pushed to. */
  const liveBoard = () => (working.published?.status !== 'final' ? working.published : undefined);

  async function push() {
    setUpdating(true);
    setNote(null);
    clearTimeout(noteTimer);
    const res = await republishLiveBoard();
    setUpdating(false);
    // A push that lands after the host switched competition still goes to the
    // board it started for — so name it, rather than implying the one now open.
    setNote(res.ok ? { ok: true, text: res.context ? `Updated ${res.context}'s board.` : 'Board updated.' } : { ok: false, text: res.error });
    if (res.ok) noteTimer = setTimeout(() => setNote(null), 2500);
  }

  return (
    <Show when={liveBoard()}>
      {(pub) => (
        <div class={`space-y-1.5 ${props.class ?? ''}`}>
          <div class="flex items-center gap-2">
            <Button
              size="sm"
              variant={props.compact ? 'secondary' : 'primary'}
              class="flex-1"
              disabled={updating()}
              title="Push the current submissions to your published board"
              onClick={() => void push()}
            >
              <span class="inline-flex items-center gap-1.5">
                <svg class="w-3.5 h-3.5" classList={{ 'animate-spin': updating() }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                  />
                </svg>
                {updating() ? 'Updating…' : 'Update live board'}
              </span>
            </Button>
            <a
              href={link('boards:board', { slug: pub().slug }) ?? undefined}
              target="_blank"
              rel="noopener"
              class="px-2 py-1 rounded-md text-xs text-text-secondary border border-white/10 hover:text-text-primary hover:bg-white/5 transition-colors"
            >
              view ↗
            </a>
          </div>
          {/* Compact mode keeps it quiet: a result flashes, but no persistent "updated" line. */}
          <Show
            when={note()}
            fallback={
              <Show when={!props.compact}>
                <div class="text-[11px] text-text-muted">Updated {timeAgo(pub().lastUpdated)}</div>
              </Show>
            }
          >
            {(n) => <div class={`text-[11px] ${n().ok ? 'text-accent-green' : 'text-accent-red'}`}>{n().text}</div>}
          </Show>
        </div>
      )}
    </Show>
  );
}
