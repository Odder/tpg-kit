// The target store against its golden (D47): every case in target-store.cases.test-utils.tsx, played
// over a storage that forwards to localStorage (the Kit's), must record exactly what the golden holds
// (__fixtures__/target-store-goldens.json): the same state after every step, the same localStorage
// after every step and at the end, the same warnings.
//
// The goldens are also read here as a statement of the stored format, key by key, so a reader sees
// what people's saved targets look like without replaying anything.
import { describe, expect, it } from 'vitest';
import goldenFile from './__fixtures__/target-store-goldens.json';
import { distinctFrames, firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from './equiv.test-utils';
import { cases } from './target-store.cases.test-utils';
import { kit } from './target-store.kit.test-utils';

const goldens = goldenFile as unknown as Goldens;
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/target-store-goldens.json', { ids: all.map((c) => c.id), format: RUNS });
const golden = (name: string) => goldens.cases[`createTargetStore: ${name}`];

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual({
      'solid-js': '1.9.10',
      jsdom: '25.0.1',
      'vite-plugin-solid': '2.11.10',
      vitest: '4.0.16',
      'babel-preset-solid': '1.9.10',
    });
  });

  it('hold one recording per case, no more and no fewer', () => {
    const ids = all.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(goldens.cases)).toEqual(ids);
  });

  it('show the keys the store wrote: <prefix>_targets, _target_mode and _target_prov, nothing else', () => {
    // per case, the keys its steps' storage shows that its seed didn't put there (a step that writes a
    // key itself, to change what the store reads next, writes one its case seeded)
    const written = new Set(
      all.flatMap((c) => {
        const ours = new Set(Object.keys(c.seed ?? {}));
        return goldens.cases[c.id].log
          .filter((l) => !l.startsWith('warn ') && !l.startsWith('keys '))
          .flatMap((l) => Object.keys(JSON.parse(l.slice(l.indexOf(': {') + 2)) as object))
          .filter((k) => !ours.has(k));
      }),
    );
    expect([...written].sort()).toEqual([
      'tpg_closest_target_prov',
      'tpg_closest_targets',
      'tpg_hash_target_prov',
      'tpg_hash_targets',
      'tpg_labs_analysis_target_mode',
      'tpg_midpoint_targets',
    ]);
  });

  it('show the stored format: the targets as { id, input, lineEndInput }, the mode as { mode, circleRadius }', () => {
    const migrated = golden('tpg_closest migrates tpg_target_coords and tpg_closest_line_end').storage;
    expect(JSON.parse(migrated.tpg_closest_targets)).toEqual([{ id: 'uuid-2', input: '48.8584, 2.2945', lineEndInput: '41.8902, 12.4922' }]);
    // the legacy keys are read, never removed
    expect(migrated.tpg_target_coords).toBe('48.8584, 2.2945');
    expect(migrated.tpg_closest_line_end).toBe('41.8902, 12.4922');
    const shared = JSON.parse(golden('tpg_midpoint migrates the shared tpg_targets, line ends dropped').storage.tpg_midpoint_targets);
    expect(shared).toEqual([
      { id: 'shared-1', input: '48.8584, 2.2945', lineEndInput: '' },
      { id: 'uuid-2', input: '40.6892, -74.0445', lineEndInput: '' },
      { id: 'shared-3', input: '', lineEndInput: '' },
    ]);
    expect(JSON.parse(golden('the mode and the radius save under <prefix>_target_mode').storage.tpg_labs_analysis_target_mode)).toEqual({
      mode: 'line',
      circleRadius: 120,
    });
  });

  it('show the provenance saved as it was given, and removed with null or clearTargets', () => {
    const steps = golden('the provenance saves under <prefix>_target_prov and goes with clearTargets').log;
    const at = (step: string) => JSON.parse(steps.find((l) => l.startsWith(`${step}: `))!.slice(step.length + 2)) as Record<string, string>;
    expect(JSON.parse(at('a game round').tpg_closest_target_prov)).toEqual({
      kind: 'api',
      gameId: 7,
      gameName: 'Example TPG',
      season: 2,
      round: 4,
      live: true,
      follow: true,
      sig: 'sig-a',
    });
    expect(at('null').tpg_closest_target_prov).toBeUndefined();
    expect(at('an edit keeps it').tpg_closest_target_prov).toBeDefined();
    expect(at('clearTargets').tpg_closest_target_prov).toBeUndefined();
  });
});

describe('the store keeps and restores targets as recorded', () => {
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
