// tokens.css, rendered from themes.ts. Pure (no Node, no DOM): the test that keeps the committed
// tokens.css up to date calls it, and so can anything that wants the CSS as a string.
import { COLOR_TOKENS, channels, cssVar, DEFAULT_THEME, FONTS, type FontToken, ROLES, THEMES, type ThemeName } from './themes.ts';

/** The command that rewrites tokens.css after themes.ts changes. Never run in CI. */
export const REGENERATE = 'pnpm --filter @tpg-kit/tokens exec vitest run -u src/tokens-css.test.ts';

/**
 * The selector a theme's variables are set on. The default theme sits on `:where(:root)`, which
 * has no specificity, so any `[data-theme="…"]` block wins over it whatever the order. It is also
 * on `[data-theme="dark"]`, so a subtree can ask for it by name.
 */
export function themeSelector(name: ThemeName): string {
  return name === DEFAULT_THEME ? `:where(:root),\n[data-theme="${name}"]` : `[data-theme="${name}"]`;
}

/** tokens.css, exactly as committed. */
export function renderTokensCss(): string {
  const out: string[] = [
    `/* @tpg-kit/tokens: generated from src/themes.ts. Don't edit it; run \`${REGENERATE}\`. */`,
    '',
    '/* Fonts: the same in every theme. */',
    ':where(:root) {',
  ];
  for (const [key, stack] of Object.entries(FONTS)) {
    out.push(`  ${cssVar(`font-${key}` as FontToken)}: ${stack.join(', ')};`);
  }
  out.push('}');
  for (const name of Object.keys(THEMES) as ThemeName[]) {
    const label = name === DEFAULT_THEME ? `${name}, the default` : name;
    out.push('', `/* Theme: ${label}. A colour is its r g b channels: use it as rgb(var(--tpg-…) / <alpha>). */`);
    out.push(`${themeSelector(name)} {`);
    for (const token of COLOR_TOKENS) out.push(`  ${cssVar(token)}: ${channels(THEMES[name][token])};`);
    out.push('}');
  }
  out.push('', '/* Roles name an accent. They are set on every theme root, so a themed subtree resolves them again. */', ':where(:root),\n[data-theme] {');
  for (const [role, token] of Object.entries(ROLES)) {
    out.push(`  ${cssVar(role as keyof typeof ROLES)}: var(${cssVar(token)});`);
  }
  out.push('}', '');
  return out.join('\n');
}
