import { describe, expect, it } from 'vitest';
import { COLOR_TOKENS, channels, cssVar, DEFAULT_THEME, FONTS, LEGACY_KEYS, ROLES, THEMES } from './themes.ts';

// The reference values, copied as written: a tailwind.config.ts (theme.extend.colors and
// fontFamily) and a "Color Scheme" table. themes.ts must keep these values.
const PINNED_COLORS = {
  bg: { primary: '#0f0f1a', secondary: '#1a1a2e', tertiary: '#252545' },
  accent: {
    blue: '#3b82f6',
    green: '#22c55e',
    red: '#ef4444',
    orange: '#f97316',
    purple: '#a855f7',
    yellow: '#eab308',
    cyan: '#06b6d4',
  },
  text: { primary: '#f1f5f9', secondary: '#94a3b8', muted: '#64748b' },
};
const PINNED_FONTS = {
  sans: ['Inter', 'system-ui', 'sans-serif'],
  mono: ['JetBrains Mono', 'Consolas', 'monospace'],
};
const PINNED_COLOR_SCHEME = {
  'list-a': '#3b82f6', // List A / Blue accent
  'list-b': '#a855f7', // List B / Purple accent
  target: '#ef4444', // Target / Red
  success: '#22c55e', // Success / Green
  warning: '#f97316', // Warning / Orange
};

describe('themes', () => {
  it('every theme defines every colour token, and nothing else, as #rrggbb', () => {
    expect(Object.keys(THEMES).length).toBeGreaterThan(0);
    for (const [name, theme] of Object.entries(THEMES)) {
      expect(Object.keys(theme).sort(), name).toEqual([...COLOR_TOKENS].sort());
      for (const [token, value] of Object.entries(theme)) expect(value, `${name}.${token}`).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('lists each colour token once', () => {
    expect(new Set(COLOR_TOKENS).size).toBe(COLOR_TOKENS.length);
  });

  it('has the default theme', () => {
    expect(Object.keys(THEMES)).toContain(DEFAULT_THEME);
    expect(Object.keys(THEMES)[0]).toBe(DEFAULT_THEME);
  });

  it('the dark theme is the reference Tailwind theme, key for key', () => {
    const seen = new Set<string>();
    for (const [group, keys] of Object.entries(PINNED_COLORS)) {
      const legacy = LEGACY_KEYS[group as keyof typeof LEGACY_KEYS];
      expect(Object.keys(legacy).sort(), group).toEqual(Object.keys(keys).sort());
      for (const [key, hex] of Object.entries(keys)) {
        const token = legacy[key as keyof typeof legacy];
        expect(THEMES.dark[token], `${group}.${key}`).toBe(hex);
        seen.add(token);
      }
    }
    expect(Object.keys(LEGACY_KEYS).sort()).toEqual(Object.keys(PINNED_COLORS).sort());
    // every token is some legacy key: there are no colours of its own (D38)
    expect([...seen].sort()).toEqual([...COLOR_TOKENS].sort());
  });

  it('the roles are the reference colour scheme, each one an accent', () => {
    expect(Object.keys(ROLES).sort()).toEqual(Object.keys(PINNED_COLOR_SCHEME).sort());
    for (const [role, token] of Object.entries(ROLES)) {
      expect(token, role).toMatch(/^accent-/);
      expect(THEMES.dark[token], role).toBe(PINNED_COLOR_SCHEME[role as keyof typeof PINNED_COLOR_SCHEME]);
    }
  });

  it('the fonts are the reference stacks', () => {
    expect(FONTS).toEqual(PINNED_FONTS);
  });
});

describe('cssVar', () => {
  it('prefixes the token', () => {
    expect(cssVar('accent-blue')).toBe('--tpg-accent-blue');
    expect(cssVar('target')).toBe('--tpg-target');
    expect(cssVar('font-mono')).toBe('--tpg-font-mono');
  });
});

describe('channels', () => {
  it('turns #rrggbb into r g b', () => {
    expect(channels('#3b82f6')).toBe('59 130 246');
    expect(channels('#000000')).toBe('0 0 0');
    expect(channels('#FFFFFF')).toBe('255 255 255');
    expect(channels('#06b6d4')).toBe('6 182 212');
  });

  it('refuses anything else', () => {
    for (const bad of ['#fff', '3b82f6', '#3b82f6ff', 'rgb(1 2 3)', '', '#3b82fg']) {
      expect(() => channels(bad), bad).toThrow(/expected #rrggbb/);
    }
  });
});
