// biome-ignore-all lint/suspicious/noTemplateCurlyInString: it quotes source text with template literals in it
// Nothing in this package's runtime code hard-codes what belongs to the theme or the site, as in the
// other ui packages (this file follows @tpg-kit/widgets' src/hard-coded.test.ts):
// - no colour literal that equals a theme value (D38): a theme colour is a token (a preset class,
//   `rgb(var(--tpg-…))`, or the tokens' TS constants where a CSS variable can't go);
// - no URL (D44, D47): a site's URLs come in through its config. The only ones allowed (ALLOWED,
//   each with why) are Discord's sign-in endpoints, the CDN avatar template (UserChip, D47) and the
//   mock backend's own example.invalid defaults. The frame's colours (src/frame/) are tokens too:
//   RequireAuth's artwork takes the tokens' constants, and Discord's two brand colours on its button
//   and the keyhole's are no theme values.
// The runtime files are what tsconfig.json compiles: src/ minus the tests, their helpers and the
// fixtures. The first test proves the scan sees exactly those (read from tsconfig.json itself).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEMES } from '@tpg-kit/tokens';
import ts from 'typescript-api';
import { describe, expect, it } from 'vitest';

const src = dirname(fileURLToPath(import.meta.url));
const isTestCode = (f: string) => /\.test\.tsx?$/.test(f) || /\.test-utils\.tsx?$/.test(f) || /(^|\/)test-setup\.ts$/.test(f) || /(^|\/)__fixtures__\//.test(f);
const runtimeFiles = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .map((f) => f.split('\\').join('/'))
  .filter((f) => /\.tsx?$/.test(f) && !isTestCode(f))
  .sort();

/** Every colour literal in a text (hex, rgb()/rgba(), hsl()/hsla()), in text order, as `r g b` channels where it can be read. */
function colourLiterals(text: string): { literal: string; rgb: string | null }[] {
  const out: { at: number; literal: string; rgb: string | null }[] = [];
  for (const m of text.matchAll(/#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g)) {
    let h = m[1] as string;
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    out.push({ at: m.index, literal: m[0], rgb: [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16)).join(' ') });
  }
  for (const m of text.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)[^)]*\)/g)) out.push({ at: m.index, literal: m[0], rgb: `${m[1]} ${m[2]} ${m[3]}` });
  for (const m of text.matchAll(/hsla?\([^)]*\)/g)) out.push({ at: m.index, literal: m[0], rgb: null });
  return out.sort((a, b) => a.at - b.at).map(({ literal, rgb }) => ({ literal, rgb }));
}

const themeChannels = new Map<string, string>();
for (const [theme, colours] of Object.entries(THEMES))
  for (const [token, hex] of Object.entries(colours)) themeChannels.set(colourLiterals(hex)[0]?.rgb as string, `${theme} ${token}`);

const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`)]+/gi;
/** The URLs a runtime file may hold (and what's under each), with why. None is a site's. */
const ALLOWED: readonly { url: string; why: string }[] = [
  // The sign-in (auth/community-auth.ts's own constants): Discord's, the same for every site.
  { url: 'https://discord.com/api/oauth2/authorize', why: "Discord's authorize page, where login() sends the browser (PKCE)" },
  { url: 'https://discord.com/api/oauth2/token', why: 'the code exchange in handleCallback (a public client: no secret)' },
  { url: 'https://discord.com/api/users/@me', why: 'who signed in, in handleCallback' },
  { url: 'https://discord.com/api/users/@me/guilds', why: "the user's servers, at sign-in and in refreshGuilds" },
  // UserChip: the avatar is a template over the user's own id and hash, with no id in it (D47, signed off).
  { url: 'https://cdn.discordapp.com/avatars', why: "Discord's CDN avatar template (frame/UserChip.tsx)" },
  // The mock backend's own defaults (auth/mock-discord.ts, = @tpg-kit/client/mock's MOCK_URLS, which
  // mock-session.test.ts pins), passed to it so the shell's client and the mock agree. example.invalid
  // is never a real host.
  { url: 'https://site.example.invalid', why: "the mock's page origin when there's no location (createMockApi's default)" },
  { url: 'https://api.example.invalid', why: "the mock's fake Worker" },
  { url: 'https://bot.example.invalid', why: "the mock's fake TPG bot" },
];
const ALLOWED_URLS: readonly string[] = ALLOWED.map((a) => a.url);
const allowedUrl = (url: string) => ALLOWED_URLS.some((allowed) => url === allowed || url.startsWith(`${allowed}/`));

/** What tsconfig.json compiles, relative to src/: the package's runtime code, by its own definition. */
function compiledFiles(): string[] {
  const path = join(src, '..', 'tsconfig.json');
  const { config, error } = ts.readConfigFile(path, ts.sys.readFile);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  return ts
    .parseJsonConfigFileContent(config, ts.sys, dirname(path))
    .fileNames.map((f) => relative(src, f).split('\\').join('/'))
    .sort();
}

describe('the runtime files', () => {
  it('are exactly what tsconfig.json compiles, never a test', () => {
    const compiled = compiledFiles().filter((f) => !f.endsWith('.d.ts'));
    expect(runtimeFiles.filter((f) => !f.endsWith('.d.ts'))).toEqual(compiled);
    expect(runtimeFiles.filter(isTestCode)).toEqual([]);
    // a sample, so a broken tsconfig read can't pass by finding nothing
    for (const f of [
      'index.ts',
      'registry.ts',
      'site.ts',
      'platform.ts',
      'storage-rules.ts',
      'flags/index.ts',
      'flags/registry.ts',
      'env.ts',
      'markdown.ts',
      'ShellApp.tsx',
      'auth/community-auth.ts',
      'auth/mock-discord.ts',
      'api/index.ts',
      'settings/settings.ts',
      'aliases/aliases.ts',
      'tracker/tracker.ts',
      'sources/players.ts',
      'services.ts',
      'start-stores.ts',
      'frame/Nav.tsx',
      'frame/UserChip.tsx',
      'frame/RequireAuth.tsx',
      'frame/MockLoginForm.tsx',
      'frame/AuthCallback.tsx',
      'frame/ShortRedirect.tsx',
      'frame/settings-modal.ts',
      'settings-modal/SettingsModal.tsx',
      'settings-modal/StorageTab.tsx',
      'link.ts',
      'tailwind.ts',
    ])
      expect(compiled).toContain(f);
  });

  it('hold no colour literal that equals a theme value (D38)', () => {
    const found: string[] = [];
    for (const f of runtimeFiles)
      for (const { literal, rgb } of colourLiterals(readFileSync(join(src, f), 'utf8')))
        if (rgb && themeChannels.has(rgb)) found.push(`${f}: ${literal} is ${themeChannels.get(rgb)}`);
    expect(found).toEqual([]);
  });

  it('hold no URL (D44, D47)', () => {
    const found: string[] = [];
    for (const f of runtimeFiles) for (const m of readFileSync(join(src, f), 'utf8').matchAll(URL_RE)) if (!allowedUrl(m[0])) found.push(`${f}: ${m[0]}`);
    expect(found).toEqual([]);
  });
});

describe('the checks see what they look for', () => {
  it('a theme colour in any spelling', () => {
    const hits = colourLiterals('a #3b82f6 b #3B82F6 c rgba(59, 130, 246, 0.5) d rgb(59 130 246) e #fff f hsl(0 0% 0%) g rgba(234,179,8,0.18)');
    expect(hits.map((h) => themeChannels.get(h.rgb ?? '') ?? null)).toEqual([
      'dark accent-blue',
      'dark accent-blue',
      'dark accent-blue',
      'dark accent-blue',
      null,
      null,
      'dark accent-yellow',
    ]);
  });

  it('every theme value', () => {
    for (const colours of Object.values(THEMES))
      for (const hex of Object.values(colours)) expect(themeChannels.has(colourLiterals(hex)[0]?.rgb as string)).toBe(true);
  });

  it('a URL, and only the allowed ones (and what is under them) pass', () => {
    const text =
      "fetch('https://elsewhere.example.invalid/x') `${base}/y` 'wss://live.example.invalid' 'https://discord.com/api/oauth2/token' 'https://discord.com/api/oauth2/tokens' `https://cdn.discordapp.com/avatars/${id}/${hash}.png?size=64` 'https://cdn.discordapp.com/attachments/1/2' 'https://api.example.invalid/auth/refresh'";
    expect([...text.matchAll(URL_RE)].map((m) => [m[0], allowedUrl(m[0])])).toEqual([
      ['https://elsewhere.example.invalid/x', false],
      ['wss://live.example.invalid', false],
      ['https://discord.com/api/oauth2/token', true],
      ['https://discord.com/api/oauth2/tokens', false],
      ['https://cdn.discordapp.com/avatars/${id}/${hash}.png?size=64', true],
      ['https://cdn.discordapp.com/attachments/1/2', false],
      ['https://api.example.invalid/auth/refresh', true],
    ]);
  });

  it('every allowed URL is used, and says why', () => {
    const used = new Set(runtimeFiles.flatMap((f) => [...readFileSync(join(src, f), 'utf8').matchAll(URL_RE)].map((m) => m[0])));
    for (const { url, why } of ALLOWED) {
      expect(why.length, url).toBeGreaterThan(10);
      expect(
        [...used].some((u) => u === url || u.startsWith(`${url}/`)),
        url,
      ).toBe(true);
    }
  });
});
