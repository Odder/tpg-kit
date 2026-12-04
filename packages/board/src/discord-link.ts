// "Open in the Discord app" for the board's thread link.
//
// Desktop browsers don't hand a discord.com URL off to the installed app — only
// the `discord://` protocol does that. So on desktop we fire the protocol and,
// if nothing grabs focus shortly after, fall back to the web thread. On mobile
// we do nothing special: tapping an https discord.com link already opens the app
// via iOS/Android app-links, and a discord:// nav there just risks a "can't open
// page" error, so we let the normal link through.

/** A discord.com channel/thread URL → its `discord://` app deep link, or null. */
export function discordAppUrl(webUrl: string): string | null {
  try {
    const u = new URL(webUrl);
    if (!/(^|\.)discord(app)?\.com$/.test(u.hostname)) return null;
    if (!u.pathname.startsWith('/channels/')) return null;
    return `discord://-${u.pathname}${u.search}`;
  } catch {
    return null;
  }
}
