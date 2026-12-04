// The board on a site without the verifier, and not a dev build: D45's amendment and the demo boards'
// gate. The links to a draw ask link('verify:verify') and get null, so each keeps its words, shown as
// text (an <a> with no href); and a demo-* slug isn't a demo off a dev build (the site's `dev`): the
// Worker answers, and it has no such board. The equivalence test has the site with the verifier, in a
// dev build.
import { describe, expect, it, vi } from 'vitest';
import { play } from '../../../tooling/vitest/equiv.test-utils';
import { boardCases } from './board.cases.test-utils';
import { tabCases } from './board.tabs.cases.test-utils';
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

const all = [...boardCases(portKit(Leaderboard)), ...tabCases(portKit(Leaderboard))];
const run = async (id: string) => grouped(await play(all.find((c) => c.id === id)!, { channels: CHANNELS }));
/** The anchors with these words, as serialised: their opening tag. */
const anchorsFor = (dom: string, words: string) => {
  const lines = dom.split('\n');
  return lines.flatMap((l, i) => (lines[i + 1]?.trim() === `"${words}"` && l.trim().startsWith('<a ') ? [l.trim()] : []));
};

onTheTestSite([], { dev: false });

describe('on a site without the verifier', () => {
  it('a round drawn fairly keeps "verify draw ↗" as text', async () => {
    const dom = (await run('scored-cup finished: the rounds, their breakdowns and the verify link')).frames[1].dom;
    expect(dom).not.toContain('/verify');
    const [a] = anchorsFor(dom, 'verify draw ↗');
    expect(a).toBeDefined();
    expect(a).not.toContain('href=');
  });

  it('the countdown keeps "See the setup ↗" as text', async () => {
    const dom = (await run('the next round draws in three hours: the countdown and the setup’s link')).frames[1].dom;
    expect(dom).not.toContain('/verify');
    expect(anchorsFor(dom, 'See the setup ↗')[0]).not.toContain('href=');
  });

  it('a draw it can’t read keeps "Watch the draw ↗" as text', async () => {
    const dom = (await run('past the draw time, the contract unreadable: watch the draw')).frames[1].dom;
    expect(dom).not.toContain('/verify');
    expect(anchorsFor(dom, 'Watch the draw ↗')[0]).not.toContain('href=');
  });

  it('a drawn round keeps "verify" as text beside its targets', async () => {
    const dom = (await run('past the draw time: the board draws the round itself from drand')).frames[1].dom;
    expect(dom).toContain('Next round');
    expect(dom).not.toContain('/verify');
    expect(anchorsFor(dom, 'verify')[0]).not.toContain('href=');
  });
});

describe('on a site without the verifier: the Map tab', () => {
  it('a round drawn fairly keeps "Verify ↗" as text under its map', async () => {
    // scored-cup's round 3 was drawn fairly, and the Map tab opens on the latest round.
    const dom = (await run('scored-cup: the Map tab: a point’s menu carries its breakdown, and the row the host changed by hand carries none')).frames[1].dom;
    expect(dom).not.toContain('/verify');
    const [a] = anchorsFor(dom, 'Verify ↗');
    expect(a).toBeDefined();
    expect(a).not.toContain('href=');
  });
});

describe('off a dev build', () => {
  it('a demo-* slug is no demo: the Worker has no such board', async () => {
    const r = await run('the demo board (a dev build): demo-big’s overview, sixty players');
    expect(r.frames[1].dom).toContain('"Not found"');
    expect(r.log).toContain('request GET /leaderboards/demo-big 404');
  });
});
