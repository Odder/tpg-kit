// map.css against the recorded overrides, __fixtures__/maplibre-overrides.css (its digest is
// pinned below). Both are parsed with postcss
// and walked in order; map.css's `var(--tpg-…)` resolve to the dark theme's channels (@tpg-kit/tokens),
// and every colour is folded to one spelling. They must give the same rules, at-rules and
// declarations (property, value, !important), in the same order, and the same comments but map.css's
// header. So the seven D38 replacements keep their values, and nothing else changed.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import postcss, { type ChildNode } from 'postcss';
import { describe, expect, it } from 'vitest';

const SRC = dirname(fileURLToPath(import.meta.url));
const OLD = readFileSync(join(SRC, '__fixtures__/maplibre-overrides.css'), 'utf8');
const NEW = readFileSync(join(SRC, 'map.css'), 'utf8');

const toLetters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
const CHANNELS: Record<string, string> = Object.fromEntries(COLOR_TOKENS.map((t) => [t, channels(THEMES[DEFAULT_THEME][t])]));

/** One spelling per colour: hex, rgb()/rgba() and rgb(var(--tpg-…)) all become `rgb(r g b[ / a])`. */
function fold(value: string): string {
  return value
    .replace(/var\(--tpg-([a-z-]+)\)/g, (m, t: string) => CHANNELS[t] ?? m)
    .replace(/#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})\b/gi, (_, r, g, b) => `rgb(${parseInt(r, 16)} ${parseInt(g, 16)} ${parseInt(b, 16)})`)
    .replace(
      /rgba?\(\s*(\d+)\s*,?\s*(\d+)\s*,?\s*(\d+)\s*(?:[,/]\s*([\d.]+)\s*)?\)/g,
      (_, r, g, b, a) => `rgb(${r} ${g} ${b}${a === undefined ? '' : ` / ${a}`})`,
    )
    .replace(/rgb\((\d+ \d+ \d+) \/ 1\)/g, 'rgb($1)');
}

/** Every node, depth first, as text: comments, rules (by selector), at-rules (by name and params), declarations. */
function walk(css: string, resolve: boolean): string[] {
  const out: string[] = [];
  const visit = (node: ChildNode, depth: number) => {
    const pad = '  '.repeat(depth);
    if (node.type === 'comment') out.push(`${pad}/* ${node.text} */`);
    else if (node.type === 'decl') out.push(`${pad}${node.prop}: ${resolve ? fold(node.value) : node.value}${node.important ? ' !important' : ''}`);
    else if (node.type === 'rule') {
      out.push(`${pad}${node.selector} {`);
      node.each((c) => visit(c, depth + 1));
    } else if (node.type === 'atrule') {
      out.push(`${pad}@${node.name} ${node.params} {`);
      node.each((c) => visit(c, depth + 1));
    }
  };
  postcss.parse(css).each((n) => visit(n, 0));
  return out;
}

describe('map.css', () => {
  it('compares with the recorded overrides, digest pinned', () => {
    expect(toLetters(createHash('sha256').update(OLD).digest('hex'))).toBe('bcgggnfpdpcjnpdfkidoblabggopfmpmafdefhpfmbdbanehkjpigfliokfocbbd');
    expect(OLD.split('\n')[0]).toBe('/* MapLibre overrides - attribution control */');
  });

  it('gives the recorded rules and declarations, in order, once its variables are resolved', () => {
    const old = walk(OLD, true);
    const now = walk(NEW, true);
    expect(now[0]).toMatch(/^\/\* [*\s]*@tpg-kit\/map\/map\.css: /); // the header, the one addition
    expect(now.slice(1)).toEqual(old);
    expect(old.length).toBe(47); // 6 comments, 11 rules, 1 at-rule (the phone width), 29 declarations
  });

  it('reads the tokens where the recorded file has a theme colour, and only there', () => {
    const changed = walk(NEW, false)
      .slice(1)
      .map((line, i) => [line, walk(OLD, false)[i]])
      .filter(([a, b]) => a !== b);
    expect(changed.map(([a]) => a.trim())).toEqual([
      'background-color: rgb(var(--tpg-surface-panel) / 0.95) !important',
      'color: rgb(var(--tpg-text-secondary)) !important',
      'color: rgb(var(--tpg-text-primary)) !important',
      'background-color: rgb(var(--tpg-surface-panel) / 0.95) !important',
      'color: rgb(var(--tpg-text-secondary)) !important',
      'background-color: rgb(var(--tpg-surface-panel) / 0.95) !important',
      'background-color: rgb(var(--tpg-accent-blue) / 0.2) !important',
    ]);
  });

  it('holds no literal that equals a theme value', () => {
    const themeRgb = new Set(Object.values(CHANNELS));
    const literals = [...NEW.matchAll(/#[0-9a-f]{6}\b|rgba?\([^)]*\)/gi)].map((m) => m[0]).filter((l) => !l.includes('var('));
    const theme = literals.filter((l) => themeRgb.has(fold(l).replace(/^rgb\((\d+ \d+ \d+).*$/, '$1')));
    expect(literals.length).toBe(3); // the two white borders and the white hover
    expect(theme).toEqual([]);
  });

  it('only names tokens that tokens.css sets', () => {
    for (const m of NEW.matchAll(/var\(--tpg-([a-z-]+)\)/g)) expect(COLOR_TOKENS as readonly string[]).toContain(m[1]);
  });
});
