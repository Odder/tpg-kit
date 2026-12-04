// biome-ignore-all lint/suspicious/noTemplateCurlyInString: it quotes source text with template literals in it
// Nothing in this package's runtime code hard-codes what belongs to the theme or the site:
// - no colour literal that equals a theme value (D38): a theme colour is a token (a preset class,
//   or `var(--tpg-…)`), so a second theme can change it. Other literals are exempt for now;
// - no URL (D44): a site's URLs come in through the platform (setUiPlatform) or props.
// The runtime files are what tsconfig.json compiles: src/ minus the tests, their helpers, the setup
// and the fixtures.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEMES } from '@tpg-kit/tokens';
import { describe, expect, it } from 'vitest';

const src = dirname(fileURLToPath(import.meta.url));
const isTestCode = (f: string) => /\.test\.tsx?$/.test(f) || /\.test-utils\.tsx?$/.test(f) || f === 'test-setup.ts' || f.startsWith('__fixtures__');
const runtimeFiles = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .map((f) => f.split('\\').join('/'))
  .filter((f) => /\.tsx?$/.test(f) && !isTestCode(f))
  .sort();

/** Every colour literal in a text (hex, rgb()/rgba(), hsl()/hsla()), in text order, as `r g b` channels where it can be read. */
export function colourLiterals(text: string): { literal: string; rgb: string | null }[] {
  const out: { at: number; literal: string; rgb: string | null }[] = [];
  for (const m of text.matchAll(/#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g)) {
    let h = m[1];
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    out.push({ at: m.index, literal: m[0], rgb: [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16)).join(' ') });
  }
  for (const m of text.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)[^)]*\)/g)) out.push({ at: m.index, literal: m[0], rgb: `${m[1]} ${m[2]} ${m[3]}` });
  for (const m of text.matchAll(/hsla?\([^)]*\)/g)) out.push({ at: m.index, literal: m[0], rgb: null });
  return out.sort((a, b) => a.at - b.at).map(({ literal, rgb }) => ({ literal, rgb }));
}

const themeChannels = new Map<string, string>();
for (const [theme, colours] of Object.entries(THEMES))
  for (const [token, hex] of Object.entries(colours)) themeChannels.set(colourLiterals(hex)[0].rgb!, `${theme} ${token}`);

describe('the runtime files', () => {
  it('are the components, the platform, the gallery and the index', () => {
    expect(runtimeFiles).toEqual([
      'Badge.tsx',
      'Button.tsx',
      'Card.tsx',
      'CollapsibleSidebar.tsx',
      'ExportButtons.tsx',
      'FlagText.tsx',
      'ImagePreview.tsx',
      'Input.tsx',
      'MobileSearchOverlay.tsx',
      'Modal.tsx',
      'ScoreAsIcon.tsx',
      'SmartInput.tsx',
      'Switch.tsx',
      'Tabs.tsx',
      'ViewModeToggle.tsx',
      'VirtualList.tsx',
      'gallery-entry.ts',
      'gallery.tsx',
      'index.ts',
      'platform.ts',
    ]);
  });

  it('hold no colour literal that equals a theme value (D38)', () => {
    const found: string[] = [];
    for (const f of runtimeFiles)
      for (const { literal, rgb } of colourLiterals(readFileSync(join(src, f), 'utf8')))
        if (rgb && themeChannels.has(rgb)) found.push(`${f}: ${literal} is ${themeChannels.get(rgb)}`);
    expect(found).toEqual([]);
  });

  it('hold no URL (D44)', () => {
    const found: string[] = [];
    for (const f of runtimeFiles)
      for (const m of readFileSync(join(src, f), 'utf8').matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`)]+/gi)) found.push(`${f}: ${m[0]}`);
    expect(found).toEqual([]);
  });
});

describe('the checks see what they look for', () => {
  it('a theme colour in any spelling', () => {
    const hits = colourLiterals('a #3b82f6 b #3B82F6 c rgba(59, 130, 246, 0.5) d rgb(59 130 246) e #fff f hsl(0 0% 0%)');
    expect(hits.map((h) => themeChannels.get(h.rgb ?? '') ?? null)).toEqual([
      'dark accent-blue',
      'dark accent-blue',
      'dark accent-blue',
      'dark accent-blue',
      null,
      null,
    ]);
  });

  it('every theme value', () => {
    for (const colours of Object.values(THEMES)) for (const hex of Object.values(colours)) expect(themeChannels.has(colourLiterals(hex)[0].rgb!)).toBe(true);
  });

  it('a hard-coded Twemoji URL with a template part', () => {
    const old = 'return `https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg/${points}.svg`;';
    expect([...old.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`)]+/gi)].map((m) => m[0])).toEqual([
      'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg/${points}.svg',
    ]);
  });
});
