// @vitest-environment node
// The site's photo decoder (D41, D60): photoDecoder() is openPhoto's `decode` over the site's decode
// Worker (SitePlatform.workers.photoDecode), one Worker per photo, ended when its job ends; none
// without the site's Worker; and the platform install sets it up from the site. In node, whose Blob
// reads its bytes (jsdom's has no arrayBuffer).
import type { DecodeRequest, DecodeWorkerLike } from '@tpg-kit/browser/photos';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The platform install's other slots are platform.test.ts's: stand-ins here.
vi.mock('@tpg-kit/ui', () => ({ setUiPlatform: vi.fn() }));
vi.mock('@tpg-kit/browser/players', () => ({ createTrackerImporter: vi.fn() }));

/** A decode Worker that answers each request with a blob of the request's kind (or an error). */
function fakeWorker(answer: (request: DecodeRequest) => { blob: Blob } | { error: string }) {
  const worker: DecodeWorkerLike & { posted: DecodeRequest[]; terminated: number } = {
    posted: [],
    terminated: 0,
    onmessage: null,
    onerror: null,
    postMessage(message) {
      worker.posted.push(message);
      queueMicrotask(() => worker.onmessage?.({ data: answer(message) }));
    },
    terminate() {
      worker.terminated++;
    },
  };
  return worker;
}

async function freshPhotos() {
  vi.resetModules();
  return await import('./photos');
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('photoDecoder', () => {
  it('throws before the platform is installed', async () => {
    const { photoDecoder } = await freshPhotos();
    expect(() => photoDecoder()).toThrow('the platform is not installed yet');
  });

  it('is undefined on a site without a decode Worker', async () => {
    const { installPhotoDecoder, photoDecoder } = await freshPhotos();
    installPhotoDecoder(undefined);
    expect(photoDecoder()).toBeUndefined();
  });

  it("decodes each photo in a Worker of the site's, made at the decode and ended after it", async () => {
    const { installPhotoDecoder, photoDecoder } = await freshPhotos();
    const workers: ReturnType<typeof fakeWorker>[] = [];
    const spawn = vi.fn(() => {
      const w = fakeWorker((r) => (r.kind === 'heif' ? { blob: new Blob(['jpeg'], { type: 'image/jpeg' }) } : { error: 'No image found in the TIFF file' }));
      workers.push(w);
      return w;
    });
    installPhotoDecoder(spawn);
    const decode = photoDecoder();
    expect(spawn).not.toHaveBeenCalled();
    if (!decode) throw new Error('expected a decode');

    const blob = await decode('heif', new Blob([new Uint8Array([1, 2, 3])]));
    expect(await blob.text()).toBe('jpeg');
    await expect(decode('tiff', new Blob([new Uint8Array([4])]))).rejects.toThrow('No image found in the TIFF file');

    expect(spawn).toHaveBeenCalledTimes(2);
    expect(workers.map((w) => [w.posted.map((p) => [p.kind, p.buffer.byteLength]), w.terminated])).toEqual([
      [[['heif', 3]], 1],
      [[['tiff', 1]], 1],
    ]);
  });

  it("is what the platform install sets up from the site's photoDecode Worker", async () => {
    vi.resetModules();
    const { installPlatform } = await import('./platform');
    const { photoDecoder } = await import('./photos');
    const spawn = vi.fn(() => fakeWorker(() => ({ blob: new Blob(['ok']) })));
    const settings = { computeBackend: () => 'gpu' as const, geocodingSource: () => 'delusional' as const };
    const page = () => Promise.resolve({ default: () => null });
    const base = {
      name: 'Test site',
      description: 'A site for the tests.',
      home: '/a',
      nav: [],
      tools: [{ id: 'a', title: 'A', description: 'An a.', status: 'stable' as const, routes: [{ path: '/a', component: page }] }],
    };

    installPlatform({ ...base, platform: { workers: { photoDecode: spawn } } }, settings);
    const decode = photoDecoder();
    expect(await (await decode?.('heif', new Blob(['x'])))?.text()).toBe('ok');
    expect(spawn).toHaveBeenCalledTimes(1);

    installPlatform({ ...base, platform: {} }, settings);
    expect(photoDecoder()).toBeUndefined();
  });
});
