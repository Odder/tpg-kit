// The Bribe Tracker's option: who the `{organiser}` verdicts name. The cup's
// organiser comes from the app's config with its data source; a fork without one gets "the
// organiser". The name goes in as it is, `$` and all (it's a replacement function, not a pattern).
import { describe, expect, it } from 'vitest';
import { computeAnalytics, computeBribeTracker } from './analytics';
import { goldenCups, seeded } from './golden.test-utils';

const cup = goldenCups()[1];
const analytics = computeAnalytics(cup.data, new Map(cup.data.players.map((p, i) => [p.name, cup.rows[i]])), cup.seeds);
const luck = cup.data.players.map((p, i) => ({ name: p.name, group: p.group, pct: (i % 23) / 22 }));
const run = (options?: { organiser?: string }) => seeded(7, () => computeBribeTracker(analytics, luck, options));

describe('computeBribeTracker: the organiser', () => {
  it('names the organiser the app passes, where the verdicts name them', async () => {
    const plain = await run();
    const named = await run({ organiser: 'host-a' });
    expect(named.map((b) => b.verdict.replaceAll('host-a', 'the organiser'))).toEqual(plain.map((b) => b.verdict));
    expect(named.filter((b) => b.verdict.includes('host-a')).length).toBeGreaterThan(0);
    expect(plain.some((b) => b.verdict.includes('{organiser}'))).toBe(false);
  });

  it('changes nothing else: the same entries, the same order, the same verdict picked', async () => {
    const strip = (bs: { verdict: string }[]) => bs.map(({ verdict: _v, ...rest }) => rest);
    expect(strip(await run({ organiser: 'host-b' }))).toEqual(strip(await run()));
    expect(await run({})).toEqual(await run());
  });

  it('puts the name in literally', async () => {
    const odd = await run({ organiser: "$& $1 $' <b>" });
    expect(odd.filter((b) => b.verdict.includes("$& $1 $' <b>")).length).toBeGreaterThan(0);
  });
});
