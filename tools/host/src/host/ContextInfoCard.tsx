// Setup-page card for a competition's context: which season it is, where its
// round numbering starts, the Discord community and signup/submissions thread,
// and the rules. Mostly board-facing (season as a chip, the thread as a "join
// here" link, the rules as their own tab); the first-round number is the one
// field that reaches gameplay — it renumbers the unlocked timeline.
//
// A competition linked to a game on the TPG bot takes its season, server and
// thread from there (botLinkedFields): those show read-only while the link holds.

import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { ServerSelect } from '@tpg-kit/widgets';
import { memberServerLabel } from '@tpg-kit/shell/auth';
import {
  working,
  setContextSeason,
  setContextDiscordServer,
  setContextDiscordThread,
  setContextRules,
  firstRoundNumber,
  setFirstRoundNumber,
} from '../stores/host';
import { botLinkedFields, type BotLinkedField } from '../stores/host-bot';
import { siteServers } from '@tpg-kit/shell/api';
import { isGoogleDocsUrl, isLikelyDiscordUrl } from '@tpg-kit/scoring';
import type { ContextRules } from '@tpg-kit/scoring';

// serverLabel, on the site's servers registry (@tpg-kit/shell/api).
const serverLabel = (labelOrId: string | null | undefined): string | undefined => siteServers().serverLabel(labelOrId);

const inputClass = 'w-full px-3 py-2 bg-bg-tertiary border border-white/10 rounded-lg text-sm text-text-primary focus:outline-none focus:border-accent-blue/50';

/** Merge one field into the rules object, keeping both drafts (markdown + link). */
function patchRules(patch: Partial<ContextRules>) {
  const cur: ContextRules = working.rules ?? { mode: 'markdown' };
  setContextRules({ ...cur, ...patch });
}

/** A field the TPG bot link fills in: its value, read-only, and where it comes from. */
function FromBot(props: { children: JSX.Element }) {
  return (
    <div class="space-y-1">
      <div class="px-3 py-2 rounded-lg bg-bg-tertiary/50 border border-white/5 text-sm text-text-primary truncate">{props.children}</div>
      <span class="flex items-center gap-1 text-[11px] text-text-muted">
        <svg class="w-3 h-3 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"
          />
        </svg>
        from the TPG bot
      </span>
    </div>
  );
}

export function ContextInfoCard() {
  const fromBot = (field: BotLinkedField) => botLinkedFields().includes(field);
  const rulesMode = () => working.rules?.mode ?? 'markdown';
  const markdown = () => working.rules?.markdown ?? '';
  const gdocUrl = () => working.rules?.gdocUrl ?? '';

  // A resolved rules link that isn't a Google Doc → flag it (we won't publish it).
  const gdocInvalid = () => rulesMode() === 'gdoc' && gdocUrl().trim().length > 0 && !isGoogleDocsUrl(gdocUrl());
  const threadOff = () => (working.discordThreadUrl ?? '').trim().length > 0 && !isLikelyDiscordUrl(working.discordThreadUrl);

  const rulesReady = () => (rulesMode() === 'gdoc' ? isGoogleDocsUrl(gdocUrl()) : markdown().trim().length > 0);

  const summary = () => {
    const bits: string[] = [];
    bits.push(`Season ${working.season ?? 1}`);
    if (firstRoundNumber() > 1) bits.push(`from R${firstRoundNumber()}`);
    const server = memberServerLabel(working.discordServer);
    if (server) bits.push(server);
    if (rulesReady()) bits.push('rules');
    if ((working.discordThreadUrl ?? '').trim()) bits.push('thread');
    return bits.join(' · ');
  };

  const icon = (
    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );

  return (
    <Card
      title="Context & rules"
      icon={icon}
      collapsible
      storageKey="host_setup_context"
      headerRight={<span class="text-[11px] text-text-muted">{summary()}</span>}
    >
      <div class="space-y-4">
        <p class="text-[11px] text-text-muted">Which season this is and where it lives — mostly for the public board, all fine to leave as-is.</p>

        {/* Season + first round number + Discord server */}
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label class="space-y-1 block">
            <span class="text-xs text-text-muted">Season</span>
            <Show when={!fromBot('season')} fallback={<FromBot>{working.season ?? 1}</FromBot>}>
              <input
                type="number"
                min="1"
                step="1"
                class={inputClass}
                value={working.season ?? 1}
                onInput={(e) => {
                  const v = e.currentTarget.value;
                  setContextSeason(v === '' ? undefined : Number(v));
                }}
              />
            </Show>
          </label>
          <label class="space-y-1 block">
            <span class="text-xs text-text-muted">First round number</span>
            <input
              type="number"
              min="1"
              step="1"
              class={inputClass}
              value={firstRoundNumber()}
              onInput={(e) => setFirstRoundNumber(Number(e.currentTarget.value) || 1)}
            />
            <span class="text-[11px] text-text-muted">Raise it to continue a previous season's count — locked rounds keep their numbers.</span>
          </label>
          <label class="space-y-1 block">
            <span class="text-xs text-text-muted">Discord community</span>
            <Show when={!fromBot('discordServer')} fallback={<FromBot>{serverLabel(working.discordServer) ?? '—'}</FromBot>}>
              <ServerSelect class={inputClass} value={working.discordServer} onChange={(s) => setContextDiscordServer(s?.label)} />
              <span class="text-[11px] text-text-muted">Which community this runs in — groups it with its neighbours on the Games page.</span>
            </Show>
          </label>
        </div>

        {/* Discord thread */}
        <div class="space-y-1">
          <span class="text-xs text-text-muted">Discord thread</span>
          <Show
            when={!fromBot('discordThreadUrl')}
            fallback={
              <FromBot>
                <a class="text-accent-blue hover:text-accent-blue/80" href={working.discordThreadUrl} target="_blank" rel="noreferrer noopener">
                  {working.discordThreadUrl}
                </a>
              </FromBot>
            }
          >
            <input
              class={inputClass}
              aria-label="Discord thread"
              value={working.discordThreadUrl ?? ''}
              placeholder="https://discord.com/channels/…"
              onInput={(e) => setContextDiscordThread(e.currentTarget.value)}
            />
            <Show
              when={threadOff()}
              fallback={<span class="block text-[11px] text-text-muted">Where players sign up and submit — shown as a “join here” link on the board.</span>}
            >
              <span class="block text-[11px] text-accent-orange">That doesn't look like a Discord link — double-check it.</span>
            </Show>
          </Show>
        </div>

        {/* Rules — markdown or a Google Doc */}
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs text-text-muted">Rules</span>
            <div class="flex gap-1 p-0.5 bg-bg-tertiary/60 rounded-lg">
              <ModeTab active={rulesMode() === 'markdown'} onClick={() => patchRules({ mode: 'markdown' })}>
                Write
              </ModeTab>
              <ModeTab active={rulesMode() === 'gdoc'} onClick={() => patchRules({ mode: 'gdoc' })}>
                Google Doc
              </ModeTab>
            </div>
          </div>

          <Show
            when={rulesMode() === 'markdown'}
            fallback={
              <div class="space-y-1">
                <input
                  class={inputClass}
                  value={gdocUrl()}
                  placeholder="https://docs.google.com/document/d/…"
                  onInput={(e) => patchRules({ gdocUrl: e.currentTarget.value })}
                />
                <Show when={gdocInvalid()} fallback={<span class="text-[11px] text-text-muted">Opens in a new tab from the board's Rules tab.</span>}>
                  <span class="text-[11px] text-accent-orange">Only Google Docs links (docs.google.com) are allowed.</span>
                </Show>
              </div>
            }
          >
            <div class="space-y-1">
              <textarea
                class={`${inputClass} font-mono min-h-[8rem] resize-y leading-relaxed`}
                value={markdown()}
                placeholder={'# House rules\n\n- One submission per round\n- **Antipodes** count double\n…'}
                onInput={(e) => patchRules({ markdown: e.currentTarget.value })}
              />
              <span class="text-[11px] text-text-muted">Markdown — rendered on the board's Rules tab.</span>
            </div>
          </Show>
        </div>
      </div>
    </Card>
  );
}

function ModeTab(props: { active: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      class="px-2.5 py-1 rounded-md text-xs font-medium transition-colors"
      classList={{
        'bg-accent-blue text-white': props.active,
        'text-text-secondary hover:text-text-primary': !props.active,
      }}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}
