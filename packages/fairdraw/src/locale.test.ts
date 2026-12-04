// Fair Draw under other default locales, on the real map. Each case re-imports the package
// with another default forced (default-locale.test-utils.ts' forceDefaultLocale: String#
// localeCompare, Number#toLocaleString and Intl.Collator), so the Natural Earth list is loaded and
// sorted afresh, as on a machine with that default.
//
// - tpg-gen.v5 contracts keep the file's country order: their draws are the same under every locale.
// - v1–v4 contracts sort by name under the default locale, as they were drawn: on en-US and the
//   locales that order the names like it (da, de, en-DK) they draw what they always drew; under cs
//   and lt the lines over land come out differently. That's the known limit (README) v5 removes.
// - Both orders of countries-10m.geojson are pinned: a tripwire for a change to geo's name table or
//   to the engine's collation data.
//
// Draw digests here cover the targets only (describe's words follow the locale on purpose). The
// pins come from this package's own code: v5's, and the v1–v4 ones are what it draws on an
// en-US machine, the same draws replay.test.ts ties to the recording (checked below as well).

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { forceDefaultLocale } from './default-locale.test-utils';
import { ALGOS, type FairdrawApi, type FetchApi, REPLAY_ROUNDS, V5, digest, drawBeacons, replaySection } from './golden.test-utils';

const file = readFileSync(new URL('../node_modules/@tpg-kit/geodata/data/countries-10m.geojson', import.meta.url)).toString('utf8');

// replay.test.ts' pins: the recorded digests for the replayed rounds (as v4 contracts).
const REPLAY_PINS: Record<string, string> = {
  'land lines': 'apfhnedjbjilgcnkbaocalnflfeemkagfbebdgddkaenkppfknnhcjjdmeojajhf',
  'countries points': 'lkhcbciobhjilmodeikabmbgnnnbjgbahdhpekbaliomeffglpfmmdmenlamkjpa',
  'water circles': 'foibcenijanipfpfnacbehkpebnngbeaieokbicpodomhgdemlknlckhomenphja',
  'world big round': 'apnokchfieikfjdegbmhelfjifdehnojkgcdabmojaheiipbokfgilingnglmgbj',
};

const PINS = {
  // The Natural Earth list: [key, name, bbox] per area, in the file's order and sorted by name on en-US.
  order: {
    file: 'bambjbfnifpncgdlgnljfocneianfdeklimnpnnejkiecbjlbheojjagnpbalkke',
    byName: 'hjfbafaiomfijebllfjmalmafbimaloopkkpecjgkcfadfapfciaopkiogjiploh',
  },
  v5: {
    'land lines': 'cnjcnbbjgibjfngoaikebloifcnmlkdjmohjpepcckfdemdcodoepknbmhkoekcf',
    'countries points': 'hlmbobbdcoomnlcpohkcoffgcokhhkhkeofdninbfbopihjnkkhcgdbkgfmjelia',
    'water circles': 'inppiohedojgbbgbgnigejoldbdahaklpoiapjkooemndbjanjnihjakcofenoka',
    'world big round': 'fmndigaccalpkjecgefhjoocjielfnghbdojgifconiemaliiokljnnfnacedfgg',
  } as Record<string, string>,
  old: {
    'tpg-gen.v1': {
      'land lines': 'ohclgfikehhkacmkjcpbiklofkoaieihhnnemcdkicdmdehmnmdkgnfagdcndhjg',
      'countries points': 'dbnkkhoigjohnhgjlbhmbggbeehpbijmlnfmncnlelhglcjcfoolcfadaldljhce',
      'water circles': 'fooejjaegagbofjcjdmagfdpgpdgkkmodglcjpbhokpinbadoegmdfnmhogmfmbc',
      'world big round': 'mohnlpcdlpamkfhfnjhdppaleelohbgniadedpfpcaonjbfeeooojgkcijinommm',
    },
    'tpg-gen.v2': {
      'land lines': 'pdmnleklendaeepddbbjeggdpnepldklinaplchfnccddplbjnaodljchpkphclm',
      'countries points': 'ecllodmlppdmnjncnjohjeekfojigjpbljbdipbjfekheibfoknededpokcleppb',
      'water circles': 'glplocnonngebhmmjeimnmoakgkkmapjojafnacnlglbfapcngpomoldobljcdnf',
      'world big round': 'cncidplhleiklicclgcfbhpbhidpaakaamobknaeblepefoaiefllbkjfbpcdbig',
    },
    'tpg-gen.v3': {
      'land lines': 'poeafebilohjmpdcjigflhpjohfodnlkeihaiikjmffpkhdodlbhkhmaenbkhdfb',
      'countries points': 'pcphikmlolnbpckffakipnjjigijbimpgpfpdmodenkhjjphebjehelfhndcdeco',
      'water circles': 'mghiilkcjejljcdbofdbcagdfendcpabdpahkiakffcaodlblgjbjolafpkjbcjj',
      'world big round': 'aeoapkllonjagoegdmkkefheigojipcjfgdobofmcfjcdodnekokhhjjhihihoia',
    },
    'tpg-gen.v4': {
      'land lines': 'gahjcdkhjplmempimmjfkafdopldbcepckijhdbglfklgablpjbnakgonjchmcff',
      'countries points': 'fohpjanekhonkljmcnhlfldmchddgolflaebaalebjdhiakcjbbmmfkneloojkao',
      'water circles': 'cidbbgmdpkbeapfaiodpdbahkjamflgapnmjepglnfjmfldjefnhddfodckjgaol',
      'world big round': 'eemcfofafhielodedofdjncfifpppjmajihlnnmdkchnmiammdoppiclgalocanh',
    },
  } as Record<string, Record<string, string>>,
};

/** Locales whose default collation orders the Natural Earth names like en-US. */
const SAME_AS_EN = ['en-US', 'da', 'de', 'en-DK'];
/** Locales that order them differently (cs and lt: 57 and 163 positions; haw, th, POSIX). */
const DIFFERENT = ['cs', 'lt', 'haw', 'th', 'en-US-u-va-posix'];

type Areas = { key: string; name: string; bbox: number[] }[];
const listDigest = (list: Areas) => digest(JSON.stringify(list.map((a) => [a.key, a.name, a.bbox])));

/** Everything the package does under `tag`, freshly imported: the two orders and every replayed round's targets per algorithm. */
async function drawUnder(tag: string) {
  const restore = forceDefaultLocale(tag);
  try {
    vi.resetModules();
    const fairdraw = (await import('./index')) as FairdrawApi;
    const targets = await import('@tpg-kit/targets');
    targets.setBoundariesLoader(async () => JSON.parse(file));
    const order = {
      file: listDigest(await targets.loadNaturalEarthAreas('file')),
      byName: listDigest(await targets.loadNaturalEarthAreas('by-name')),
    };
    const byAlgo: Record<string, Record<string, string>> = {};
    for (const algo of [...ALGOS, V5]) {
      byAlgo[algo] = {};
      for (const round of REPLAY_ROUNDS) {
        const contract = { ...fairdraw.buildContract({ drawTimeUtc: round.drawTimeUtc, seed: round.seed, generation: round.generation }), algo };
        byAlgo[algo][round.name] = digest(JSON.stringify(await fairdraw.runContract(contract, drawBeacons(fairdraw, contract, round.name))));
      }
    }
    const { [V5]: v5, ...old } = byAlgo;
    return { order, v5, old };
  } finally {
    restore();
  }
}

describe('Fair Draw under other default locales', () => {
  it.each(SAME_AS_EN)('%s: every contract draws what it draws on en-US', async (tag) => {
    expect(await drawUnder(tag)).toEqual({ order: PINS.order, v5: PINS.v5, old: PINS.old });
  });

  it.each(DIFFERENT)('%s: v5 contracts draw the same; the by-name order differs', async (tag) => {
    const got = await drawUnder(tag);
    expect({ file: got.order.file, v5: got.v5 }).toEqual({ file: PINS.order.file, v5: PINS.v5 });
    expect(got.order.byName).not.toBe(PINS.order.byName);
  });

  it.each(['cs', 'lt'])('%s: v1–v4 lines over land draw differently (the known limit), the rest as on en-US', async (tag) => {
    const { old } = await drawUnder(tag);
    for (const algo of ALGOS) {
      expect(old[algo]['land lines'], algo).not.toBe(PINS.old[algo]['land lines']);
      const { 'land lines': _, ...rest } = old[algo];
      const { 'land lines': __, ...pinned } = PINS.old[algo];
      expect(rest, algo).toEqual(pinned);
    }
  });

  it('en-US: the replayed v4 rounds give the recorded digests', async () => {
    const restore = forceDefaultLocale('en-US');
    try {
      vi.resetModules();
      const fairdraw = (await import('./index')) as typeof import('./index');
      const targets = await import('@tpg-kit/targets');
      targets.setBoundariesLoader(async () => JSON.parse(file));
      const net: FetchApi = {
        fetchRound: (round, options, fetch) => fairdraw.fetchRound(round, { ...options, fetch }),
        fetchRoundWithWait: (round, options, fetch) => fairdraw.fetchRoundWithWait(round, { ...options, fetch }),
        fetchContractBeacon: (contract, opts, fetch) => fairdraw.fetchContractBeacon(contract, { ...opts, fetch }),
      };
      expect((await replaySection(fairdraw, net)).digests).toEqual(REPLAY_PINS);
    } finally {
      restore();
    }
  });
});
