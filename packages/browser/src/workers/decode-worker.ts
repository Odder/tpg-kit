/// <reference path="./utif.d.ts" />
// Decodes the photo formats browsers can't (HEIC/HEIF, TIFF) and re-encodes
// them as JPEG — all off the main thread. One worker per photo: the client
// terminates it afterwards, which is the only way to hand libheif's WASM
// heap (hundreds of MB after a 48 MP photo) back to the system.
//
// The handler of that worker (D37): the app writes the entry, and the site brings libheif-js for
// HEIC (D41); TIFF is decoded with utif, this package's dependency.

import type { DecodeRequest, DecodeResponse } from '../photos/decode-client';

interface Rgba {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

// libheif's JS wrapper classes (post.js) aren't in its .d.ts.
interface HeifImage {
  handle: unknown;
  get_width(): number;
  get_height(): number;
  display(target: Rgba, done: (out: Rgba | null) => void): void;
}
interface LibHeif {
  HeifDecoder: new () => { decode(data: Uint8Array): HeifImage[] };
  heif_image_handle_is_primary_image(handle: unknown): number;
}

/** libheif-js's Emscripten factory, the default export of `libheif-js/libheif-wasm/libheif.js`. */
export type LibheifFactory = (options: { locateFile: () => string; onRuntimeInitialized: () => void }) => unknown;

/** How the site hands its HEIC decoder to the handler (D41). */
export interface Libheif {
  factory: LibheifFactory;
  /** Where libheif's .wasm is served (`libheif-js/libheif-wasm/libheif.wasm?url`). */
  wasmUrl: string;
}

export interface DecodeHandlerOptions {
  /**
   * Loads libheif-js, at each HEIC photo (one Worker per photo, so once per Worker). Without it, a
   * HEIC photo answers "No HEIC decoder in this worker": the page then says it couldn't decode the
   * file, the same as when libheif fails.
   */
  libheif?: () => Promise<Libheif>;
}

/** How the handler answers. The app's Worker entry passes (msg) => self.postMessage(msg). */
export type DecodePost = (data: DecodeResponse) => void;

async function decodeHeif(buffer: ArrayBuffer, libheif: DecodeHandlerOptions['libheif']): Promise<Rgba> {
  if (!libheif) throw new Error('No HEIC decoder in this worker');
  const { factory, wasmUrl } = await libheif();
  // The runtime is ready on onRuntimeInitialized — which can fire before the
  // factory even returns, hence the deferral.
  let lib!: LibHeif;
  await new Promise<void>((resolve) => {
    lib = factory({
      locateFile: () => wasmUrl,
      onRuntimeInitialized: () => queueMicrotask(resolve),
    }) as unknown as LibHeif;
  });
  const images = new lib.HeifDecoder().decode(new Uint8Array(buffer));
  // The primary image, not merely the first: iOS 18+ files also hold an HDR
  // gain-map item at the top level. libheif applies irot/imir itself.
  const image = images.find((im) => lib.heif_image_handle_is_primary_image(im.handle)) ?? images[0];
  if (!image) throw new Error('No image found in the HEIF file');
  const width = image.get_width();
  const height = image.get_height();
  return await new Promise<Rgba>((resolve, reject) =>
    image.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, (out) =>
      out ? resolve(out) : reject(new Error('HEIF decoding failed')),
    ),
  );
}

async function decodeTiff(buffer: ArrayBuffer): Promise<Rgba> {
  const { default: UTIF } = await import('utif');
  const ifds = UTIF.decode(buffer);
  // The largest page — some TIFFs lead with a thumbnail. Sized from the
  // ImageWidth/ImageLength tags, so only the chosen page gets decompressed.
  const tag = (ifd: (typeof ifds)[number], id: number) => {
    const v = ifd[`t${id}`];
    return Array.isArray(v) && typeof v[0] === 'number' ? v[0] : 0;
  };
  const area = (ifd: (typeof ifds)[number]) => tag(ifd, 256) * tag(ifd, 257);
  const main = ifds.reduce((a, b) => (area(b) > area(a) ? b : a), ifds[0]);
  if (!main) throw new Error('No image found in the TIFF file');
  UTIF.decodeImage(buffer, main);
  const rgba = UTIF.toRGBA8(main);
  const width = main.width ?? 0;
  const height = main.height ?? 0;
  if (!width || !height || rgba.length !== width * height * 4) throw new Error('TIFF decoding failed');
  return { width, height, data: new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.length) };
}

/**
 * The decode worker's message handler (D37): the app's Worker entry routes each message's data here,
 * `self.onmessage = (e) => void handle(e.data)`.
 */
export const createDecodeHandler =
  (postMessage: DecodePost, options: DecodeHandlerOptions = {}) =>
  async (request: DecodeRequest): Promise<void> => {
    const { kind, buffer } = request;
    try {
      const { width, height, data } = kind === 'heif' ? await decodeHeif(buffer, options.libheif) : await decodeTiff(buffer);
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No 2D canvas in this worker');
      ctx.putImageData(new ImageData(data, width, height), 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
      postMessage({ blob } satisfies DecodeResponse);
    } catch (err) {
      postMessage({ error: err instanceof Error ? err.message : String(err) } satisfies DecodeResponse);
    }
  };
