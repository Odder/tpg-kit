import { createEffect, onSettled } from 'solid-js';

/**
 * Sets `document.title` while the calling component is mounted, formatted as
 * `<page> · <siteName>`. Pass an empty string for the bare site name. The
 * caller passes the site's name (the shell has it from the site's config).
 *
 * `title` may be an accessor so the tab can track loaded/async data (a board
 * name, a player, …) — the title re-runs whenever the accessor's deps change.
 *
 * Scope note: this only drives the browser tab, bookmarks, and history. Social
 * link previews are read from the static <meta> tags in index.html — crawlers
 * don't execute JS, so they never see titles set here. Published boards are the
 * one exception: functions/leaderboard/[[path]].ts rewrites those tags per board
 * at the edge, from the same copy this page titles itself with
 * (src/lib/leaderboard/page-meta.ts).
 */
export function usePageTitle(title: string | (() => string), siteName: string) {
  createEffect(
    () => (typeof title === 'function' ? title() : title),
    (t) => {
      document.title = t ? `${t} · ${siteName}` : siteName;
    },
  );
  // Reset to the bare site name when leaving, so a page without its own title
  // never inherits a stale one.
  onSettled(() => () => {
    document.title = siteName;
  });
}
