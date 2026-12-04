import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import tailwindcss, { type Config } from 'tailwindcss';
import { describe, expect, it } from 'vitest';
import preset from './tailwind.ts';
import { COLOR_TOKENS, cssVar, LEGACY_KEYS } from './themes.ts';

// The preset under the real Tailwind (3.4.19, the catalog's), compared with the Tailwind config it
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
const INPUT = '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n';

async function compile(config: Config): Promise<string> {
  const out = await postcss([tailwindcss(config)]).process(INPUT, { from: undefined });
  return out.css;
}
const content = [{ raw: CLASSES.join(' '), extension: 'html' }];
const oldConfig: Config = { content, safelist: NAV_SAFELIST, theme: { extend: PINNED_THEME_EXTEND } };
const newConfig: Config = { content, safelist: NAV_SAFELIST, presets: [preset] };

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

/** Rules in order, keyed by their at-rule context, selector, and occurrence. */
function rules(css: string, resolve: boolean) {
  const out: { key: string; decls: string[] }[] = [];
  const seen = new Map<string, number>();
  postcss.parse(css).walkRules((rule) => {
    const context: string[] = [];
    for (let p = rule.parent; p && p.type === 'atrule'; p = p.parent) {
      const at = p as unknown as { name: string; params: string };
      context.unshift(`@${at.name} ${at.params}`);
    }
    const base = [...context, rule.selector].join(' ');
    const nth = (seen.get(base) ?? 0) + 1;
    seen.set(base, nth);
    const decls: string[] = [];
    rule.each((node) => {
      if (node.type === 'decl') decls.push(`${node.prop}: ${resolve ? resolveVars(node.value) : node.value}${node.important ? ' !important' : ''}`);
    });
    out.push({ key: `${base} #${nth}`, decls });
  });
  return out;
}

// The properties whose colour Tailwind writes through toColorValue (no opacity variable), plus the
// glow's box-shadow. Their values are the same colours, spelled differently.
const RESPELLED = [
  '--tw-gradient-from',
  '--tw-gradient-stops',
  '--tw-gradient-to',
  '--tw-ring-offset-color',
  '--tw-shadow-color',
  'accent-color',
  'box-shadow',
  'caret-color',
  'fill',
  'outline-color',
  'stroke',
  'text-decoration-color',
];

const escapeClass = (cls: string) => `.${cls.replace(/[/:.[\]]/g, '\\$&')}`;

describe('the Tailwind preset', () => {
  it("sets only theme: content, safelist and plugins are the site config's", () => {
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

  it('compiles every class to the value the reference config gave it, in the dark theme', async () => {
    const [oldCss, newCss] = await Promise.all([compile(oldConfig), compile(newConfig)]);
    const a = rules(oldCss, false);
    const b = rules(newCss, true);
    expect(b.map((r) => r.key)).toEqual(a.map((r) => r.key)); // the same rules, in the same order
    // Where the bytes differ, only the colour's spelling does: Tailwind writes a colour with no
    // opacity variable as rgb(r g b / 1) where the reference config gave the hex, and the glow is
    // rgb(r g b / a) for rgba(r,g,b,a).
    const respelled = new Set<string>();
    for (let i = 0; i < a.length; i++) {
      expect(b[i].decls.map(normalize), a[i].key).toEqual(a[i].decls.map(normalize));
      a[i].decls.forEach((d, j) => {
        if (d !== b[i].decls[j]) respelled.add(d.slice(0, d.indexOf(':')));
      });
    }
    expect([...respelled].sort()).toEqual(RESPELLED);
    expect(newCss).toMatch(/var\(--tpg-/);
    expect(resolveVars(newCss)).not.toMatch(/var\(--tpg-/); // every variable resolves
    expect(a.length).toBeGreaterThan(1000);
  });

  it('generates every class of the Nav safelist from the preset', async () => {
    const css = await compile({ content: [{ raw: '', extension: 'html' }], safelist: NAV_SAFELIST, presets: [preset] });
    const selectors = new Set(rules(css, false).map((r) => r.key.replace(/ #\d+$/, '')));
    for (const cls of NAV_SAFELIST) expect(selectors.has(escapeClass(cls)), cls).toBe(true);
    const rule = rules(css, false).find((r) => r.key === `${escapeClass('bg-accent-purple/20')} #1`);
    expect(rule?.decls).toEqual(['background-color: rgb(var(--tpg-accent-purple) / 0.2)']);
  });

  it('drops opacity modifiers when a variable holds a whole colour (why the channel form)', async () => {
    const plain: Config = {
      content: [{ raw: 'bg-accent-blue bg-accent-blue/20', extension: 'html' }],
      theme: { extend: { colors: { accent: { blue: 'var(--tpg-accent-blue)' } } } },
    };
    const css = await compile(plain);
    expect(css).toContain('.bg-accent-blue {');
    expect(css).not.toContain('bg-accent-blue\\/20');
  });
});
