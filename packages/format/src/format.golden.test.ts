// The text, against its recording. For the same inputs every export, announcement and formatted
// string is identical, byte for byte, to the recording:
//   E1: every golden category (golden.test-utils.ts) gives the recorded digest, with the
//       options across every unit, both analysisLinks settings and none, and the country list
//       unloaded and loaded (the recording ran with the fairDraw flag off and on: same digests);
//   E2: the options default to the shipped settings: no options, `{}` and the explicit defaults
//       (km, smart, analysisLinks off) give the same text. The public site was a default too; the
//       site passes it now (D60), so the cases hand SITE in where the recorded ones left it out;
//   E3: the package's runtime exports, by name, without browser or kml parts;
//   E5: the registries stay the single source of tokens: the renderers replace exactly the
//       tokens the registries define, and {verify} still declares the fairDraw flag.
// E4, readable cases for each option, is options.test.ts. The time zone and the default locale
// are pinned around every case (golden.test-utils.ts, default-locale.test-utils.ts).

import { registerCountryAreas, type CountryArea } from '@tpg-kit/targets';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pinDefaultLocale } from './default-locale.test-utils';
import {
  CATEGORIES,
  DISTANCE_OPTIONS,
  SITE,
  announcementContent,
  canon,
  closestResults,
  combinations,
  digest,
  distanceResults,
  exportTokens,
  extras,
  generatedTargets,
  generation,
  pinTimeZone,
  playerResults,
  resolver,
  rng,
  rows,
  teamResults,
  type GoldenApi,
} from './golden.test-utils';
import * as format from './index';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

/**
 * The package, with the country list set the way the app's loader sets it (null: not loaded). Where
 * a case leaves the site out, it gets SITE, as the site passes its own (D60). A base of '' stays ''.
 */
const api: GoldenApi = {
  ...format,
  setCountries: (list) => registerCountryAreas(list as unknown as CountryArea[]),
  renderAnnouncement: (targets, message, generation, extras, options) =>
    format.renderAnnouncement(targets, message, generation, extras, { ...options, siteUrl: options?.siteUrl ?? SITE }),
  buildTargetsMapUrl: (targets, generation, base, options) => format.buildTargetsMapUrl(targets, generation, base ?? SITE, options),
  // {maplink}'s hint names the site's address, which the site passes now, as it passes the links:
  // the registry as the host's editor shows it on SITE.
  MESSAGE_VARIABLES: format.paletteOnSite(format.MESSAGE_VARIABLES, SITE),
  announcementVariableFor: (raw) => {
    const v = format.announcementVariableFor(raw);
    return v && format.paletteOnSite([v], SITE)[0];
  },
  describeAnnouncementToken: (raw) => format.describeAnnouncementToken(raw, SITE),
};

let unpin: (() => void)[] = [];
beforeAll(() => {
  // Nothing in the package reads the clock or the locale at load, so pinning here, before the
  // first case, is the same as pinning before the modules load.
  unpin = [pinTimeZone(), pinDefaultLocale()];
});
afterAll(() => {
  for (const undo of unpin.reverse()) undo();
});

describe('E1: the text, against its recording', () => {
  it('pins every category', () => {
    golden.keys(
      CATEGORIES.map((c) => c.name),
      'PINNED',
    );
  });

  for (const c of CATEGORIES) {
    it(c.name, () => {
      golden.check(digest(canon(c.run(api))), 'PINNED', c.name);
    });
  }
});

describe('E2: the options default to the shipped settings', () => {
  const r = rng(101);
  const tokens = exportTokens(api, r);

  it('announcements: on the site given, no other options and km, analysisLinks off', () => {
    for (let i = 0; i < 150; i++) {
      const mode = (['point', 'line', 'circle'] as const)[i % 3];
      const t = generatedTargets(r, mode);
      const m = announcementContent(api, r, tokens);
      const g = generation(mode);
      const e = extras(r);
      const plain = format.renderAnnouncement(t, m, g, e, { siteUrl: SITE });
      expect(format.renderAnnouncement(t, m, g, e, { unit: 'km', analysisLinks: false, siteUrl: SITE })).toBe(plain);
      expect(format.renderAnnouncement(t, m, g, {}, { siteUrl: SITE })).toBe(format.renderAnnouncement(t, m, g, undefined, { siteUrl: SITE }));
    }
  });

  it('exports: the default context is km', () => {
    expect(format.defaultExportContext()).toEqual({ defaultUnit: 'km' });
    expect(format.defaultExportContext({})).toEqual({ defaultUnit: 'km' });
    for (let i = 0; i < 60; i++) {
      const x = rows(r);
      const f = { header: 'D ({unit})\\t{unit:mi}', row: `{rank}\\t{name}\\t{distance}\\t${tokens[i % tokens.length]}` };
      const plain = format.hostLeaderboardCustom(x, f);
      expect(format.hostLeaderboardCustom(x, f, format.defaultExportContext())).toBe(plain);
      expect(format.hostLeaderboardCustom(x, f, format.defaultExportContext({ unit: 'km' }))).toBe(plain);
    }
  });

  it('map links: no options, {} and analysisLinks off, on the site given', () => {
    for (let i = 0; i < 40; i++) {
      const mode = (['point', 'line', 'circle'] as const)[i % 3];
      const t = generatedTargets(r, mode, 1 + (i % 4));
      const g = generation(mode);
      const plain = format.buildTargetsMapUrl(t, g, SITE);
      expect(format.buildTargetsMapUrl(t, g, SITE, {})).toBe(plain);
      expect(format.buildTargetsMapUrl(t, g, SITE, { analysisLinks: false })).toBe(plain);
    }
  });

  it('leaderboards: no options, {} and km, smart', () => {
    const defaults = [undefined, {}, { unit: 'km', precision: 'smart' }] as const;
    expect(DISTANCE_OPTIONS.slice(0, 3)).toEqual([...defaults]);
    for (let i = 0; i < 60; i++) {
      const res = resolver(r);
      const [c, p, m, t, d] = [closestResults(r), playerResults(r), combinations(r), teamResults(r), distanceResults(r)];
      const all = (o?: (typeof defaults)[number]) => [
        format.closestSingleDiscord(c, res, o),
        format.closestSingleTSV(c, res, o),
        format.closestMultiDiscord(p, res, o),
        format.closestMultiTSV(p, res, o),
        format.midpointSingleDiscord(m, res, o),
        format.midpointSingleTSV(m, res, o),
        format.midpointMultiDiscord(t, res, o),
        format.midpointMultiTSV(t, res, o),
        format.distanceDiscord(d, o),
        format.distanceTSV(d, o),
      ];
      const plain = [
        format.closestSingleDiscord(c, res),
        format.closestSingleTSV(c, res),
        format.closestMultiDiscord(p, res),
        format.closestMultiTSV(p, res),
        format.midpointSingleDiscord(m, res),
        format.midpointSingleTSV(m, res),
        format.midpointMultiDiscord(t, res),
        format.midpointMultiTSV(t, res),
        format.distanceDiscord(d),
        format.distanceTSV(d),
      ];
      for (const o of defaults) expect(all(o)).toEqual(plain);
    }
  });

  it('a site of its own: the same text with the public site swapped for it', () => {
    const own = 'https://example.invalid/site';
    for (let i = 0; i < 150; i++) {
      const mode = (['point', 'line', 'circle'] as const)[i % 3];
      const t = generatedTargets(r, mode);
      const m = announcementContent(api, r, tokens);
      const g = generation(mode);
      const e = extras(r);
      for (const analysisLinks of [false, true]) {
        const plain = format.renderAnnouncement(t, m, g, e, { analysisLinks, siteUrl: SITE });
        expect(format.renderAnnouncement(t, m, g, e, { analysisLinks, siteUrl: own })).toBe(plain.split(SITE).join(own));
      }
    }
  });
});

describe('E3: the exports', () => {
  it("are the format modules' runtime exports, without browser or kml parts", () => {
    // The export, announcement, formatter and leaderboard-formatter modules' exports, without
    // downloadBlob, downloadFile, downloadTSV (the browser half) or competitionKML (@tpg-kit/kml's),
    // and with paletteOnSite ({maplink}'s hint names the site's address, which the site passes).
    expect(Object.keys(format).sort()).toEqual([
      'DEFAULT_EXPORT_FORMAT',
      'DISCORD_SNIPPETS',
      'DISTANCE_FORMAT_DIM',
      'EXPORT_PRESETS',
      'EXPORT_SEPARATORS',
      'MESSAGE_VARIABLES',
      'SAMPLE_CIRCLE_TARGETS',
      'SAMPLE_EXPORT_ROWS',
      'SAMPLE_LINE_TARGETS',
      'SAMPLE_POINT_TARGETS',
      'TARGET_VARIABLES',
      'UNIT_DIM',
      'activeGroupValue',
      'announcementFormatValue',
      'announcementVariableFor',
      'applyAnnouncementFormat',
      'applyGroupOption',
      'areaLabel',
      'baseVariableName',
      'buildTargetsMapUrl',
      'buildToken',
      'closestMultiDiscord',
      'closestMultiTSV',
      'closestSingleDiscord',
      'closestSingleTSV',
      'coverageDiscord',
      'coverageTSV',
      'defaultExportContext',
      'describeAnnouncementToken',
      'describeToken',
      'detectDelimiter',
      'discordMention',
      'distanceAmountKm',
      'distanceDiscord',
      'distanceTSV',
      'exportFileMeta',
      'exportVariables',
      'gauntletDiscord',
      'gauntletTSV',
      'hostLeaderboardCustom',
      'hostLeaderboardKML',
      'isAnnouncementVariable',
      'isKnownVariable',
      'lineFor',
      'midpointMultiDiscord',
      'midpointMultiTSV',
      'midpointSingleDiscord',
      'midpointSingleTSV',
      'missingListedBy',
      'missingMentions',
      'ordinal',
      'paletteOnSite',
      'parseResultsArg',
      'parseUnit',
      'renderAnnouncement',
      'renderHeader',
      'renderRow',
      'renderTargetLine',
      'sampleTargetsFor',
      'splitDiscordMessages',
      'tokenParts',
      'tpgDiscord',
      'tpgTSV',
      'unknownAnnouncementTokens',
      'unknownTokens',
    ]);
  });
});

describe('E5: the registries stay the single source of tokens', () => {
  const messageBases = format.MESSAGE_VARIABLES.map((v) => v.token.slice(1, -1));
  const targetBases = format.TARGET_VARIABLES.map((v) => v.token.slice(1, -1));
  const exportBases = format.exportVariables('midpoint', { announcement: true }).map((v) => v.token.slice(1, -1));
  const names = [
    ...new Set([...messageBases, ...targetBases, ...exportBases, 'dist', 'pts', 'long', 'loc', 'url', 'area', 'date', 'nope', 'End', 'Round', 'podiums']),
  ];
  const full: format.AnnouncementExtras = {
    verifyUrl: 'https://example.invalid/verify/abc',
    roundNumber: 3,
    leaderboardSlug: 'cup-a',
    roundEnd: '2030-06-01T18:00',
    missingPlayers: [{ name: 'player-a' }],
    rows: rows(rng(102), 3),
  };
  const targets = [{ coord: { lat: 1.5, lng: 2.5 }, lineEnd: { lat: 3.5, lng: 4.5 } }];

  it('the announcement renderer replaces exactly the message variables', () => {
    for (const n of names) {
      const out = format.renderAnnouncement(targets, { template: `{${n}}`, targetLine: '{i}', resultLine: '{name}' }, generation('line'), full, {
        siteUrl: SITE,
      });
      expect([n, out !== `{${n}}`]).toEqual([n, messageBases.includes(n)]);
    }
  });

  it('the target line replaces exactly the target variables', () => {
    for (const n of names) {
      const out = format.renderTargetLine(targets[0], 0, { template: '', targetLine: `{${n}}` });
      expect([n, out !== `{${n}}`]).toEqual([n, targetBases.includes(n)]);
    }
  });

  it('the export renderer replaces exactly the registry variables and their aliases', () => {
    const row = rows(rng(103), 1)[0];
    for (const n of names) {
      const out = format.renderRow(`{${n}}`, row, { defaultUnit: 'km' });
      expect([n, out !== `{${n}}`]).toEqual([n, format.isKnownVariable(n)]);
    }
    for (const n of exportBases) expect(format.isKnownVariable(n)).toBe(true);
  });

  it('every message and target variable is known, and none warns', () => {
    for (const n of [...messageBases, ...targetBases]) expect(format.isAnnouncementVariable(n)).toBe(true);
    const all = [...format.MESSAGE_VARIABLES, ...format.TARGET_VARIABLES].map((v) => v.token).join(' ');
    expect(format.unknownAnnouncementTokens(all, all)).toEqual([]);
  });

  it('{verify} declares the fairDraw flag, and is the only flagged token', () => {
    const flagged = format.MESSAGE_VARIABLES.filter((v) => v.flag !== undefined);
    expect(flagged.map((v) => [v.token, v.flag])).toEqual([['{verify}', 'fairDraw']]);
    expect(format.TARGET_VARIABLES.filter((v) => v.flag !== undefined)).toEqual([]);
  });
});
