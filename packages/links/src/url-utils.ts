// Small URL helpers shared across UI that needs to treat a free-text field
// (e.g. a point's description) as a possible link or image.

/** True if the string is a single http(s) URL. */
export function isUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value.trim());
}

// Hosts that serve images without a file extension in the path (Discord CDN
// attachments, imgur, reddit, twitter, etc.). Matched on hostname only.
const IMAGE_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net', 'i.imgur.com', 'imgur.com', 'i.redd.it', 'pbs.twimg.com']);

/**
 * Heuristic: does this URL look like it points at an image? Matches common
 * image extensions (allowing a trailing query/fragment, since Discord CDN links
 * carry `?ex=…&hm=…`) or a known image host. This only gates whether we *try* to
 * render the URL as an image — the consumer should still fall back gracefully if
 * the image fails to load.
 */
export function isImageUrl(value: string): boolean {
  if (!isUrl(value)) return false;
  const trimmed = value.trim();
  if (/\.(jpe?g|png|gif|webp|avif|bmp|svg)(\?|#|$)/i.test(trimmed)) return true;
  try {
    return IMAGE_HOSTS.has(new URL(trimmed).hostname.toLowerCase());
  } catch {
    return false;
  }
}
