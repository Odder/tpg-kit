// ShareModal against its recording: every case of share-modal.cases.test-utils.tsx, played on the modal
// (the site's shareFallback slot, ShareModal.tsx, with the stores it imports), must record exactly what
// the recording holds (__fixtures__/share-modal-goldens.json): the same body after every step, the same
// shortenings and copies, the same localStorage.
//
// The short link is the site's client's (siteApi().shortLinks.shorten); here it is the cases' shorten.
// The Shorten button's tooltip names where the site's short links live: the modal runs on a site with
// Cellery's name and origin, where it reads as recorded (share-modal.site-origin.test.tsx has another).
import { installSite } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  distinctFrames,
  firstDifference,
  fromGoldens,
  type Goldens,
  play,
  expectSource,
  goldenRecorder,
  recording,
  RUNS,
} from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/share-modal-goldens.json';
import ShareModal, { ShareModal as Named } from './ShareModal';
import { cases } from './share-modal.cases.test-utils';
import * as analysis from './stores/analysis';
import * as closest from './stores/closest';

vi.mock('@tpg-kit/shell/api', async () => {
  const { shorten } = await import('./share-modal.cases.test-utils');
  return {
    siteApi: () => ({ shortLinks: { shorten } }),
    siteFetch: () => {
      throw new Error('the ShareModal cases fetch nothing');
    },
  };
});

const goldens = goldenFile as unknown as Goldens;
const all = cases({ ShareModal, closest, analysis });
const recorder = goldenRecorder(import.meta.url, './__fixtures__/share-modal-goldens.json', { ids: all.map((c) => c.id), format: RUNS });

beforeAll(() => {
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the ShareModal tests.',
    home: '/analysis/proximity',
    nav: [],
    // One route for the site's home; the tool's start() (the filter's restore) isn't what this is about.
    tools: [
      {
        id: 'proximity',
        title: 'Proximity',
        description: 'The home route.',
        status: 'stable',
        routes: [{ path: '/analysis/proximity', name: 'analysis', component: () => Promise.resolve({ default: () => null }) }],
      },
    ],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
    origin: 'https://tpg.odder.dev',
  });
});

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual({
      'solid-js': '1.9.10',
      jsdom: '25.0.1',
      'vite-plugin-solid': '2.11.10',
      vitest: '4.0.16',
      'babel-preset-solid': '1.9.10',
      '@solidjs/router': '0.15.4',
    });
  });

  it('hold one recording per case, no more and no fewer', () => {
    expect(Object.keys(goldens.cases)).toEqual(all.map((c) => c.id));
  });
});

describe.skipIf(recording())("the slot's component", () => {
  it('is the modal, as the default export the shell loads and as the named one', () => {
    expect(ShareModal).toBe(Named);
  });
});

describe('the modal offers, builds, shortens and copies the link as recorded', () => {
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
