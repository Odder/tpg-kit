// The board on a site with another name: its footer, "Made with … by <the site>", names the installed
// site. On Cellery (board.equivalence.test.tsx) it reads "by Cellery's TPG Tools".
import { describe, expect, it, vi } from 'vitest';
import { play } from '../../../tooling/vitest/equiv.test-utils';
import { boardCases } from './board.cases.test-utils';
import { grouped } from './cases.test-utils';
import { CHANNELS, onTheTestSite, portKit } from './equivalence.test-utils';
import { Leaderboard } from './Leaderboard';

vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2030, 2, 14, 12, 0, 0));
});
vi.mock('@tpg-kit/shell/api', async () => (await import('./boards.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/shell/auth', async (o) => (await import('./boards.mocks.test-utils')).authMock(await o()));
vi.mock('@tpg-kit/shell/sources', async (o) => (await import('./boards.mocks.test-utils')).sourcesMock(await o()));
vi.mock('@tpg-kit/shell/tracker', async (o) => (await import('./boards.mocks.test-utils')).trackerMock(await o()));
vi.mock('@tpg-kit/geo-wasm', async (o) => (await import('./boards.mocks.test-utils')).wasmMock(await o()));
vi.mock('@tpg-kit/shell/markdown', async () => (await import('./boards.mocks.test-utils')).markdownMock());
vi.mock('maplibre-gl', async () => (await import('./boards.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./boards.mocks.test-utils')).mapMock(await o()));
vi.mock('@tpg-kit/import', async (o) => (await import('./boards.mocks.test-utils')).importMock(await o()));
vi.mock('@tpg-kit/geocoder', async (o) => (await import('./boards.mocks.test-utils')).geocoderMock(await o()));

const [first] = boardCases(portKit(Leaderboard));

onTheTestSite([], { name: 'Example TPG Tools' });

describe('the board on a site named Example TPG Tools', () => {
  it('says it was made by that site', async () => {
    const dom = grouped(await play(first, { channels: CHANNELS })).frames[1].dom;
    const lines = dom.split('\n').map((l) => l.trim());
    const at = lines.indexOf('"Made with"');
    expect(at).toBeGreaterThan(-1);
    expect(lines.slice(at, at + 8)).toContain('"Example TPG Tools"');
    expect(dom).not.toContain('Cellery');
  });
});
