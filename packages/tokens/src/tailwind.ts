// The Tailwind preset. A site's tailwind.config lists it in `presets`, and the site's stylesheet
// loads that config (`@config`, Tailwind 4) and names the files Tailwind reads and any class built
// at run time (`@source`): the preset sets only the theme.
//
// It imports nothing but this package (not even Tailwind's types), so `tokens` stays a layer
// that imports nothing. The test program checks it against Tailwind's Config type.
//
// The keys, animations and keyframes go in theme.extend, with every colour a variable from
// tokens.css. The values live in themes.ts.
import { type ColorToken, cssVar, type FontToken, LEGACY_KEYS } from './themes.ts';

/**
 * A colour Tailwind can put an opacity on: `bg-accent-blue/20` becomes
 * `rgb(var(--tpg-accent-blue) / 0.2)`. A variable that held a whole colour (a hex) would make
 * Tailwind drop every class with an opacity modifier, silently.
 */
const color = (token: ColorToken) => `rgb(var(${cssVar(token)}) / <alpha-value>)`;
const colors = <K extends string>(keys: Record<K, ColorToken>) =>
  Object.fromEntries(Object.entries<ColorToken>(keys).map(([key, token]) => [key, color(token)])) as Record<K, string>;
const font = (token: FontToken) => `var(${cssVar(token)})`;

const preset = {
  theme: {
    extend: {
      colors: {
        bg: colors(LEGACY_KEYS.bg),
        accent: colors(LEGACY_KEYS.accent),
        text: colors(LEGACY_KEYS.text),
      },
      fontFamily: {
        sans: font('font-sans'),
        mono: font('font-mono'),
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
        // The glow is accent purple (rgb 168 85 247) at 30% and 50%.
        glowPulse: {
          '0%, 100%': { opacity: '0.6', boxShadow: `0 0 4px 1px rgb(var(${cssVar('accent-purple')}) / 0.3)` },
          '50%': { opacity: '1', boxShadow: `0 0 10px 4px rgb(var(${cssVar('accent-purple')}) / 0.5)` },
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
    },
  },
};

export default preset;
