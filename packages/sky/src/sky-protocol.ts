/** Messages between the page and the star worker. */

import type { Intrinsics } from './camera';
import type { StarDetection } from './detect';
import type { FixInput, FixResult } from './fix';
import type { M3 } from './vec';

export interface AnalyzeRequest {
  type: 'analyze';
  id: number;
  /** An upright, browser-decodable image. */
  blob: Blob;
  /** The photo's instant (only the planets care at this stage). */
  dateISO?: string;
  hfovDeg?: number;
  hfovRelSigma?: number;
}

export interface PlateSummary {
  R: M3;
  K: Intrinsics;
  rmsPx: number;
  matched: number;
  expected: number;
  depthMag: number;
  log10FalseAlarm: number;
  elapsedMs: number;
}

export interface SkyLabel {
  /** Detection index. */
  det: number;
  x: number;
  y: number;
  mag: number;
  name: string | null;
  planet: boolean;
}

export interface SkyOverlayPath {
  id: string;
  name: string;
  /** Polylines, flat [x, y, x, y, …] in image pixels. */
  paths: number[][];
  label: [number, number] | null;
}

export interface AnalyzeResponse {
  type: 'analyzed';
  id: number;
  width: number;
  height: number;
  detections: StarDetection[];
  plate: PlateSummary | null;
  labels: SkyLabel[];
  constellations: SkyOverlayPath[];
}

export interface FixRequest
  extends Pick<FixInput, 'accel' | 'manual' | 'level' | 'verticals' | 'horizon' | 'atmosphere' | 'focalPrior' | 'clickSigmaPx' | 'timeSigmaS'> {
  type: 'fix';
  id: number;
  /** The analysis this fix builds on. */
  analysisId: number;
  dateISO: string;
}

export interface FixResponse {
  type: 'fixed';
  id: number;
  result: FixResult | null;
  /** Detection index of each FixInput star (for drawing residuals). */
  matchedDets?: number[];
}

export type WorkerMessage = { type: 'progress'; id: number; stage: 'decoding' | 'detecting' | 'matching' } | { type: 'error'; id: number; message: string };
