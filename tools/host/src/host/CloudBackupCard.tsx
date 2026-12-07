// Cloud backup card — the top of the Contexts page.
//
// Signed out: one sentence + sign in. Signed in: backup status, a manual
// "Back up now", and the cloud list with Restore / Delete per context.
// Restore downloads the manifest + every blob first (all-or-nothing), shows
// the diff dialog, snapshots the local context to kv for Undo, and only then
// overwrites via replaceContextFromBackup.

import { createDeferred, createSignal, For, isPending, Loading, refresh, Show } from 'solid-js';
import { Button } from '@tpg-kit/ui';
import { MockLoginForm } from '@tpg-kit/shell';
import { siteApi } from '@tpg-kit/shell/api';
import { isAuthenticated, login } from '@tpg-kit/shell/auth';
import { fetchRestoreCandidate, applyRestore, type RestoreCandidate } from '../lib/backup/restore';
import { backupNow } from '../lib/backup/scheduler';
import { backupStatus, lastBackupAt, backupError } from '../lib/backup/status';
import type { BackupListEntry } from '@tpg-kit/client';
import { contexts, replaceContextFromBackup } from '../stores/host';
import type { HostConfig } from '@tpg-kit/scoring';
import { RestoreDiffDialog } from './RestoreDiffDialog';

function relative(ms: number): string {
  const delta = Date.now() - ms;
  if (delta < 60_000) return 'just now';
  const min = Math.floor(delta / 60_000);
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

/** The cloud's list of backups, or that it couldn't be fetched. */
interface CloudList {
  entries: BackupListEntry[];
  failed: boolean;
}
const NO_LIST: CloudList = { entries: [], failed: false };

export function CloudBackupCard() {
  const [showMockLogin, setShowMockLogin] = createSignal(false);
  const [busy, setBusy] = createSignal<string | null>(null); // ctxId being worked on
  const [notice, setNotice] = createSignal<{ text: string; error?: boolean } | null>(null);
  const [candidate, setCandidate] = createSignal<RestoreCandidate | null>(null);
  const [undoCtx, setUndoCtx] = createSignal<HostConfig | null>(null);
  const [listVersion, setListVersion] = createSignal(0);
  // The cloud list, asked again when the host signs in, after each "Back up now" and by "Try again"
  // (`listVersion`), and after a delete. The <Loading> below waits for the first answer. From then on
  // it's a request that holds nothing (createDeferred): the card keeps the list it has until the new
  // one is in. As a plain async memo it held back everything written in the tick that asked again,
  // so the button stayed busy and the notice unseen until the list answered, for good if it never
  // did. A list that can't be fetched is an answer that says so, never an error: one left in the
  // memo would stop the page.
  async function listBackups(): Promise<CloudList> {
    try {
      return { entries: (await siteApi().withAuth((token) => siteApi().backups.list(token))) ?? [], failed: false };
    } catch (e) {
      console.warn('[backup] could not list cloud backups', e);
      return { entries: [], failed: true };
    }
  }
  const cloud = createDeferred<CloudList>(() => {
    if (!isAuthenticated()) return NO_LIST;
    listVersion();
    return listBackups();
  });
  /** A new list is on its way (after "Back up now", or "Try again"): what's there stays meanwhile. */
  const listLoading = () => isPending(() => cloud());
  /** Asks again after a failure, and shows it's asking: a new question reads as loading, a refresh of the same one wouldn't here. */
  const retryList = () => {
    setListVersion((v) => v + 1);
  };

  const statusLine = () => {
    switch (backupStatus()) {
      case 'syncing':
        return 'Backing up…';
      case 'error':
        return `Backup failed — retrying (${backupError() ?? 'unknown error'})`;
      case 'ok':
        return lastBackupAt() ? `Backed up ${relative(lastBackupAt()!)}` : 'Up to date';
      default:
        return 'Waiting for first backup — every 15 minutes while you host.';
    }
  };

  async function handleBackupNow() {
    setBusy('__now__');
    setNotice(null);
    const result = await backupNow();
    setBusy(null);
    if (result.ok) {
      setNotice({ text: 'Backed up to the cloud.' });
    } else if (result.rateLimited) {
      setNotice({
        text: `Backed up less than a minute ago — hold on ~${result.retryAfterSec}s and try again.`,
      });
    } else {
      setNotice({ text: backupError() ?? 'Backup failed — see status above.', error: true });
    }
    setListVersion((v) => v + 1);
  }

  /** Download manifest + ALL blobs before showing the dialog; a missing blob
   *  fails the whole restore with local state untouched. */
  async function beginRestore(entry: BackupListEntry) {
    setBusy(entry.contextId);
    setNotice(null);
    try {
      const result = await fetchRestoreCandidate(entry.contextId);
      if (!result) {
        setNotice({ text: 'Your session expired — please sign in again.', error: true });
        return;
      }
      setCandidate(result);
    } catch (e) {
      setNotice({ text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setBusy(null);
    }
  }

  async function confirmRestore() {
    const c = candidate();
    if (!c) return;
    setCandidate(null);
    // applyRestore snapshots the pre-restore local ctx to kv — keep it for Undo.
    setUndoCtx(await applyRestore(c));
    setNotice({ text: `Restored "${c.ctx.name}" from the cloud.` });
  }

  function undoRestore() {
    const prev = undoCtx();
    if (!prev) return;
    replaceContextFromBackup(prev);
    setUndoCtx(null);
    setNotice({ text: `Put back your local "${prev.name}".` });
  }

  async function handleDelete(entry: BackupListEntry) {
    if (!confirm(`Delete the cloud backup of "${entry.name}"? Your local copy stays.`)) return;
    setBusy(entry.contextId);
    try {
      await siteApi().withAuth((token) => siteApi().backups.deleteBackup(token, entry.contextId));
      void refresh(cloud);
    } catch (e) {
      setNotice({ text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div class="px-4 py-3 rounded-xl border border-white/10 bg-bg-secondary">
      <div class="flex items-center justify-between gap-3">
        <div class="min-w-0">
          <h2 class="text-sm font-semibold text-text-primary flex items-center gap-2">
            <svg class="w-4 h-4 text-accent-blue" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M3 15a4 4 0 004 4h9a5 5 0 10-.1-9.999 5.002 5.002 0 10-9.78 2.096A4.001 4.001 0 003 15z"
              />
            </svg>
            Cloud backup
          </h2>
          <Show
            when={isAuthenticated()}
            fallback={<p class="text-xs text-text-muted mt-0.5">Sign in to back up your competitions and restore them on any device.</p>}
          >
            <p class={`text-xs mt-0.5 ${backupStatus() === 'error' ? 'text-accent-red' : 'text-text-muted'}`}>{statusLine()}</p>
          </Show>
        </div>

        <div class="flex items-center gap-2 flex-shrink-0">
          <Show
            when={isAuthenticated()}
            fallback={
              <Show
                when={siteApi().kind === 'mock'}
                fallback={
                  <Button size="sm" onClick={() => void login('/host/configurations')}>
                    Sign in with Discord
                  </Button>
                }
              >
                <Button size="sm" variant="secondary" onClick={() => setShowMockLogin((s) => !s)}>
                  Sign in (mock)
                </Button>
              </Show>
            }
          >
            <Button size="sm" variant="secondary" disabled={busy() !== null} onClick={() => void handleBackupNow()}>
              {busy() === '__now__' ? 'Backing up…' : 'Back up now'}
            </Button>
          </Show>
        </div>
      </div>

      <Show when={!isAuthenticated() && siteApi().kind === 'mock' && showMockLogin()}>
        <div class="mt-3">
          <MockLoginForm onLogin={() => setShowMockLogin(false)} />
        </div>
      </Show>

      <Show when={notice()}>
        {(shown) => (
          <div
            class={`mt-2 px-2.5 py-1.5 rounded-md text-xs flex items-center justify-between gap-2 ${
              shown().error ? 'bg-accent-red/10 border border-accent-red/30 text-accent-red' : 'bg-white/5 border border-white/10 text-text-secondary'
            }`}
          >
            <span>{shown().text}</span>
            <Show when={!shown().error && undoCtx()}>
              <button class="text-accent-blue hover:underline flex-shrink-0" onClick={undoRestore}>
                Undo
              </button>
            </Show>
          </div>
        )}
      </Show>

      <Show when={isAuthenticated()}>
        <div class="mt-3 space-y-1.5">
          <Loading fallback={<p class="text-xs text-text-muted">Loading backups…</p>}>
            <Show
              when={cloud().entries.length > 0}
              fallback={
                <Show
                  when={!listLoading() && cloud().failed}
                  fallback={<p class="text-xs text-text-muted">{listLoading() ? 'Loading backups…' : 'No cloud backups yet.'}</p>}
                >
                  <p class="text-xs text-text-muted">
                    I couldn’t load your cloud backups just now. They’re still stored, this is only the list.{' '}
                    <button type="button" class="underline hover:text-text-primary" onClick={retryList}>
                      Try again
                    </button>
                  </p>
                </Show>
              }
            >
              <For each={cloud().entries}>
                {(entry) => (
                  <div class="flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg bg-bg-tertiary/40 text-xs">
                    <div class="min-w-0">
                      <div class="flex items-center gap-2">
                        <span class="font-medium text-text-primary truncate">{entry.name}</span>
                        <Show when={!contexts().some((c) => c.id === entry.contextId)}>
                          <span class="px-1 py-0.5 text-[9px] rounded bg-accent-blue/15 text-accent-blue flex-shrink-0">cloud only</span>
                        </Show>
                      </div>
                      <div class="text-text-muted mt-0.5 truncate">
                        {relative(entry.updatedAt)} · {entry.deviceLabel} · {entry.stats.rounds} round
                        {entry.stats.rounds === 1 ? '' : 's'} · {entry.stats.submissions} submission
                        {entry.stats.submissions === 1 ? '' : 's'}
                      </div>
                    </div>
                    <div class="flex items-center gap-1 flex-shrink-0">
                      <Button size="sm" variant="secondary" disabled={busy() !== null} onClick={() => void beginRestore(entry)}>
                        {busy() === entry.contextId ? 'Fetching…' : 'Restore'}
                      </Button>
                      <button
                        class="p-1.5 rounded text-text-muted hover:text-accent-red hover:bg-white/10"
                        title="Delete cloud backup"
                        disabled={busy() !== null}
                        onClick={() => void handleDelete(entry)}
                      >
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            stroke-width="2"
                            d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                          />
                        </svg>
                      </button>
                    </div>
                  </div>
                )}
              </For>
            </Show>
          </Loading>
        </div>
      </Show>

      <Show when={candidate()}>
        {(found) => (
          <RestoreDiffDialog
            isOpen={true}
            onClose={() => setCandidate(null)}
            manifest={found().manifest}
            local={contexts().find((x) => x.id === found().ctx.id) ?? null}
            onConfirm={() => void confirmRestore()}
          />
        )}
      </Show>
    </div>
  );
}
