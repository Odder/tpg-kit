// The midpoint share template: the default text, the data a result gives (names, coordinates at 6
// decimals, labels with their fallbacks, distances rounded, in miles too), and the {{variable}}
// renderer. locations.golden.test.ts pins both to the recording over hundreds of contexts.
import type { CombinationResult } from '@tpg-kit/geo';
import { describe, expect, it } from 'vitest';
import type { LocationInfo } from './location-identifier';
import { DEFAULT_TPG_TEMPLATE, buildTemplateData, renderTemplate, type TemplateContext } from './tpg-template';

const ONE: LocationInfo = {
  countryCode: 'QX',
  claims: ['QX'],
  countryName: 'Country one',
  regionName: 'Region one',
  flag: '🇶🇽',
  formatted: '🇶🇽 Country one, Region one',
};
const TWO: LocationInfo = { countryCode: 'QY', claims: ['QY'], countryName: 'Country two', flag: '🇶🇾', formatted: '🇶🇾 Country two' };

const RESULT: CombinationResult = {
  pointA: { lat: 59.2627516, lng: -8.266933, description: 'Place 1' },
  pointB: { lat: -32.578481, lng: 63.129181 },
  midpoint: { lat: 4.469225, lng: 70.139615 },
  distanceAB: 86.5,
  distanceToTarget: 42.5,
};

const CTX: TemplateContext = {
  result: RESULT,
  rank: 0,
  team: { playerAName: 'player-a', playerBName: 'player-b' },
  listAName: 'list-a',
  listBName: 'list-b',
  locations: { pointA: ONE, pointB: TWO, midpoint: null },
};

describe('DEFAULT_TPG_TEMPLATE', () => {
  it('is the text it always was', () => {
    expect(DEFAULT_TPG_TEMPLATE).toBe(
      '@{{player1.name}} {{player1.coordinate}}\n' +
        '{{player1.description}}, {{player1.country}} {{player1.flag}}\n' +
        '\n' +
        '@{{player2.name}} {{player2.coordinate}}\n' +
        '{{player2.description}}, {{player2.country}} {{player2.flag}}\n' +
        '\n' +
        'midpoint: {{midpoint.coordinate}} {{midpoint.flag}}\n' +
        'distance: ~{{distance.km}}km (~{{distance.miles}}miles)',
    );
  });
});

describe('buildTemplateData', () => {
  it('fills every variable from the result, its labels and the team', () => {
    expect(buildTemplateData(CTX)).toEqual({
      'player1.name': 'player-a',
      'player1.description': 'Place 1',
      'player1.coordinate': '59.262752, -8.266933',
      'player1.lat': '59.262752',
      'player1.lng': '-8.266933',
      'player1.flag': '🇶🇽',
      'player1.country': 'Country one',
      'player1.region': 'Region one',
      'player1.location': 'Region one, Country one',
      'player2.name': 'player-b',
      'player2.description': '',
      'player2.coordinate': '-32.578481, 63.129181',
      'player2.lat': '-32.578481',
      'player2.lng': '63.129181',
      'player2.flag': '🇶🇾',
      'player2.country': 'Country two',
      'player2.region': '',
      'player2.location': 'Country two',
      'midpoint.coordinate': '4.469225, 70.139615',
      'midpoint.lat': '4.469225',
      'midpoint.lng': '70.139615',
      'midpoint.flag': '🌍',
      'midpoint.country': '',
      'midpoint.region': '',
      'midpoint.location': '',
      'distance.km': '43',
      'distance.miles': '26',
      'distance.ab.km': '87',
      'distance.ab.miles': '54',
      'distance.target.km': '43',
      'distance.target.miles': '26',
      rank: '1',
    });
  });

  it('measures from A to B without a target, and leaves the target blank', () => {
    const { distanceToTarget: _, ...noTarget } = RESULT;
    const data = buildTemplateData({ ...CTX, result: noTarget, rank: 4 });
    expect([data['distance.km'], data['distance.miles'], data['distance.target.km'], data['distance.target.miles'], data.rank]).toEqual([
      '87',
      '54',
      '',
      '',
      '5',
    ]);
    const zero = buildTemplateData({ ...CTX, result: { ...RESULT, distanceToTarget: 0 } });
    expect([zero['distance.km'], zero['distance.target.km'], zero['distance.target.miles']]).toEqual(['0', '0', '0']);
    // 2910.5 km is just over 1808.5 miles, so 1809 (a miles factor one digit shorter gives 1808)
    const far = buildTemplateData({ ...CTX, result: { ...RESULT, distanceAB: 2910.5, distanceToTarget: 2910.5 } });
    expect([far['distance.km'], far['distance.miles'], far['distance.ab.miles'], far['distance.target.miles']]).toEqual(['2911', '1809', '1809', '1809']);
  });

  it('names the players from the team, else the lists, else nothing', () => {
    const lists = buildTemplateData({ ...CTX, team: undefined });
    expect([lists['player1.name'], lists['player2.name']]).toEqual(['list-a', 'list-b']);
    const blank = buildTemplateData({ ...CTX, team: { playerAName: '', playerBName: '' } });
    expect([blank['player1.name'], blank['player2.name']]).toEqual(['list-a', 'list-b']);
    const none = buildTemplateData({ result: RESULT, rank: 0, locations: CTX.locations });
    expect([none['player1.name'], none['player2.name']]).toEqual(['', '']);
  });

  it('shows the globe and blanks where a point has no label', () => {
    const data = buildTemplateData({ ...CTX, locations: { pointA: null, pointB: null, midpoint: TWO } });
    expect([data['player1.flag'], data['player1.country'], data['player1.region'], data['player1.location']]).toEqual(['🌍', '', '', '']);
    expect([data['midpoint.flag'], data['midpoint.location']]).toEqual(['🇶🇾', 'Country two']);
  });
});

describe('renderTemplate', () => {
  it('renders the default template', () => {
    expect(renderTemplate(DEFAULT_TPG_TEMPLATE, buildTemplateData(CTX))).toBe(
      '@player-a 59.262752, -8.266933\nPlace 1, Country one 🇶🇽\n\n@player-b -32.578481, 63.129181\n, Country two 🇶🇾\n\nmidpoint: 4.469225, 70.139615 🌍\ndistance: ~43km (~26miles)',
    );
  });

  it('blanks unknown variables, leaves what isn’t {{name.parts}} alone, and takes values literally', () => {
    const data = { rank: '$&', 'a.b': '{{rank}}' };
    expect(renderTemplate('{{rank}}|{{a.b}}|{{unknown}}|{{a.b.c}}', data)).toBe('$&|{{rank}}||');
    expect(renderTemplate('{{ rank }}|{{a..b}}|{rank}|{{}}|{{{rank}}}', data)).toBe('{{ rank }}|{{a..b}}|{rank}|{{}}|{$&}');
  });
});
