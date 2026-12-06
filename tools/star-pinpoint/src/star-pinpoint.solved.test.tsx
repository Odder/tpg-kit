// The page once the sky is recognised, which the golden's cases stop short of (their Worker never
// solves): here the cases' Worker answers an analysis with a plate and each fix with a made-up
// result, so the page's own work after a solve shows. What's held: the answer and its rows, the map
// framed once a photo, the hand tilt's panel coming and going, a line answer turning into a place, a
// vertical drawn over three pointer events, and another photo opened over a solved one. Each case ends
// on something the page does after the change it is about: a page Solid had stopped would not.
//
// The results are made up (a place, an error ellipse, a camera held level): the solver has its own
// goldens in @tpg-kit/sky and in sky-worker.equivalence.test.ts.
import type { FixResult } from '@tpg-kit/sky';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { $, $$, type Case, click, play, type Run, type Step } from '../../../tooling/vitest/equiv.test-utils';
import StarPinpoint from './StarPinpoint';
import { type Answer, byText, CLOCK, LENS, NIGHT, pageView, photoInput, pick, pressEscape, step, text, until } from './star-pinpoint.cases.test-utils';

vi.mock('maplibre-gl', () => import('../../../ui/map/src/fake-maplibre.test-utils'));
vi.mock('@tpg-kit/map', async (importOriginal) => {
  const map = await importOriginal<typeof import('@tpg-kit/map')>();
  const { makeMapProbe } = await import('./map-probe.test-utils');
  return { ...map, Map: makeMapProbe(map.MapProvider) };
});
vi.mock('@tpg-kit/shell', () => ({ installedSite: () => ({ name: "Cellery's TPG Tools" }) }));
vi.mock('@tpg-kit/shell/photos', () => ({ photoDecoder: () => undefined }));

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
});

/** A made-up answer: a place with a 20 km error ellipse, the camera held level. */
const fixAt = (lat: number, lng: number, over: Partial<FixResult> = {}): FixResult => ({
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
const lineFix = (): FixResult =>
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

const SOLVES: Answer[] = [{ stars: 12, solved: true }];
const page = (id: string, fixes: FixResult[], steps: Step[], answers: Answer[] = SOLVES): Case => ({
  id,
  view: pageView({ StarPinpoint }, answers, fixes),
  steps,
});
/** A night photo is picked, the sky is recognised and the first fix is in. */
const solved = step('solved', async () => {
  pick(photoInput(), [NIGHT()]);
  await until(() => /stars recognised/.test(text()), 'the sky is recognised');
  await until(() => /Within|Somewhere along/.test(text()), 'the first fix');
});
/** The fix waits 120 ms after the last clue changed: long enough for it to be asked for and answered. */
const fixed = (name: string) => step(name, () => new Promise<void>((r) => setTimeout(r, 250)));
/** Does it, then waits for the page to say so. */
const then = (name: string, act: () => void, shows: RegExp) =>
  step(name, async () => {
    act();
    await until(() => shows.test(text()), `the page shows ${shows}`);
  });

/** A frame's words, in order. */
const words = (run: Run, name: string): string => {
  const frame = run.frames.find((f) => f.step === name);
  if (!frame) throw new Error(`no frame "${name}" (${run.frames.map((f) => f.step).join(', ')})`);
  return frame.dom
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('"'))
    .map((l) => l.slice(1, -1))
    .join('|');
};
/** What the page handed the map in a frame. */
const mapProps = (run: Run, name: string): { flyToBounds: unknown } => {
  const m = /data-probe="Map" data-props="(.*)">/.exec(run.frames.find((f) => f.step === name)?.dom ?? '');
  if (!m) throw new Error(`no map in "${name}"`);
  return JSON.parse(m[1]);
};
const fixesAsked = (run: Run) => run.log.filter((l) => l.startsWith('worker gets ') && l.includes('"type":"fix"')).map((l) => JSON.parse(l.slice(12)));

describe('a sky that solves', () => {
  it('shows the answer, what each clue did and the lens row, and frames the map once a photo', async () => {
    const run = await play(
      page(
        'a place, then another',
        [fixAt(48.2, 16.4), fixAt(40.4, -3.7)],
        [solved, then('held level off: the next fix', () => click(byText('Held level')), /40\.400°N/)],
      ),
    );
    const first = words(run, 'solved');
    expect(first).toContain('Within| |49 km');
    expect(first).toContain('48.200°N 16.400°E');
    expect(first).toContain('Each clue on its own:');
    expect(first).toContain('9| stars recognised (to mag |4.5|) out of |12| dots');
    expect(first).toContain('air refraction ×|1.00');
    expect(first).toContain('image wobble |0.3| px');
    // the first answer, framed: two corners around its 95 % region
    const framed = mapProps(run, 'solved').flyToBounds as { lat: number; lng: number }[];
    expect(framed).toHaveLength(2);
    expect(framed[0].lat).toBeLessThan(48.2);
    expect(framed[1].lat).toBeGreaterThan(48.2);
    // the second answer is drawn where it is, and the map stays where the person left it
    expect(words(run, 'held level off: the next fix')).toContain('40.400°N 3.700°W');
    expect(mapProps(run, 'held level off: the next fix').flyToBounds).toEqual(framed);
    expect(run.log.some((l) => l.startsWith('map source starpin-source.setData') || l.startsWith('map setData starpin-source'))).toBe(true);
    const asked = fixesAsked(run);
    expect(asked).toHaveLength(2);
    expect(asked[0].level).toEqual({ sigmaDeg: 3.5 });
    expect(asked[1].level).toBeUndefined();
  });

  it('a line answer says so, and a place after it takes its row', async () => {
    const run = await play(
      page('a line, then a place', [lineFix(), fixAt(45, 10)], [solved, then('held level off: a place', () => click(byText('Held level')), /Within/)]),
    );
    expect(words(run, 'solved')).toContain('Somewhere along the line on the map');
    expect(words(run, 'solved')).toContain('±|50 km| across');
    expect(words(run, 'solved')).toContain(', assuming you held the phone level');
    expect(words(run, 'held level off: a place')).not.toContain('Somewhere along');
    expect(words(run, 'held level off: a place')).toContain('45.000°N 10.000°E');
  });
});

describe('the tilt by hand', () => {
  it('opens its panel on the answer’s tilt, follows a nudge, and goes when it is removed', async () => {
    const pitch = () => ($$('input[type="number"][step="0.1"]')[0] as HTMLInputElement | undefined)?.value;
    let before: string | undefined;
    let after: string | undefined;
    const run = await play(
      page(
        'the hand tilt',
        [fixAt(48.2, 16.4)],
        [
          solved,
          then('Tilt by hand', () => click(byText('Tilt by hand')), /How sure are you\?/),
          step('a nudge up', async () => {
            before = pitch();
            click($$('button').filter((b) => b.textContent?.trim() === '+')[0] ?? null);
            await until(() => pitch() !== before, 'the pitch field follows');
            after = pitch();
          }),
          fixed('the fix with the tilt'),
          then('Remove', () => click(byText('Remove')), /Tilt by hand/),
          fixed('the fix without it'),
          // the page still answers: a panel opens
          then('Layers', () => click(byText('Layers')), /Constellation figures/),
        ],
      ),
    );
    expect(Number(after)).toBeCloseTo(Number(before) + 0.1, 5);
    expect(words(run, 'Tilt by hand')).toContain('Tilting — Esc to stop');
    expect(words(run, 'Remove')).not.toContain('How sure are you?');
    expect(words(run, 'Layers')).toContain('Constellation figures');
    // the nudged tilt went to the Worker as a clue, and held level stepped aside for it
    const withTilt = fixesAsked(run).filter((f) => f.manual);
    expect(withTilt.length).toBeGreaterThan(0);
    expect(withTilt.at(-1).level).toBeUndefined();
    expect(fixesAsked(run).at(-1).manual).toBeUndefined();
  });
});

describe('a vertical', () => {
  it('is drawn over three pointer events, goes to the Worker as a clue, and is undone', async () => {
    const pointer = (type: string, x: number, y: number) => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
      Object.defineProperty(e, 'pointerId', { value: 1 });
      $('div.touch-none')?.dispatchEvent(e);
    };
    const run = await play(
      page(
        'a vertical',
        [fixAt(48.2, 16.4)],
        [
          solved,
          then('Verticals: drawing', () => click(byText('Verticals')), /Drawing verticals/),
          step('the pointer goes down', () => pointer('pointerdown', 300, 200)),
          step('and moves', () => pointer('pointermove', 300, 420)),
          step('and comes up', () => pointer('pointerup', 300, 420)),
          fixed('the fix with the vertical'),
          then('Escape', pressEscape, /Verticals \(1\)/),
          then('undo', () => click(byText('undo')), /Verticals(?! \()/),
          fixed('the fix without it'),
        ],
      ),
    );
    expect(run.frames.find((f) => f.step === 'and moves')?.dom).toContain('stroke-dasharray="6 4"');
    expect(words(run, 'and comes up')).toContain('V1');
    expect(words(run, 'undo')).not.toContain('V1');
    const asked = fixesAsked(run);
    expect(asked.some((f) => f.verticals.length === 1 && f.verticals[0].a.x !== undefined && f.verticals[0].b.y > f.verticals[0].a.y)).toBe(true);
    expect(asked.at(-1).verticals).toEqual([]);
  });
});

describe('another photo over a solved one', () => {
  it('drops the answer and its rows, and the page carries on with the new photo', async () => {
    const run = await play(
      page(
        'a second photo',
        [fixAt(48.2, 16.4)],
        [
          solved,
          step('another photo, too few stars', async () => {
            pick(photoInput(), [NIGHT()]);
            await until(() => /I found only 3 stars/.test(text()), 'the second analysis');
          }),
          then('Layers', () => click(byText('Layers')), /Constellation figures/),
        ],
        [{ stars: 12, solved: true }, { stars: 3 }],
      ),
    );
    expect(words(run, 'solved')).toContain('stars recognised');
    const second = words(run, 'another photo, too few stars');
    expect(second).not.toContain('stars recognised');
    expect(second).not.toContain('Within');
    expect(second).toContain('I found only 3 stars');
    expect(run.log).toContain('revokeObjectURL blob:case/1');
    expect(words(run, 'Layers')).toContain('Constellation figures');
  });
});
