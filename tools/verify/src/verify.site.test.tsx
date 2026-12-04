// The page on a mock site, end to end: the site is installed with the mock
// backend, so the stored draw comes from the mock's fake Worker and the relays are asked with the site's
// fetch (siteFetch(), @tpg-kit/shell/api), which there is the mock backend's network. The mock's seeded
// draw (MockDraw1, drawn at the round its fake relays serve) verifies, and nothing reaches the real
// network: the global fetch here records every request and fails it, as a browser offline would.
// (One site per test file: a page installs one site, once. The Worker side is ui/shell's
// api/site-api.test.ts, where siteFetch() is the global fetch.)
import { createMemoryHistory, MemoryRouter } from '@solidjs/router';
import { installSite } from '@tpg-kit/shell';
import { render } from 'solid-js/web';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MOCK_CONTRACT_CODE } from '../../../packages/client/src/mock/seed';
import verify from './tool';
import { Verify } from './Verify';

vi.mock('@tpg-kit/map', async (importOriginal) => ({ ...(await importOriginal<object>()), ...(await import('./map-probe.test-utils')) }));

const leaked: string[] = [];

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      leaked.push(String(input));
      throw new TypeError('Failed to fetch');
    }),
  );
  installSite({ name: 'A mock site', description: 'For the verify page on the mock.', home: '/verify', nav: [], tools: [verify], backend: { kind: 'mock' } });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const text = () => document.body.textContent ?? '';
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe('on a mock site', () => {
  it(`verifies the mock's draw (?c=${MOCK_CONTRACT_CODE}) on the mock's relays, and asks the real network nothing`, async () => {
    const history = createMemoryHistory();
    history.set({ value: `/verify?c=${MOCK_CONTRACT_CODE}`, replace: true, scroll: false });
    const root = document.createElement('div');
    document.body.appendChild(root);
    const dispose = render(() => <MemoryRouter history={history} root={() => <Verify />} />, root);
    try {
      for (let i = 0; i < 5000 && !/Verified fair|Something doesn't add up|Couldn't reach drand/.test(text()); i++) await tick();
      expect(text()).toContain('Verified fair');
      expect(text()).not.toContain("Couldn't reach drand");
      // the relays agreed: the mock's four
      expect(text()).toMatch(/round \d+ agreed by 4 relays/);
      expect(leaked).toEqual([]);
    } finally {
      dispose();
      root.remove();
    }
  });
});
