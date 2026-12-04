// @tpg-kit/browser/workers: code that is safe in a Worker program (tsconfig.worker.json checks it,
// with WebWorker and no DOM): helpers a Worker's message handler calls, never a Worker entry file
// (the app writes those, D37, D39).
//
// - The HEIC/TIFF decode Worker's handler, createDecodeHandler (./photos' createDecodeClient is its
//   caller). The site brings libheif-js for HEIC (D41); TIFF goes through utif.
// - decodeLuminance, the photo decoding @tpg-kit/sky's createSkyHandler takes.

export {
  createDecodeHandler,
  type DecodeHandlerOptions,
  type DecodePost,
  type Libheif,
  type LibheifFactory,
} from './decode-worker';
export { decodeLuminance } from './luminance';
