// What ties @tpg-kit/targets' test helper to the real stream. The generator's tests in targets
// draw from src/seeded-stream.test-utils.ts there (createSeededRng, sha256 and utf8 written again
// with Node's SHA-256), because targets can't depend on this package. Here the helper, which
// targets exports for tests only as ./testing/seeded-stream, is checked against this package's
// own stream, and both against the recorded Fair Draw draws as targets' seeded-stream.test.ts
// pins them.

import { createSeededRng as helperRng, sha256 as helperSha256, utf8 as helperUtf8 } from '@tpg-kit/targets/testing/seeded-stream';
import { describe, expect, it } from 'vitest';
import { digest, LABELS } from './golden.test-utils';
import { createSeededRng, sha256, utf8 } from './index';

function mulberry32(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const bytes = (rng: () => number, n: number): Uint8Array => Uint8Array.from({ length: n }, () => Math.floor(rng() * 256));

// targets' STREAM_LABELS and the draws its seeded-stream.test.ts pins for them, copied: per label,
// the first four draws (their 53 bits in hex, written a-p) and a digest of the first 2000, as
// the recorded createSeededRng(sha256(utf8(label))) gives them.
const STREAM_LABELS = ['golden-a', 'golden-b', 'pole-spread', 'pin-test', 'archipelago', 'region-lines', 'region-lines-v2', 'region-exact', ''];
const PINNED: Record<string, string[]> = {
  'golden-a': ['fakbalhekgjdo', 'mglgkbnjimeij', 'oblilcppcpiod', 'beobjomfadofib', 'khkliaecbkejefbfdjbfbinpjenblnpdkkoadelpfakcffmciiejcbhppfgckdff'],
  'golden-b': ['bckljhjcijdbje', 'keplppmcjbapf', 'pkbeifomdkipg', 'bjpmaoimbhmlph', 'cfomcjhbeecnkkgennikgmoamecocpheonfengnbmabnfjmhdlnojnnkniecbgob'],
  'pole-spread': ['bfjlepkejiaakf', 'feikhglcfkoeo', 'blaobfjkcbakac', 'bfagdmnaahgaba', 'kchinggcpjegjmefpflcjgpcjifdflljhnlmodklooemjidadhjfkpgclncejnbi'],
  'pin-test': ['bbjpdaoicofjjm', 'nnnpjlppikppf', 'bbmdjigmaeiihi', 'bpcjkkcnedjfcm', 'cefdlebhnimekghjoobjmmenggfjalfpjeahdffejklibdlflbhjjbinjfdicgah'],
  'archipelago': ['dcajjghegfggp', 'kkjeoajcolnke', 'bgmejflkgpgafe', 'kikgfebcdphmi', 'dpigckjjhmefaibohbnnacmdbbdicifnnnfiagienkmbaeflhafaejlfmliadgad'],
  'region-lines': ['baadipiaihffpb', 'blohiljpidepfb', 'jcbibihnlole', 'medmkpephhhkp', 'nehaadojbkjigkgelpehphfgncjnkokbgggpmjnmeellhbcbcicfdppgiaolokej'],
  'region-lines-v2': [
    'cignnhkndkoke',
    'bofafoodkhgdgh',
    'bmonekjmompemn',
    'bfdelihjdadkpl',
    'cfilhhkhkhiokieiphbfigbojbgdgnlbmjaekmiphcbjonmjikjhiedeooijaenl',
  ],
  'region-exact': ['fpkcchfmomofi', 'bkbbpphajieaol', 'omlfcpkegegnc', 'ekdkonmaoajfm', 'cehogbngloallagfgcgiidhoemboiiaciogmcpfgmmihobmeilhobpmidmgijgnl'],
  '': ['bkhhpndbnbodjn', 'bccmcjakikndee', 'boloikbbknfgia', 'lhaofgpghfafa', 'cfaaoieggkngpjlgecpjjhaeodpdihbfhghaeahgoioimacgniiopngjhfhjlfao'],
};

function streamPins(make: (label: string) => () => number): Record<string, string[]> {
  const letters = (x: number) => (x * 2 ** 53).toString(16).replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
  const out: Record<string, string[]> = {};
  for (const label of STREAM_LABELS) {
    const rng = make(label);
    const draws = Array.from({ length: 2000 }, () => rng());
    out[label] = [...draws.slice(0, 4).map(letters), digest(JSON.stringify(draws))];
  }
  return out;
}

describe("targets' seeded-stream helper is Fair Draw's stream", () => {
  it('draws what this package draws, over seeds of 32 to 800 bytes', () => {
    const rng = mulberry32(32);
    let draws = 0;
    for (const len of [32, 32, 32, 64, 64, 96, 128, 800]) {
      for (let k = 0; k < 8; k++) {
        const seed = bytes(rng, len);
        const a = createSeededRng(seed);
        const b = helperRng(seed);
        const left = Array.from({ length: 2500 }, () => a());
        const right = Array.from({ length: 2500 }, () => b());
        expect(right).toEqual(left);
        draws += left.length;
      }
    }
    expect(draws).toBe(160_000);
  });

  it('hashes and encodes as this package does', () => {
    const rng = mulberry32(256);
    for (let n = 0; n < 400; n++) {
      const data = bytes(rng, n);
      expect(helperSha256(data)).toEqual(sha256(data));
    }
    for (const label of LABELS) expect(helperUtf8(label)).toEqual(utf8(label));
  });

  it('refuses the same seeds with the same words', () => {
    for (const n of [0, 1, 31, 33, 63, 65]) {
      const real = (() => {
        try {
          createSeededRng(new Uint8Array(n));
          return null;
        } catch (e) {
          return (e as Error).message;
        }
      })();
      expect(real).not.toBeNull();
      expect(() => helperRng(new Uint8Array(n))).toThrow(real as string);
    }
  });

  it('matches the recorded Fair Draw draws that targets pins, both of them', () => {
    expect(Object.keys(PINNED)).toEqual(STREAM_LABELS);
    expect(streamPins((label) => createSeededRng(sha256(utf8(label))))).toEqual(PINNED);
    expect(streamPins((label) => helperRng(helperSha256(helperUtf8(label))))).toEqual(PINNED);
  });
});
