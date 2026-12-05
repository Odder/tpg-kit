import type { JSX } from '@solidjs/web';
import { For, Show } from 'solid-js';
import { twemojiBaseUrl } from './platform';

/**
 * Flag emoji rendering utilities for cross-platform support.
 *
 * Windows doesn't render Unicode regional indicator flag emojis (e.g. U+1F1FA U+1F1F8 for US).
 * On Windows, we detect flag emoji patterns and replace them with Twemoji SVG images from the
 * folder the site installs as `twemojiBaseUrl` (setUiPlatform). Without one, the text is left as is.
 * On non-Windows platforms, native emoji rendering is used as-is.
 */

export const isWindows = typeof navigator !== 'undefined' && /Win/.test(navigator.platform ?? '');

/** Flags become Twemoji images on Windows, when the site installed a folder for them. */
const twemoji = () => isWindows && twemojiBaseUrl() !== null;

// Regional indicator symbols range: U+1F1E6 (A) to U+1F1FF (Z). One flag or a
// run of them (a disputed area shows every claimant's: 🇮🇱🇸🇾).
const FLAG_EMOJI_REGEX = /^((?:[\u{1F1E6}-\u{1F1FF}]{2})+)\s*/u;

/**
 * Convert ISO 3166-1 alpha-2 country code to its Twemoji SVG URL in the `twemojiBaseUrl` folder
 * (the components only call it when one is installed).
 * Each letter is offset to regional indicator codepoint, then joined with `-`.
 */
export function countryCodeToTwemojiUrl(code: string): string {
  const points = [...code.toUpperCase()].map((c) => (127397 + c.charCodeAt(0)).toString(16));
  return `${twemojiBaseUrl()}/${points.join('-')}.svg`;
}

/**
 * Extract country code from a regional indicator flag emoji pair.
 * Returns the 2-letter ISO code or null if the string doesn't start with a flag.
 */
function flagEmojiToCode(flag: string): string | null {
  const codePoints = [...flag];
  if (codePoints.length < 2) return null;
  const a = codePoints[0].codePointAt(0)!;
  const b = codePoints[1].codePointAt(0)!;
  if (a < 0x1f1e6 || a > 0x1f1ff || b < 0x1f1e6 || b > 0x1f1ff) return null;
  return String.fromCharCode(a - 127397) + String.fromCharCode(b - 127397);
}

/** Inline styles for the Twemoji flag image */
const FLAG_IMG_STYLE = {
  width: '1.1em',
  height: '1.1em',
  'vertical-align': '-0.15em',
  display: 'inline-block',
  'flex-shrink': '0',
} as const;

/**
 * Standalone flag component. Renders a single flag by country code.
 * On Windows, with a twemojiBaseUrl: Twemoji SVG <img>. Otherwise: native emoji.
 */
export function CountryFlag(props: { code?: string; class?: string }) {
  return (
    <Show when={props.code} fallback={<span class={props.class} />}>
      <Show
        when={twemoji()}
        fallback={<span class={props.class}>{String.fromCodePoint(...[...props.code!.toUpperCase()].map((c) => 127397 + c.charCodeAt(0)))}</span>}
      >
        <img src={countryCodeToTwemojiUrl(props.code!)} alt={props.code} style={FLAG_IMG_STYLE} class={props.class} draggable={false} />
      </Show>
    </Show>
  );
}

/**
 * Renders text that may start with a flag emoji (or a run of them: every claimant of a disputed area).
 * On non-Windows, or without a twemojiBaseUrl: passthrough render.
 * On Windows: detects the leading regional indicator pairs, replaces them with Twemoji <img>s + remaining text.
 * Non-flag text (globe emoji, coordinates) passes through unchanged.
 */
export function FlagText(props: { text?: string; class?: string }) {
  const parsed = () => {
    const text = props.text;
    if (!text || !twemoji()) return null;
    const match = text.match(FLAG_EMOJI_REGEX);
    if (!match) return null;
    const pts = [...match[1]];
    const codes: string[] = [];
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const code = flagEmojiToCode(pts[i] + pts[i + 1]);
      if (!code) return null;
      codes.push(code);
    }
    return { codes, rest: text.slice(match[0].length) };
  };

  return (
    <Show when={parsed()} fallback={<span class={props.class}>{props.text}</span>}>
      {(p) => (
        <span class={props.class} style={{ display: 'inline-flex', 'align-items': 'baseline', gap: '0.25em' }}>
          <span style={{ display: 'inline-flex', gap: '0.15em' }}>
            <For each={p().codes}>{(code) => <img src={countryCodeToTwemojiUrl(code)} alt={code} style={FLAG_IMG_STYLE} draggable={false} />}</For>
          </span>
          {p().rest}
        </span>
      )}
    </Show>
  );
}

// Flag pairs anywhere in the string (plus any whitespace hugging them, which we
// drop — the flag <img> carries its own margin).
const FLAG_EMOJI_ANYWHERE = /\s*[\u{1F1E6}-\u{1F1FF}]{2}\s*/gu;

export type FlagSegment = { flag: true; code: string } | { flag: false; text: string };

// Inline flag image: spacing via margin (not a flex gap) so FlagName stays a
// normal inline flow — `truncate`/ellipsis and table alignment keep working.
const FLAG_IMG_INLINE = { ...FLAG_IMG_STYLE, margin: '0 0.14em' } as const;

/**
 * Remove flag emojis (and the whitespace hugging them) from a string. For places
 * that can't render a component — e.g. a name handed to a map layer as a point
 * `description` — so Windows shows a clean name instead of bare "US" letters.
 */
export function stripFlagEmojis(text: string): string {
  return text
    .replace(FLAG_EMOJI_ANYWHERE, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Split a string into text/flag segments (flags found anywhere). Returns null
 * when there is no flag. Whitespace hugging a flag is dropped (the <img> margin
 * spaces it). Exported for testing.
 */
export function splitFlags(text: string): FlagSegment[] | null {
  const segments: FlagSegment[] = [];
  let last = 0;
  let sawFlag = false;
  for (const m of text.matchAll(FLAG_EMOJI_ANYWHERE)) {
    const code = flagEmojiToCode(m[0].trim());
    if (!code) continue;
    if (m.index > last) segments.push({ flag: false, text: text.slice(last, m.index) });
    segments.push({ flag: true, code });
    sawFlag = true;
    last = m.index + m[0].length;
  }
  if (!sawFlag) return null;
  if (last < text.length) segments.push({ flag: false, text: text.slice(last) });
  return segments;
}

/**
 * Like {@link FlagText} but replaces flag emojis found ANYWHERE in the text, not
 * just a leading one — player names usually carry the flag at the end
 * ("player-a 🇷🇺"). On non-Windows (or without a twemojiBaseUrl) the native emoji renders, so it passes through.
 */
export function FlagName(props: { text?: string; class?: string; style?: JSX.CSSProperties }) {
  const segments = () => {
    const text = props.text;
    if (!text || !twemoji()) return null;
    return splitFlags(text);
  };

  return (
    <Show
      when={segments()}
      fallback={
        <span class={props.class} style={props.style}>
          {props.text}
        </span>
      }
    >
      {(segs) => (
        <span class={props.class} style={props.style}>
          <For each={segs()}>
            {(seg) => (seg.flag ? <img src={countryCodeToTwemojiUrl(seg.code)} alt={seg.code} style={FLAG_IMG_INLINE} draggable={false} /> : seg.text)}
          </For>
        </span>
      )}
    </Show>
  );
}
