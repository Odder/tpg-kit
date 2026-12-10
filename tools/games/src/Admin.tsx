// /admin — Games-page listing moderation. Unlisted (no nav entry); the Worker
// enforces access (ADMIN_DISCORD_IDS), this page just renders the queue.
//
// Approval-first: hosts request a listing from their host Leaderboard page and
// the request lands here. Approve puts the board on /games, Feature floats it
// to the front of its group, Hide keeps it off (and out of the pending queue),
// Clear forgets the decision. The add-by-slug row force-lists a board that
// never requested (that's how the pre-directory boards were seeded).

import { createDeferred, createSignal, Errored, For, Loading, Show } from 'solid-js';
import { Button } from '@tpg-kit/ui';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite, link } from '@tpg-kit/shell';
import {
  isValidSlug,
  type AdminListingEntry,
  type ListingAction,
} from '@tpg-kit/client';
import { CommunityApiError } from '@tpg-kit/client';
import { siteApi } from '@tpg-kit/shell/api';
import { isAuthenticated, currentUser, login, mockLogin, ensureFreshToken } from '@tpg-kit/shell/auth';

function timeAgo(ms: number): string {
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

const MOD_CHIP: Record<string, string> = {
  pending: 'bg-accent-orange/15 text-accent-orange',
  approved: 'bg-accent-green/15 text-accent-green',
  featured: 'bg-accent-purple/15 text-accent-purple',
  hidden: 'bg-accent-red/15 text-accent-red',
};

export function Admin() {
  usePageTitle('Admin', installedSite().name);

  return (
    <div class="h-full overflow-y-auto">
      <div class="max-w-3xl mx-auto px-4 py-6 space-y-5">
        <div>
          <h1 class="text-lg font-semibold text-text-primary">Games page moderation</h1>
          <p class="text-sm text-text-muted mt-0.5">
            Listing requests for the <a href="/games" class="text-accent-blue hover:underline">Games overview</a> — approve, feature or hide. End any game a host left running.
          </p>
        </div>

        <Show
          when={isAuthenticated()}
          fallback={
            // Signed out
            <div class="rounded-2xl border border-dashed border-white/15 bg-bg-secondary/40 p-8 text-center space-y-3">
              <p class="text-sm text-text-secondary">Sign in with Discord to moderate.</p>
              <div class="flex justify-center gap-2">
                <Button variant="primary" onClick={() => login()}>Sign in with Discord</Button>
                <Show when={siteApi().kind === 'mock'}>
                  <Button
                    variant="secondary"
                    onClick={() => mockLogin({ discord_id: '100000000000000004', username: 'player-d', global_name: null, avatar: null })}
                  >
                    Continue as Tester (dev)
                  </Button>
                </Show>
              </div>
            </div>
          }
        >
          <Queue />
        </Show>
      </div>
    </div>
  );
}

/**
 * The queue, for whoever is signed in: the page makes one when someone signs in, so each sign-in starts
 * with no queue and nothing under the header until its own is in.
 */
function Queue() {
  // The queue is a request that holds nothing (createDeferred). Its first answer waits at the <Loading>
  // below, and a failure (the Worker's 403 for anyone who isn't an admin) shows at the <Errored>. After
  // that an action asks again (`asked`) and the list on screen stays until the new one lands. As a plain
  // async memo asked again with refresh() it held back everything written in the same tick: a row's
  // buttons stayed off, and the next action's busy mark and failure stayed unseen, until the queue
  // answered, and for good if it never did.
  const [asked, setAsked] = createSignal(0);
  const entries = createDeferred(async () => {
    asked();
    const token = await ensureFreshToken();
    if (!token) throw new CommunityApiError('Unauthorized', 401);
    return siteApi().leaderboards.adminListing(token);
  });
  const askAgain = () => setAsked(n => n + 1);
  const forbidden = (error: unknown) => error instanceof CommunityApiError && error.status === 403;

  const [busy, setBusy] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  async function act(slug: string, action: ListingAction) {
    setBusy(slug);
    setError(null);
    try {
      const token = await ensureFreshToken();
      if (!token) throw new Error('Session expired — sign in again.');
      await siteApi().leaderboards.moderate(slug, action, token);
      askAgain();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  // End (or reopen) a board — for hosts who never mark theirs finished. It
  // stays ended through the host's later publishes; only Reopen undoes it.
  // Answers whether it went through, for endBySlug.
  async function setStatus(slug: string, status: 'live' | 'final'): Promise<boolean> {
    setBusy(slug);
    setError(null);
    try {
      const token = await ensureFreshToken();
      if (!token) throw new Error('Session expired — sign in again.');
      await siteApi().leaderboards.adminSetStatus(slug, status, token);
      askAgain();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  // Force-list a board that never requested (seeding / rescuing).
  const [slugInput, setSlugInput] = createSignal('');
  const slugOk = () => isValidSlug(slugInput().trim());
  async function addBySlug() {
    const slug = slugInput().trim();
    if (!isValidSlug(slug)) return;
    await act(slug, 'approve');
    setSlugInput('');
  }
  async function endBySlug() {
    const slug = slugInput().trim();
    if (!isValidSlug(slug)) return;
    if (await setStatus(slug, 'final')) setSlugInput('');
  }

  // Every answer brings new objects for the same boards, so both lists keep a row by its board's slug:
  // a row stays through a reload, and what it shows follows its entry.
  const pending = () => entries().filter(e => e.moderation === 'pending');
  const decided = () => entries().filter(e => e.moderation !== 'pending');

  const Row = (props: { e: AdminListingEntry }) => (
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 rounded-xl border border-white/10 bg-bg-secondary/40">
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2 min-w-0">
          <a
            href={link('boards:board', { slug: props.e.slug }) ?? undefined}
            target="_blank"
            rel="noopener"
            class="text-sm font-medium text-text-primary truncate hover:text-accent-blue transition-colors"
          >
            {props.e.title}
          </a>
          <span class={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${MOD_CHIP[props.e.moderation]}`}>
            {props.e.moderation}
          </span>
          <Show when={props.e.status === 'final'}>
            <span class="px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 bg-white/10 text-text-secondary">ended</span>
          </Show>
          <Show when={props.e.visibility !== 'public'}>
            <span class="px-1.5 py-0.5 rounded text-[10px] bg-accent-red/15 text-accent-red shrink-0" title="Non-public boards never appear in the directory">
              {props.e.visibility}
            </span>
          </Show>
        </div>
        <div class="text-[11px] text-text-muted truncate">
          by {props.e.display_name} · {props.e.server ?? 'no server'} · {props.e.format_label ?? '—'}
          {props.e.season != null ? ` · S${props.e.season}` : ''} · {props.e.round_count} rounds ·
          updated {timeAgo(props.e.last_updated_ms)}
          <Show when={!props.e.listed}> · host hasn't requested</Show>
        </div>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <Show when={props.e.moderation !== 'approved'}>
          <Button size="sm" variant="secondary" disabled={busy() === props.e.slug} onClick={() => void act(props.e.slug, 'approve')}>Approve</Button>
        </Show>
        <Show when={props.e.moderation !== 'featured'}>
          <Button size="sm" variant="ghost" disabled={busy() === props.e.slug} onClick={() => void act(props.e.slug, 'feature')}>Feature</Button>
        </Show>
        <Show when={props.e.moderation !== 'hidden'}>
          <Button size="sm" variant="ghost" disabled={busy() === props.e.slug} onClick={() => void act(props.e.slug, 'hide')}>Hide</Button>
        </Show>
        <Show when={props.e.moderation !== 'pending'}>
          <Button size="sm" variant="ghost" disabled={busy() === props.e.slug} onClick={() => void act(props.e.slug, 'clear')} title="Forget the decision — back to pending">Clear</Button>
        </Show>
        <span class="w-px h-4 bg-white/10 mx-0.5" />
        <Show
          when={props.e.status === 'final'}
          fallback={
            <Button size="sm" variant="ghost" disabled={busy() === props.e.slug} onClick={() => void setStatus(props.e.slug, 'final')} title="Mark the game finished — the host's later publishes can't undo it">
              End
            </Button>
          }
        >
          <Button size="sm" variant="ghost" disabled={busy() === props.e.slug} onClick={() => void setStatus(props.e.slug, 'live')} title="Back to live">
            Reopen
          </Button>
        </Show>
      </div>
    </div>
  );

  return (
    <Errored
      fallback={failure => (
        <Show when={forbidden(failure())} fallback={<div class="text-sm text-accent-red">{String(failure())}</div>}>
          {/* Signed in but not on the Worker's admin list */}
          <div class="rounded-2xl border border-white/10 bg-bg-secondary/40 p-8 text-center">
            <p class="text-sm text-text-secondary">
              This isn't your button to press — <span class="font-mono text-text-primary">{currentUser()?.username}</span> isn't on the admin list.
            </p>
          </div>
        </Show>
      )}
    >
      <Loading>
        <Show when={error()}>
          <div class="text-xs text-accent-red bg-accent-red/10 border border-accent-red/20 rounded-lg px-3 py-2">{error()}</div>
        </Show>

        {/* The queue */}
        <section class="space-y-2">
          <h2 class="text-sm font-semibold uppercase tracking-wider text-text-secondary">
            Pending {pending().length > 0 ? `(${pending().length})` : ''}
          </h2>
          <Show
            when={pending().length > 0}
            fallback={<p class="text-sm text-text-muted">Nothing waiting — all caught up.</p>}
          >
            <For each={pending()} keyed={e => e.slug}>{e => <Row e={e()} />}</For>
          </Show>
        </section>

        {/* Decided */}
        <Show when={decided().length > 0}>
          <section class="space-y-2">
            <h2 class="text-sm font-semibold uppercase tracking-wider text-text-secondary">Decided</h2>
            <For each={decided()} keyed={e => e.slug}>{e => <Row e={e()} />}</For>
          </section>
        </Show>

        {/* Force-list by slug (seeding boards that never requested) */}
        <section class="space-y-2 pt-2 border-t border-white/10">
          <h2 class="text-sm font-semibold uppercase tracking-wider text-text-secondary">Any board, by slug</h2>
          <div class="flex items-center gap-2">
            <div class="flex items-center gap-1.5 flex-1 px-3 py-2 rounded-lg bg-bg-tertiary border border-white/10 focus-within:border-accent-blue/50">
              <span class="text-xs text-text-muted shrink-0 font-mono">/leaderboard/</span>
              <input
                value={slugInput()}
                onInput={e => setSlugInput(e.currentTarget.value.toLowerCase())}
                onKeyDown={e => { if (e.key === 'Enter' && slugOk()) void addBySlug(); }}
                class="flex-1 min-w-0 bg-transparent text-sm text-text-primary font-mono focus:outline-none"
                placeholder="board-slug"
              />
            </div>
            <Button size="sm" variant="secondary" disabled={!slugOk() || !!busy()} onClick={() => void addBySlug()}>
              Approve
            </Button>
            <Button size="sm" variant="ghost" disabled={!slugOk() || !!busy()} onClick={() => void endBySlug()}>
              End
            </Button>
          </div>
          <p class="text-[11px] text-text-muted">
            Approve lists a board whose host never requested it (approving counts as the request).
            End marks any board finished, listed or not — it stays ended through the host's later publishes.
          </p>
        </section>
      </Loading>
    </Errored>
  );
}

export default Admin;
