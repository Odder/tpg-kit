// First-visit splash for the Host section. Shown while the only context is
// the auto-seeded placeholder — instead of dropping a brand-new host into a
// pre-populated "Main TPG", they get three clear ways in: the setup wizard,
// a cloud restore (existing host, new device), or a file import. A quiet
// "I'll explore on my own" keeps the old dive-right-in behavior one click
// away. Acquiring a context through ANY path retires the placeholder and
// the splash disappears on its own (see hostOnboardingActive in the store).

import { affects, createMemo, createSignal, For, isPending, Loading, refresh, Show } from 'solid-js';
import { Button } from '@tpg-kit/ui';
import { MockLoginForm } from '@tpg-kit/shell';
import { siteApi } from '@tpg-kit/shell/api';
import { isAuthenticated, login } from '@tpg-kit/shell/auth';
import { fetchRestoreCandidate, applyRestore } from '../lib/backup/restore';
import type { BackupListEntry } from '@tpg-kit/client';
import { dismissHostOnboarding, importContextFromYaml } from '../stores/host';
import { NewContextWizard, Icon } from './NewContextWizard';
import type { WizardIcon } from '../lib/context-wizard';

function relative(ms: number): string {
  const delta = Date.now() - ms;
  if (delta < 60_000) return 'just now';
  const min = Math.floor(delta / 60_000);
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  return hr < 24 ? `${hr}h ago` : `${Math.floor(hr / 24)}d ago`;
}

/** One of the three big entry paths. */
function PathCard(props: { icon: WizardIcon; label: string; blurb: string; primary?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      class={`w-full text-left px-4 py-4 rounded-xl border transition-all group
        ${
          props.primary
            ? 'border-accent-blue/50 bg-accent-blue/10 hover:bg-accent-blue/15 hover:border-accent-blue/70'
            : 'border-white/10 bg-bg-secondary hover:border-white/25 hover:bg-bg-tertiary/60'
        }`}
      onClick={() => props.onClick()}
    >
      <div class="flex items-start gap-3">
        <div
          class={`w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0
            ${props.primary ? 'bg-accent-blue/25 text-accent-blue' : 'bg-white/5 text-text-muted group-hover:text-text-secondary'}`}
        >
          <Icon name={props.icon} />
        </div>
        <div class="min-w-0">
          <div class="text-sm font-semibold text-text-primary flex items-center gap-1.5">
            {props.label}
            <svg class="w-3.5 h-3.5 text-text-muted opacity-0 group-hover:opacity-100 transition-opacity" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
            </svg>
          </div>
          <div class="text-xs text-text-muted mt-0.5 leading-relaxed">{props.blurb}</div>
        </div>
      </div>
    </button>
  );
}

/** The cloud's list of backups, or that it couldn't be fetched. */
interface CloudList {
  entries: BackupListEntry[];
  failed: boolean;
}
const NO_LIST: CloudList = { entries: [], failed: false };

export function HostOnboarding() {
  // Whether the site's client is the mock backend.
  const isUsingMockBackend = siteApi().kind === 'mock';
  const [wizardOpen, setWizardOpen] = createSignal(false);
  const [showRestore, setShowRestore] = createSignal(false);
  const [restoring, setRestoring] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  let fileInput: HTMLInputElement | undefined;

  // The cloud list, asked once the restore path is open and the host is signed in. The <Loading>
  // below waits for the first answer. A list that can't be fetched is an answer that says so,
  // never an error: one left in the memo would stop the page.
  async function listBackups(): Promise<CloudList> {
    try {
      return { entries: (await siteApi().withAuth((token) => siteApi().backups.list(token))) ?? [], failed: false };
    } catch (e) {
      console.warn('[backup] could not list cloud backups', e);
      return { entries: [], failed: true };
    }
  }
  const cloud = createMemo<CloudList>(() => (showRestore() && isAuthenticated() ? listBackups() : NO_LIST));
  /** A new list is on its way ("Try again"): what's there stays meanwhile. */
  const listLoading = () => isPending(() => cloud());
  /** Asks again after a failure, and shows it's asking. */
  const retryList = () => {
    affects(cloud);
    void refresh(cloud);
  };

  /** Straight restore — a fresh browser has nothing that could be lost. */
  async function restore(entry: BackupListEntry) {
    setRestoring(entry.contextId);
    setError(null);
    try {
      const candidate = await fetchRestoreCandidate(entry.contextId);
      if (!candidate) {
        setError('Your session expired — please sign in again.');
        return;
      }
      await applyRestore(candidate);
      // replaceContextFromBackup retires the placeholder → the splash closes itself.
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRestoring(null);
    }
  }

  async function handleImportFile(file: File) {
    setError(null);
    const text = await file.text();
    if (!importContextFromYaml(text)) {
      setError("That file doesn't look like an exported context (YAML).");
    }
  }

  return (
    <div class="h-full overflow-y-auto">
      <div class="max-w-xl mx-auto px-4 py-10 md:py-16">
        {/* Hero */}
        <div class="text-center mb-8 animate-fade-in">
          <div class="flex items-center justify-center gap-2 mb-4">
            <For each={['target', 'megaphone', 'trophy'] as WizardIcon[]}>
              {(name, i) => (
                <div
                  class={`w-11 h-11 rounded-2xl flex items-center justify-center border
                    ${i() === 1 ? 'bg-accent-blue/15 border-accent-blue/30 text-accent-blue -translate-y-1' : 'bg-white/5 border-white/10 text-text-muted'}`}
                >
                  <Icon name={name} class="w-5 h-5" />
                </div>
              )}
            </For>
          </div>
          <h1 class="text-2xl font-semibold text-text-primary">Host your own TPG</h1>
          <p class="text-sm text-text-secondary mt-2 max-w-md mx-auto leading-relaxed">
            You draw a target, your players hunt for the closest photo, and I'll help you run everything — targets, announcements, scoring, standings.
          </p>
        </div>

        {/* The three ways in */}
        <div class="space-y-2.5">
          <PathCard
            icon="play"
            label="Set up my TPG"
            blurb="Seven quick questions and you're ready to host your first round."
            primary
            onClick={() => setWizardOpen(true)}
          />
          <PathCard
            icon="chart"
            label="I already host one — restore it"
            blurb="Signed in on another device? Pull your competition from the cloud."
            onClick={() => setShowRestore((s) => !s)}
          />

          <Show when={showRestore()}>
            <div class="px-4 py-3 rounded-xl border border-white/10 bg-bg-secondary/60 animate-fade-in">
              <Show
                when={isAuthenticated()}
                fallback={
                  <div class="space-y-3">
                    <p class="text-xs text-text-muted">Sign in with Discord and I'll list your cloud backups.</p>
                    <Show
                      when={isUsingMockBackend}
                      fallback={
                        <Button size="sm" onClick={() => void login()}>
                          Sign in with Discord
                        </Button>
                      }
                    >
                      <MockLoginForm />
                    </Show>
                  </div>
                }
              >
                <Loading fallback={<p class="text-xs text-text-muted">Looking for your backups…</p>}>
                  <Show
                    when={cloud().entries.length > 0}
                    fallback={
                      <Show
                        when={!listLoading() && cloud().failed}
                        fallback={
                          <p class="text-xs text-text-muted">
                            {listLoading()
                              ? 'Looking for your backups…'
                              : 'No cloud backups on this account yet. If your competition lives on another device, open it there and hit "Back up now" on the Contexts page.'}
                          </p>
                        }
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
                    <div class="space-y-1.5">
                      <For each={cloud().entries}>
                        {(entry) => (
                          <div class="flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg bg-bg-tertiary/40 text-xs">
                            <div class="min-w-0">
                              <div class="font-medium text-text-primary truncate">{entry.name}</div>
                              <div class="text-text-muted mt-0.5 truncate">
                                {relative(entry.updatedAt)} · {entry.deviceLabel} · {entry.stats.rounds} round
                                {entry.stats.rounds === 1 ? '' : 's'}
                              </div>
                            </div>
                            <Button size="sm" variant="secondary" disabled={restoring() !== null} onClick={() => void restore(entry)}>
                              {restoring() === entry.contextId ? 'Restoring…' : 'Restore'}
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </Loading>
              </Show>
            </div>
          </Show>

          <PathCard
            icon="clipboard"
            label="Import from a file"
            blurb="Got an exported context YAML from yourself or another host? Load it here."
            onClick={() => fileInput?.click()}
          />
          <input
            ref={fileInput}
            type="file"
            accept=".yaml,.yml,text/yaml"
            class="hidden"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              if (file) void handleImportFile(file);
              e.currentTarget.value = '';
            }}
          />
        </div>

        <Show when={error()}>
          <div class="mt-3 px-3 py-2 rounded-md text-xs bg-accent-red/10 border border-accent-red/30 text-accent-red">{error()}</div>
        </Show>

        <div class="text-center mt-8">
          <button class="text-xs text-text-muted hover:text-text-secondary underline underline-offset-2" onClick={dismissHostOnboarding}>
            I'll just explore on my own →
          </button>
        </div>
      </div>

      <NewContextWizard isOpen={wizardOpen()} onClose={() => setWizardOpen(false)} />
    </div>
  );
}
