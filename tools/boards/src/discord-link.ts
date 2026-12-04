// "Open in the Discord app" for the board's thread link.
//
// Desktop browsers don't hand a discord.com URL off to the installed app — only
// the `discord://` protocol does that. So on desktop we fire the protocol and,
// if nothing grabs focus shortly after, fall back to the web thread. On mobile
// we do nothing special: tapping an https discord.com link already opens the app
// via iOS/Android app-links, and a discord:// nav there just risks a "can't open
// page" error, so we let the normal link through.

import { discordAppUrl } from '@tpg-kit/board';

/**
 * Best-effort launch of the Discord app for a thread link. Returns true when it
 * has taken over the click (the caller should then `preventDefault`), false to
 * let the normal https link open in a new tab.
 */
export function openInDiscordApp(webUrl: string): boolean {
  const appUrl = discordAppUrl(webUrl);
  if (!appUrl) return false;

  // Coarse pointer → mobile/tablet: the https app-link handles hand-off cleanly.
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (coarse) return false;

  let settled = false;
  const onVisibility = () => {
    if (document.hidden) appTookOver();
  };
  const cleanup = () => {
    window.removeEventListener('blur', appTookOver);
    document.removeEventListener('visibilitychange', onVisibility);
  };
  function appTookOver() {
    if (settled) return;
    settled = true;
    window.clearTimeout(timer);
    cleanup();
  }
  // The app launching blurs/hides this tab — that's our signal it's installed, so
  // cancel the web fallback. If it never fires, the app isn't there → open web.
  const timer = window.setTimeout(() => {
    if (settled) return;
    settled = true;
    cleanup();
    window.location.href = webUrl;
  }, 800);
  window.addEventListener('blur', appTookOver);
  document.addEventListener('visibilitychange', onVisibility);

  window.location.href = appUrl;
  return true;
}
