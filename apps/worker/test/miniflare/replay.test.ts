// The Worker replayed (T-095, replay-cases.test-utils.ts): the random request sequences on the Worker,
// held to their recording (__fixtures__/replay-goldens.json): every request's status, compared headers
// and body, and the bucket after each sequence.
import { beforeAll, describe, expect, it } from 'vitest';
import { expectSource, goldenRecorder, recording } from '../../../../tooling/vitest/goldens.test-utils';
import goldenFile from '../__fixtures__/replay-goldens.json';
import { buildWorker } from './build.test-utils';
import { type Played, playAll, ROUTES, randomSeed, routeOf, SEQUENCES, STEPS, sequences } from './replay-cases.test-utils';

const golden = goldenFile as unknown as { source: string; sequences: Played[] };
let played: Played[];
/** The Worker's sequences, recorded whole (the first test, in record mode). */
const recorder = goldenRecorder(import.meta.url, '../__fixtures__/replay-goldens.json');

beforeAll(async () => {
  played = await playAll((_, index) => buildWorker({ random: randomSeed(index) }));
}, 300_000);

describe('the Worker replayed (Miniflare)', () => {
  it('the golden holds every sequence, each of its full length', () => {
    if (recorder.recordAll({ sequences: played })) return;
    expectSource(golden.source);
    expect(golden.sequences.length).toBe(SEQUENCES);
    expect(sequences().map((s) => s.length)).toEqual(golden.sequences.map((s) => s.answers.length));
    expect(golden.sequences.every((s) => s.answers.length === STEPS)).toBe(true);
  });

  it.skipIf(recording())('gives every answer the golden holds, and leaves every bucket as it did', () => {
    const differ: string[] = [];
    golden.sequences.forEach((want, i) => {
      const got = played[i];
      want.answers.forEach((a, j) => {
        const b = got.answers[j];
        if (JSON.stringify(a) !== JSON.stringify(b)) differ.push(`${a.req}: the golden's ${JSON.stringify(a)}, now ${JSON.stringify(b)}`);
      });
      if (got.bucket !== want.bucket) differ.push(`sequence ${i + 1}: the bucket is ${got.bucket}, the golden's ${want.bucket}`);
    });
    expect(differ).toEqual([]);
  });

  it.skipIf(recording())('reaches every route the router has, and every caller gets through somewhere', () => {
    const answers = golden.sequences.flatMap((p) => p.answers);
    const reached = new Map<string, number>();
    for (const a of answers) {
      const route = routeOf(a.req);
      if (route && a.status !== 405) reached.set(route, (reached.get(route) ?? 0) + 1);
    }
    expect(ROUTES.filter(([name]) => !reached.has(name)).map(([name]) => name)).toEqual([]);
    // the router's own answers too: the 404s, the 405s, the preflight
    expect(answers.some((a) => routeOf(a.req) === null && a.status === 404)).toBe(true);
    expect(answers.some((a) => a.status === 405)).toBe(true);
    expect(answers.some((a) => a.req.includes(' OPTIONS ') && a.status === 204)).toBe(true);
    // the statuses the handlers give: the rate limits, the conflicts and the caps among them
    const statuses = new Set(answers.map((a) => a.status));
    for (const s of [200, 204, 302, 400, 401, 403, 404, 409, 413, 429, 503]) expect(statuses.has(s), String(s)).toBe(true);
    // each of the cast gets something through; signed out, the public reads; a dead token, nothing that needs one
    const through = (who: string) => answers.filter((a) => a.req.split(' ')[1] === who && a.status < 300).map((a) => routeOf(a.req));
    for (const who of ['owner', 'member', 'outsider', 'admin', 'noScope', 'host']) expect(through(who).length, who).toBeGreaterThan(20);
    expect(through('anon')).toContain('GET /csvs');
    expect(through('dead')).not.toContain('GET /me');
  });
});
