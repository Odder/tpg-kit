// The bot store against its recording. Every case in bot.cases.test-utils.ts must give exactly the
// recorded lines (__fixtures__/bot-goldens.json): what each call returned, and after each step the
// host database's records, the requests and the fake bot's rounds and every action it was asked, with
// its body and answer.
//
// The site is the case's (site-cases.test-utils.ts): the shell's api, auth and flags read it here. Its
// origin is https://tpg.odder.dev, which the announcements' links start with (D60). The land check is
// the store cases' ("north of the equator is land").
import { describe, expect, it, vi } from 'vitest';
import { goldenRecorder, recording, withoutMeta } from '../../../../tooling/vitest/goldens.test-utils';
import goldens from './__fixtures__/bot-goldens.json';
import { connectSite } from '../site-cases.test-utils';
import { playOnSite } from '../site-cases.test-utils';
import { type BotModules, botCases, botWorld } from './bot.cases.test-utils';
import { stamps } from '../engine-stamps.test-utils';
import { SCORING_ENGINE } from '@tpg-kit/scoring';

vi.mock('@tpg-kit/shell/api', async (importOriginal) => {
  const { caseSite } = await import('../site-cases.test-utils');
  return {
    ...(await importOriginal<object>()),
    siteApi: () => caseSite().api,
    siteServers: () => caseSite().servers,
    siteOrigin: () => 'https://tpg.odder.dev',
  };
});
vi.mock('@tpg-kit/shell/auth', async (importOriginal) => {
  const { caseSite } = await import('../site-cases.test-utils');
  return {
    ...(await importOriginal<object>()),
    isAuthenticated: () => !!caseSite().user,
    currentUser: () => caseSite().user,
    // The board's token and server, for the second case.
    ensureFreshToken: () => caseSite().control.getToken(),
    memberServerLabel: (labelOrId: string | null | undefined) => caseSite().servers.serverLabel(labelOrId),
  };
});
vi.mock('@tpg-kit/shell/flags', async (importOriginal) => {
  const { caseSite } = await import('../site-cases.test-utils');
  return { ...(await importOriginal<object>()), flagEnabled: (name: string) => caseSite().flags[name] ?? false };
});
// The location identifier: a made-up place for each coordinate (the second case).
vi.mock('@tpg-kit/import', async (importOriginal) => {
  const s = await import('../publishing.site.test-utils');
  return { ...(await importOriginal<object>()), preloadBoundaries: s.preloadBoundaries, identifyLocationsBatch: s.identifyLocationsBatch };
});
vi.mock('@tpg-kit/shell/settings', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isPointOnLand: (lat: number, _lng: number) => lat >= 0,
}));

const cases = botCases();
const recorded = goldens as unknown as Record<string, string[]>;
const recorder = goldenRecorder(import.meta.url, './__fixtures__/bot-goldens.json', { ids: cases.map((c) => c.name) });

async function load(): Promise<BotModules> {
  vi.resetModules();
  connectSite(await import('@tpg-kit/client'));
  return {
    host: await import('./host'),
    bot: await import('./host-bot'),
    live: await import('../lib/leaderboard/live-setup'),
    republish: await import('../lib/leaderboard/republish'),
  };
}

describe('the bot store matches its recording', () => {
  it.skipIf(recording())('has a golden for every case and a case for every golden', () => {
    expect(Object.keys(withoutMeta(recorded)).sort()).toEqual(cases.map((c) => c.name).sort());
    expect(cases.length).toBe(2);
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const got = await playOnSite(c, load, botWorld());
    if (!recorder.record(c.name, got)) expect(got).toEqual(recorded[c.name]);
  });
});

describe.skipIf(recording())('the engine a locked round names (D50), which the golden leaves out', () => {
  it('a round the host locks names this engine where it is stored, and so does its round on the boards it bakes', () => {
    // engine-stamps.test-utils.ts takes each off what the cases write and keeps it here: the golden doesn't follow the engine's version.
    expect([...new Set(stamps.map((s) => s.in))].sort()).toEqual(['record', 'snapshot']);
    for (const s of stamps) expect(s.engine, s.in).toEqual(SCORING_ENGINE);
  });
});
