// What the tests of a solved sky share (star-pinpoint.solved.test.tsx, attribution.test.tsx): made-up
// answers of the Worker, and the steps that get the page to one. The results are made up (a place, an
// error ellipse, a camera held level): the solver has its own goldens in @tpg-kit/sky.
import type { FixResult } from '@tpg-kit/sky';
import { type Answer, LENS, NIGHT, photoInput, pick, step, text, until } from './star-pinpoint.cases.test-utils';

/** A made-up answer: a place with a 20 km error ellipse, the camera held level. */
export const fixAt = (lat: number, lng: number, over: Partial<FixResult> = {}): FixResult => ({
  lat,
  lng,
  covKm: [
    [400, 0],
    [0, 400],
  ],
  sigmaMajorKm: 20,
  sigmaMinorKm: 20,
  majorAzimuthDeg: 0,
  quality: 'fix',
  zenith: [0, 0, 1],
  upCam: [0, -1, 0],
  R: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  K: LENS,
  kappa: 1,
  dipRad: null,
  rmsPx: 0.4,
  systematicPx: 0.1,
  warpPx: 0.3,
  usedStars: 9,
  outliers: [],
  contributions: [
    { source: 'refraction', sigmaKm: null, lineKm: null },
    { source: 'level', sigmaKm: 20, lineKm: null },
  ],
  agreement: [{ source: 'level', offsetDeg: 0.2, sigmaDeg: 3.5 }],
  altitudes: [
    { star: 0, altDeg: 40, gp: { lat: 10, lng: 20 } },
    { star: 1, altDeg: 55, gp: { lat: 35, lng: -5 } },
  ],
  residualPx: [],
  alternatives: [],
  chi2: 9,
  dof: 9,
  region: null,
  line: null,
  ...over,
});
/** A line answer: three points north to south, a band 50 km either side. */
export const lineFix = (): FixResult =>
  fixAt(45, 10, {
    quality: 'line',
    line: {
      path: [
        { lat: 50, lng: 10 },
        { lat: 45, lng: 10 },
        { lat: 40, lng: 10 },
      ],
      left: [
        { lat: 50, lng: 9.3 },
        { lat: 45, lng: 9.3 },
        { lat: 40, lng: 9.3 },
      ],
      right: [
        { lat: 50, lng: 10.7 },
        { lat: 45, lng: 10.7 },
        { lat: 40, lng: 10.7 },
      ],
      halfWidthKm: [50, 50, 50],
      lengthKm: 1100,
    },
  });

export const SOLVES: Answer[] = [{ stars: 12, solved: true }];
/** A night photo is picked, the sky is recognised and the first fix is in. */
export const solved = step('solved', async () => {
  pick(photoInput(), [NIGHT()]);
  await until(() => /stars recognised/.test(text()), 'the sky is recognised');
  await until(() => /Within|Somewhere along/.test(text()), 'the first fix');
});
/** The fix waits 120 ms after the last clue changed: long enough for it to be asked for and answered. */
export const fixed = (name: string) => step(name, () => new Promise<void>((r) => setTimeout(r, 250)));
/** Does it, then waits for the page to say so. (Not named `then`: a module that exports one reads as a promise to an import().) */
export const thenShows = (name: string, act: () => void, shows: RegExp) =>
  step(name, async () => {
    act();
    await until(() => shows.test(text()), `the page shows ${shows}`);
  });
