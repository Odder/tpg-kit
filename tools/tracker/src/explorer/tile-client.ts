// The Explorer's submission tile client (D37, D43, D60: a tool writes its own Worker entries): one
// client for the page, @tpg-kit/maplibre/explorer's createSubmissionTileClient on maplibre-gl (whose
// protocol registry serves `tpgexplorer://`), around this tool's Worker (./tiles.worker.ts). The
// client, and with it the claim on `tpgexplorer://`, is made on the first call: loading the module
// claims nothing. The Worker comes at the client's first request. SubmissionLayer imports its three
// calls from here.
import { createSubmissionTileClient, type SubmissionTileClient } from '@tpg-kit/maplibre/explorer';
import * as maplibregl from 'maplibre-gl';

let tiles: SubmissionTileClient | null = null;
const client = (): SubmissionTileClient =>
  (tiles ??= createSubmissionTileClient(maplibregl, () => new Worker(new URL('./tiles.worker.ts', import.meta.url), { type: 'module' })));

/** A version's tile URL. Whoever gets one can fetch it, data or not, so the protocol goes in here. */
export const submissionTileUrl: SubmissionTileClient['submissionTileUrl'] = (version) => client().submissionTileUrl(version);
/** Hand the tiler every submission's position (copied; the table keeps its own). */
export const setSubmissionPoints: SubmissionTileClient['setSubmissionPoints'] = (lat, lng) => client().setSubmissionPoints(lat, lng);
/** Register a paint version; its tiles can be asked for once this resolves. */
export const setSubmissionPaint: SubmissionTileClient['setSubmissionPaint'] = (version, paint) => client().setSubmissionPaint(version, paint);
