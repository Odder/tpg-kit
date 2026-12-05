// The nav's colour classes and the base styles under the site's Tailwind (4, the catalog's, with the
// tokens preset), as a site's stylesheet uses them:
// - navSafelist gives every class the nav builds from a section's colour (navColorClasses), which
//   Tailwind's scanner can't see, and navSourceInline the line that names them in the stylesheet;
//   the nav builds none any other way;
// - base.css is the recorded base styles (__fixtures__/base-styles.css, its digest pinned), the
//   element styles in Tailwind's base layer and the three classes as utilities, under a header,
//   and compiles with the preset.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import preset from '@tpg-kit/tokens/tailwind';
import { type Config, compile as tailwind } from 'tailwindcss';
import { describe, expect, it } from 'vitest';
import { FRAME_SECTIONS } from './frame/frame.site.test-utils';
import { DEFAULT_NAV_COLOR, navColorClasses, navSafelist, navSourceInline } from './tailwind';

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

// A site's stylesheet, as far as Tailwind goes: Tailwind itself, reading no files, and the site's config.
const SITE = "@import 'tailwindcss' source(none);\n@config './tailwind.config';\n";
const TAILWIND = readFileSync(createRequire(import.meta.url).resolve('tailwindcss/index.css'), 'utf8');
const CONFIG: Config = { presets: [preset] };

/** The CSS Tailwind writes for this stylesheet and these classes, with the tokens preset. */
async function compile(css: string, classes: readonly string[]): Promise<string> {
  const compiler = await tailwind(css, {
    base: '/',
    loadStylesheet: async (id, base) => ({ path: id, base, content: TAILWIND }),
    loadModule: async (id, base) => ({ path: id, base, module: CONFIG }),
  });
  return compiler.build([...classes]);
}
const escapeClass = (cls: string) => `.${cls.replace(/[/:.[\]]/g, '\\$&')}`;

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

  it('are named for a site’s stylesheet in one line', () => {
    expect(navSourceInline([{ color: 'accent-red' }, {}])).toBe(
      "@source inline('bg-accent-red bg-accent-red/20 bg-accent-red/15 text-accent-red border-accent-red/30 bg-accent-blue bg-accent-blue/20 bg-accent-blue/15 text-accent-blue border-accent-blue/30');",
    );
  });

  it('come out of the site’s Tailwind with the tokens preset, as the colour variables', async () => {
    const list = navSafelist(FRAME_SECTIONS);
    const css = await compile(SITE, list);
    for (const cls of list) expect(css, cls).toContain(`${escapeClass(cls)} {`);
    // An opacity is mixed into the colour where the browser can mix, and left off where it can't.
    expect(css).toMatch(
      /\.bg-accent-green\\\/15 \{\s*background-color: rgb\(var\(--tpg-accent-green\) \/ 1\);\s*@supports \(color: color-mix\(in lab, red, red\)\) \{\s*background-color: color-mix\(in oklab, rgb\(var\(--tpg-accent-green\) \/ 1\) 15%, transparent\);/,
    );
  });

  it('are named in a stylesheet by navSourceInline’s line, which Tailwind reads', async () => {
    const css = await compile(`${SITE}${navSourceInline([{ color: 'accent-purple' }])}\n`, []);
    for (const cls of Object.values(navColorClasses('accent-purple'))) expect(css, cls).toContain(`${escapeClass(cls)} {`);
  });
});

describe('base.css', () => {
  const OLD = read('__fixtures__/base-styles.css');
  const BASE = read('base.css');
  const UTILITIES = '/* Custom utility classes */';

  it('compares with the recorded base styles, digest pinned', () => {
    expect(toLetters(createHash('sha256').update(OLD).digest('hex'))).toBe('dneaflinihkljfkobnbdbhejdfeoochjdiamagadhocnblehccedfknfecdbadpg');
    expect(OLD.split('\n')[0]).toBe('html,');
    expect(OLD).toContain('/* Mobile: prevent overscroll bounce and rubber-banding */');
  });

  it('holds those element styles, unchanged, in Tailwind’s base layer under its header', () => {
    expect(BASE.startsWith('/* @tpg-kit/shell/base.css: ')).toBe(true);
    const header = BASE.slice(0, BASE.indexOf('*/\n') + 3);
    const open = '\n@layer base {\n';
    const close = `\n}\n\n${UTILITIES}\n`;
    expect(BASE.slice(header.length).startsWith(open)).toBe(true);
    const inLayer = BASE.slice(header.length + open.length, BASE.indexOf(close));
    // The recorded styles up to their utility classes, each line two spaces in.
    const recorded = OLD.slice(0, OLD.indexOf(UTILITIES)).trim();
    expect(inLayer.replace(/^ {2}/gm, '')).toBe(recorded);
  });

  it('holds the recorded utility classes as Tailwind 4 utilities', () => {
    const recorded = OLD.slice(OLD.indexOf(UTILITIES));
    const classes = [...recorded.matchAll(/^ {2}\.([\w-]+) \{\n([\s\S]*?)\n {2}\}/gm)].map((m) => ({ name: m[1], body: m[2].replace(/^ {4}/gm, '  ') }));
    expect(classes.map((c) => c.name)).toEqual(['glass', 'pb-safe', 'pt-safe']);
    for (const c of classes) expect(BASE, c.name).toContain(`@utility ${c.name} {\n${c.body}\n}`);
    expect([...BASE.matchAll(/^@utility ([\w-]+) \{/gm)].map((m) => m[1])).toEqual(['glass', 'pb-safe', 'pt-safe']);
  });

  it('compiles with the tokens preset: the page’s colours, the scrollbar, the safe areas and .glass', async () => {
    const css = await compile(`${SITE}${BASE}`, ['pt-safe', 'pb-safe', 'glass']);
    expect(css).toMatch(/body \{\s*background-color: rgb\(var\(--tpg-surface-page\) \/ 1\);/);
    expect(css).toMatch(/::-webkit-scrollbar-thumb \{\s*border-radius: calc\(infinity \* 1px\);\s*background-color: rgb\(var\(--tpg-surface-raised\) \/ 1\);/);
    expect(css).toMatch(/\.pt-safe \{\s*padding-top: env\(safe-area-inset-top, 0px\);\s*\}/);
    expect(css).toMatch(/\.pb-safe \{\s*padding-bottom: env\(safe-area-inset-bottom, 0px\);\s*\}/);
    expect(css).toMatch(/\.glass \{[\s\S]*?backdrop-filter:/);
    expect(css).toContain('overscroll-behavior: none;');
    // The element styles are in the base layer, so a utility class on the same element wins.
    const at = css.indexOf('overscroll-behavior: none;');
    expect(css.slice(css.lastIndexOf('@layer ', at), at)).toMatch(/^@layer base {/);
  });
});
