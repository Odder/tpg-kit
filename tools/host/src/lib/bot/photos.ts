/**
 * Bot photos, held only in this tab's memory. Every fetch is a logged read at the
 * bot, so one a host has already opened isn't fetched again, and nothing is fetched
 * ahead of time. They're never saved: see "No server-side PII".
 */
import { siteApi } from '@tpg-kit/shell/api';

const KEPT = 60;
const urls = new Map<string, Promise<string>>();

export function botPhotoUrl(guildId: string, photoId: string, variant: 'thumb' | 'full' = 'full'): Promise<string> {
  const key = `${guildId}/${photoId}/${variant}`;
  const held = urls.get(key);
  if (held) {
    // Most recently used goes to the back of the queue.
    urls.delete(key);
    urls.set(key, held);
    return held;
  }
  const loading = siteApi()
    .bot.photo(guildId, photoId, variant)
    .then((blob) => URL.createObjectURL(blob));
  loading.catch(() => urls.delete(key));
  urls.set(key, loading);
  if (urls.size > KEPT) {
    const [oldestKey, oldest] = urls.entries().next().value as [string, Promise<string>];
    urls.delete(oldestKey);
    void oldest.then(
      (url) => URL.revokeObjectURL(url),
      () => undefined,
    );
  }
  return loading;
}

/** What to say instead of a photo, when there isn't one to show. */
export function botPhotoWords(state: string, postIsIncomplete: boolean): string {
  if (state === 'pending')
    return postIsIncomplete
      ? "The bot saves a photo once its post has a coordinate, so this one isn't here yet. You can see it on Discord."
      : 'The bot is still saving this photo. It will be here in a moment.';
  if (state === 'failed') return "The bot couldn't save this photo. It's still on Discord, if the post is.";
  if (state === 'blocked') return 'This photo was held back, as an automated check flagged it. Look at the post on Discord.';
  if (state === 'too_large') return 'This photo was too big for the bot to keep. Look at the post on Discord.';
  return 'This photo is no longer kept. It went when its time was up, after its round closed.';
}
