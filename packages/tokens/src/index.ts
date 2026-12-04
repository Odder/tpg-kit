// @tpg-kit/tokens: the design tokens as TS constants. The CSS variables are in tokens.css
// (`@tpg-kit/tokens/tokens.css`) and the Tailwind preset is `@tpg-kit/tokens/tailwind`.
export { REGENERATE, renderTokensCss, themeSelector } from './render-css.ts';
export {
  COLOR_TOKENS,
  type ColorToken,
  channels,
  cssVar,
  DEFAULT_THEME,
  FONTS,
  type FontToken,
  LEGACY_KEYS,
  ROLES,
  type Role,
  THEMES,
  type ThemeName,
} from './themes.ts';
