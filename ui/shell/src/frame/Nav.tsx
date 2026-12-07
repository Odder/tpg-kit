// The site's nav, built from the installed site (D47). Where its parts come from:
//
// - The sections and their pages are the registry's nav entries (createSiteRegistry): each section's
//   colour, icon, default path and classic title are the site's (`site.nav`); a page is a route's nav
//   entry, its badge the route's own or "Beta" for a beta tool.
// - The gating fields are applied: an entry whose tool's flag is off isn't listed; an entry that
//   requires a sign-in is hidden while signed out, and so is a section that does; a section with
//   nothing to show isn't shown. Standalone pages have no nav at
//   all (ShellApp's frame).
// - The slots: the section's sub-nav component (the host's context menu) at the right of the
//   sub-nav row, loaded lazily; the Share button's fallback (proximity's ShareModal) where a page
//   hasn't taken it over; the user chip's menu (UserChip). Without a fallback, the Share button shows
//   only while a page has its own share.
// - The logo and the site's name are the site's (`logo`, `name`; the drawer's alt text is its
//   `shortName`). The mock check is the site's client (`siteApi().kind`); useIsMobile and the page's
//   share are @tpg-kit/solid's.
// - On the mock backend the drawer's "Sign in" opens the mock login there.
// - Who is signed in (the drawer's row, the entries that need a sign-in) is read through
//   ./session.ts: the session as it is, whatever a page's request holds back.
// - The colour classes come from navColorClasses (./../tailwind.ts), which the site's Tailwind
//   config safelists.
// - The Settings button opens the Settings modal, and so does the frame's ask for one of its tabs
//   (the storage notice's "Check storage"). An ask is an event: each one opens the modal once.
// - The links are plain anchors: the router takes their clicks, and marks the one for this page
//   (`aria-current="page"`) and those for this page or one above it (`data-active`). Nothing here
//   is styled by either: the nav's own classes say what's active, from the registry's entries.
// - What a tool gives (a section's sub-nav control, the Share fallback) sits under a boundary of its
//   own (./ToolSlot.tsx), so the nav never waits for it and never stops with it: one that fails shows
//   nothing, and is asked for again on the next page. While the Share fallback has failed, the Share
//   button is there only for a page with its own share, as on a site without a fallback.

import { useLocation } from '@solidjs/router';
import { pageShareHandler, useIsMobile } from '@tpg-kit/solid';
import { dynamic, Portal } from '@solidjs/web';
import { type Component, createEffect, createMemo, createSignal, For, lazy, onFlush, Show } from 'solid-js';
import { siteApi } from '../api/site-api';
import { login, logout } from '../auth/community-auth';
import { flagEnabled } from '../flags/state';
import type { NavEntry, SiteNavSection } from '../registry';
import { installedRegistry, installedSite } from '../site';
import { navColorClasses } from '../tailwind';
import { MockLoginForm } from './MockLoginForm';
import { currentUser, isAuthenticated } from './session';
import { SettingsModal, type SettingsRequest, type SettingsTab } from './settings-modal';
import { ToolSlot } from './ToolSlot';
import { UserChip } from './UserChip';

interface Section {
  id: string;
  label: string;
  /** The section's colour classes (navColorClasses). */
  color: ReturnType<typeof navColorClasses>;
  icon: string; // SVG path for mobile nav
  /** Signed-in users only. */
  requiresAuth: boolean;
  /** Its listed pages: the entries whose tool's flag (if any) is on. */
  pages: () => NavEntry[];
  /** Page the top-level section link lands on (defaults to the first page). */
  defaultPath?: string;
  /** The tooltip of its "Classic" menu. */
  classicTitle?: string;
}

const section = (s: SiteNavSection): Section => ({
  id: s.id,
  label: s.label,
  color: navColorClasses(s.color),
  icon: s.icon ?? '',
  requiresAuth: s.requiresAuth ?? false,
  pages: () => s.entries.filter((e) => e.flag === undefined || flagEnabled(e.flag)),
  ...(s.defaultPath === undefined ? {} : { defaultPath: s.defaultPath }),
  ...(s.classicTitle === undefined ? {} : { classicTitle: s.classicTitle }),
});

// True if the current pathname is `page.path` or a child route of it (e.g.
// `/csv/community/123` is a child of `/csv/community`). Segment-aware so that
// `/midpoint/singletons` would not match `/midpoint/single`.
function pageMatches(pagePath: string, pathname: string): boolean {
  return pathname === pagePath || pathname.startsWith(pagePath + '/');
}

/**
 * The frame's asks for the Settings modal on a tab: the last one's tab, and how many there have been.
 * An ask is an event, not a value to keep, so it is counted (docs/solid.md, "Things outside Solid").
 */
export interface SettingsAsk {
  tab: SettingsTab;
  /** A count that only goes up: 1 for the first ask. */
  asks: number;
}

export interface NavProps {
  /** The frame's asks for the Settings modal, if it has made any: each new count opens it, once. */
  settingsAsk?: SettingsAsk | null;
}

export function Nav(props: NavProps) {
  const site = installedSite();
  const { nav, slots } = installedRegistry();
  const sections = nav.map(section);
  const isMock = siteApi().kind === 'mock';
  const subNavs = new Map(slots.subNav.map((s) => [s.section, { toolId: s.toolId, Control: lazy(s.load) as Component }]));
  const ShareFallback = slots.shareFallback ? lazy(slots.shareFallback.load) : null;

  const location = useLocation();
  const isMobile = useIsMobile();
  // The Settings modal: open or not, and the tab the frame last asked for while this nav was up. It
  // opens on each ask from the frame and by the nav's own Settings buttons. An ask is taken once: the
  // count it was taken at is kept beside the rest, and a nav made anew (back from a standalone page)
  // starts at the count it finds, so an ask from before it opens nothing and sets no tab.
  const [settingsModal, setSettingsModal] = createSignal<{ open: boolean; request: SettingsRequest | null; asks: number }>((prev) => {
    const ask = props.settingsAsk;
    const asks = ask?.asks ?? 0;
    if (!prev) return { open: false, request: null, asks };
    return ask && asks !== prev.asks ? { open: true, request: { tab: ask.tab }, asks } : prev;
  });
  const setSettingsOpen = (open: boolean) => setSettingsModal((modal) => ({ ...modal, open }));
  const [shareOpen, setShareOpen] = createSignal(false);
  // The Share fallback threw, or its code didn't load: until it is back, Share is the page's own or nothing.
  const [shareFailed, setShareFailed] = createSignal(false);
  // Closed again on every route change.
  const [mobileMenuOpen, setMobileMenuOpen] = createSignal<boolean>(() => {
    location.pathname;
    return false;
  });
  const [mockLoginOpen, setMockLoginOpen] = createSignal(false);

  // Close mobile menu on escape
  createEffect(
    () => mobileMenuOpen(),
    (open) => {
      if (!open) return;
      const handleKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setMobileMenuOpen(false);
      };
      document.addEventListener('keydown', handleKey);
      return () => document.removeEventListener('keydown', handleKey);
    },
  );

  // Auth-gated sub-pages (e.g. My CSV) are dropped from the nav until signed in.
  const visiblePages = (section: Section) => section.pages().filter((page) => !page.requiresAuth || isAuthenticated());
  const tabPages = (section: Section) => visiblePages(section).filter((p) => !p.classic);
  const classicPages = (section: Section) => visiblePages(section).filter((p) => p.classic);

  // A section for organisers (Host) is hidden from the nav unless signed in, and so is one with
  // nothing to show. (Its routes stay reachable by direct link, behind their own sign-in gate.)
  const visibleSections = createMemo(() => sections.filter((section) => (!section.requiresAuth || isAuthenticated()) && visiblePages(section).length > 0));

  // Resolve against the *visible* sections so a gated section (e.g. Host when
  // signed out) has no "active section" — that hides its sub-nav row and the
  // mobile section-name while the sign-in gate is shown in the content area.
  const activeSection = () => {
    return visibleSections().find((section) => section.pages().some((page) => pageMatches(page.path, location.pathname)));
  };

  const isSectionActive = (section: Section) => {
    return section.pages().some((page) => pageMatches(page.path, location.pathname));
  };

  const isPageActive = (page: NavEntry) => pageMatches(page.path, location.pathname);

  // The section whose sub-nav row shows: the active one on a desktop, when it has more than one page.
  const subNavSection = createMemo(() => {
    const active = activeSection();
    return !isMobile() && active && visiblePages(active).length > 1 ? active : undefined;
  });

  // The active section's own control, if it has one.
  const SubNav = dynamic(() => {
    const active = activeSection();
    return active ? subNavs.get(active.id)?.Control : undefined;
  });

  return (
    <>
      {/* pt-safe: on iPhones the installed app runs fullscreen with a
          translucent status bar drawn OVER the page (black-translucent +
          viewport-fit=cover) — without the inset the menu/logo row sits
          under the notch. A no-op in regular browsers (env() = 0). */}
      <nav class="bg-bg-secondary border-b border-white/10 pt-safe">
        {/* Main row */}
        <div class="flex items-center justify-between px-3 md:px-4 py-2">
          {/* Left: hamburger (mobile) + Logo */}
          <div class="flex items-center gap-2 md:gap-3">
            {/* Hamburger - mobile only */}
            <Show when={isMobile()}>
              <button
                class="p-1.5 -ml-1 rounded-lg text-text-secondary hover:text-text-primary hover:bg-white/5 transition-colors"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                title="Menu"
              >
                <Show
                  when={!mobileMenuOpen()}
                  fallback={
                    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  }
                >
                  <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16" />
                  </svg>
                </Show>
              </button>
            </Show>

            <Show when={site.logo}>{(logo) => <img src={logo()} alt={site.name} class="w-7 h-7 md:w-8 md:h-8" />}</Show>
            <span class="text-text-primary font-semibold hidden sm:block">{site.name}</span>
          </div>

          {/* Desktop: Section Navigation (hidden on mobile) */}
          <Show when={!isMobile()}>
            <div class="flex items-center gap-1">
              <For each={visibleSections()}>
                {(section) => (
                  <a
                    href={section.defaultPath ?? section.pages()[0]?.path ?? '/'}
                    class={`
                      px-4 py-2 rounded-lg text-sm font-medium transition-all
                      ${isSectionActive(section) ? `${section.color.solid} text-white` : 'text-text-secondary hover:text-text-primary hover:bg-white/5'}
                    `}
                  >
                    {section.label}
                  </a>
                )}
              </For>
            </div>
          </Show>

          {/* Mobile: show active section name */}
          <Show when={isMobile() && activeSection()}>
            {(section) => (
              <span class="text-sm font-medium text-text-primary truncate">
                {section().label}
                <Show when={section().pages().length > 1}>
                  <span class="text-text-muted">
                    {' / '}
                    {(() => {
                      const page = section()
                        .pages()
                        .find((p) => isPageActive(p));
                      return page?.classic ? `Classic ${page.label}` : page?.label;
                    })()}
                  </span>
                </Show>
              </span>
            )}
          </Show>

          {/* Right Actions */}
          <div class="flex items-center gap-0.5 md:gap-1">
            <UserChip />

            <Show when={(ShareFallback && !shareFailed()) || pageShareHandler()}>
              <button
                class="flex items-center gap-2 px-2 md:px-3 py-2 rounded-lg text-sm font-medium
                       text-text-secondary hover:text-text-primary hover:bg-white/5 transition-all"
                onClick={() => {
                  // A page with its own share (Analysis: the setup link) takes it.
                  const own = pageShareHandler();
                  if (own) own();
                  else setShareOpen(true);
                }}
                title="Share current view"
              >
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
                  />
                </svg>
              </button>
            </Show>

            <button
              class="flex items-center gap-2 px-2 md:px-3 py-2 rounded-lg text-sm font-medium
                     text-text-secondary hover:text-text-primary hover:bg-white/5 transition-all"
              onClick={() => setSettingsOpen(true)}
              title="Settings"
            >
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                />
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
            </button>
          </div>
        </div>

        {/* Desktop: Sub-navigation row */}
        <Show when={subNavSection()}>
          {(section) => (
            <div class="relative flex items-center justify-center gap-1 px-4 py-1.5 bg-bg-primary/50 border-t border-white/5">
              <For each={tabPages(section())}>
                {(page) => (
                  <a
                    href={page.path}
                    class={`
                      inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all
                      ${
                        isPageActive(page)
                          ? `${section().color.tint} ${section().color.text} border ${section().color.border}`
                          : 'text-text-secondary hover:text-text-primary hover:bg-white/5'
                      }
                    `}
                  >
                    {page.label}
                    <NavBadge text={page.badge} />
                  </a>
                )}
              </For>
              <Show when={classicPages(section()).length > 0}>
                <span class="w-px h-4 bg-white/10 mx-1" />
                <ClassicMenu pages={classicPages(section())} color={section().color} title={section().classicTitle} isActive={isPageActive} />
              </Show>
              {/* The section's own control (the host's context switcher), right-aligned so the tabs stay centered */}
              <Show when={subNavs.get(section().id)}>
                {(slot) => (
                  <div class="absolute right-3 top-1/2 -translate-y-1/2">
                    <ToolSlot toolId={slot().toolId} slot="subNav" retryOn={location.pathname}>
                      <SubNav />
                    </ToolSlot>
                  </div>
                )}
              </Show>
            </div>
          )}
        </Show>
      </nav>

      {/* ─── Mobile slide-out nav drawer ─── */}
      <Show when={isMobile() && mobileMenuOpen()}>
        {/* Backdrop */}
        <div class="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm animate-fade-in" onClick={() => setMobileMenuOpen(false)} />
        {/* Drawer */}
        <div class="fixed top-0 left-0 bottom-0 z-50 w-72 bg-bg-secondary border-r border-white/10 shadow-2xl animate-slide-in overflow-y-auto pt-safe pb-safe">
          {/* Drawer header */}
          <div class="flex items-center gap-3 px-4 py-3 border-b border-white/10">
            <Show when={site.logo}>{(logo) => <img src={logo()} alt={site.shortName ?? site.name} class="w-7 h-7" />}</Show>
            <span class="text-text-primary font-semibold text-sm">{site.name}</span>
          </div>

          {/* Sections */}
          <div class="py-2">
            <For each={visibleSections()}>
              {(section) => (
                <div class="mb-1">
                  {/* Section header */}
                  <div class="px-4 py-1.5 text-[10px] font-semibold text-text-muted uppercase tracking-wider">{section.label}</div>
                  {/* Sub-pages */}
                  <For each={tabPages(section)}>
                    {(page) => (
                      <a
                        href={page.path}
                        class={`
                          flex items-center gap-3 mx-2 px-3 py-2.5 rounded-lg text-sm transition-all
                          ${
                            isPageActive(page)
                              ? `${section.color.wash} ${section.color.text} font-medium`
                              : 'text-text-secondary hover:text-text-primary hover:bg-white/5'
                          }
                        `}
                      >
                        <svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d={section.icon} />
                        </svg>
                        {page.label}
                        <NavBadge text={page.badge} />
                      </a>
                    )}
                  </For>
                  {/* Classic — the superseded pages, quieter than the tools */}
                  <Show when={classicPages(section).length > 0}>
                    <div class="mx-2 mt-1 px-3 pt-1.5 pb-1 text-[10px] text-text-muted">Classic</div>
                    <For each={classicPages(section)}>
                      {(page) => (
                        <a
                          href={page.path}
                          class={`
                            flex items-center mx-2 pl-10 pr-3 py-2 rounded-lg text-xs transition-all
                            ${
                              isPageActive(page)
                                ? `${section.color.wash} ${section.color.text} font-medium`
                                : 'text-text-muted hover:text-text-primary hover:bg-white/5'
                            }
                          `}
                        >
                          {page.label}
                        </a>
                      )}
                    </For>
                  </Show>
                </div>
              )}
            </For>
          </div>

          {/* Drawer footer actions */}
          <div class="border-t border-white/10 py-2">
            {/* Auth row — sign in/out from anywhere, including mobile */}
            <Show
              when={isAuthenticated()}
              fallback={
                <Show
                  when={isMock}
                  fallback={
                    <button
                      class="flex items-center gap-3 w-full mx-2 px-3 py-2.5 rounded-lg text-sm text-text-secondary hover:text-text-primary hover:bg-white/5 transition-all"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        void login();
                      }}
                    >
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          stroke-width="2"
                          d="M11 16l-4-4m0 0l4-4m-4 4h14m-5 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h7a3 3 0 013 3v1"
                        />
                      </svg>
                      Sign in with Discord
                    </button>
                  }
                >
                  {/* Mock backend: no Discord to go to — the mock login opens here. */}
                  <button
                    class="flex items-center gap-3 w-full mx-2 px-3 py-2.5 rounded-lg text-sm text-text-secondary hover:text-text-primary hover:bg-white/5 transition-all"
                    onClick={() => setMockLoginOpen((o) => !o)}
                  >
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="2"
                        d="M11 16l-4-4m0 0l4-4m-4 4h14m-5 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h7a3 3 0 013 3v1"
                      />
                    </svg>
                    Sign in
                  </button>
                  <Show when={mockLoginOpen()}>
                    <div class="mx-2 px-1 pb-2">
                      <MockLoginForm
                        onLogin={() => {
                          setMockLoginOpen(false);
                          setMobileMenuOpen(false);
                        }}
                      />
                    </div>
                  </Show>
                </Show>
              }
            >
              <div class="flex items-center justify-between mx-2 px-3 py-2.5">
                <div class="flex items-center gap-3 min-w-0">
                  <div class="w-6 h-6 rounded-full bg-accent-green/20 flex items-center justify-center flex-shrink-0">
                    <span class="text-[10px] font-semibold text-accent-green">{(currentUser()?.username ?? '?').charAt(0).toUpperCase()}</span>
                  </div>
                  <span class="text-sm text-text-primary truncate">{currentUser()?.global_name || currentUser()?.username}</span>
                </div>
                <button
                  class="text-xs text-text-muted hover:text-text-primary flex-shrink-0"
                  onClick={() => {
                    // After the flush, so it's an update of its own: a page that holds the sign-out
                    // doesn't hold the drawer open with it.
                    onFlush(() => setMobileMenuOpen(false));
                    logout();
                  }}
                >
                  Sign out
                </button>
              </div>
            </Show>

            <button
              class="flex items-center gap-3 w-full mx-2 px-3 py-2.5 rounded-lg text-sm text-text-secondary hover:text-text-primary hover:bg-white/5 transition-all"
              onClick={() => {
                setMobileMenuOpen(false);
                setSettingsOpen(true);
              }}
            >
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                />
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              Settings
            </button>
          </div>
        </div>
      </Show>

      {SettingsModal ? <SettingsModal isOpen={settingsModal().open} onClose={() => setSettingsOpen(false)} request={settingsModal().request} /> : null}
      {ShareFallback ? (
        <ToolSlot
          toolId={slots.shareFallback?.toolId ?? ''}
          slot="shareFallback"
          retryOn={location.pathname}
          onFailed={(failed) => {
            setShareFailed(failed);
            // Closed with it: back on a later page, it doesn't open by itself.
            if (failed) setShareOpen(false);
          }}
        >
          <ShareFallback isOpen={shareOpen()} onClose={() => setShareOpen(false)} />
        </ToolSlot>
      ) : null}
    </>
  );
}

/**
 * "Classic ▾" — the superseded pages, one quiet dropdown at the end of the
 * sub-row instead of five more tabs. Lights up (and names the page) while
 * you're on one. Portaled + fixed: the map below paints over in-flow menus.
 */
function ClassicMenu(props: { pages: NavEntry[]; color: Section['color']; title?: string; isActive: (p: NavEntry) => boolean }) {
  const location = useLocation();
  // Closed again on every route change: navigating closes it.
  const [open, setOpen] = createSignal<boolean>(() => {
    location.pathname;
    return false;
  });
  const [pos, setPos] = createSignal({ top: 0, left: 0 });
  let buttonRef: HTMLButtonElement | undefined;
  let menuRef: HTMLDivElement | undefined;

  const onDocDown = (e: MouseEvent) => {
    const t = e.target as Node;
    if (buttonRef?.contains(t) || menuRef?.contains(t)) return;
    close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  function close() {
    setOpen(false);
  }
  function openMenu() {
    if (!buttonRef) return;
    const r = buttonRef.getBoundingClientRect();
    setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - 232)) });
    setOpen(true);
  }
  // While it's open, a press outside or Escape closes it.
  createEffect(
    () => open(),
    (isOpen) => {
      if (!isOpen) return;
      document.addEventListener('mousedown', onDocDown);
      document.addEventListener('keydown', onKey);
      return () => {
        document.removeEventListener('mousedown', onDocDown);
        document.removeEventListener('keydown', onKey);
      };
    },
  );

  const current = () => props.pages.find((p) => props.isActive(p));

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        class={`flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium transition-all ${
          current() ? `${props.color.tint} ${props.color.text} border ${props.color.border}` : 'text-text-muted hover:text-text-primary hover:bg-white/5'
        }`}
        title={props.title}
        onClick={() => (open() ? close() : openMenu())}
      >
        {current() ? `Classic · ${current()!.label}` : 'Classic'}
        <svg class={`w-3 h-3 transition-transform ${open() ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      <Show when={open()}>
        <Portal>
          <div
            ref={menuRef}
            class="fixed z-[1000] w-56 bg-bg-secondary border border-white/10 rounded-lg shadow-2xl py-1"
            style={{ top: `${pos().top}px`, left: `${pos().left}px` }}
          >
            <div class="px-3 pt-1.5 pb-1 text-[10px] text-text-muted leading-snug">The previous pages, kept as they were.</div>
            <For each={props.pages}>
              {(page) => (
                <a
                  href={page.path}
                  class={`block px-3 py-1.5 text-xs transition-colors ${
                    props.isActive(page) ? `${props.color.text} font-medium` : 'text-text-secondary hover:bg-white/5 hover:text-text-primary'
                  }`}
                >
                  {page.label}
                </a>
              )}
            </For>
          </div>
        </Portal>
      </Show>
    </>
  );
}

/** A page's status tag in the nav — quiet, orange, only when set. */
function NavBadge(props: { text?: string }) {
  return (
    <Show when={props.text}>
      <span class="text-[9px] font-semibold uppercase tracking-wide px-1 py-px rounded bg-accent-orange/20 text-accent-orange leading-none">{props.text}</span>
    </Show>
  );
}
