/**
 * Decodes a HEIC/HEIF or TIFF photo to JPEG in a throwaway Web Worker (see
 * ../workers/decode-worker.ts). The worker is terminated when the job ends — success,
 * failure or timeout — so a decoder stuck on a malformed file (UTIF can loop
 * forever on some LZW TIFFs) never freezes the page, and WASM memory is freed.
 */

export interface DecodeRequest {
  kind: 'heif' | 'tiff';
  buffer: ArrayBuffer;
}

export type DecodeResponse = { blob: Blob; error?: undefined } | { error: string; blob?: undefined };

const TIMEOUT_MS = 90_000;

/** What the client uses of a Worker. A DOM Worker is one. */
export interface DecodeWorkerLike {
  postMessage(message: DecodeRequest, transfer: ArrayBuffer[]): void;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes a MessageEvent
  onmessage: ((e: any) => void) | null;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes an ErrorEvent
  onerror: ((e: any) => void) | null;
  terminate(): void;
}

export interface DecodeClient {
  /**
   * The photo re-encoded as a JPEG. Rejects with the worker's own error, "Decoding failed",
   * "Decoder worker crashed" (or the crash's message), or "Decoding timed out" after 90 s.
   */
  decodeInWorker(kind: DecodeRequest['kind'], file: Blob): Promise<Blob>;
}

/**
 * `spawnWorker` makes one of the app's decode Workers (D37), whose entry routes messages to
 * createDecodeHandler (@tpg-kit/browser/workers). Each photo gets a Worker of its own, ended when
 * its job ends.
 */
export function createDecodeClient(spawnWorker: () => DecodeWorkerLike): DecodeClient {
  async function decodeInWorker(kind: DecodeRequest['kind'], file: Blob): Promise<Blob> {
    const buffer = await file.arrayBuffer();
    const worker = spawnWorker();
    try {
      return await new Promise<Blob>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Decoding timed out')), TIMEOUT_MS);
        worker.onmessage = (e: { data: DecodeResponse }) => {
          clearTimeout(timer);
          if (e.data.blob) resolve(e.data.blob);
          else reject(new Error(e.data.error ?? 'Decoding failed'));
        };
        worker.onerror = (e) => {
          clearTimeout(timer);
          reject(new Error(e.message || 'Decoder worker crashed'));
        };
        worker.postMessage({ kind, buffer } satisfies DecodeRequest, [buffer]);
      });
    } finally {
      worker.terminate();
    }
  }

  return { decodeInWorker };
}
