import type { JSX } from '@solidjs/web';
import { For, Show } from 'solid-js';
import { FlagName } from '@tpg-kit/ui';

/**
 * A faithful-enough Discord rendering of announcement text so hosts can see
 * what their message will look like before copying it. Supports the markdown
 * Discord shows in chat: bold / italic / underline / strikethrough, inline
 * code and code blocks, # headings, -# subtext, > quotes, and links —
 * including the <angle-bracket> form that suppresses the embed.
 */

const DISCORD = {
  bg: '#313338',
  text: '#dbdee1',
  muted: '#949ba4',
  link: '#00a8fc',
  codeBg: '#1e1f22',
  quoteBar: '#4e5058',
  botTag: '#5865f2',
};

// Inline alternation — longer markers first so ** beats * and __ beats _.
// Masked links come before bare URLs so [text](url) renders as its label.
const INLINE_RE =
  /`([^`\n]+)`|\[([^\]\n]+)\]\(<?(https?:\/\/[^)\s>]+)>?\)|\*\*([^\n]+?)\*\*|__([^\n]+?)__|~~([^\n]+?)~~|\*([^*\n]+?)\*|_([^_\n]+?)_|<t:(\d+)(?::([tTdDfFR]))?>|<(https?:\/\/[^>\s]+)>|(https?:\/\/[^\s<>]+)/g;

/** "in 2 days" / "3 hours ago" — how Discord shows <t:…:R>. */
function relativeTime(ms: number): string {
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  const diff = ms - Date.now();
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31536e6],
    ['month', 2592e6],
    ['week', 6048e5],
    ['day', 864e5],
    ['hour', 36e5],
    ['minute', 6e4],
  ];
  for (const [unit, size] of units) {
    if (Math.abs(diff) >= size) return rtf.format(Math.round(diff / size), unit);
  }
  return rtf.format(Math.round(diff / 1000), 'second');
}

/** Render a Discord <t:unix:style> the way Discord does, in the local timezone. */
function formatTimestamp(unix: number, style: string): string {
  const d = new Date(unix * 1000);
  switch (style) {
    case 't':
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    case 'T':
      return d.toLocaleTimeString();
    case 'd':
      return d.toLocaleDateString();
    case 'D':
      return d.toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' });
    case 'F':
      return d.toLocaleString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    case 'R':
      return relativeTime(unix * 1000);
    default:
      return d.toLocaleString([], { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }); // f
  }
}

function renderInline(text: string): JSX.Element[] {
  const out: JSX.Element[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    const start = m.index ?? 0;
    if (start > last) out.push(<FlagName text={text.slice(last, start)} />);
    const [, code, maskLabel, maskUrl, bold, under, strike, star, uscore, tsUnix, tsStyle, angleUrl, bareUrl] = m;
    if (code !== undefined) {
      out.push(
        <code class="px-1 py-px rounded text-[0.85em] font-mono" style={{ background: DISCORD.codeBg }}>
          {code}
        </code>,
      );
    } else if (maskLabel !== undefined) {
      out.push(
        <a href={maskUrl} target="_blank" rel="noopener" class="hover:underline" style={{ color: DISCORD.link }} title={maskUrl}>
          {renderInline(maskLabel)}
        </a>,
      );
    } else if (bold !== undefined) {
      out.push(<strong class="font-bold">{renderInline(bold)}</strong>);
    } else if (under !== undefined) {
      out.push(<span class="underline">{renderInline(under)}</span>);
    } else if (strike !== undefined) {
      out.push(<s>{renderInline(strike)}</s>);
    } else if (star !== undefined || uscore !== undefined) {
      out.push(<em class="italic">{renderInline(star ?? uscore!)}</em>);
    } else if (tsUnix !== undefined) {
      // Discord timestamp pill — rendered in this viewer's timezone, like Discord.
      out.push(
        <span class="px-1 py-px rounded" style={{ background: 'rgba(255,255,255,0.08)' }} title={new Date(Number(tsUnix) * 1000).toLocaleString()}>
          {formatTimestamp(Number(tsUnix), tsStyle ?? 'f')}
        </span>,
      );
    } else {
      const url = angleUrl ?? bareUrl!;
      out.push(
        <a href={url} target="_blank" rel="noopener" class="hover:underline break-all" style={{ color: DISCORD.link }}>
          {url}
        </a>,
      );
    }
    last = start + m[0].length;
  }
  if (last < text.length) out.push(<FlagName text={text.slice(last)} />);
  return out;
}

function renderLine(line: string): JSX.Element {
  if (line.trim() === '') return <div class="h-[0.6em]" />;
  const heading = line.match(/^(#{1,3}) (.*)$/);
  if (heading) {
    const size = ['text-xl', 'text-lg', 'text-base'][heading[1].length - 1];
    return <div class={`${size} font-bold leading-snug mt-1`}>{renderInline(heading[2])}</div>;
  }
  const subtext = line.match(/^-# (.*)$/);
  if (subtext) {
    return (
      <div class="text-[0.8em]" style={{ color: DISCORD.muted }}>
        {renderInline(subtext[1])}
      </div>
    );
  }
  const quote = line.match(/^> (.*)$/);
  if (quote) {
    return (
      <div class="flex gap-2">
        <div class="w-1 rounded-full shrink-0" style={{ background: DISCORD.quoteBar }} />
        <div>{renderInline(quote[1])}</div>
      </div>
    );
  }
  return <div>{renderInline(line)}</div>;
}

/** A message body: ``` fenced blocks become code panels, the rest renders per line. */
function renderBody(text: string): JSX.Element[] {
  const out: JSX.Element[] = [];
  const chunks = text.split(/```(?:\w*\n)?/);
  chunks.forEach((chunk, i) => {
    if (i % 2 === 1) {
      out.push(
        <pre
          class="my-1 px-2.5 py-2 rounded text-[0.85em] font-mono whitespace-pre-wrap break-words border border-black/40"
          style={{ background: DISCORD.codeBg }}
        >
          {chunk.replace(/\n$/, '')}
        </pre>,
      );
    } else {
      for (const line of chunk.split('\n')) out.push(renderLine(line));
    }
  });
  return out;
}

function timestamp(): string {
  return `Today at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

/** Discord ⇄ Raw pill switch shared by the Announce card and the editor modal. */
export function PreviewToggle(props: { raw: boolean; onChange: (raw: boolean) => void }) {
  return (
    <div class="flex gap-0.5 p-0.5 bg-bg-tertiary/60 rounded-lg">
      <For
        each={
          [
            { id: false, label: 'Discord' },
            { id: true, label: 'Raw' },
          ] as const
        }
      >
        {(opt) => (
          <button
            class={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors ${
              props.raw === opt.id ? 'bg-accent-blue text-white' : 'text-text-secondary hover:text-text-primary'
            }`}
            onClick={() => props.onChange(opt.id)}
          >
            {opt.label}
          </button>
        )}
      </For>
    </div>
  );
}

/** The exact text that gets copied — one block per Discord-sized message. */
export function RawPreview(props: { parts: string[] }) {
  return (
    <div class="space-y-2">
      <For each={props.parts}>
        {(part) => (
          <pre class="px-3 py-2 bg-bg-primary border border-white/10 rounded-lg text-xs text-text-secondary whitespace-pre-wrap break-words">{part}</pre>
        )}
      </For>
    </div>
  );
}

/**
 * The Discord chat mock: one bubble per message part (Discord caps a message
 * at 2000 chars, so long announcements arrive as several).
 */
export function DiscordPreview(props: { parts: string[] }) {
  return (
    <div class="rounded-lg px-4 py-3 space-y-3 border border-black/30" style={{ background: DISCORD.bg, color: DISCORD.text }}>
      <For each={props.parts}>
        {(part, i) => (
          <div class="flex gap-3 min-w-0">
            {/* Avatar column — repeated messages keep the gutter but no avatar. */}
            <div class="w-10 shrink-0">
              <Show when={i() === 0}>
                <div class="w-10 h-10 rounded-full bg-gradient-to-br from-accent-blue to-accent-purple flex items-center justify-center text-lg select-none">
                  🌍
                </div>
              </Show>
            </div>
            <div class="flex-1 min-w-0 text-sm leading-[1.375rem]">
              <Show when={i() === 0}>
                <div class="flex items-baseline gap-1.5 mb-0.5">
                  <span class="font-semibold text-white">TPG Host</span>
                  <span class="px-1 py-px rounded text-[10px] font-semibold text-white uppercase" style={{ background: DISCORD.botTag }}>
                    App
                  </span>
                  <span class="text-[11px]" style={{ color: DISCORD.muted }}>
                    {timestamp()}
                  </span>
                </div>
              </Show>
              <div class="break-words">{renderBody(part)}</div>
              <Show when={props.parts.length > 1}>
                <div class="mt-1 text-[10px]" style={{ color: DISCORD.muted }}>
                  message {i() + 1} of {props.parts.length}
                </div>
              </Show>
            </div>
          </div>
        )}
      </For>
    </div>
  );
}
