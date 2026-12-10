// link() and the shell's toolPath (D47), on a site installed once here.
//
// link('<tool>:<route name>', params) fills the route's :params and puts the rest in the query; null
// when the site doesn't ship the tool; throws on an unknown route name or a missing parameter.
// toolPath puts the analysisLinks flag over @tpg-kit/links' pure toolPath: against its golden,
// every case of tool-link.cases.test-utils.ts with the flag off and on
// (__fixtures__/tool-link-goldens.json).
import { toolPath as pureToolPath } from '@tpg-kit/links';
import { createMemo, createRoot, flush } from 'solid-js';
import { describe, expect, it } from 'vitest';
import { goldenRecorder, recording, withoutMeta } from '../../../tooling/vitest/goldens.test-utils';
import goldens from './__fixtures__/tool-link-goldens.json';
import { setFlagOverride } from './flags/state';
import { link, toolLinkOptions, toolPath } from './link';
import { installSite } from './site';
import { TOOL_LINK_CASES } from './tool-link.cases.test-utils';
import type { SiteConfig, ToolManifest } from './types';

const page = () => Promise.resolve({ default: () => null });
const tool = (id: string, routes: [path: string, name?: string][]): ToolManifest => ({
  id,
  title: id,
  description: `The ${id} tool.`,
  status: 'stable',
  routes: routes.map(([path, name]) => ({ path, component: page, ...(name === undefined ? {} : { name }) })),
});

const SITE: SiteConfig = {
  name: 'Link site',
  description: 'For the link tests.',
  home: '/games',
  nav: [],
  tools: [
    tool('games', [
      ['/games', 'overview'],
      ['/games/players/:id', 'player'],
      ['/games/:id/:tab?', 'game'],
    ]),
    tool('csv', [['/csv/editor'], ['/csv/community/:id', 'community']]),
    tool('docs', [['/docs/*rest', 'docs']]),
    tool('plain', [['/plain']]),
    tool('empty', []),
  ],
  backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
};

describe('link() before the site is installed', () => {
  it('throws, as the site install’s other readers do', () => {
    expect(() => link('games:player', { id: 'p-1' })).toThrow(/no site is installed yet/);
  });
});

describe('link()', () => {
  it('installs', () => {
    installSite(SITE);
  });

  it('fills the route’s parameters and puts the rest in the query, in their order', () => {
    expect(link('games:player', { id: 'p-1' })).toBe('/games/players/p-1');
    expect(link('games:player', { season: 2, id: 'p-1', live: true })).toBe('/games/players/p-1?season=2&live=true');
    expect(link('csv:community', { id: 7 })).toBe('/csv/community/7');
    expect(link('games:overview')).toBe('/games');
    expect(link('games:overview', { q: 'a b', s: 'x&y=z' })).toBe('/games?q=a+b&s=x%26y%3Dz');
  });

  it('encodes each parameter, and leaves out query values that are null or undefined', () => {
    expect(link('games:player', { id: 'a/b c?' })).toBe('/games/players/a%2Fb%20c%3F');
    expect(link('games:player', { id: 'p-1', a: null, b: undefined, c: '' })).toBe('/games/players/p-1?c=');
  });

  it('leaves an optional parameter out when it isn’t given', () => {
    expect(link('games:game', { id: 'g-1' })).toBe('/games/g-1');
    expect(link('games:game', { id: 'g-1', tab: 'rounds' })).toBe('/games/g-1/rounds');
    expect(link('games:game', { id: 'g-1', tab: null, round: 3 })).toBe('/games/g-1?round=3');
  });

  it('gives a splat its value’s segments, each encoded', () => {
    expect(link('docs:docs', { rest: 'guides/getting started' })).toBe('/docs/guides/getting%20started');
    expect(link('docs:docs')).toBe('/docs');
  });

  it('takes a tool’s first route when given only the tool', () => {
    expect(link('plain')).toBe('/plain');
    expect(link('games', { q: 1 })).toBe('/games?q=1');
  });

  it('is null when the site doesn’t ship the tool', () => {
    expect(link('proximity:home', { s: 'x' })).toBeNull();
    expect(link('proximity')).toBeNull();
    expect(link('')).toBeNull();
  });

  it('throws on a route name the tool doesn’t have, naming the ones it has', () => {
    expect(() => link('games:players')).toThrow('link("games:players"): tool "games" has no route named "players" (its names: "overview", "player", "game")');
    expect(() => link('plain:home')).toThrow('tool "plain" has no route named "home" (its names: none)');
    expect(() => link('games:')).toThrow('has no route named ""');
    expect(() => link('empty')).toThrow('link("empty"): tool "empty" has no routes');
  });

  it('throws on a parameter the route needs and wasn’t given', () => {
    expect(() => link('games:player')).toThrow('link("games:player"): the route "/games/players/:id" needs "id"');
    expect(() => link('games:player', { id: null })).toThrow('needs "id"');
    expect(() => link('games:player', { id: '' })).toThrow('needs "id"');
    expect(() => link('games:game', { tab: 'rounds' })).toThrow('needs "id"');
  });
});

describe('toolPath: the analysisLinks flag over the pure toolPath, as recorded', () => {
  const recorded = { cases: goldens as unknown as Record<string, { off: string; on: string }> };
  const recorder = goldenRecorder(import.meta.url, './__fixtures__/tool-link-goldens.json', { ids: TOOL_LINK_CASES.map((c) => c.name) });

  it.skipIf(recording())('has a golden for every case', () => {
    expect(Object.keys(withoutMeta(recorded.cases))).toEqual(TOOL_LINK_CASES.map((c) => c.name));
  });

  it.each(TOOL_LINK_CASES.map((c) => [c.name, c] as const))('%s', (name, c) => {
    // A flag's change shows at Solid's next flush: each read here comes after one.
    setFlagOverride('analysisLinks', null);
    flush();
    expect(toolLinkOptions()).toEqual({ analysisLinks: false });
    const off = toolPath(c.state, c.shape);
    setFlagOverride('analysisLinks', true);
    flush();
    expect(toolLinkOptions()).toEqual({ analysisLinks: true });
    const on = toolPath(c.state, c.shape);
    setFlagOverride('analysisLinks', false);
    flush();
    const offAgain = toolPath(c.state, c.shape);
    setFlagOverride('analysisLinks', null);
    flush();
    expect(offAgain).toBe(off);
    if (recorder.record(name, { off, on })) return;
    expect(off).toBe(recorded.cases[name]?.off);
    expect(on).toBe(recorded.cases[name]?.on);
  });

  it('is the pure one with the flag passed in, and follows the flag reactively', () => {
    const [c] = TOOL_LINK_CASES;
    if (!c) throw new Error('no case');
    // The memo is made under a root; the flag is flipped outside it (a scope may not write), and the
    // memo follows at the flush.
    const { path, dispose } = createRoot((dispose) => ({ path: createMemo(() => toolPath(c.state, c.shape)), dispose }));
    expect(path()).toBe(pureToolPath(c.state, c.shape, { analysisLinks: false }));
    setFlagOverride('analysisLinks', true);
    flush();
    expect(path()).toBe(pureToolPath(c.state, c.shape, { analysisLinks: true }));
    setFlagOverride('analysisLinks', null);
    flush();
    expect(path()).toBe(pureToolPath(c.state, c.shape));
    dispose();
  });
});
