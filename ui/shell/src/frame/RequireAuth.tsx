// General-purpose auth guard + sign-in gate.
//
// Wrap any page/section that requires a signed-in user. When signed out it
// renders a friendly "you need to be logged in" gate that reuses the SAME
// `login()` flow as the nav login button — NOT the old CSV-specific LoginGate.
// `login()` stashes the current path, so after the Discord round-trip the
// visitor lands right back on the page they were trying to reach; no explicit
// redirect target needed. The mock backend (dev) gets the inline mock form.
//
// RequireAuth and AuthGate. Their inputs are the shell's sign-in (../auth), and the mock check the
// site's client (`siteApi().kind`): on the mock its sign-in is the mock login, never login(). The
// artwork's two theme colours are the tokens' constants, the same strings (D38, D47); the keyhole's
// is no theme value, and Discord's two brand colours are exempt.

import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import type { JSX } from '@solidjs/web';
import { createSignal, Show } from 'solid-js';
import { siteApi } from '../api/site-api';
import { isAuthenticated, login, authError, hasGuildData } from '../auth/community-auth';
import { MockLoginForm } from './MockLoginForm';

const { 'accent-blue': BLUE, 'accent-purple': PURPLE } = THEMES[DEFAULT_THEME];

export function RequireAuth(props: {
  children: JSX.Element;
  /**
   * 'page' (default) takes over the viewport — for a whole route. 'inline' is a
   * compact block that sits inside a Card, for one gated section of an otherwise
   * open page.
   */
  variant?: 'page' | 'inline';
  /** Override the gate's heading — say what specifically needs the sign-in. */
  title?: string;
  /** Override the gate's explanation. */
  description?: string;
  /** Also require that we know the user's Discord servers (the `guilds` scope). */
  needsServers?: boolean;
}) {
  // A session from before the `guilds` scope is signed in but can't be scoped;
  // signing in again re-grants it, so the same gate (with its own copy) applies.
  const ready = () => isAuthenticated() && (!props.needsServers || hasGuildData());
  return (
    <Show
      when={ready()}
      fallback={
        <AuthGate
          variant={props.variant ?? 'page'}
          title={props.title}
          description={props.description}
          reconnect={!!props.needsServers && isAuthenticated() && !hasGuildData()}
        />
      }
    >
      {props.children}
    </Show>
  );
}

/** The gate on its own, for a surface that already knows it needs a sign-in
 *  (e.g. the Worker refused a members-only board). */
export function AuthGate(props: {
  variant: 'page' | 'inline';
  title?: string;
  description?: string;
  /** Signed in, but the token never got the `guilds` scope. */
  reconnect?: boolean;
}) {
  const isUsingMockBackend = siteApi().kind === 'mock';
  const [showMock, setShowMock] = createSignal(false);
  const inline = () => props.variant === 'inline';

  const title = () => props.title ?? (props.reconnect ? 'Reconnect Discord to continue' : 'You need to be logged in to access this');
  const description = () =>
    props.description ??
    (props.reconnect
      ? "Your sign-in predates the servers permission, so I can't tell which communities you're in. Reconnecting fixes it."
      : "Sign in with Discord to continue — it's quick, and it's just so I know it's really you.");

  return (
    <div
      class={
        inline()
          ? 'rounded-lg border border-dashed border-white/15 bg-bg-tertiary/30 px-4 py-5 text-center'
          : 'h-full overflow-y-auto flex items-center justify-center px-4 py-10'
      }
    >
      <div class={inline() ? 'mx-auto w-full max-w-sm' : 'w-full max-w-md text-center'}>
        <Show when={!inline()}>
          <LockArtwork />
        </Show>

        <h1 class={inline() ? 'text-sm font-semibold text-text-primary' : 'mt-6 text-xl font-semibold text-text-primary'}>{title()}</h1>
        <p class={inline() ? 'mt-1 text-xs text-text-secondary' : 'mt-2 text-sm text-text-secondary'}>{description()}</p>

        <div class={inline() ? 'mt-3 flex flex-col gap-1.5' : 'mt-6 flex flex-col gap-2'}>
          <button
            class={`w-full inline-flex items-center justify-center gap-2 rounded-lg font-semibold
                   bg-[#5865F2] hover:bg-[#4752c4] text-white transition-colors
                   disabled:opacity-50 disabled:cursor-not-allowed ${inline() ? 'px-3 py-2 text-xs' : 'px-4 py-2.5 text-sm'}`}
            onClick={() => login()}
            disabled={isUsingMockBackend}
            title={isUsingMockBackend ? 'Disabled while the mock backend is active — use mock login' : undefined}
          >
            <DiscordIcon />
            {props.reconnect ? 'Reconnect Discord' : 'Continue with Discord'}
          </button>
          <Show when={isUsingMockBackend}>
            <button
              class={`w-full rounded-lg font-medium border border-white/10
                     text-text-secondary hover:text-text-primary hover:bg-white/5 transition-colors ${inline() ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm'}`}
              onClick={() => setShowMock((s) => !s)}
            >
              {showMock() ? 'Hide mock login' : 'Use mock login'}
            </button>
          </Show>
        </div>

        <Show when={authError()}>
          <p class="mt-3 text-xs text-accent-red">{authError()}</p>
        </Show>

        <Show when={isUsingMockBackend && showMock()}>
          <div class={inline() ? 'mt-4 text-left' : 'mt-5 text-left'}>
            <MockLoginForm />
          </div>
        </Show>
      </div>
    </div>
  );
}

/** A padlock with a location-pin keyhole (a nod to the app's map roots),
 *  haloed in the blue→purple accent gradient with a few drifting sparkles. */
function LockArtwork() {
  return (
    <svg class="mx-auto w-36 h-36" viewBox="0 0 200 200" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="auth-grad" x1="52" y1="48" x2="150" y2="164" gradientUnits="userSpaceOnUse">
          <stop stop-color={BLUE} />
          <stop offset="1" stop-color={PURPLE} />
        </linearGradient>
      </defs>

      {/* Soft, slowly breathing halo */}
      <circle cx="100" cy="102" r="78" fill="url(#auth-grad)">
        <animate attributeName="opacity" values="0.06;0.15;0.06" dur="4s" repeatCount="indefinite" />
      </circle>
      <circle cx="100" cy="102" r="58" fill="url(#auth-grad)" opacity="0.10" />

      {/* Shackle */}
      <path d="M74 90 V68 a26 26 0 0 1 52 0 V90" stroke="url(#auth-grad)" stroke-width="11" stroke-linecap="round" />

      {/* Lock body */}
      <rect x="56" y="88" width="88" height="72" rx="18" fill="url(#auth-grad)" />

      {/* Keyhole shaped like a map pin, cut into the body */}
      <circle cx="100" cy="112" r="11" fill="#0e1626" />
      <path d="M91 116 L100 144 L109 116 Z" fill="#0e1626" />

      {/* Sparkles */}
      <g>
        <circle cx="36" cy="60" r="3.5" fill={PURPLE} opacity="0.8">
          <animate attributeName="opacity" values="0.3;0.9;0.3" dur="3s" repeatCount="indefinite" />
        </circle>
        <circle cx="170" cy="72" r="2.5" fill={BLUE} opacity="0.75">
          <animate attributeName="opacity" values="0.9;0.3;0.9" dur="3.5s" repeatCount="indefinite" />
        </circle>
        <circle cx="30" cy="126" r="2.5" fill={BLUE} opacity="0.7" />
        <circle cx="164" cy="140" r="3" fill={PURPLE} opacity="0.7" />
      </g>
      <path d="M150 44 l2.6 7 l7 2.6 l-7 2.6 l-2.6 7 l-2.6 -7 l-7 -2.6 l7 -2.6 Z" fill={PURPLE} opacity="0.6">
        <animate attributeName="opacity" values="0.2;0.7;0.2" dur="2.8s" repeatCount="indefinite" />
      </path>
    </svg>
  );
}

function DiscordIcon() {
  return (
    <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M20.317 4.37a19.791 19.791 0 00-4.885-1.515.074.074 0 00-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 00-5.487 0 12.64 12.64 0 00-.617-1.25.077.077 0 00-.079-.037A19.736 19.736 0 003.677 4.37a.07.07 0 00-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 00.031.057 19.9 19.9 0 005.993 3.03.078.078 0 00.084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 01-1.872-.892.077.077 0 01-.008-.128 10.2 10.2 0 00.372-.292.074.074 0 01.077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 01.078.01c.12.098.246.198.373.292a.077.077 0 01-.006.127 12.299 12.299 0 01-1.873.892.077.077 0 00-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 00.084.028 19.839 19.839 0 006.002-3.03.077.077 0 00.032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 00-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}
