// The import's parse pool and its Worker handler (D37, D39): the code's own behaviour. The
// browser adapter's players.golden.test.ts pins the pool, through the tracker import, against the
// recording.
import { competitionKML } from '@tpg-kit/kml';
import { describe, expect, it, vi } from 'vitest';
import { ImportAbortedError } from './errors';
import { parseKml } from './kml';
import { createTrackerParseClient, type TrackerParseWorker } from './parse-client';
import { createTrackerParseHandler, type ParseReq, type ParseRes } from './parse-worker';

const KML = competitionKML('Example TPG', [
  {
    label: 'Round 1 — Place 1',
    rows: [
      { name: 'player-a', coord: { lat: 10.5, lng: 20.25 }, distanceKm: 1.5, rank: 1 },
      { name: 'player-b', coord: { lat: -3.75, lng: 44.5 }, distanceKm: 900, rank: 2 },
    ],
    targets: [{ coord: { lat: 10, lng: 20 } }],
    mode: 'point',
  },
]);

/** A Worker in this thread whose entry routes to createTrackerParseHandler, recording what passes. */
function inThread(n: number, log: string[]): TrackerParseWorker {
  const w: TrackerParseWorker = {
    onmessage: null,
    onerror: null,
    postMessage(message: ParseReq) {
      log.push(`w${n} <- ${message.id}`);
      const handle = createTrackerParseHandler((reply) => {
        const data = structuredClone(reply);
        setTimeout(() => w.onmessage?.({ data }), 0);
      });
      setTimeout(() => handle(structuredClone(message)), 0);
    },
    terminate() {
      log.push(`w${n} terminated`);
    },
  };
  return w;
}

describe('createTrackerParseHandler', () => {
  it('answers with the rows parseKml gives, tagged with the request id', () => {
    const posts: ParseRes[] = [];
    createTrackerParseHandler((msg) => posts.push(msg))({ id: 4, kml: KML });
    expect(posts).toEqual([{ id: 4, rows: parseKml(KML) }]);
    expect(parseKml(KML).map((r) => [r.type, r.username, r.round])).toEqual([
      ['answer', '', 1],
      ['guess', 'player-a', 1],
      ['guess', 'player-b', 1],
    ]);
  });

  it("answers a parse that throws with the error's message", () => {
    const posts: ParseRes[] = [];
    createTrackerParseHandler((msg) => posts.push(msg))({ id: 9, kml: null as unknown as string });
    expect(posts).toEqual([{ id: 9, error: "Cannot read properties of null (reading 'toString')" }]);
  });
});

describe('createTrackerParseClient', () => {
  it('makes a Worker per core, at least 2 and at most 8, 4 when the count is unknown; reads it at each start', async () => {
    let cores: number | undefined;
    const sizes: number[] = [];
    for (const c of [undefined, 0, 1, 3, 6, 8, 16]) {
      cores = c;
      let made = 0;
      const client = createTrackerParseClient(() => inThread(made++, []), { hardwareConcurrency: () => cores });
      client.initParserPool();
      client.initParserPool(); // already running: nothing more
      sizes.push(made);
      client.disposeParserPool();
    }
    expect(sizes).toEqual([4, 2, 2, 3, 6, 8, 8]);
    let made = 0;
    const plain = createTrackerParseClient(() => inThread(made++, []));
    plain.initParserPool();
    expect(made).toBe(4);
  });

  it('deals maps out round robin and gives each its rows', async () => {
    const log: string[] = [];
    let made = 0;
    const client = createTrackerParseClient(() => inThread(made++, log), { hardwareConcurrency: () => 2 });
    client.initParserPool();
    const rows = await Promise.all([KML, KML, KML].map((k) => client.parseKmlAsync(k)));
    expect(rows).toEqual([parseKml(KML), parseKml(KML), parseKml(KML)]);
    expect(log).toEqual(['w0 <- 0', 'w1 <- 1', 'w0 <- 2']);
  });

  it('without a Worker maker, or before the pool starts, parses on this thread and says nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const none = createTrackerParseClient(undefined, { hardwareConcurrency: () => 4 });
      none.initParserPool();
      expect(await none.parseKmlAsync(KML)).toEqual(parseKml(KML));
      none.disposeParserPool();
      const notStarted = createTrackerParseClient(() => inThread(0, []));
      expect(await notStarted.parseKmlAsync(KML)).toEqual(parseKml(KML));
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('when making a Worker throws, warns, ends the ones made and parses on this thread until disposed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const log: string[] = [];
      let made = 0;
      const client = createTrackerParseClient(
        () => {
          if (made === 2) throw new Error('too many workers');
          return inThread(made++, log);
        },
        { hardwareConcurrency: () => 4 },
      );
      client.initParserPool();
      client.initParserPool(); // disabled: no second try
      expect(await client.parseKmlAsync(KML)).toEqual(parseKml(KML));
      expect(log).toEqual(['w0 terminated', 'w1 terminated']);
      expect(warn.mock.calls).toEqual([['[tracker import] parser workers unavailable, parsing on main thread', new Error('too many workers')]]);
      // A reading of the core count that throws is the same failure.
      const noNavigator = createTrackerParseClient(() => inThread(9, log), {
        hardwareConcurrency: () => {
          throw new ReferenceError('navigator is not defined');
        },
      });
      noNavigator.initParserPool();
      expect(warn).toHaveBeenCalledTimes(2);
      // Disposing starts over: the next start tries again.
      client.disposeParserPool();
      made = 0;
      client.initParserPool();
      expect(warn).toHaveBeenCalledTimes(3);
    } finally {
      warn.mockRestore();
    }
  });

  it("rejects with the Worker's error message, ignores replies it isn't waiting for, and logs a Worker's error event", async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const workers: TrackerParseWorker[] = [];
      const client = createTrackerParseClient(() => {
        const w: TrackerParseWorker = { onmessage: null, onerror: null, postMessage: () => {}, terminate: () => {} };
        workers.push(w);
        return w;
      });
      client.initParserPool();
      const pending = client.parseKmlAsync(KML);
      workers[0].onmessage?.({ data: { id: 7, rows: [] } });
      workers[0].onmessage?.({ data: { id: 0, error: 'bad map' } });
      await expect(pending).rejects.toThrow('bad map');
      const empty = client.parseKmlAsync(KML);
      workers[1].onmessage?.({ data: { id: 1 } });
      expect(await empty).toEqual([]);
      workers[2].onerror?.({ message: 'the parser fell over' });
      expect(error.mock.calls).toEqual([['[tracker import] parser worker error', 'the parser fell over']]);
    } finally {
      error.mockRestore();
    }
  });

  it('dispose rejects what is still waiting with ImportAbortedError, ends the Workers and numbers afresh', async () => {
    const log: string[] = [];
    let made = 0;
    const silent = (): TrackerParseWorker => {
      const n = made++;
      return { onmessage: null, onerror: null, postMessage: (m: ParseReq) => log.push(`w${n} <- ${m.id}`), terminate: () => log.push(`w${n} terminated`) };
    };
    const client = createTrackerParseClient(silent, { hardwareConcurrency: () => 2 });
    client.initParserPool();
    const a = client.parseKmlAsync(KML);
    const b = client.parseKmlAsync(KML);
    client.disposeParserPool();
    await expect(a).rejects.toBeInstanceOf(ImportAbortedError);
    await expect(b).rejects.toThrow('Import aborted');
    client.initParserPool();
    void client.parseKmlAsync(KML);
    expect(log).toEqual(['w0 <- 0', 'w1 <- 1', 'w0 terminated', 'w1 terminated', 'w2 <- 0']);
  });
});
