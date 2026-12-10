// Global auth chip for the nav bar. Shows who's signed in (or a Sign in
// button) on every page of the site, with a small dropdown for sign-out.
// Auth used to live only on /csv/mine; this is the everywhere-surface.
//
// Its inputs are the shell's
// sign-in (../auth), and the mock check the site's client (`siteApi().kind`). What tools add comes
// through their manifests' `userMenu` slots (D47): each status line where the host's backup line
// was, and each link where "My CSV" was, above "Sign out". On the mock backend, "Reconnect Discord"
// opens the mock login instead of calling login(), which has no Discord to go to there. The mock
// login form shows only on the mock (D52): on the Worker, a reconnect leaves the menu empty while the
// browser leaves for Discord. An open menu closes when the session ends (D53). A tool's status line
// sits under a boundary of its own (./ToolSlot.tsx): one that throws shows nothing, and the rest of the
// menu and the nav go on working.
//
// What it shows of the session it reads through ./session.ts: the session as it is, whatever a page's
// request holds back. "Sign out" closes the menu from onFlush for the same reason: written beside the
// sign-out, the menu would stay open for as long as a page held the sign-out.

import { createEffect, createSignal, For, onFlush, Show } from 'solid-js';
import { siteApi } from '../api/site-api';
import { ensureGuilds, login, logout, refreshGuilds } from '../auth/community-auth';
import { installedRegistry } from '../site';
import { MockLoginForm } from './MockLoginForm';
import { authError, authState, currentUser, guildsRefreshing, hasGuildData, isAuthenticated, myTpgServers, needsGuildReconnect } from './session';
import { ToolSlot } from './ToolSlot';

export function UserChip() {
  const isMock = siteApi().kind === 'mock';
  const menus = installedRegistry().slots.userMenu;
  const statuses = menus.flatMap((m) => (m.slot.status ? [{ toolId: m.toolId, Status: m.slot.status }] : []));
  const links = menus.flatMap((m) => m.slot.links ?? []);
  const [open, setOpen] = createSignal(false);
  // The mock login a reconnect opened goes when the menu closes: it starts over with every change
  // of the menu, until Reconnect sets it.
  const [mockReconnect, setMockReconnect] = createSignal<boolean>(() => {
    open();
    return false;
  });
  let rootEl: HTMLDivElement | undefined;

  // Close on outside click / Escape while open. Opening is also a good moment
  // to make sure the server list we're about to show isn't stale.
  createEffect(
    () => (open() ? { signedIn: isAuthenticated() } : null),
    (menu) => {
      if (!menu) return;
      if (menu.signedIn) void ensureGuilds();
      const onClick = (e: MouseEvent) => {
        if (rootEl && !rootEl.contains(e.target as Node)) setOpen(false);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setOpen(false);
      };
      document.addEventListener('mousedown', onClick);
      document.addEventListener('keydown', onKey);
      return () => {
        document.removeEventListener('mousedown', onClick);
        document.removeEventListener('keydown', onKey);
      };
    },
  );
  // The session ending closes the menu (D53): a refresh rejected with invalid_grant, a sign-out in
  // another tab. Only logout() turns the state 'idle'. A reconnect's login() ('authenticating')
  // leaves the menu open (D52), and a menu opened signed out is 'idle' already.
  createEffect(
    () => authState(),
    (now, before) => {
      if (before !== undefined && now === 'idle') setOpen(false);
    },
  );

  const displayName = () => currentUser()?.global_name || currentUser()?.username || '';

  return (
    <div class="relative" ref={rootEl}>
      <Show
        when={isAuthenticated()}
        fallback={
          <Show
            when={isMock}
            fallback={
              <button
                class="flex items-center gap-2 px-2 md:px-3 py-2 rounded-lg text-sm font-medium
                       text-text-secondary hover:text-text-primary hover:bg-white/5 transition-all"
                onClick={() => void login()}
                title="Sign in with Discord"
              >
                <DiscordIcon />
                <span class="hidden md:inline">Sign in</span>
              </button>
            }
          >
            {/* Mock backend: no real OAuth — open a dropdown with the dev form. */}
            <button
              class="flex items-center gap-2 px-2 md:px-3 py-2 rounded-lg text-sm font-medium
                     text-text-secondary hover:text-text-primary hover:bg-white/5 transition-all"
              onClick={() => setOpen((o) => !o)}
              title="Sign in (mock backend)"
            >
              <DiscordIcon />
              <span class="hidden md:inline">Sign in</span>
            </button>
          </Show>
        }
      >
        <button
          class="flex items-center gap-2 px-2 md:px-3 py-1.5 rounded-lg text-sm font-medium
                 text-text-secondary hover:text-text-primary hover:bg-white/5 transition-all"
          onClick={() => setOpen((o) => !o)}
          title={displayName()}
        >
          <Avatar />
          <span class="hidden lg:inline max-w-28 truncate">{displayName()}</span>
          <svg class="w-3 h-3 hidden md:block" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
          </svg>
        </button>
      </Show>

      <Show when={open()}>
        <div class="absolute right-0 top-full mt-1 z-50 w-72 rounded-lg border border-white/10 bg-bg-secondary shadow-2xl p-3">
          <Show
            when={isAuthenticated()}
            fallback={
              <div class="space-y-3">
                <Show when={authError()}>
                  <p class="text-xs text-accent-red">{authError()}</p>
                </Show>
                {/* The dev form only on the mock (D52): on the Worker this menu is open signed out only
                    while a reconnect's login() sends the browser to Discord, and it stays empty. */}
                <Show when={isMock}>
                  <MockLoginForm onLogin={() => setOpen(false)} />
                </Show>
              </div>
            }
          >
            <div class="flex items-center gap-3 pb-3 border-b border-white/10">
              <Avatar size="lg" />
              <div class="min-w-0">
                <div class="text-sm font-medium text-text-primary truncate">{displayName()}</div>
                <div class="text-[11px] text-text-muted truncate">ID {currentUser()?.discord_id}</div>
              </div>
            </div>
            {/* The tools' status lines (the host's cloud backup). */}
            <For each={statuses}>
              {(s) => (
                <ToolSlot toolId={s.toolId} slot="userMenu.status">
                  <s.Status />
                </ToolSlot>
              )}
            </For>
            <ServerList onReconnect={isMock ? () => setMockReconnect(true) : () => void login()} />
            <Show when={mockReconnect()}>
              <div class="pt-2">
                <MockLoginForm onLogin={() => setOpen(false)} />
              </div>
            </Show>
            <div class="pt-2 space-y-0.5">
              <For each={links}>
                {(link) => (
                  <a
                    href={link.path}
                    class="block px-2 py-1.5 rounded-md text-sm text-text-secondary hover:text-text-primary hover:bg-white/5 transition-colors"
                    onClick={() => setOpen(false)}
                  >
                    {link.label}
                  </a>
                )}
              </For>
              <button
                class="w-full text-left px-2 py-1.5 rounded-md text-sm text-text-secondary hover:text-text-primary hover:bg-white/5 transition-colors"
                onClick={() => {
                  // After the flush, so it's an update of its own: a page that holds the sign-out
                  // doesn't hold the menu open with it.
                  onFlush(() => setOpen(false));
                  logout();
                }}
              >
                Sign out
              </button>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/**
 * Which of the known TPG Discord servers you're in. Read-only for now — it's
 * what "you're in" badges across Games, Tracker and the CSV library key off, so
 * showing it here makes those badges explainable (and fixable when Discord
 * hasn't told us).
 */
function ServerList(props: { onReconnect: () => void }) {
  const mine = () => myTpgServers();

  return (
    <div class="pt-2 mt-2 border-t border-white/10">
      <div class="flex items-center justify-between gap-2 px-2">
        <span class="text-[11px] font-medium text-text-secondary">Your TPG servers</span>
        <Show when={hasGuildData() && !needsGuildReconnect()}>
          <button
            class="text-[11px] text-text-muted hover:text-text-primary transition-colors disabled:opacity-50"
            disabled={guildsRefreshing()}
            onClick={() => void refreshGuilds()}
          >
            {guildsRefreshing() ? 'Checking…' : 'Refresh'}
          </button>
        </Show>
      </div>

      <Show
        when={!needsGuildReconnect()}
        fallback={
          <div class="px-2 pt-1 space-y-1">
            <p class="text-[11px] text-text-muted">Discord hasn't shared your server list with me — reconnect to turn the “you're in” markers back on.</p>
            <button class="text-[11px] font-medium text-accent-blue hover:underline" onClick={() => props.onReconnect()}>
              Reconnect Discord
            </button>
          </div>
        }
      >
        <Show
          when={hasGuildData()}
          fallback={<p class="px-2 pt-1 text-[11px] text-text-muted">{guildsRefreshing() ? 'Checking…' : "Couldn't read your servers just now."}</p>}
        >
          <Show when={mine().length > 0} fallback={<p class="px-2 pt-1 text-[11px] text-text-muted">You're not in any of the TPG servers I know about.</p>}>
            <div class="px-2 pt-1.5 flex flex-wrap gap-1">
              <For each={mine()}>
                {(s) => (
                  <span
                    class="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded
                           bg-accent-green/15 text-accent-green border border-accent-green/25"
                    title={s.name ?? s.label}
                  >
                    {s.label}
                  </span>
                )}
              </For>
            </div>
          </Show>
        </Show>
      </Show>
    </div>
  );
}

function Avatar(props: { size?: 'sm' | 'lg' }) {
  const px = () => (props.size === 'lg' ? 'w-9 h-9' : 'w-6 h-6');
  const avatarUrl = () => {
    const u = currentUser();
    return u?.avatar ? `https://cdn.discordapp.com/avatars/${u.discord_id}/${u.avatar}.png?size=64` : null;
  };
  return (
    <Show
      when={avatarUrl()}
      fallback={
        <div class={`${px()} rounded-full bg-accent-green/20 flex items-center justify-center flex-shrink-0`}>
          <span class={`font-semibold text-accent-green ${props.size === 'lg' ? 'text-sm' : 'text-[10px]'}`}>
            {(currentUser()?.username ?? '?').charAt(0).toUpperCase()}
          </span>
        </div>
      }
    >
      {(url) => <img src={url()} alt="" class={`${px()} rounded-full flex-shrink-0`} />}
    </Show>
  );
}

function DiscordIcon() {
  return (
    <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
      <path d="M20.317 4.37a19.791 19.791 0 00-4.885-1.515.074.074 0 00-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 00-5.487 0 12.64 12.64 0 00-.617-1.25.077.077 0 00-.079-.037A19.736 19.736 0 003.677 4.37a.07.07 0 00-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 00.031.057 19.9 19.9 0 005.993 3.03.078.078 0 00.084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 01-1.872-.892.077.077 0 01-.008-.128 10.2 10.2 0 00.372-.292.074.074 0 01.077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 01.078.01c.12.098.246.198.373.292a.077.077 0 01-.006.127 12.299 12.299 0 01-1.873.892.077.077 0 00-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 00.084.028 19.839 19.839 0 006.002-3.03.077.077 0 00.032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 00-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}
