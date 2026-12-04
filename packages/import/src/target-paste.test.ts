import { type Coordinate, formatCoordinate } from '@tpg-kit/geo';
import { describe, expect, it } from 'vitest';
import { type TargetPasteContext, targetPasteActions, targetPasteHint } from './target-paste';
import { runTargetPasteScript } from './target-paste.golden.test-utils';

// The recording (target-paste.golden.test-utils.ts says how it's made).
const GOLDEN = {
  actions: [10848, 'odhimfofeakedfkmikgbobhdebjcoedfelopbhbljmppaiebggicalgdlebfelee'],
  hint: [60, 'dejkbimppapimhaddjlognmingmninkbakhmeoolbicnjimnmcdmkihmhcdaabbj'],
};

const fmt = (c: Coordinate) => formatCoordinate(c.lat, c.lng, 6);
const page = (over: Partial<Record<'legacy' | 'bulkImport' | 'modes' | 'modeChange', boolean>> & { validCount?: number } = {}) => {
  const reads: string[] = [];
  const read =
    <T>(name: string, value: T) =>
    () => {
      reads.push(name);
      return value;
    };
  const ctx: TargetPasteContext = {
    legacy: read('legacy', over.legacy ?? false),
    validCount: read('validCount', over.validCount ?? 0),
    bulkImport: read('bulkImport', over.bulkImport ?? true),
    modes: read('modes', over.modes ?? true),
    modeChange: read('modeChange', over.modeChange ?? true),
    format: fmt,
  };
  return { ctx, reads };
};
const A = { lat: 48.8584, lng: 2.2945 };
const B = { lat: -33.8568, lng: 151.2153 };
const C = { lat: 40.712778, lng: -74.006111 };

describe('targetPasteActions', () => {
  it('offers nothing for no coordinate, and reads nothing', () => {
    const { ctx, reads } = page();
    expect(targetPasteActions([], () => 'x', ctx)).toEqual([]);
    expect(reads).toEqual([]);
  });

  it('sets one coordinate on an empty list or a one-target page, adds it otherwise', () => {
    expect(targetPasteActions([A], () => '', page().ctx)).toEqual([
      { kind: 'one', label: 'Set target', sub: '48.858400, 2.294500', input: '48.858400, 2.294500' },
    ]);
    expect(targetPasteActions([A], () => '', page({ validCount: 1 }).ctx)[0].label).toBe('Add target');
    expect(targetPasteActions([A], () => '', page({ validCount: 1, legacy: true }).ctx)[0].label).toBe('Set target');
  });

  it('commits the typed text when it means the same point, the coordinate otherwise', () => {
    const { ctx } = page();
    expect(targetPasteActions([A], () => ' 48.8584, 2.2945 ', ctx)[0]).toMatchObject({ input: '48.8584, 2.2945' });
    expect(targetPasteActions([A], () => 'Round 3: 48.8584, 2.2945, good luck', ctx)[0]).toMatchObject({
      input: '48.858400, 2.294500',
    });
  });

  it('sets the first of several on a one-target page', () => {
    const { ctx, reads } = page({ legacy: true });
    expect(targetPasteActions([A, B], () => 'x', ctx)).toEqual([
      { kind: 'first', label: 'Set target to the first of 2', sub: '48.858400, 2.294500', input: '48.858400, 2.294500' },
    ]);
    expect(reads).toEqual(['legacy']);
  });

  it('adds several, replaces the list with them when it has targets, imports pairs as lines', () => {
    const { ctx, reads } = page({ validCount: 2 });
    const actions = targetPasteActions([A, B, C], () => 'x', ctx);
    expect(actions.map((a) => [a.kind, a.label, 'sub' in a ? a.sub : '-'])).toEqual([
      ['add', 'Add 3 targets', '-'],
      ['replace', 'Replace all with 3 targets', '-'],
      ['lines', 'Import as 1 line (replaces list)', 'odd count — last coordinate ignored'],
    ]);
    expect(reads).toEqual(['legacy', 'bulkImport', 'validCount', 'modes', 'bulkImport', 'modeChange']);
    const [add, replace, lines] = actions;
    expect(add.kind === 'add' && add.inputs()).toEqual([fmt(A), fmt(B), fmt(C)]);
    expect(replace.kind === 'replace' && replace.entries()).toEqual([A, B, C].map((c) => ({ input: fmt(c), lineEndInput: '' })));
    expect(lines.kind === 'lines' && lines.entries()).toEqual([{ input: fmt(A), lineEndInput: fmt(B) }]);
  });

  it('says lines in the plural and drops the odd-count note for an even count', () => {
    const [, lines] = targetPasteActions([A, B, C, A], () => '', page({ validCount: 0 }).ctx);
    expect(lines).toMatchObject({ kind: 'lines', label: 'Import as 2 lines (replaces list)', sub: undefined });
    expect('sub' in lines).toBe(true);
  });

  it('offers the replace only with a bulk import and targets, the lines only with modes, a bulk import and a mode change', () => {
    const kinds = (over: Parameters<typeof page>[0]) => targetPasteActions([A, B], () => '', page(over).ctx).map((a) => a.kind);
    expect(kinds({ validCount: 1 })).toEqual(['add', 'replace', 'lines']);
    expect(kinds({ validCount: 0 })).toEqual(['add', 'lines']);
    expect(kinds({ validCount: 1, bulkImport: false })).toEqual(['add']);
    expect(kinds({ validCount: 1, modes: false })).toEqual(['add', 'replace']);
    expect(kinds({ validCount: 1, modeChange: false })).toEqual(['add', 'replace']);
  });

  it('formats the bulk entries when they are asked for, as TargetCard did when its row ran', () => {
    let calls = 0;
    const { ctx } = page({ validCount: 1 });
    const counted = {
      ...ctx,
      format: (c: Coordinate) => {
        calls++;
        return fmt(c);
      },
    };
    const actions = targetPasteActions([A, B], () => '', counted);
    expect(calls).toBe(0);
    for (const a of actions) if (a.kind === 'replace') a.entries();
    expect(calls).toBe(2);
  });
});

describe('targetPasteHint', () => {
  const none = () => 0;
  it('complains of no coordinates from 8 characters on, trimmed', () => {
    expect(targetPasteHint('1234567', none, none)).toBe(null);
    expect(targetPasteHint(' 1234567 ', none, none)).toBe(null);
    expect(targetPasteHint('12345678', none, none)).toBe("No coordinates recognized — decimal (51.5, -0.1), DMS (51°30'N 0°07'W), or a maps URL.");
    expect(targetPasteHint('12345678', () => 1, none)).toBe(null);
  });

  it('explains the field when it is empty and there are no recent sets', () => {
    expect(targetPasteHint('  ', none, none)).toBe(
      'Type or paste coordinates — even a whole message with many — or use the crosshair to pick from the map. Recent target sets appear here.',
    );
    expect(targetPasteHint('', none, () => 1)).toBe(null);
  });

  it('reads the coordinates from 8 characters on and the recent sets for an empty field only', () => {
    const reads: string[] = [];
    const coords = () => {
      reads.push('coords');
      return 1;
    };
    const recents = () => {
      reads.push('recents');
      return 1;
    };
    targetPasteHint('1234567', coords, recents);
    expect(reads).toEqual([]);
    targetPasteHint('12345678', coords, recents);
    targetPasteHint('', coords, recents);
    expect(reads).toEqual(['coords', 'recents']);
  });
});

describe('the target paste against the recording', () => {
  it('gives the same rows, commits, reads and hints', () => {
    expect(runTargetPasteScript({ targetPasteActions, targetPasteHint, formatCoordinate })).toEqual(GOLDEN);
  });
});
