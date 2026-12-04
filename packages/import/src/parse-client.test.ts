// The client's own behaviour (D37): the client around the app's Worker and the handler its entry
// routes to. parse.golden.test.ts pins both against the recording.
import { describe, expect, it, vi } from 'vitest';
import { parseImport } from './import';
import { createParseClient, type ParseRequest, type ParseResponse, type ParseWorkerLike } from './parse-client';
import { createParseHandler } from './parse-worker';

const CSV = 'name,lat,lng\nA,48.85,2.29\nB,41.9,12.5';

/** A Worker in this thread whose entry routes to createParseHandler, recording what passes. */
function inThread(log: string[]): ParseWorkerLike {
  const w: ParseWorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(message: ParseRequest) {
      log.push(`request ${message.id}`);
      const handle = createParseHandler((msg, transfer = []) => {
        log.push(`reply ${msg.id} transfers ${transfer.length}`);
        const data = structuredClone(msg, { transfer: transfer as ArrayBuffer[] });
        setTimeout(() => w.onmessage?.({ data }), 0);
      });
      setTimeout(() => void handle(structuredClone(message)), 0);
    },
  };
  return w;
}

describe('createParseClient', () => {
  it('without a Worker, parses on the main thread and says nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const p = parseImport(CSV, 'x.csv');
      const got = await createParseClient().parseInBackground(CSV, 'x.csv');
      expect(got).toEqual({ headers: p.headers, cols: p.cols, roles: p.roles, report: p.report, ...p.positions });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('makes its Worker at the first parse, once, and numbers requests per client', async () => {
    const log: string[] = [];
    const spawn = vi.fn(() => inThread(log));
    const client = createParseClient(spawn);
    expect(spawn).not.toHaveBeenCalled();
    await client.parseInBackground(CSV);
    await Promise.all([client.parseInBackground(CSV), client.parseInBackground(new Blob([CSV]), 'x.csv')]);
    expect(spawn).toHaveBeenCalledTimes(1);
    const other = createParseClient(() => inThread(log));
    await other.parseInBackground(CSV);
    expect(log).toEqual([
      'request 1',
      'reply 1 transfers 2',
      'request 2',
      'request 3',
      'reply 2 transfers 2',
      'reply 3 transfers 2',
      'request 1',
      'reply 1 transfers 2',
    ]);
  });

  it('gives the Worker result and the main-thread result alike', async () => {
    const viaWorker = await createParseClient(() => inThread([])).parseInBackground(new Blob([CSV]), 'x.csv');
    expect(viaWorker).toEqual(await createParseClient().parseInBackground(CSV, 'x.csv'));
  });

  it('when making the Worker throws, warns once and stays on the main thread', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const spawn = vi.fn((): ParseWorkerLike => {
        throw new Error('no workers here');
      });
      const client = createParseClient(spawn);
      await client.parseInBackground(CSV);
      await client.parseInBackground(CSV);
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls).toEqual([['[datasets] parse worker unavailable, parsing on the main thread', new Error('no workers here')]]);
    } finally {
      warn.mockRestore();
    }
  });

  it("ignores a reply it isn't waiting for, and rejects with the Worker's error message", async () => {
    let w!: ParseWorkerLike;
    const client = createParseClient(() => {
      w = { onmessage: null, onerror: null, postMessage: () => {} };
      return w;
    });
    const pending = client.parseInBackground(CSV);
    w.onmessage?.({ data: { id: 99, error: 'not mine' } as ParseResponse });
    w.onmessage?.({ data: { id: 1, error: 'bad file' } as ParseResponse });
    await expect(pending).rejects.toThrow('bad file');
  });
});

describe('createParseHandler', () => {
  it("answers with the columns joined, the positions' buffers handed over", async () => {
    const posts: Array<[ParseResponse, ArrayBufferLike[] | undefined]> = [];
    await createParseHandler((msg, transfer) => posts.push([msg, transfer]))({ id: 7, source: CSV, filename: 'x.csv' });
    expect(posts).toHaveLength(1);
    const [msg, transfer] = posts[0];
    expect(msg.id).toBe(7);
    expect(msg.rows).toBe(2);
    expect(transfer).toEqual([msg.lat.buffer, msg.lng.buffer]);
  });

  it('answers a failure with its message and no transfer list', async () => {
    const posts: unknown[][] = [];
    const bad = { text: () => Promise.reject(new Error('unreadable')) } as unknown as Blob;
    await createParseHandler((...args) => posts.push(args))({ id: 3, source: bad, filename: '' });
    expect(posts).toEqual([[{ id: 3, error: 'unreadable' }]]);
  });
});
