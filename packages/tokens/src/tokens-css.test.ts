import { readFileSync } from 'node:fs';
import postcss, { type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';
import { REGENERATE, renderTokensCss, themeSelector } from './render-css.ts';
import { COLOR_TOKENS, channels, cssVar, DEFAULT_THEME, FONTS, ROLES, THEMES, type ThemeName } from './themes.ts';

// tokens.css is committed: anything that isn't JavaScript (a plain stylesheet, a React fork, the
// gallery) reads it as a file. It is rendered from themes.ts and must stay equal to it.
//
// After changing themes.ts, rewrite it with the command in REGENERATE (vitest -u on this file).
// CI never runs with -u, so a stale tokens.css fails here. The file is read when a test needs
// it, so that -u can still write a missing one.
const committed = () => readFileSync(new URL('../tokens.css', import.meta.url), 'utf8');

/** The rules of the committed tokens.css: selectors and their declarations, in order. */
const rules = () => {
  const out: { selectors: string[]; decls: [string, string][] }[] = [];
  postcss.parse(committed()).walkRules((rule: Rule) => {
    const decls: [string, string][] = [];
    rule.walkDecls((d) => {
      decls.push([d.prop, d.value]);
    });
    out.push({ selectors: rule.selectors.map((s) => s.trim()), decls });
  });
  return out;
};
const ruleFor = (selectors: string[]) => {
  const found = rules().filter((r) => r.selectors.join(' | ') === selectors.join(' | '));
  expect(found.length, selectors.join(', ')).toBe(1);
  return found[0];
};

describe('tokens.css', () => {
  it('is what themes.ts renders', async () => {
    await expect(renderTokensCss()).toMatchFileSnapshot('../tokens.css');
  });

  it('says how to regenerate it, with a command that updates this file only', () => {
    expect(committed().split('\n')[0]).toContain(REGENERATE);
    expect(REGENERATE).toMatch(/vitest run -u src\/tokens-css\.test\.ts$/);
  });

  it('sets every token of every theme to its channels, on the theme selector', () => {
    for (const name of Object.keys(THEMES) as ThemeName[]) {
      const rule = ruleFor(
        themeSelector(name)
          .split(',')
          .map((s) => s.trim()),
      );
      expect(rule.decls, name).toEqual(COLOR_TOKENS.map((t) => [cssVar(t), channels(THEMES[name][t])]));
    }
  });

  it('puts the default theme on :where(:root) and [data-theme="dark"]', () => {
    expect(DEFAULT_THEME).toBe('dark');
    expect(themeSelector(DEFAULT_THEME)).toBe(':where(:root),\n[data-theme="dark"]');
    ruleFor([':where(:root)', '[data-theme="dark"]']);
  });

  it('sets the fonts once, on :where(:root)', () => {
    expect(ruleFor([':where(:root)']).decls).toEqual(Object.entries(FONTS).map(([k, stack]) => [`--tpg-font-${k}`, stack.join(', ')]));
  });

  it('sets every role on every theme root, as a reference to its accent', () => {
    expect(ruleFor([':where(:root)', '[data-theme]']).decls).toEqual(Object.entries(ROLES).map(([role, token]) => [`--tpg-${role}`, `var(${cssVar(token)})`]));
  });

  it('has only those rules, every variable it uses is declared, and no colour is written any other way', () => {
    // no at-rule at all (an @import, an @media, a @layer …), at the top or inside a rule, and a
    // rule holds declarations only
    const root = postcss.parse(committed());
    let atRules = 0;
    root.walkAtRules(() => {
      atRules++;
    });
    expect(atRules).toBe(0);
    expect(root.nodes.map((n) => n.type).filter((t) => t !== 'rule' && t !== 'comment')).toEqual([]);
    root.walkRules((rule) => {
      expect(
        rule.nodes.map((n) => n.type).filter((t) => t !== 'decl'),
        rule.selector,
      ).toEqual([]);
    });
    const all = rules();
    expect(all.length).toBe(Object.keys(THEMES).length + 2);
    const declared = new Set(all.flatMap((r) => r.decls.map(([p]) => p)));
    for (const r of all) {
      for (const [prop, value] of r.decls) {
        expect(prop).toMatch(/^--tpg-[a-z-]+$/);
        for (const m of value.matchAll(/var\((--[\w-]+)\)/g)) expect(declared.has(m[1]), m[1]).toBe(true);
        expect(value, prop).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
      }
    }
  });
});
