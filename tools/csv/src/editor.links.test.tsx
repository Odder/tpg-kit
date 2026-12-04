// The player link's way into the tracker on a site without the tracker (D45's amendment): the panel
// asks link('tracker:settings') (csv-editor/PlayerLinkPanel.tsx), which is null there, so its
// "Import it on Tracker → Settings" keeps its words without the link. Every other frame, the log and
// what was saved are what the golden holds (editor.equivalence.test.tsx plays the same case with the
// tracker on the site, where the link is /tracker/settings).
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { fromGoldens, type Goldens, play } from '../../../tooling/vitest/equiv.test-utils';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/editor-goldens.json';
import { CLOCK, grouped, type Kit } from './cases.test-utils';
import { cases } from './editor.cases.test-utils';
import { installTestSite, portFrame } from './editor.site.test-utils';
import { clearSaved } from './editor.world.test-utils';

vi.mock('@tpg-kit/shell/tracker', async () => (await import('./editor.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/sources', async () => (await import('./editor.mocks.test-utils')).sourcesMock());
vi.mock('@tpg-kit/shell/settings', async () => (await import('./editor.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/import', async (o) => (await import('./editor.mocks.test-utils')).importMock(await o()));
vi.mock('@tpg-kit/geo-wasm', async (o) => (await import('./editor.mocks.test-utils')).wasmMock(await o()));
vi.mock('@tpg-kit/map', async (o) => (await import('./editor.mocks.test-utils')).mapMock(await o()));
vi.mock('@tpg-kit/widgets', async (o) => (await import('./editor.mocks.test-utils')).widgetsMock(await o()));
vi.mock('../../../ui/map/node_modules/maplibre-gl', async () => (await import('./editor.mocks.test-utils')).maplibreMock());

const goldens = goldenFile as unknown as Goldens;
const unpin = pinDefaultLocale();
const { default: CsvEditor } = await import('./CsvEditor');
const { handToEditor } = await import('./handoff');
const { migrateLegacyFiles } = await import('@tpg-kit/browser/datasets');
const kit: Kit = { CsvEditor, handToEditor, Frame: portFrame };
const PLAYER = 'the player link: no tracker yet, then player-a’s points kept in sync';

beforeAll(async () => {
  installTestSite([]);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
  localStorage.clear();
  await migrateLegacyFiles();
});
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  unpin();
});

/** A recorded frame as the page shows it without the tracker: the link to its Settings gone, its words kept where it was. */
function unlinked(dom: string): string {
  const lines = dom.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*<a [^>]*href="\/tracker\/settings"[^>]*>$/.test(line)) {
      const depth = line.length - line.trimStart().length;
      while (i + 1 < lines.length && lines[i + 1].length - lines[i + 1].trimStart().length > depth) out.push(lines[++i].slice(2));
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

describe('on a site without the tracker', () => {
  it.skipIf(recording())('the player link panel says "Import it on Tracker → Settings" without a link; the rest is as recorded', async () => {
    const want = fromGoldens(goldens, PLAYER)!;
    await clearSaved();
    const got = grouped(await play(cases(kit).find((c) => c.id === PLAYER)!));
    expect(got.frames.map((f) => f.step)).toEqual(want.frames.map((f) => f.step));
    const changed: string[] = [];
    got.frames.forEach((f, i) => {
      const old = want.frames[i].dom;
      expect(f.dom).not.toContain('href="/tracker/settings"');
      expect(f.dom).toBe(unlinked(old));
      if (f.dom !== old) changed.push(f.step);
    });
    expect(changed).toEqual(['tracker player…']);
    expect(want.frames.find((f) => f.step === 'tracker player…')!.dom).toContain('href="/tracker/settings"');
    expect(got.frames.find((f) => f.step === 'tracker player…')!.dom).toContain('"Import it on Tracker → Settings"');
    expect(got.log).toEqual(want.log);
    expect(got.storage).toEqual(want.storage);
  });
});
