// Nothing in this package's runtime code hard-codes what belongs to the theme or the site:
// - no colour literal that equals a theme value (D38): a theme colour is a token (a preset class,
//   `rgb(var(--tpg-…))`, or the tokens' TS constants where a CSS variable can't go: MapLibre paint, a
//   value with an alpha appended). Other literals are exempt for now;
// - no URL (D44), except the public drand relays (@tpg-kit/fairdraw's DEFAULT_RELAYS), which are
//   protocol constants, not a site's: ManualBeacon links its round to the mirror. A site's URLs come
//   in through the services or props.
// The runtime files are what tsconfig.json compiles: src/ minus the tests, their helpers, the setup
// and the fixtures. The first test proves the scan sees exactly those (read from tsconfig.json
// itself), so every component is checked without this file listing them. The board's
// CSS (leaderboard.css) isn't scanned: it's the board's own look, exempt for now (D38).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_RELAYS } from '@tpg-kit/fairdraw';
import { THEMES } from '@tpg-kit/tokens';
import ts from 'typescript-api';
import { describe, expect, it } from 'vitest';

const src = dirname(fileURLToPath(import.meta.url));
const isTestCode = (f: string) => /\.test\.tsx?$/.test(f) || /\.test-utils\.tsx?$/.test(f) || /(^|\/)test-setup\.ts$/.test(f) || /(^|\/)__fixtures__\//.test(f);
const runtimeFiles = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .map((f) => f.split('\\').join('/'))
  .filter((f) => /\.tsx?$/.test(f) && !isTestCode(f))
  .sort();

/** Every colour literal in a text (hex, rgb()/rgba(), hsl()/hsla()), in text order, as `r g b` channels where it can be read. */
export function colourLiterals(text: string): { literal: string; rgb: string | null }[] {
  const out: { at: number; literal: string; rgb: string | null }[] = [];
  for (const m of text.matchAll(/#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g)) {
    let h = m[1];
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    out.push({ at: m.index, literal: m[0], rgb: [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16)).join(' ') });
  }
  for (const m of text.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)[^)]*\)/g)) out.push({ at: m.index, literal: m[0], rgb: `${m[1]} ${m[2]} ${m[3]}` });
  for (const m of text.matchAll(/hsla?\([^)]*\)/g)) out.push({ at: m.index, literal: m[0], rgb: null });
  return out.sort((a, b) => a.at - b.at).map(({ literal, rgb }) => ({ literal, rgb }));
}

const themeChannels = new Map<string, string>();
for (const [theme, colours] of Object.entries(THEMES))
  for (const [token, hex] of Object.entries(colours)) themeChannels.set(colourLiterals(hex)[0].rgb!, `${theme} ${token}`);

const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`)]+/gi;
const allowedUrl = (url: string) => DEFAULT_RELAYS.some((relay) => url === relay || url.startsWith(`${relay}/`));

/** What tsconfig.json compiles, relative to src/: the package's runtime code, by its own definition. */
function compiledFiles(): string[] {
  const path = join(src, '..', 'tsconfig.json');
  const { config, error } = ts.readConfigFile(path, ts.sys.readFile);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  return ts
    .parseJsonConfigFileContent(config, ts.sys, dirname(path))
    .fileNames.map((f) => relative(src, f).split('\\').join('/'))
    .sort();
}

describe('the runtime files', () => {
  it('are exactly what tsconfig.json compiles (every component, unlisted), never a test', () => {
    const compiled = compiledFiles();
    expect(runtimeFiles).toEqual(compiled);
    expect(runtimeFiles.filter(isTestCode)).toEqual([]);
    // a sample from each group of components, so a broken tsconfig read can't pass by
    // finding nothing
    for (const f of [
      'index.ts',
      'services.tsx',
      'mock/index.ts',
      'ui/AddPointModal.tsx',
      'features/Leaderboard/LeaderboardItemPoint.tsx',
      'features/Simulator/Simulator.tsx',
      'ui/TargetCard.tsx',
      'DataSourcePicker/DataSourcePicker.tsx',
      'PolygonFilter/PolygonFilter.tsx',
      'features/Datasets/DatasetsPlayers.tsx',
      'community/CommunityCsvCard.tsx',
      'features/Games/StandingsTable.tsx',
      'features/Games/GamesMap.tsx',
      'features/Games/index.ts',
      'community/CommunityMap.tsx',
      'community/MapPreviewModal.tsx',
    ])
      expect(compiled).toContain(f);
  });

  it('hold no colour literal that equals a theme value (D38)', () => {
    const found: string[] = [];
    for (const f of runtimeFiles)
      for (const { literal, rgb } of colourLiterals(readFileSync(join(src, f), 'utf8')))
        if (rgb && themeChannels.has(rgb)) found.push(`${f}: ${literal} is ${themeChannels.get(rgb)}`);
    expect(found).toEqual([]);
  });

  it('hold no URL (D44) but the public drand relays', () => {
    const found: string[] = [];
    for (const f of runtimeFiles) for (const m of readFileSync(join(src, f), 'utf8').matchAll(URL_RE)) if (!allowedUrl(m[0])) found.push(`${f}: ${m[0]}`);
    expect(found).toEqual([]);
  });
});

describe('the checks see what they look for', () => {
  it('a theme colour in any spelling', () => {
    const hits = colourLiterals('a #3b82f6 b #3B82F6 c rgba(59, 130, 246, 0.5) d rgb(59 130 246) e #fff f hsl(0 0% 0%) g rgba(234,179,8,0.18)');
    expect(hits.map((h) => themeChannels.get(h.rgb ?? '') ?? null)).toEqual([
      'dark accent-blue',
      'dark accent-blue',
      'dark accent-blue',
      'dark accent-blue',
      null,
      null,
      'dark accent-yellow',
    ]);
  });

  it('every theme value', () => {
    for (const colours of Object.values(THEMES)) for (const hex of Object.values(colours)) expect(themeChannels.has(colourLiterals(hex)[0].rgb!)).toBe(true);
  });

  it('a URL, and only the relays pass', () => {
    const text =
      "href={roundUrl(r, 'https://api2.drand.sh')} 'https://api.drand.sh/x' 'https://api.drand.sh.example.invalid' 'https://tpg.example.invalid/csv'";
    expect([...text.matchAll(URL_RE)].map((m) => [m[0], allowedUrl(m[0])])).toEqual([
      ['https://api2.drand.sh', true],
      ['https://api.drand.sh/x', true],
      ['https://api.drand.sh.example.invalid', false],
      ['https://tpg.example.invalid/csv', false],
    ]);
  });
});
