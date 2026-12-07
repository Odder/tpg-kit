// Setup: which game on the TPG bot this competition runs as. Not linked, there
// are two ways in: a game the host already runs on the bot, or a Discord thread
// that hasn't got one yet. Linked, it says which game, season and server, and
// lets go of it quietly. Behind the botHook flag.
//
// The link fills in the competition's season, server and thread (Context &
// rules shows those read-only while it holds). What the bot answers when it says
// no is shown as it is: it's the bot's own plain wording.
//
// A game runs one competition: one already connected to another competition in
// this browser shows, but can't be picked. When the linked season ends on the
// bot, or the game goes, it says so, with the fix there is.

import { createMemo, createSignal, For, Loading, Show } from 'solid-js';
import { Button } from '@tpg-kit/ui';
import { Card } from '@tpg-kit/ui';
import { BotApiError } from '@tpg-kit/client';
import { discordThreadUrl } from '../lib/bot/rounds';
import type { BotApi, BotMe } from '@tpg-kit/client';
import { botLink, working } from '../stores/host';
import {
  botConnectGame,
  botCreateGame,
  botDisconnect,
  botGamesInUse,
  botLinkTrouble,
  botStartNextSeason,
  botSyncState,
  botSyncing,
  syncBotNow,
} from '../stores/host-bot';
import { whenWords } from './ConfirmDialog';
import { siteApi } from '@tpg-kit/shell/api';

// The site's TPG bot (the site client's `bot` member), looked up at each call.
const botApi = new Proxy({} as BotApi, { get: (_target, name) => siteApi().bot[name as keyof BotApi] });

interface GameChoice {
  id: string;
  title: string;
  guildId: string;
  guildName: string;
  /** Another competition here already runs as this game. */
  usedBy?: string;
}

/** "12 s ago", from when a sync last finished. */
function ago(at: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  return seconds < 60 ? `${seconds} s ago` : `${Math.round(seconds / 60)} min ago`;
}

export function BotGameCard() {
  const [way, setWay] = createSignal<'pick' | 'thread' | null>(null);
  const [problem, setProblem] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  // ─── Connect a game you already run ───
  // Asked each time this way in is chosen: the <Loading> below waits for the answer. A request
  // that fails answers with nobody, and says why in `problem`, as any refusal here does.
  const me = createMemo<BotMe | null>(() =>
    way() === 'pick'
      ? botApi.me().catch((error) => {
          setProblem(error instanceof BotApiError ? error.message : "I can't reach the TPG bot right now.");
          return null;
        })
      : null,
  );
  const games = createMemo<GameChoice[]>(() => {
    const used = botGamesInUse();
    return (
      me()?.servers.flatMap((server) =>
        server.games.map((game) => ({ ...game, guildId: server.id, guildName: server.name ?? 'A server', usedBy: used.get(`${server.id}␟${game.id}`) })),
      ) ?? []
    );
  });
  /** A game whose name isn't the competition's: which one to keep is asked first. */
  const [naming, setNaming] = createSignal<GameChoice | null>(null);
  const contextName = () => working.name?.trim() ?? '';

  function pick(game: GameChoice) {
    setProblem(null);
    if (contextName() && contextName() !== game.title) setNaming(game);
    else void connect(game, 'game');
  }

  async function connect(game: GameChoice, nameFrom: 'game' | 'context') {
    setBusy(true);
    const result = await botConnectGame(game.guildId, game.id, nameFrom, game.guildName);
    setBusy(false);
    if (result.ok) {
      setNaming(null);
      setWay(null);
    } else setProblem(result.message);
  }

  /** The game and the competition are named differently: which name both keep. */
  const NameChoice = (props: { choice: GameChoice }) => (
    <div class="space-y-2 rounded-lg bg-white/5 px-3 py-2.5">
      <p class="text-xs text-text-secondary">The game and this competition have different names. Which one should both keep?</p>
      <div class="flex flex-col gap-1.5">
        <Button size="sm" variant="secondary" disabled={busy()} onClick={() => void connect(props.choice, 'game')}>
          “{props.choice.title}”
        </Button>
        <Button size="sm" variant="secondary" disabled={busy()} onClick={() => void connect(props.choice, 'context')}>
          “{contextName()}”
        </Button>
      </div>
      <button type="button" class="text-[11px] text-text-muted hover:text-text-primary" onClick={() => setNaming(null)}>
        Back
      </button>
    </div>
  );

  // ─── Start it in a Discord thread ───
  const [thread, setThread] = createSignal('');
  async function create() {
    setProblem(null);
    setBusy(true);
    const result = await botCreateGame(thread());
    setBusy(false);
    if (result.ok) {
      setThread('');
      setWay(null);
    } else setProblem(result.message);
  }

  function choose(next: 'pick' | 'thread' | null) {
    setProblem(null);
    setNaming(null);
    setWay(next);
  }

  // ─── Linked ───
  const [disconnecting, setDisconnecting] = createSignal(false);
  const syncLine = () => {
    const state = botSyncState();
    switch (state.kind) {
      case 'synced':
        return `Updated ${ago(state.at)}`;
      case 'waiting':
        return 'Waiting for a round to open on Discord';
      case 'locked':
        return 'This round is locked';
      default:
        return null;
    }
  };
  const syncProblem = () => {
    const state = botSyncState();
    return state.kind === 'problem' ? state.message : null;
  };

  // ─── The season ended there, or the game has gone ───
  const seasonEnded = () => {
    const trouble = botLinkTrouble();
    return trouble?.kind === 'seasonEnded' ? trouble : null;
  };
  const [troubleProblem, setTroubleProblem] = createSignal<string | null>(null);
  async function startNextSeason() {
    setTroubleProblem(null);
    setBusy(true);
    const result = await botStartNextSeason();
    setBusy(false);
    if (!result.ok) setTroubleProblem(result.message);
  }

  const icon = (
    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"
      />
    </svg>
  );

  return (
    <Card
      title="TPG bot"
      icon={icon}
      collapsible
      defaultCollapsed
      storageKey="host_setup_bot"
      headerRight={
        <span class={`text-[11px] truncate max-w-[14rem] ${botLinkTrouble() ? 'text-accent-orange' : 'text-text-muted'}`}>
          {!botLink()
            ? 'Not connected'
            : botLinkTrouble()?.kind === 'gameGone'
              ? 'Its game has gone from the bot'
              : `${botLink()!.gameTitle} · season ${botLink()!.seasonNumber}${seasonEnded() ? ' has ended' : ''}`}
        </span>
      }
    >
      <Show
        when={botLink()}
        fallback={
          <div class="space-y-3">
            <p class="text-xs text-text-secondary">
              If this competition runs on the TPG bot, submissions come straight from it, with nothing to paste, and the bot posts your messages for you. Your
              scoring stays here.{' '}
              <a class="text-accent-blue hover:text-accent-blue/80" href={`${siteApi().bot.baseUrl}/docs/tpg-tools`} target="_blank" rel="noreferrer noopener">
                How this works
              </a>
            </p>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <WayButton
                active={way() === 'pick'}
                label="Connect a game you already run"
                blurb="It's on the bot already, in a thread."
                onClick={() => choose(way() === 'pick' ? null : 'pick')}
              />
              <WayButton
                active={way() === 'thread'}
                label="Start it in a Discord thread"
                blurb="The thread's ready, the game isn't yet."
                onClick={() => choose(way() === 'thread' ? null : 'thread')}
              />
            </div>

            {/* A game already on the bot */}
            <Show when={way() === 'pick'}>
              <div class="space-y-2">
                <Loading fallback={<p class="text-xs text-text-muted">Asking the bot which games you host…</p>}>
                  <Show when={!naming()} fallback={<Show when={naming()}>{(choice) => <NameChoice choice={choice()} />}</Show>}>
                    <Show
                      when={games().length > 0}
                      fallback={
                        <Show when={!problem()}>
                          <p class="text-xs text-text-muted">
                            You don't host a game on the bot yet.{' '}
                            <button type="button" class="text-accent-blue hover:text-accent-blue/80" onClick={() => choose('thread')}>
                              Start one in a Discord thread
                            </button>
                          </p>
                        </Show>
                      }
                    >
                      <p class="text-[11px] text-text-muted">
                        Connecting fills in the season, server and thread here from the bot. Submissions then come in by themselves.
                      </p>
                      <div class="space-y-1">
                        <For each={games()}>
                          {(game) => (
                            <button
                              type="button"
                              class="w-full text-left px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 transition-colors disabled:opacity-50 disabled:hover:bg-white/5"
                              disabled={busy() || !!game.usedBy}
                              onClick={() => pick(game)}
                            >
                              <div class="text-xs font-medium text-text-primary">{game.title}</div>
                              <div class="text-[10px] text-text-muted">
                                {game.guildName}
                                <Show when={game.usedBy}>{(name) => <> · Used by {name()}</>}</Show>
                              </div>
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </Show>
                </Loading>
              </div>
            </Show>

            {/* A thread with no game yet */}
            <Show when={way() === 'thread'}>
              <form
                class="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void create();
                }}
              >
                <p class="text-[11px] text-text-muted">
                  Making the thread is the one thing you do in Discord. Then right-click it, Copy Link, and paste it here. The bot needs to be set up in that
                  server first.
                </p>
                <input
                  class="w-full px-3 py-2 bg-bg-tertiary border border-white/10 rounded-lg text-sm text-text-primary focus:outline-none focus:border-accent-blue/50"
                  placeholder="https://discord.com/channels/…"
                  value={thread()}
                  onInput={(event) => setThread(event.currentTarget.value)}
                />
                <Show when={thread().trim()}>
                  <p class="text-[11px] text-text-muted">I'll start a game called “{contextName() || 'Untitled competition'}” on the bot, in that thread.</p>
                </Show>
                <Button size="sm" type="submit" disabled={busy() || !thread().trim()}>
                  {busy() ? 'Starting it…' : 'Start the game there'}
                </Button>
              </form>
            </Show>

            <Show when={problem()}>
              <p class="text-xs text-accent-orange">{problem()}</p>
            </Show>
          </div>
        }
      >
        {(link) => (
          <div class="space-y-2">
            <div class="text-sm text-text-primary">
              {link().gameTitle}
              <span class="text-text-muted">, season {link().seasonNumber}</span>
            </div>
            <div class="flex items-center gap-2 flex-wrap text-[11px] text-text-muted">
              <span>{link().guildName}</span>
              <span>·</span>
              <a
                class="text-accent-blue hover:text-accent-blue/80"
                href={discordThreadUrl(link().guildId, link().threadId)}
                target="_blank"
                rel="noreferrer noopener"
              >
                Open the thread
              </a>
            </div>

            <Show when={botLinkTrouble()}>
              <div class="space-y-1.5 rounded-lg bg-accent-orange/10 border border-accent-orange/30 px-3 py-2 text-[11px] text-accent-orange">
                <Show when={seasonEnded()}>
                  {(ended) => (
                    <>
                      <p>
                        Season {ended().number} ended on the TPG bot{ended().endedAt ? ` on ${whenWords(ended().endedAt!)}` : ''}, so no new rounds can open
                        there. Start the next season to keep going: everything here stays as it is.
                      </p>
                      <Button size="sm" variant="secondary" disabled={busy()} onClick={() => void startNextSeason()}>
                        {busy() ? 'Starting it…' : `Start season ${ended().number + 1} on the bot`}
                      </Button>
                    </>
                  )}
                </Show>
                <Show when={botLinkTrouble()?.kind === 'gameGone'}>
                  <p>
                    I can't find this game on the TPG bot any more: it was deleted there. Disconnect to run this competition without it. Everything here stays.
                  </p>
                  <Show when={!disconnecting()}>
                    <Button size="sm" variant="secondary" onClick={() => setDisconnecting(true)}>
                      Disconnect
                    </Button>
                  </Show>
                </Show>
                <Show when={troubleProblem()}>{(message) => <p>{message()}</p>}</Show>
              </div>
            </Show>

            <div class="flex items-center gap-2 flex-wrap text-[11px] text-text-muted">
              <Show when={!botLinkTrouble() && syncLine()}>{(line) => <span>{line()}</span>}</Show>
              <button
                type="button"
                class="text-accent-blue hover:text-accent-blue/80 disabled:opacity-50"
                disabled={botSyncing()}
                onClick={() => void syncBotNow()}
              >
                {botSyncing() ? 'Updating…' : 'Update now'}
              </button>
            </div>
            <Show when={syncProblem()}>{(message) => <p class="text-[11px] text-accent-orange">{message()}</p>}</Show>

            <Show
              when={disconnecting()}
              fallback={
                <button type="button" class="text-[11px] text-text-muted hover:text-text-primary" onClick={() => setDisconnecting(true)}>
                  Disconnect
                </button>
              }
            >
              <div class="flex items-center gap-2 flex-wrap rounded-lg bg-white/5 px-3 py-2">
                <span class="text-[11px] text-text-secondary flex-1 min-w-[12rem]">
                  Submissions stop coming from the bot. What's already here stays, and the game stays on the bot.
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    botDisconnect();
                    setDisconnecting(false);
                  }}
                >
                  Disconnect
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setDisconnecting(false)}>
                  Keep it
                </Button>
              </div>
            </Show>
          </div>
        )}
      </Show>
    </Card>
  );
}

function WayButton(props: { active: boolean; label: string; blurb: string; onClick: () => void }) {
  return (
    <button
      type="button"
      class={`text-left px-3 py-2 rounded-lg border transition-colors ${
        props.active ? 'border-accent-blue/60 bg-accent-blue/10' : 'border-white/10 bg-white/5 hover:bg-white/10'
      }`}
      aria-pressed={props.active ? 'true' : 'false'}
      onClick={() => props.onClick()}
    >
      <div class="text-xs font-medium text-text-primary">{props.label}</div>
      <div class="text-[10px] text-text-muted mt-0.5">{props.blurb}</div>
    </button>
  );
}
