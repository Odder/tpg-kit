import { createDeferred, createSignal, For, Show } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { Button } from '@tpg-kit/ui';
import {
  contexts,
  activeContextId,
  switchContext,
  renameContext,
  duplicateContext,
  deleteContext,
  importContextFromYaml,
  rounds,
  selectRound,
  players,
} from '../stores/host';
import type { HostRound } from '@tpg-kit/scoring';
import { areaLabel } from '@tpg-kit/format';
import { downloadFile } from '@tpg-kit/browser';
import { contextToYaml } from '@tpg-kit/scoring';
import { nextSeason } from '../lib/next-season';
import { CloudBackupCard } from './CloudBackupCard';
import { ConfirmDialog, type ConfirmRequest } from './ConfirmDialog';
import { NewContextWizard } from './NewContextWizard';
import { newSeasonRequest } from './new-season';
import { loadCountryAreas } from '@tpg-kit/targets';
import type { HostConfig } from '@tpg-kit/scoring';

const SCORER_LABELS: Record<string, string> = {
  closest: 'Closest wins',
  furthest: 'Furthest wins',
  midpoint: 'Team midpoints',
};

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'context'
  );
}

export function ConfigurationsMode() {
  const navigate = useNavigate();
  const [renamingId, setRenamingId] = createSignal<string | null>(null);
  const [renameValue, setRenameValue] = createSignal('');
  // Warm the country names so "Countries: …" summaries render properly.
  // Nothing waits for them: the summaries render as they are, and again once the names are in. A
  // load that fails leaves the summaries as they are (and says so in the console).
  const countries = createDeferred<unknown>(
    () =>
      loadCountryAreas().catch((e) => {
        console.warn('[host] the country names failed to load:', e);
        return null;
      }),
    { loadingValue: null },
  );

  // The active context's rounds are live (working.rounds); others use the saved copy.
  const roundsOf = (ctx: HostConfig): HostRound[] => (ctx.id === activeContextId() ? rounds() : (ctx.rounds ?? []));

  /** Jump straight to a round's results on the Leaderboard page. */
  function jumpToRound(id: string) {
    selectRound(id);
    navigate('/host/leaderboard');
  }

  function summary(ctx: HostConfig): string {
    countries(); // re-render summaries once country names are available
    const gen = ctx.generation;
    const shape = gen.targetMode === 'line' ? 'line' : 'target';
    const count = `${gen.targetCount} ${shape}${gen.targetCount === 1 ? '' : 's'}`;
    const subs = ctx.threadMessages?.length ?? 0;
    return `${areaLabel(gen)} · ${count} · ${SCORER_LABELS[ctx.scoring.scorer]} · ${subs} submission${subs === 1 ? '' : 's'}`;
  }

  function commitRename(id: string) {
    const name = renameValue().trim();
    if (name) renameContext(id, name);
    setRenamingId(null);
  }

  function handleDelete(ctx: HostConfig) {
    if (!window.confirm(`Delete context "${ctx.name}"? Its submissions and settings are lost.`)) return;
    deleteContext(ctx.id);
  }

  const [wizardOpen, setWizardOpen] = createSignal(false);
  const [ask, setAsk] = createSignal<ConfirmRequest | null>(null);

  function handleExport(ctx: HostConfig) {
    // Every context's record is its whole, current state — nothing to fold in.
    const fresh = contexts().find((c) => c.id === ctx.id) ?? ctx;
    downloadFile(contextToYaml(fresh, players()), `tpg-context-${slug(fresh.name)}.yaml`, 'text/yaml');
  }

  async function handleImport(file: File) {
    const text = await file.text();
    if (!importContextFromYaml(text)) {
      window.alert("That file doesn't look like an exported context (YAML).");
    }
  }

  return (
    <div class="h-full overflow-y-auto">
      <div class="max-w-3xl mx-auto px-4 py-6 space-y-4">
        <div>
          <h1 class="text-lg font-semibold text-text-primary">Contexts</h1>
          <p class="text-sm text-text-muted mt-1">
            A context is one self-contained TPG — its generation rules, targets, scoring, export format, submissions and rounds. Switch between contexts to host
            several TPGs in parallel; export a context (settings + round history) to share or back up.
          </p>
        </div>

        <CloudBackupCard />

        <div class="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setWizardOpen(true)}>
            + New context
          </Button>
          <label>
            <span class="inline-block px-3 py-1.5 text-sm bg-bg-tertiary hover:bg-bg-tertiary/80 text-text-primary border border-white/10 rounded-lg font-medium cursor-pointer">
              Import…
            </span>
            <input
              type="file"
              accept=".yaml,.yml,text/yaml"
              class="hidden"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                if (file) void handleImport(file);
                e.currentTarget.value = '';
              }}
            />
          </label>
        </div>

        {/* Keyed by id: `contexts()` makes its rows anew at every change of any record, and a row kept by
            identity would be built again each time, closing a rounds list the host had opened. */}
        <div class="space-y-2">
          <For each={contexts()} keyed={(c) => c.id}>
            {(ctx) => (
              <div
                class={`px-4 py-3 rounded-xl border transition-colors ${
                  ctx().id === activeContextId() ? 'border-accent-red/40 bg-accent-red/5' : 'border-white/10 bg-bg-secondary hover:border-white/20'
                }`}
              >
                <div class="flex items-center justify-between gap-3">
                  <div class="min-w-0">
                    <div class="flex items-center gap-2">
                      <Show
                        when={renamingId() === ctx().id}
                        fallback={
                          <button
                            class="text-sm font-semibold text-text-primary hover:underline truncate"
                            title="Rename"
                            onClick={() => {
                              setRenamingId(ctx().id);
                              setRenameValue(ctx().name);
                            }}
                          >
                            {ctx().name}
                          </button>
                        }
                      >
                        <input
                          class="px-2 py-1 bg-bg-tertiary border border-white/10 rounded text-sm text-text-primary focus:outline-none focus:border-accent-blue/50"
                          value={renameValue()}
                          onInput={(e) => setRenameValue(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename(ctx().id);
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          onBlur={() => commitRename(ctx().id)}
                          autofocus
                        />
                      </Show>
                      <Show when={ctx().id === activeContextId()}>
                        <span class="px-1.5 py-0.5 text-[10px] rounded bg-accent-red/20 text-accent-red">active</span>
                      </Show>
                    </div>
                    <div class="text-xs text-text-muted mt-0.5 truncate">{summary(ctx())}</div>
                  </div>

                  <div class="flex items-center gap-1 flex-shrink-0">
                    <Show when={ctx().id !== activeContextId()}>
                      <Button size="sm" variant="secondary" onClick={() => switchContext(ctx().id)}>
                        Switch
                      </Button>
                    </Show>
                    <Show when={nextSeason(ctx())}>
                      {(next) => (
                        <button
                          class="p-1.5 rounded text-text-muted hover:text-text-primary hover:bg-white/10"
                          title={`Start season ${next().season}`}
                          onClick={() => setAsk(newSeasonRequest(ctx()))}
                        >
                          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 5l7 7-7 7M5 5l7 7-7 7" />
                          </svg>
                        </button>
                      )}
                    </Show>
                    <button
                      class="p-1.5 rounded text-text-muted hover:text-text-primary hover:bg-white/10"
                      title="Export settings (YAML)"
                      onClick={() => handleExport(ctx())}
                    >
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          stroke-width="2"
                          d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
                        />
                      </svg>
                    </button>
                    <button
                      class="p-1.5 rounded text-text-muted hover:text-text-primary hover:bg-white/10"
                      title="Duplicate"
                      onClick={() => duplicateContext(ctx().id)}
                    >
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          stroke-width="2"
                          d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
                        />
                      </svg>
                    </button>
                    <button class="p-1.5 rounded text-text-muted hover:text-accent-red hover:bg-white/10" title="Delete" onClick={() => handleDelete(ctx())}>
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

                {/* Rounds in this competition */}
                <Show when={roundsOf(ctx()).length > 0}>
                  <details class="mt-2 border-t border-white/5 pt-2">
                    <summary class="text-xs text-text-muted cursor-pointer hover:text-text-secondary list-none select-none">
                      ▸ {roundsOf(ctx()).length} round{roundsOf(ctx()).length === 1 ? '' : 's'}
                    </summary>
                    <div class="mt-1.5 space-y-1">
                      <For each={roundsOf(ctx())} keyed={(round) => round.id}>
                        {(r) => (
                          <div class="flex items-center justify-between gap-2 text-xs px-2 py-1 rounded bg-bg-tertiary/40">
                            <span class="flex items-center gap-2 min-w-0">
                              <span class="font-medium text-text-primary flex-shrink-0">R{r().index}</span>
                              <span
                                class={`px-1 py-0.5 text-[9px] rounded flex-shrink-0 ${r().status === 'locked' ? 'bg-white/10 text-text-muted' : 'bg-accent-green/15 text-accent-green'}`}
                              >
                                {r().status}
                              </span>
                              <span class="text-text-muted truncate">{r().outcome?.summary ?? (r().status === 'active' ? 'In progress' : '')}</span>
                            </span>
                            <Show when={ctx().id === activeContextId() && r().status === 'locked'}>
                              <button class="text-[11px] text-accent-blue hover:text-accent-blue/80 flex-shrink-0" onClick={() => jumpToRound(r().id)}>
                                View
                              </button>
                            </Show>
                          </div>
                        )}
                      </For>
                    </div>
                  </details>
                </Show>
              </div>
            )}
          </For>
        </div>
      </div>

      <NewContextWizard isOpen={wizardOpen()} onClose={() => setWizardOpen(false)} />
      <ConfirmDialog request={ask()} onClose={() => setAsk(null)} />
    </div>
  );
}
