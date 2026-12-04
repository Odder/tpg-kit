// ShareModal on a site published somewhere else: the Shorten button's tooltip names where the installed
// site's short links live (shortLinkOrigin(): its shortLinks.origin, else its origin). On Cellery
// (share-modal.equivalence.test.tsx, Cellery's origin) it is the recorded tooltip, word for word:
// "Replace the long link with a short tpg.odder.dev/s/… URL".
import { installSite } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { play } from '../../../tooling/vitest/equiv.test-utils';
import ShareModal from './ShareModal';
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

const [first] = cases({ ShareModal, closest, analysis });

beforeAll(() => {
  installSite({
    name: 'Example TPG Tools',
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
    origin: 'https://tpg.example.org',
  });
});

describe('ShareModal on a site at https://tpg.example.org', () => {
  it('says the short link will be one of that site’s', async () => {
    const run = await play(first);
    const titles = run.frames.flatMap((f) => [...f.dom.matchAll(/title="(Replace the long link[^"]*)"/g)].map((m) => m[1]));
    expect(titles.length).toBeGreaterThan(0);
    expect(new Set(titles)).toEqual(new Set(['Replace the long link with a short tpg.example.org/s/… URL']));
  });
});
