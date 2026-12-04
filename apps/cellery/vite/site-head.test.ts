// The site's head (vite/site-head.ts and index.html's static parts) against the recorded head
// (__fixtures__/index-head.html): the same tags, up to their order, but the MapLibre stylesheet
// from a CDN (4.7.1), which the package's own CSS replaced (D46). And a site with another name and
// origin gets its own.
import { readFileSync } from 'node:fs';
import type { HtmlTagDescriptor } from 'vite';
import { describe, expect, it } from 'vitest';
import { SITE_META } from '../src/site.meta';
import { headTags } from './site-head';

const here = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

/** Each tag of an HTML head, as `<name a="1" b="2">` with its attributes sorted (and a title's or script's text). */
function tagsOf(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<(meta|link)\b([^>]*?)\/?>|<(title|script)\b([^>]*)>([\s\S]*?)<\/\3>/g)) {
    const name = m[1] ?? m[3];
    const attrs = [...(m[2] ?? m[4] ?? '').matchAll(/([a-z:-]+)(?:="([^"]*)")?/gi)].map(([, k, v]) => `${k}="${v ?? ''}"`).sort();
    const text = m[5] === undefined ? '' : m[5].trim();
    out.push(`<${name} ${attrs.join(' ')}>${text}`);
  }
  return out.sort();
}

/** The hook's tags, written out as Vite writes them. */
const written = (tags: HtmlTagDescriptor[]) =>
  tags
    .map((t) => {
      const attrs = Object.entries(t.attrs ?? {})
        .map(([k, v]) => `${k}="${v}"`)
        .join(' ');
      return t.children === undefined ? `<${t.tag} ${attrs} />` : `<${t.tag}${attrs ? ` ${attrs}` : ''}>${t.children}</${t.tag}>`;
    })
    .join('\n');

describe("the site's head", () => {
  it('is the recorded head, up to the order of its tags, but the CDN copy of MapLibre’s CSS (D46)', () => {
    const old = tagsOf(here('./__fixtures__/index-head.html'));
    const now = tagsOf(`${here('../index.html')}\n${written(headTags())}`);
    const cdn = old.filter((t) => t.includes('unpkg.com/maplibre-gl'));
    expect(cdn).toEqual(['<link href="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css" rel="stylesheet">']);
    // index.html's module script is the app's entry.
    const entry = (t: string) => t.startsWith('<script src="/src/');
    expect(now.filter((t) => !entry(t))).toEqual(old.filter((t) => !cdn.includes(t)));
  });

  it("writes another site's name, words and origin where Cellery's are", () => {
    const tags = written(
      headTags({
        ...SITE_META,
        name: 'Site A',
        shortName: 'A',
        description: 'Tools for A',
        origin: 'https://a.example.invalid',
        summary: 'About A.',
        shareSummary: 'Share A.',
      }),
    );
    expect(tags).toContain('<title>Site A — Tools for A</title>');
    expect(tags).toContain('<link rel="canonical" href="https://a.example.invalid/" />');
    expect(tags).toContain('<meta property="og:image" content="https://a.example.invalid/icons/icon-512.png" />');
    expect(tags).toContain('<meta property="og:image:alt" content="Site A logo" />');
    expect(tags).toContain('<meta name="apple-mobile-web-app-title" content="A" />');
    expect(tags).toContain('<meta name="description" content="About A." />');
    expect(tags).toContain('<meta name="twitter:description" content="Share A." />');
    expect(tags).not.toContain('tpg.odder.dev');
    expect(tags).not.toContain('Cellery');
  });
});
