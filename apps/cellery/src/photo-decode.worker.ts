// The photo decoder's Worker (D41, D60): @tpg-kit/browser's decode handler with the site's HEIC
// decoder, libheif-js. It's LGPL-3.0, so the kit leaves it out and the site brings it (D41). It loads
// at a HEIC photo; TIFF goes through utif, the handler's own. site.config.ts spawns one per photo
// (the shell's photoDecoder(), @tpg-kit/shell/photos).
import type { DecodeRequest } from '@tpg-kit/browser/photos';
import { createDecodeHandler, type LibheifFactory } from '@tpg-kit/browser/workers';

const handle = createDecodeHandler((msg) => self.postMessage(msg), {
  libheif: async () => {
    const [{ default: factory }, { default: wasmUrl }] = await Promise.all([
      import('libheif-js/libheif-wasm/libheif.js'),
      import('libheif-js/libheif-wasm/libheif.wasm?url'),
    ]);
    return { factory: factory as unknown as LibheifFactory, wasmUrl };
  },
});
self.onmessage = (event: MessageEvent<DecodeRequest>) => void handle(event.data);
