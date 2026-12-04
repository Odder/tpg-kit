// The design tokens: every value, per theme. This file is the one source of truth.
// - tokens.css is rendered from it (render-css.ts), and a test keeps the committed file equal;
// - the Tailwind preset (tailwind.ts) reads its variable names from it;
// - the TS constants are this file, for places that can't read a CSS variable cheaply
//   (MapLibre paint, canvas, SVG built in code).
//
// The values are the site's Tailwind theme: the colours and fonts of its theme.extend, and the
// roles of its colour scheme. The site is dark-only, so
// there is one theme (D38). A second one is a new entry in THEMES: `satisfies` below makes it
// set every token, and tokens.css gets its own [data-theme="<name>"] block.

/** The colour tokens every theme sets, in the order tokens.css lists them. */
export const COLOR_TOKENS = [
  'surface-page', // the page behind everything (legacy key bg.primary)
  'surface-panel', // cards, sidebars, glass (bg.secondary)
  'surface-raised', // inputs, hover states, the scrollbar thumb (bg.tertiary)
  'text-primary', // text.primary
  'text-secondary', // text.secondary
  'text-muted', // text.muted
  'accent-blue', // accent.blue
  'accent-green', // accent.green
  'accent-red', // accent.red
  'accent-orange', // accent.orange
  'accent-purple', // accent.purple
  'accent-yellow', // accent.yellow
  'accent-cyan', // accent.cyan
] as const;
export type ColorToken = (typeof COLOR_TOKENS)[number];

/** The theme names. The first theme in THEMES is the default. */
export type ThemeName = 'dark';

/**
 * Every theme, as `#rrggbb`. Each one sets every colour token (`satisfies`), and nothing else.
 * The default theme applies with no data-theme attribute at all.
 */
export const THEMES = {
  dark: {
    'surface-page': '#0f0f1a',
    'surface-panel': '#1a1a2e',
    'surface-raised': '#252545',
    'text-primary': '#f1f5f9',
    'text-secondary': '#94a3b8',
    'text-muted': '#64748b',
    'accent-blue': '#3b82f6',
    'accent-green': '#22c55e',
    'accent-red': '#ef4444',
    'accent-orange': '#f97316',
    'accent-purple': '#a855f7',
    'accent-yellow': '#eab308',
    'accent-cyan': '#06b6d4',
  },
} as const satisfies Record<ThemeName, Record<ColorToken, string>>;

/** The theme that applies when no data-theme attribute says otherwise. */
export const DEFAULT_THEME = 'dark' satisfies ThemeName;

/**
 * Roles: what a colour means on a TPG site (its colour scheme). Each one names an
 * accent, so a role follows its accent in every theme; there are no role values of their own.
 */
export const ROLES = {
  'list-a': 'accent-blue',
  'list-b': 'accent-purple',
  target: 'accent-red',
  success: 'accent-green',
  warning: 'accent-orange',
} as const satisfies Record<string, ColorToken>;
export type Role = keyof typeof ROLES;

/** The font stacks, the same in every theme. The site loads the fonts (see the README). */
export const FONTS = {
  sans: ['Inter', 'system-ui', 'sans-serif'],
  mono: ['JetBrains Mono', 'Consolas', 'monospace'],
} as const;
export type FontToken = `font-${keyof typeof FONTS}`;

/**
 * The legacy Tailwind colour keys and the token each one reads. Components keep these keys in
 * their class names (`bg-bg-primary`, `text-accent-blue/20`, `border-text-muted`), and the preset maps
 * these keys onto the variables.
 */
export const LEGACY_KEYS = {
  bg: { primary: 'surface-page', secondary: 'surface-panel', tertiary: 'surface-raised' },
  accent: {
    blue: 'accent-blue',
    green: 'accent-green',
    red: 'accent-red',
    orange: 'accent-orange',
    purple: 'accent-purple',
    yellow: 'accent-yellow',
    cyan: 'accent-cyan',
  },
  text: { primary: 'text-primary', secondary: 'text-secondary', muted: 'text-muted' },
} as const satisfies Record<string, Record<string, ColorToken>>;

/** A token's CSS variable: `cssVar('accent-blue')` is `'--tpg-accent-blue'`. */
export function cssVar(token: ColorToken | Role | FontToken): string {
  return `--tpg-${token}`;
}

/**
 * `'#3b82f6'` → `'59 130 246'`: the channel form the colour variables hold, so that
 * `rgb(var(--tpg-accent-blue) / 0.2)` works (Tailwind's opacity modifiers need it).
 */
export function channels(hex: string): string {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) throw new Error(`channels: expected #rrggbb, got ${JSON.stringify(hex)}`);
  return [0, 2, 4].map((i) => Number.parseInt(m[1].slice(i, i + 2), 16)).join(' ');
}
