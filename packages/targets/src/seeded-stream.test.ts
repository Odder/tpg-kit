// E4: the test helper's stream is Fair Draw's. Per label, the first four draws (their 53 bits in
// hex, written a-p) and a digest of the first 2000, as the recorded Fair Draw's
// createSeededRng(sha256(utf8(label))) gives them (with @noble/hashes 2.2.0).

import { describe, expect, it } from 'vitest';
import { STREAM_LABELS, streamPins } from './golden.test-utils';
import { createSeededRng, sha256, utf8 } from './seeded-stream.test-utils';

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

describe('the seeded stream', () => {
  it('matches the recorded Fair Draw stream for every label', () => {
    expect(Object.keys(PINNED)).toEqual(STREAM_LABELS);
    expect(streamPins((label) => createSeededRng(sha256(utf8(label))))).toEqual(PINNED);
  });

  it('refuses a seed that is not a multiple of 32 bytes', () => {
    expect(() => createSeededRng(new Uint8Array(31))).toThrow(/multiple of 32 bytes/);
    expect(() => createSeededRng(new Uint8Array(0))).toThrow(/multiple of 32 bytes/);
  });
});
