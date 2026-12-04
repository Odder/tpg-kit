import { describe, it, expect } from 'vitest';
import {
  renderRow,
  renderHeader,
  hostLeaderboardCustom,
  unknownTokens,
  exportFileMeta,
  baseVariableName,
  detectDelimiter,
  tokenParts,
  buildToken,
  applyGroupOption,
  activeGroupValue,
  describeToken,
  exportVariables,
  distanceAmountKm,
  DEFAULT_EXPORT_FORMAT,
  type ExportContext,
  type ModifierGroup,
} from './export-format';
import type { HostLeaderboardRow } from '@tpg-kit/scoring';

const ctx: ExportContext = { defaultUnit: 'km' };

const row: HostLeaderboardRow = {
  name: 'Alice',
  players: ['Alice'],
  playerIds: ['Alice'],
  coord: { lat: 48.858249, lng: 2.294498 },
  sourceCoords: [{ lat: 48.858249, lng: 2.294498 }],
  distanceKm: 42.456,
  rank: 1,
  points: 12345,
  breakdown: [],
  imageUrls: [],
  location: '🇫🇷 France',
};

describe('renderRow — variables', () => {
  it('fills the basic variables', () => {
    expect(renderRow('{rank}|{name}|{points}', row, ctx)).toBe('1|Alice|12345');
  });

  it('formats coordinates with default and custom precision', () => {
    expect(renderRow('{lat}', row, ctx)).toBe('48.85825');
    expect(renderRow('{lat:2}, {lng:2}', row, ctx)).toBe('48.86, 2.29');
  });

  it('exposes {coords} and {long} alias', () => {
    expect(renderRow('{coords:3}', row, ctx)).toBe('48.858, 2.294');
    expect(renderRow('{long:1}', row, ctx)).toBe('2.3');
  });

  it('renders medal and ordinal rank', () => {
    expect(renderRow('{medal}', row, ctx)).toBe('🥇');
    expect(renderRow('{medal}', { ...row, rank: 7 }, ctx)).toBe('#7');
    expect(renderRow('{rank:ordinal}', { ...row, rank: 2 }, ctx)).toBe('2nd');
    expect(renderRow('{rank:ordinal}', { ...row, rank: 11 }, ctx)).toBe('11th');
  });

  it('adds thousands separators to points on request', () => {
    expect(renderRow('{points:comma}', row, ctx)).toBe('12,345');
  });

  it('applies name case modifiers and strips tabs from values', () => {
    expect(renderRow('{name:upper}', row, ctx)).toBe('ALICE');
    expect(renderRow('{name}', { ...row, name: 'a\tb' }, ctx)).toBe('a b');
  });

  it('{mention} resolves the Discord tag from the context, else @name', () => {
    const tagged: ExportContext = { ...ctx, discordTags: { alice: '100000000000000001' } };
    expect(renderRow('{mention}', row, tagged)).toBe('<@100000000000000001>');
    expect(renderRow('{mention}', row, { ...ctx, discordTags: { alice: 'alice_h' } })).toBe('@alice_h');
    // No handle (or no tags at all) → the @name a host would type by hand.
    expect(renderRow('{mention}', row, ctx)).toBe('@Alice');
  });
});

describe('renderRow — source coordinates (midpoint inputs)', () => {
  const pair: HostLeaderboardRow = {
    ...row,
    name: 'Alice + Bob',
    players: ['Alice', 'Bob'],
    playerIds: ['Alice', 'Bob'],
    coord: { lat: 44.773846, lng: -35.874951 }, // the midpoint
    sourceCoords: [
      { lat: 48.858249, lng: 2.294498 }, // source 1
      { lat: 40.689247, lng: -74.0445 }, // source 2
    ],
  };

  it('keeps {lat}/{lng}/{coords} on the scored midpoint', () => {
    expect(renderRow('{lat:2}, {lng:2}', pair, ctx)).toBe('44.77, -35.87');
  });

  it('{lat:s1}/{lng:s2} pick the source coordinates', () => {
    expect(renderRow('{lat:s1:2}', pair, ctx)).toBe('48.86');
    expect(renderRow('{lng:s2:2}', pair, ctx)).toBe('-74.04');
  });

  it('{coords:s1} composes source with precision', () => {
    expect(renderRow('{coords:s1:3}', pair, ctx)).toBe('48.858, 2.294');
  });

  it('{name:s1}/{name:s2} pick the individual players', () => {
    expect(renderRow('{name:s1} & {name:s2}', pair, ctx)).toBe('Alice & Bob');
  });

  it('{mention:s1}/{mention:s2} tag the individual players', () => {
    const tagged: ExportContext = { ...ctx, discordTags: { bob: '100000000000000002' } };
    expect(renderRow('{mention:s1} vs {mention:s2}', pair, tagged)).toBe('@Alice vs <@100000000000000002>');
  });

  it('{gmaps:s2} links the second source', () => {
    expect(renderRow('{gmaps:s2}', pair, ctx)).toContain('40.689247');
  });

  it('renders empty for a source that does not exist', () => {
    // single-player row has only one source
    expect(renderRow('{lat:s2}', row, ctx)).toBe('');
    expect(renderRow('{coords:s2}', row, ctx)).toBe('');
    expect(renderRow('{name:s2}', row, ctx)).toBe('');
  });

  it('source tokens are recognised (not flagged unknown)', () => {
    expect(unknownTokens('{lat:s1} {coords:s2} {name:s1}')).toEqual([]);
  });
});

describe('renderRow — distance modifiers', () => {
  it('uses the context unit by default with smart precision', () => {
    expect(renderRow('{distance}', row, ctx)).toBe('42.5'); // 42.456 km, <100 → 1dp
  });

  it('converts to miles', () => {
    // 42.456 km × 0.621371 ≈ 26.38 mi
    expect(renderRow('{distance:mi:2}', row, ctx)).toBe('26.38');
  });

  it('honours km override even when context is miles', () => {
    expect(renderRow('{distance:km:1}', row, { defaultUnit: 'mi' })).toBe('42.5');
  });

  it('rounds when asked', () => {
    expect(renderRow('{distance:round}', row, ctx)).toBe('42');
  });

  it('renders the unit label via {unit}', () => {
    expect(renderRow('{distance:mi} {unit}', row, { defaultUnit: 'mi' })).toContain('mi');
  });

  it('converts to metres', () => {
    expect(renderRow('{distance:m:round}', row, ctx)).toBe('42456');
  });

  it('a bare {unit} follows the unit of the {distance} on its line', () => {
    expect(renderRow('{distance:mi:1} {unit}', row, ctx)).toBe('26.4 mi');
    expect(renderRow('{distance} {unit}', row, ctx)).toBe('42.5 km'); // no unit named → default
  });

  it('{unit} takes a unit of its own, which wins over the line', () => {
    expect(renderRow('{unit:nmi}', row, ctx)).toBe('nmi');
    expect(renderRow('{distance:mi} {unit:km}', row, ctx)).toBe('26.4 km');
  });
});

describe('distanceAmountKm', () => {
  it('reads a bare number in the context unit, or a number with its own unit', () => {
    expect(distanceAmountKm('5', ctx)).toBe(5);
    expect(distanceAmountKm('5', { defaultUnit: 'mi' })).toBeCloseTo(8.0467, 3);
    expect(distanceAmountKm('500m', ctx)).toBeCloseTo(0.5, 9);
    expect(distanceAmountKm('3 mi', ctx)).toBeCloseTo(4.828, 3);
    expect(distanceAmountKm('2.5km', { defaultUnit: 'mi' })).toBe(2.5);
  });

  it('is NaN for anything else', () => {
    expect(distanceAmountKm('', ctx)).toBeNaN();
    expect(distanceAmountKm('5parsecs', ctx)).toBeNaN();
    expect(distanceAmountKm('2-5', ctx)).toBeNaN();
  });
});

describe('renderRow — escapes & unknown tokens', () => {
  it('turns \\t into a real tab', () => {
    expect(renderRow('{rank}\\t{name}', row, ctx)).toBe('1\tAlice');
  });

  it('leaves unknown tokens untouched', () => {
    expect(renderRow('{name} {bogus}', row, ctx)).toBe('Alice {bogus}');
  });

  it('reports unknown tokens', () => {
    expect(unknownTokens('{name} {bogus} {nope}')).toEqual(['{bogus}', '{nope}']);
    expect(unknownTokens('{rank}\\t{name}')).toEqual([]);
  });
});

describe('hostLeaderboardCustom', () => {
  const rows = [row, { ...row, name: 'Bob', rank: 2, points: 9000 }];

  it('emits a header line plus one row each', () => {
    const out = hostLeaderboardCustom(rows, { header: 'Rank\\tName', row: '{rank}\\t{name}' }, ctx);
    expect(out.split('\n')).toEqual(['Rank\tName', '1\tAlice', '2\tBob']);
  });

  it('omits the header when blank', () => {
    const out = hostLeaderboardCustom(rows, { header: '', row: '{name}' }, ctx);
    expect(out.split('\n')).toEqual(['Alice', 'Bob']);
  });

  it('fills {unit} in the header', () => {
    expect(renderHeader('Distance ({unit})', { defaultUnit: 'mi' })).toBe('Distance (mi)');
    expect(renderHeader('Distance ({unit:m})', ctx)).toBe('Distance (m)');
  });

  it("a header {unit} follows the row template's distance unit", () => {
    const out = hostLeaderboardCustom([row], { header: 'Distance ({unit})', row: '{distance:mi:2}' }, ctx);
    expect(out.split('\n')).toEqual(['Distance (mi)', '26.38']);
  });

  it('the default preset round-trips into tab-separated output', () => {
    const out = hostLeaderboardCustom([row], DEFAULT_EXPORT_FORMAT, ctx);
    const [header, line] = out.split('\n');
    expect(header).toContain('Rank\tName');
    expect(line.split('\t')[0]).toBe('1');
    expect(line.split('\t')[1]).toBe('Alice');
  });
});

describe('exportFileMeta', () => {
  it('detects tsv, csv, and plain text', () => {
    expect(exportFileMeta('a\tb').ext).toBe('tsv');
    expect(exportFileMeta('a,b').ext).toBe('csv');
    expect(exportFileMeta('a|b').ext).toBe('txt');
  });
});

describe('baseVariableName', () => {
  it('extracts the variable name from a token, ignoring modifiers', () => {
    expect(baseVariableName('{distance}')).toBe('distance');
    expect(baseVariableName('{distance:mi:1}')).toBe('distance');
    expect(baseVariableName('{LAT:4}')).toBe('lat');
    expect(baseVariableName('plain text')).toBe('');
  });
});

describe('detectDelimiter', () => {
  it('prefers tab, then comma, then pipe', () => {
    expect(detectDelimiter('a\tb,c|d')).toBe('\t');
    expect(detectDelimiter('a,b|c')).toBe(',');
    expect(detectDelimiter('a|b')).toBe('|');
    expect(detectDelimiter('a — b')).toBeNull();
  });
});

describe('token parsing', () => {
  it('splits a token into base and args', () => {
    expect(tokenParts('{coords:s1:4}')).toEqual({ base: 'coords', args: ['s1', '4'] });
    expect(tokenParts('{lat}')).toEqual({ base: 'lat', args: [] });
    expect(tokenParts('not a token')).toEqual({ base: '', args: [] });
  });

  it('round-trips through buildToken', () => {
    expect(buildToken('coords', ['s1', '4'])).toBe('{coords:s1:4}');
    expect(buildToken('lat', [])).toBe('{lat}');
  });
});

describe('modifier groups — combining', () => {
  const VARS = exportVariables('midpoint');
  const variable = (token: string) => VARS.find((v) => v.token === token)!;
  const groupOf = (token: string, name: string) => variable(token).groups!.find((g) => g.name === name) as ModifierGroup;

  const coordsPoint = groupOf('{coords}', 'Point');
  const coordsDecimals = groupOf('{coords}', 'Decimals');

  it('options within a group are mutually exclusive', () => {
    expect(applyGroupOption('{coords}', coordsPoint, 's1')).toBe('{coords:s1}');
    expect(applyGroupOption('{coords:s1}', coordsPoint, 's2')).toBe('{coords:s2}');
    expect(applyGroupOption('{coords:s2}', coordsPoint, '')).toBe('{coords}'); // clear
  });

  it('options across groups combine', () => {
    const withSource = applyGroupOption('{coords}', coordsPoint, 's1');
    const withBoth = applyGroupOption(withSource, coordsDecimals, '4');
    expect(withBoth).toBe('{coords:s1:4}');
    // Changing one group leaves the other intact.
    expect(applyGroupOption(withBoth, coordsPoint, 's2')).toBe('{coords:s2:4}');
    expect(applyGroupOption(withBoth, coordsDecimals, '')).toBe('{coords:s1}');
  });

  it('reports the active option per group', () => {
    expect(activeGroupValue('{coords:s1:4}', coordsPoint)).toBe('s1');
    expect(activeGroupValue('{coords:s1:4}', coordsDecimals)).toBe('4');
    expect(activeGroupValue('{coords}', coordsPoint)).toBe('');
  });

  it('distance unit and number format combine', () => {
    const unit = groupOf('{distance}', 'Unit');
    const format = groupOf('{distance}', 'Format');
    const mi = applyGroupOption('{distance}', unit, 'mi');
    expect(applyGroupOption(mi, format, '1')).toBe('{distance:mi:1}');
    // Format options (dp vs whole) are mutually exclusive.
    expect(applyGroupOption('{distance:mi:1}', format, 'round')).toBe('{distance:mi:round}');
  });
});

describe('describeToken — natural language', () => {
  it('describes plain variables', () => {
    expect(describeToken('{lat}')).toMatch(/Latitude of the team midpoint/);
    expect(describeToken('{distance}')).toMatch(/Distance to the target.*smart precision/);
  });

  it('describes applied modifiers', () => {
    expect(describeToken('{coords:s1:4}')).toMatch(/first source coordinate.*4 decimal places/);
    expect(describeToken('{lat:s2:2}')).toMatch(/Latitude of the second source coordinate.*2 decimal places/);
    expect(describeToken('{name:s1}')).toMatch(/first contributing player/);
    expect(describeToken('{distance:mi:round}')).toMatch(/miles.*whole number/);
  });

  it('tunes the scored-point wording to the scoring mode', () => {
    expect(describeToken('{coords}', 'closest')).toMatch(/closest submission/);
    expect(describeToken('{lat}', 'furthest')).toMatch(/furthest submission/);
    expect(describeToken('{gmaps}', 'midpoint')).toMatch(/team midpoint/);
  });

  it('resolves aliases and flags unknowns', () => {
    expect(describeToken('{long:1}')).toMatch(/Longitude/);
    expect(describeToken('{bogus}')).toMatch(/Unknown variable/);
  });
});

describe('variable registry — invariants', () => {
  // Every palette variable must render, be recognised, and have a real tooltip:
  // proves the single registry stays self-consistent as variables are added.
  const vars = exportVariables('midpoint');

  it('every palette token renders and is a known variable', () => {
    for (const v of vars) {
      expect(unknownTokens(v.token)).toEqual([]);
      expect(() => renderRow(v.token, row, ctx)).not.toThrow();
    }
  });

  it('every palette token has a non-generic description', () => {
    for (const v of vars) {
      expect(describeToken(v.token)).not.toMatch(/Unknown variable/);
      expect(describeToken(v.token).length).toBeGreaterThan(0);
    }
  });

  it('every group option resolves through its own dimension', () => {
    for (const v of vars) {
      for (const group of v.groups ?? []) {
        for (const opt of group.options) {
          const token = applyGroupOption(v.token, group, opt.value);
          expect(activeGroupValue(token, group)).toBe(opt.value);
          expect(() => renderRow(token, row, ctx)).not.toThrow();
        }
      }
    }
  });
});

describe('exportVariables — scorer-aware labels', () => {
  const pointDefault = (scorer: 'closest' | 'furthest' | 'midpoint') => {
    const coords = exportVariables(scorer).find((v) => v.token === '{coords}')!;
    const point = coords.groups!.find((g) => g.name === 'Point') as ModifierGroup;
    return point.options.find((o) => o.value === '')!.label;
  };

  it('names the aggregate option for the mode', () => {
    expect(pointDefault('closest')).toBe('Closest');
    expect(pointDefault('furthest')).toBe('Furthest');
    expect(pointDefault('midpoint')).toBe('Midpoint');
  });

  it('the name group default reflects team vs. single play', () => {
    const whoLabel = (scorer: 'closest' | 'midpoint') => {
      const name = exportVariables(scorer).find((v) => v.token === '{name}')!;
      const who = name.groups!.find((g) => g.name === 'Who') as ModifierGroup;
      return who.options.find((o) => o.value === '')!.label;
    };
    expect(whoLabel('midpoint')).toBe('Both');
    expect(whoLabel('closest')).toBe('Full');
  });

  it('hides {mention} from the export palette but offers it for announcements', () => {
    const has = (opts?: { announcement?: boolean }) => exportVariables('closest', opts).some((v) => v.token === '{mention}');
    expect(has()).toBe(false);
    expect(has({ announcement: true })).toBe(true);
  });
});
