// openPhoto's decoder comes in (D41). Without one, a HEIC or TIFF photo the browser can't show
// fails with the "I couldn't decode that … file" text a failed decode gives; with one, it's called
// with the format and the file. End to end, the decode client over the decode handler with no
// libheif gives the same text for HEIC and still opens a TIFF.
// (photos.golden.test.ts has openPhoto against the recording.)
import { sniffPhotoFormat } from '@tpg-kit/pinpoint';
import UTIF from 'utif';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDecodeHandler } from '../workers/decode-worker';
import { createDecodeClient, type DecodeWorkerLike } from './decode-client';
import { PhotoLoadError, openPhoto } from './open-photo';
import { buildTiff, makeHeif, makeJpeg } from './photo-files.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: globals
const g = globalThis as any;
const saved = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };

beforeEach(() => {
  const blobs = new Map<string, Blob>();
  let n = 0;
  URL.createObjectURL = (blob: Blob) => {
    const url = `blob:test/${++n}`;
    blobs.set(url, blob);
    return url;
  };
  URL.revokeObjectURL = () => {};
  // A browser that shows JPEG and nothing else: 80×60 for any JPEG.
  g.Image = class {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 0;
    naturalHeight = 0;
    set src(url: string) {
      void (async () => {
        const head = new Uint8Array(await (blobs.get(url) as Blob).slice(0, 256).arrayBuffer());
        if (sniffPhotoFormat(head) === 'jpeg') {
          this.naturalWidth = 80;
          this.naturalHeight = 60;
          this.onload?.();
        } else this.onerror?.();
      })();
    }
  };
  // The canvas a Worker has, for the decode handler.
  g.ImageData = class {
    constructor(
      readonly data: Uint8ClampedArray,
      readonly width: number,
      readonly height: number,
    ) {}
  };
  g.OffscreenCanvas = class {
    getContext() {
      return { putImageData() {} };
    }
    async convertToBlob() {
      return new Blob([makeJpeg(80, 60)], { type: 'image/jpeg' });
    }
  };
});
afterEach(() => {
  URL.createObjectURL = saved.create;
  URL.revokeObjectURL = saved.revoke;
  delete g.Image;
  delete g.ImageData;
  delete g.OffscreenCanvas;
});

const heic = () => new File([makeHeif(null)], 'img-a.heic');
const tiff = () =>
  new File(
    [
      buildTiff([
        { tag: 0x0100, type: 3, value: 2 },
        { tag: 0x0101, type: 3, value: 2 },
      ]),
    ],
    'scan-b.tif',
  );

describe('openPhoto without a decoder', () => {
  it("fails a HEIC or TIFF the browser can't show with the decode-failure texts, after the same busy message", async () => {
    const busy: string[] = [];
    await expect(openPhoto(heic(), (m) => busy.push(m))).rejects.toThrow(
      new PhotoLoadError("I couldn't decode that HEIC file — export it as JPEG and try again."),
    );
    await expect(openPhoto(tiff(), (m) => busy.push(m))).rejects.toThrow(
      new PhotoLoadError("I couldn't decode that TIFF file — export it as JPEG and try again."),
    );
    await expect(openPhoto(heic(), () => {})).rejects.toBeInstanceOf(PhotoLoadError);
    expect(busy).toEqual(['Decoding the HEIC photo — this takes a few seconds…', 'Decoding the TIFF — this takes a few seconds…']);
  });

  it('still opens what the browser shows', async () => {
    const opened = await openPhoto(new File([makeJpeg(80, 60)], 'photo-c.jpg'), () => {});
    expect([opened.format, opened.width, opened.height, opened.fromPreview]).toEqual(['jpeg', 80, 60, false]);
  });
});

describe('openPhoto with a decoder', () => {
  it('hands it the format and the file, and shows what comes back', async () => {
    const file = heic();
    const decode = vi.fn(async () => new Blob([makeJpeg(80, 60)], { type: 'image/jpeg' }));
    const opened = await openPhoto(file, () => {}, decode);
    expect(decode).toHaveBeenCalledExactlyOnceWith('heif', file);
    expect([opened.format, opened.width, opened.height]).toEqual(['heif', 80, 60]);
  });

  it('end to end, a decode Worker without libheif fails HEIC with the same text and still decodes TIFF', async () => {
    // The app's Worker, in this thread: its entry routes messages to the handler (D37).
    const spawn = (): DecodeWorkerLike => {
      const w: DecodeWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(message) {
          const handle = createDecodeHandler((data) => setImmediate(() => w.onmessage?.({ data })));
          void handle(structuredClone(message));
        },
        terminate() {},
      };
      return w;
    };
    const { decodeInWorker } = createDecodeClient(spawn);
    await expect(openPhoto(heic(), () => {}, decodeInWorker)).rejects.toThrow("I couldn't decode that HEIC file — export it as JPEG and try again.");
    // utif needs no help: a real 2×2 TIFF opens, one without pixels fails with the TIFF text.
    const encode = (UTIF as unknown as { encodeImage(rgba: Uint8Array, w: number, h: number): ArrayBuffer }).encodeImage;
    const real = new File([encode(new Uint8Array(16).fill(200), 2, 2)], 'scan-c.tif');
    const opened = await openPhoto(real, () => {}, decodeInWorker);
    expect([opened.format, opened.width, opened.height]).toEqual(['tiff', 80, 60]);
    await expect(openPhoto(tiff(), () => {}, decodeInWorker)).rejects.toThrow("I couldn't decode that TIFF file — export it as JPEG and try again.");
    // The handler's own answer for HEIC names the missing decoder.
    const replies: unknown[] = [];
    await createDecodeHandler((m) => replies.push(m))({ kind: 'heif', buffer: new ArrayBuffer(8) });
    expect(replies).toEqual([{ error: 'No HEIC decoder in this worker' }]);
  });
});
