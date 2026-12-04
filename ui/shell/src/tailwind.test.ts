// The nav's colour classes and the base styles under the site's Tailwind (3.4.19, the catalog's, with
// the tokens preset), as a site's tailwind.config uses them:
// - navSafelist gives every class the nav builds from a section's colour (navColorClasses), which
//   Tailwind's scanner can't see; the nav builds none any other way;
// - base.css is the recorded base styles (__fixtures__/base-styles.css, its digest pinned)
//   under a header, and compiles with the preset.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import preset from '@tpg-kit/tokens/tailwind';
import postcss from 'postcss';
import tailwindcss, { type Config } from 'tailwindcss';
import { describe, expect, it } from 'vitest';
import { FRAME_SECTIONS } from './frame/frame.site.test-utils';
import { DEFAULT_NAV_COLOR, navColorClasses, navSafelist } from './tailwind';

const SRC = dirname(fileURLToPath(import.meta.url));
const read = (f: string) => readFileSync(join(SRC, f), 'utf8');
const toLetters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)] as string);

/** A fixed safelist: the nav's classes for four colours, which a scanner can't see. */
const PINNED_SAFELIST = ['purple', 'red', 'yellow', 'cyan'].flatMap((c) => [
  `bg-accent-${c}`,
  `bg-accent-${c}/20`,
  `bg-accent-${c}/15`,
  `text-accent-${c}`,
  `border-accent-${c}/30`,
]);

const compile = async (css: string, config: Config) => (await postcss([tailwindcss(config)]).process(css, { from: undefined })).css;
const escapeClass = (cls: string) => `.${cls.replace(/[/:.[\]]/g, '\\$&')}`;
const DIRECTIVES = '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n';

describe('the nav’s colour classes', () => {
  it('are five per colour', () => {
    expect(navColorClasses('accent-red')).toEqual({
      solid: 'bg-accent-red',
      tint: 'bg-accent-red/20',
      wash: 'bg-accent-red/15',
      text: 'text-accent-red',
      border: 'border-accent-red/30',
    });
    expect(navColorClasses()).toEqual(navColorClasses(DEFAULT_NAV_COLOR));
    expect(DEFAULT_NAV_COLOR).toBe('accent-blue');
  });

  it('are safelisted for every section, each class once, a section without a colour as the default', () => {
    const list = navSafelist(FRAME_SECTIONS);
    expect(list).toHaveLength(25);
    expect(new Set(list).size).toBe(25);
    // the fixed safelist, for the three colours it lists that the sections still have
    for (const cls of PINNED_SAFELIST.filter((c) => !c.includes('cyan'))) expect(list).toContain(cls);
    expect(navSafelist([{}, { color: 'accent-blue' }, { color: 'accent-cyan' }])).toEqual([
      ...Object.values(navColorClasses('accent-blue')),
      ...Object.values(navColorClasses('accent-cyan')),
    ]);
    expect(navSafelist([])).toEqual([]);
  });

  it('are the only colour classes the nav builds at run time', () => {
    const nav = read('frame/Nav.tsx');
    expect(nav).not.toMatch(/(bg|text|border|from|to|ring)-\$\{/);
    expect(nav).toContain('navColorClasses(s.color)');
    for (const use of nav.matchAll(/\.color\.(\w+)/g)) expect(Object.keys(navColorClasses())).toContain(use[1]);
  });

  it('come out of the site’s Tailwind with the tokens preset, as the colour variables', async () => {
    const list = navSafelist(FRAME_SECTIONS);
    const css = await compile(DIRECTIVES, { content: [{ raw: '', extension: 'html' }], safelist: list, presets: [preset] });
    for (const cls of list) expect(css, cls).toContain(`${escapeClass(cls)} {`);
    expect(css).toMatch(/\.bg-accent-green\\\/15 \{\s*background-color: rgb\(var\(--tpg-accent-green\) \/ 0\.15\);\s*\}/);
  });
});

describe('base.css', () => {
  const OLD = read('__fixtures__/base-styles.css');
  const BASE = read('base.css');

  it('compares with the recorded base styles, digest pinned', () => {
    expect(toLetters(createHash('sha256').update(OLD).digest('hex'))).toBe('dneaflinihkljfkobnbdbhejdfeoochjdiamagadhocnblehccedfknfecdbadpg');
    expect(OLD.split('\n')[0]).toBe('html,');
    expect(OLD).toContain('/* Mobile: prevent overscroll bounce and rubber-banding */');
  });

  it('is those styles, unchanged, under its header', () => {
    expect(BASE.startsWith('/* @tpg-kit/shell/base.css: ')).toBe(true);
    const header = BASE.slice(0, BASE.indexOf('*/\n') + 3);
    expect(BASE.slice(header.length)).toBe(`\n${OLD}`);
  });

  it('compiles with the tokens preset: the page’s colours, the scrollbar, the safe areas and .glass', async () => {
    const css = await compile(`${DIRECTIVES}${BASE}`, { content: [{ raw: 'pt-safe pb-safe glass', extension: 'html' }], presets: [preset] });
    expect(css).toMatch(/body \{\s*--tw-bg-opacity: 1;\s*background-color: rgb\(var\(--tpg-surface-page\) \/ var\(--tw-bg-opacity, 1\)\);/);
    expect(css).toMatch(/::-webkit-scrollbar-thumb \{\s*border-radius: 9999px;\s*--tw-bg-opacity: 1;\s*background-color: rgb\(var\(--tpg-surface-raised\)/);
    expect(css).toMatch(/\.pt-safe \{\s*padding-top: env\(safe-area-inset-top, 0px\);\s*\}/);
    expect(css).toMatch(/\.pb-safe \{\s*padding-bottom: env\(safe-area-inset-bottom, 0px\);\s*\}/);
    expect(css).toMatch(/\.glass \{[^}]*backdrop-filter:[^}]*\}/);
    expect(css).toContain('overscroll-behavior: none;');
  });
});
