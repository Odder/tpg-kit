import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import postcss from 'postcss';
import { type Config, compile as tailwind } from 'tailwindcss';
import { describe, expect, it } from 'vitest';
import preset from './tailwind.ts';
import { COLOR_TOKENS, cssVar, LEGACY_KEYS } from './themes.ts';

// The preset under the real Tailwind (4, the catalog's), compared with the Tailwind config it
// reproduces on a fixed class list, so CI holds the preset to that config.

// The reference tailwind.config.ts, copied as written: its theme.extend, and the
// safelist Nav needs (Nav builds `bg-${section.color}` and the like, which the scanner can't see).
const PINNED_THEME_EXTEND = {
  colors: {
    bg: {
      primary: '#0f0f1a',
      secondary: '#1a1a2e',
      tertiary: '#252545',
    },
    accent: {
      blue: '#3b82f6',
      green: '#22c55e',
      red: '#ef4444',
      orange: '#f97316',
      purple: '#a855f7',
      yellow: '#eab308',
      cyan: '#06b6d4',
    },
    text: {
      primary: '#f1f5f9',
      secondary: '#94a3b8',
      muted: '#64748b',
    },
  },
  fontFamily: {
    sans: ['Inter', 'system-ui', 'sans-serif'],
    mono: ['JetBrains Mono', 'Consolas', 'monospace'],
  },
  animation: {
    'slide-in': 'slideIn 0.15s ease-out',
    'fade-in': 'fadeIn 0.2s ease-out',
    'glow-pulse': 'glowPulse 2s ease-in-out infinite',
    'slide-up': 'slideUp 0.3s cubic-bezier(0.32, 0.72, 0, 1)',
    'slide-down': 'slideDown 0.25s cubic-bezier(0.32, 0.72, 0, 1)',
  },
  keyframes: {
    slideIn: {
      from: { opacity: '0', transform: 'translateX(-10px)' },
      to: { opacity: '1', transform: 'translateX(0)' },
    },
    fadeIn: {
      from: { opacity: '0' },
      to: { opacity: '1' },
    },
    glowPulse: {
      '0%, 100%': { opacity: '0.6', boxShadow: '0 0 4px 1px rgba(168,85,247,0.3)' },
      '50%': { opacity: '1', boxShadow: '0 0 10px 4px rgba(168,85,247,0.5)' },
    },
    slideUp: {
      from: { transform: 'translateY(100%)' },
      to: { transform: 'translateY(0)' },
    },
    slideDown: {
      from: { transform: 'translateY(0)' },
      to: { transform: 'translateY(100%)' },
    },
  },
};
const NAV_SAFELIST = [
  'bg-accent-purple',
  'bg-accent-purple/20',
  'bg-accent-purple/15',
  'text-accent-purple',
  'border-accent-purple/30',
  'bg-accent-red',
  'bg-accent-red/20',
  'bg-accent-red/15',
  'text-accent-red',
  'border-accent-red/30',
  'bg-accent-yellow',
  'bg-accent-yellow/20',
  'bg-accent-yellow/15',
  'text-accent-yellow',
  'border-accent-yellow/30',
  'bg-accent-cyan',
  'bg-accent-cyan/20',
  'bg-accent-cyan/15',
  'text-accent-cyan',
  'border-accent-cyan/30',
];

// Every colour utility over every legacy key, bare, with a modifier from the scale, with an
// arbitrary one, and under a variant; every animation and font; and the base layer, whose
// preflight writes the font stacks.
const KEYS = Object.entries(LEGACY_KEYS).flatMap(([group, keys]) => Object.keys(keys).map((k) => `${group}-${k}`));
const UTILITIES = [
  'bg',
  'text',
  'border',
  'border-l',
  'border-t',
  'divide',
  'ring',
  'ring-offset',
  'outline',
  'from',
  'via',
  'to',
  'accent',
  'caret',
  'fill',
  'stroke',
  'shadow',
  'decoration',
  'placeholder',
];
const CLASSES = [
  ...KEYS.flatMap((k) => UTILITIES.flatMap((u) => [`${u}-${k}`, `${u}-${k}/20`, `${u}-${k}/[0.07]`, `hover:${u}-${k}/50`])),
  ...Object.keys(PINNED_THEME_EXTEND.animation).map((a) => `animate-${a}`),
  'font-sans',
  'font-mono',
];
// A site's stylesheet, as far as Tailwind goes: Tailwind itself, reading no files, and the site's config.
const INPUT = "@import 'tailwindcss' source(none);\n@config './tailwind.config';\n";
const TAILWIND = readFileSync(createRequire(import.meta.url).resolve('tailwindcss/index.css'), 'utf8');

/** The CSS Tailwind writes for these classes under this config. */
async function compile(config: Config, classes: readonly string[]): Promise<string> {
  const compiler = await tailwind(INPUT, {
    base: '/',
    loadStylesheet: async (id, base) => ({ path: id, base, content: TAILWIND }),
    loadModule: async (id, base) => ({ path: id, base, module: config }),
  });
  return compiler.build([...classes]);
}
const ALL = [...CLASSES, ...NAV_SAFELIST];
const oldConfig: Config = { theme: { extend: PINNED_THEME_EXTEND } };
const newConfig: Config = { presets: [preset] };

// The dark values: every --tpg-* declared on a rule that applies at :root with no data-theme
// attribute, from the committed tokens.css, with var() references followed.
const darkVars = (() => {
  const vars = new Map<string, string>();
  postcss.parse(readFileSync(new URL('../tokens.css', import.meta.url), 'utf8')).walkRules((rule) => {
    if (!rule.selectors.some((s) => s.trim() === ':where(:root)')) return;
    rule.walkDecls((d) => {
      vars.set(d.prop, d.value);
    });
  });
  return vars;
})();
const resolveVars = (value: string, depth = 0): string =>
  depth > 8
    ? value
    : value.replace(/var\((--tpg-[\w-]+)\)/g, (m, name: string) => {
        const v = darkVars.get(name);
        return v === undefined ? m : resolveVars(v, depth + 1);
      });

// '#3b82f6', 'rgb(59 130 246 / 1)' and 'rgba(59,130,246,1)' are the same colour.
const COLOR = /#[0-9a-fA-F]{6}\b|rgba?\(\s*[\d.]+[\s,]+[\d.]+[\s,]+[\d.]+\s*(?:[,/]\s*[\d.]+\s*)?\)/g;
function sameColor(c: string): string {
  if (c.startsWith('#')) {
    const n = (i: number) => Number.parseInt(c.slice(i, i + 2), 16);
    return `rgba(${n(1)},${n(3)},${n(5)},1)`;
  }
  const [r, g, b, a = '1'] = c
    .replace(/^rgba?\(|\)$/g, '')
    .split(/[\s,/]+/)
    .filter(Boolean);
  return `rgba(${+r},${+g},${+b},${+a})`;
}
const normalize = (decl: string) => decl.replace(COLOR, sameColor);

/** The preset with the dark theme's values written in wherever it names a token variable. */
function presetInDark(): Config {
  const hex = (channels: string) =>
    `#${channels
      .trim()
      .split(/\s+/)
      .map((n) => Number(n).toString(16).padStart(2, '0'))
      .join('')}`;
  const text = JSON.stringify(preset).replace(/rgb\(var\((--tpg-[\w-]+)\) \/ <alpha-value>\)/g, (_, name: string) => hex(resolveVars(`var(${name})`)));
  return { presets: [JSON.parse(resolveVars(text))] };
}

const escapeClass = (cls: string) => `.${cls.replace(/[/:.[\]]/g, '\\$&')}`;

describe('the Tailwind preset', () => {
  it("sets only theme: the sources, the nav's classes and plugins are the site's", () => {
    expect(Object.keys(preset)).toEqual(['theme']);
    expect(Object.keys(preset.theme)).toEqual(['extend']);
    expect(Object.keys(preset.theme.extend).sort()).toEqual(Object.keys(PINNED_THEME_EXTEND).sort());
  });

  it('maps every legacy colour key onto its token variable, in the channel form', () => {
    expect(Object.keys(preset.theme.extend.colors).sort()).toEqual(Object.keys(LEGACY_KEYS).sort());
    for (const [group, keys] of Object.entries(LEGACY_KEYS)) {
      const colors = preset.theme.extend.colors[group as keyof typeof LEGACY_KEYS] as Record<string, string>;
      expect(Object.keys(colors).sort(), group).toEqual(Object.keys(keys).sort());
      for (const [key, token] of Object.entries(keys)) {
        expect(colors[key], `${group}.${key}`).toBe(`rgb(var(${cssVar(token)}) / <alpha-value>)`);
        expect(darkVars.has(cssVar(token)), cssVar(token)).toBe(true);
      }
    }
    expect(COLOR_TOKENS.every((t) => darkVars.has(cssVar(t)))).toBe(true);
  });

  it('reads the fonts from their variables', () => {
    expect(preset.theme.extend.fontFamily).toEqual({ sans: 'var(--tpg-font-sans)', mono: 'var(--tpg-font-mono)' });
    expect(resolveVars('var(--tpg-font-sans)')).toBe(PINNED_THEME_EXTEND.fontFamily.sans.join(', '));
    expect(resolveVars('var(--tpg-font-mono)')).toBe(PINNED_THEME_EXTEND.fontFamily.mono.join(', '));
  });

  it('holds no colour literal: every colour is a token variable', () => {
    // what's left once the channel expressions, rgb(var(--tpg-…) / <alpha>), and the font
    // variables are taken out
    const rest = JSON.stringify(preset)
      .replace(/rgb\(var\(--tpg-[a-z-]+\) \/ (?:<alpha-value>|[\d.]+)\)/g, '')
      .replace(/var\(--tpg-font-[a-z]+\)/g, '');
    expect(rest).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\bhwb\(|\b(?:ok)?lab\(|\b(?:ok)?lch\(|\bcolor\(/);
    expect(rest).not.toMatch(/var\(/); // and no other variable
    for (const m of JSON.stringify(preset).matchAll(/var\((--[\w-]+)\)/g)) expect(darkVars.has(m[1]), m[1]).toBe(true);
  });

  it('draws the glow with accent purple', () => {
    expect(preset.theme.extend.keyframes.glowPulse).toEqual({
      '0%, 100%': { opacity: '0.6', boxShadow: '0 0 4px 1px rgb(var(--tpg-accent-purple) / 0.3)' },
      '50%': { opacity: '1', boxShadow: '0 0 10px 4px rgb(var(--tpg-accent-purple) / 0.5)' },
    });
  });

  it('keeps the reference animations and keyframes (the glow reads accent purple)', () => {
    expect(preset.theme.extend.animation).toEqual(PINNED_THEME_EXTEND.animation);
    const { glowPulse, ...rest } = preset.theme.extend.keyframes;
    const { glowPulse: oldGlow, ...oldRest } = PINNED_THEME_EXTEND.keyframes;
    expect(rest).toEqual(oldRest);
    const glow = JSON.parse(resolveVars(JSON.stringify(glowPulse)).replace(COLOR, sameColor));
    expect(glow).toEqual(JSON.parse(JSON.stringify(oldGlow).replace(COLOR, sameColor)));
  });

  it('compiles every class to the CSS the reference config gave it, in the dark theme', async () => {
    const [oldCss, darkCss, newCss] = await Promise.all([compile(oldConfig, ALL), compile(presetInDark(), ALL), compile(newConfig, ALL)]);
    // With the dark values written in, the preset is the reference config: Tailwind writes the same
    // stylesheet for both, but for how the glow's colour is spelled (rgb(r g b / a) for rgba(r,g,b,a)).
    expect(normalize(darkCss)).toBe(normalize(oldCss));
    expect((oldCss.match(/\{/g) ?? []).length).toBeGreaterThan(1000);
    // As it is, it gives every class its rule, on the token variables, and every variable is a token's.
    for (const cls of ALL) expect(newCss, cls).toContain(escapeClass(cls));
    const used = new Set([...newCss.matchAll(/var\((--tpg-[\w-]+)/g)].map((m) => m[1]));
    expect(used.size).toBeGreaterThan(10);
    for (const name of used) expect(darkVars.has(name), name).toBe(true);
  });

  it('compiles every class the nav builds (a site names them in its stylesheet)', async () => {
    const css = await compile(newConfig, NAV_SAFELIST);
    for (const cls of NAV_SAFELIST) expect(css, cls).toContain(escapeClass(cls));
    // An opacity is mixed into the colour where the browser can mix, and left off where it can't.
    expect(css).toContain('background-color: color-mix(in oklab, rgb(var(--tpg-accent-purple) / 1) 20%, transparent);');
  });

  it('keeps the channel form, though Tailwind 4 would take a whole colour too', async () => {
    // Tailwind 3 dropped an opacity modifier, silently, on a variable that held a whole colour, which
    // is why a token is three channels. Tailwind 4 mixes the opacity in either way. The channels stay:
    // tokens.css holds them, and the components' own CSS writes rgb(var(--tpg-…) / a) with them.
    const whole: Config = { theme: { extend: { colors: { accent: { blue: 'var(--tpg-accent-blue)' } } } } };
    const css = await compile(whole, ['bg-accent-blue', 'bg-accent-blue/20']);
    expect(css).toContain('background-color: var(--tpg-accent-blue);');
    expect(css).toContain('background-color: color-mix(in oklab, var(--tpg-accent-blue) 20%, transparent);');
  });
});
