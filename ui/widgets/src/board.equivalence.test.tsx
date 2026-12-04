// The shared pieces against their goldens (D59): PlayerCombobox's cases must record exactly what
// __fixtures__/combobox-goldens.json holds, and TerritoryMap's, fmtPct's and fmtStrength's what
// __fixtures__/territory-goldens.json holds: the same <body> after every step,
// the same callback calls, keys taken, scrolls and canvas drawing.
//
// TerritoryMap's background is the tokens' constant (D38), so the drawing logs it as the colour itself.
import { describe, expect, it } from 'vitest';
import comboFile from './__fixtures__/combobox-goldens.json';
import territoryFile from './__fixtures__/territory-goldens.json';
import { comboboxCases, territoryCases } from './board.cases.test-utils';
import { comboKit, territoryKit } from './board.kit.test-utils';
import { type Case, distinctFrames, firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from './equiv.test-utils';

const RECORDED_WITH = {
  'solid-js': '1.9.10',
  jsdom: '25.0.1',
  'vite-plugin-solid': '2.11.10',
  vitest: '4.0.16',
  'babel-preset-solid': '1.9.10',
};

const sets: [name: string, goldens: Goldens, cases: Case[], covers: string[], path: string][] = [
  ['PlayerCombobox', comboFile as unknown as Goldens, comboboxCases(comboKit), ['PlayerCombobox'], './__fixtures__/combobox-goldens.json'],
  [
    'TerritoryMap',
    territoryFile as unknown as Goldens,
    territoryCases(territoryKit),
    ['TerritoryMap', 'fmtPct', 'fmtStrength'],
    './__fixtures__/territory-goldens.json',
  ],
];

for (const [name, goldens, all, covers, path] of sets) {
  const recorder = goldenRecorder(import.meta.url, path, { ids: all.map((c) => c.id), format: RUNS });

  describe.skipIf(recording())(`${name}'s goldens`, () => {
    it('carry their source and the versions they were recorded with', () => {
      expectSource(goldens.source);
      expect(goldens.recordedWith).toEqual(RECORDED_WITH);
    });

    it('hold one recording per case, no more and no fewer, and cover every export', () => {
      const ids = all.map((c) => c.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(Object.keys(goldens.cases)).toEqual(ids);
      expect([...new Set(ids.map((id) => id.split(':')[0]))]).toEqual(covers);
    });

    it('store nothing', () => {
      for (const c of Object.values(goldens.cases)) expect(c.storage).toEqual({});
    });
  });

  describe(`each ${name} case renders and behaves as recorded`, () => {
    for (const c of all)
      it(c.id, async () => {
        const got = await play(c);
        if (recorder.record(c.id, got)) return;
        const want = fromGoldens(goldens, c.id);
        expect(want, 'a golden for this case').toBeDefined();
        expect(firstDifference(want!, got)).toBeNull();
        expect(distinctFrames(got)).toBe(distinctFrames(want!));
      });
  });
}

describe.skipIf(recording())('what the goldens show', () => {
  const combo = comboFile as unknown as Goldens;
  const territory = territoryFile as unknown as Goldens;

  it('the picker took the list keys and passed the others on, and asked to scroll the highlight into view', () => {
    const log = combo.cases['PlayerCombobox: the keyboard moves, picks and closes'].log;
    expect(log.filter((l) => l.startsWith('key ') && l.endsWith(' passed on'))).toEqual(['key a passed on', 'key Tab passed on']);
    expect(log).toContain('scrollIntoView "player-c#3" {"block":"nearest"}');
    expect(log).toContain('onChange c');
  });

  it('the territory canvas was painted the theme’s page colour first, then 3-pixel squares', () => {
    const log = territory.cases['TerritoryMap: the world, a colour per seed'].log;
    expect(log.slice(0, 3)).toEqual(['getContext 2d on 1000x500', 'fillStyle #0f0f1a', 'fillRect 0.000000 0.000000 1000.000000 500.000000']);
    expect(log.filter((l) => l.startsWith('fillRect ') && l.endsWith(' 3.000000 3.000000')).length).toBe(6);
  });
});
