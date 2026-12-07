// The built file, as a site builds it (vite.config.ts with the site's Worker and output folder over
// it, as Cellery's vite/offline-verifier.ts passes them): one self-contained verify.html. Nothing
// in it reaches outside the file when it opens: no script, stylesheet, font or image to load, every
// byte of the code and the CSS inlined; its two placeholders are verify.html's, byte for byte, each
// once, after the root, so every verify page's download fills them; and the site's addresses are in
// it (the Worker for `?c=`), and the dataset's URL is relative, whatever base a config gives. What
// the code fetches when it runs (drand,
// the dataset when the file lacks it, the Worker) is the equivalence cases' and the browser check's.
// The build runs for production, as a site's does (build.test-utils.ts).
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COUNTRIES_VERSION } from '@tpg-kit/targets';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildVerifier } from './build.test-utils';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
/** A base a config might give: the single-file plugin sets './' over it. */
const ORIGIN = 'https://site.test/';
const WORKER = 'https://worker.site.test';

let out: string;
let html: string;
beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'verify-build-'));
  await buildVerifier({
    base: ORIGIN,
    define: { __VERIFY_WORKER__: JSON.stringify(WORKER) },
    build: { outDir: out, emptyOutDir: false },
  });
  html = readFileSync(join(out, 'verify.html'), 'utf8');
}, 120_000);
afterAll(() => {
  if (out) rmSync(out, { recursive: true, force: true });
});

/** The file without its inlined module script and stylesheet: the markup around them. */
const markup = () => html.replace(/<script type="module" crossorigin>[\s\S]*?<\/script>/, '<script/>').replace(/<style[^>]*>[\s\S]*?<\/style>/, '<style/>');

describe('the built verify.html', () => {
  it('is the only file the build writes', () => {
    expect(readdirSync(out)).toEqual(['verify.html']);
  });

  it('bundles the OpenStreetMap stub, not the map loaders', () => {
    expect(html).toContain('OpenStreetMap sampling is not part of the offline verifier.');
  });

  it('inlines its code and its CSS: one module script and one stylesheet, nothing to load', () => {
    expect(html.match(/<script\b[^>]*>/g)).toEqual([
      '<script type="module" crossorigin>',
      '<script id="fairdraw-contract" type="application/json">',
      '<script id="fairdraw-dataset" type="application/json">',
    ]);
    expect(html.match(/<style\b[^>]*>/g)).toHaveLength(1);
    expect(markup()).not.toMatch(/<link\b|\bsrc=|\bhref=|<img\b|<iframe\b|<object\b|<embed\b/);
    const css = html.match(/<style[^>]*>([\s\S]*?)<\/style>/)![1];
    expect(css).not.toMatch(/@import|url\(|@font-face/);
  });

  it("holds one copy of Solid, its production build: the runtime's one halt message once, and none of the development build's checks", () => {
    // "[REACTIVITY_HALTED]" is a constant of Solid's reactive runtime (@solidjs/signals), in both of its builds.
    expect(html.split('[REACTIVITY_HALTED]')).toHaveLength(2);
    for (const dev of ['STRICT_READ_UNTRACKED', 'REACTIVE_WRITE_IN_OWNED_SCOPE', 'solid.dev', 'web.dev', 'docs.solidjs.com'])
      expect(html, dev).not.toContain(dev);
  });

  it("keeps verify.html's two placeholders, byte for byte, each once, after the root", () => {
    const template = readFileSync(join(APP, 'src/verify.html'), 'utf8');
    for (const id of ['fairdraw-contract', 'fairdraw-dataset']) {
      const placeholder = `<script id="${id}" type="application/json">null</script>`;
      expect(template).toContain(placeholder);
      expect(html.split(placeholder)).toHaveLength(2);
      expect(html.indexOf(placeholder)).toBeGreaterThan(html.indexOf('<div id="root"></div>'));
    }
  });

  it("keeps the template's page around them: the title, the description, the root and the note", () => {
    const template = readFileSync(join(APP, 'src/verify.html'), 'utf8');
    const without = (s: string) => s.replace(/\s*<script type="module"[^>]*>[\s\S]*?<\/script>/, '').replace(/\s*<style[^>]*>[\s\S]*?<\/style>/, '');
    // the template's entry script is what the build inlines in <head>
    expect(without(html).replace(/\s+/g, ' ')).toBe(template.replace(/\s*<script type="module" src="\.\/main\.tsx"><\/script>/, '').replace(/\s+/g, ' '));
  });

  it("names the dataset relative to the page (./data/…), the site's Worker, and no other address but drand's and the map links'", () => {
    // One string: Vite 8's minifier folds the version into the address.
    expect(html).toContain(`./data/countries-10m.geojson?v=${COUNTRIES_VERSION}`);
    expect(html).not.toContain(ORIGIN);
    expect(html).toContain(WORKER);
    const hosts = new Set([...html.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]));
    // tailwindcss.com is in the licence line Tailwind 4 puts at the top of its stylesheet: a comment, nothing loads it.
    expect([...hosts].sort()).toEqual(
      ['api.drand.sh', 'api2.drand.sh', 'api3.drand.sh', 'drand.cloudflare.com', 'tailwindcss.com', 'worker.site.test', 'www.google.com'].sort(),
    );
    expect(html).toContain('/*! tailwindcss v');
  });
});
