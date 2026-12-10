// What Pinpoint shows while it waits, and what it does once something it asked for is in. The
// golden can't say: over the cases' platform every read answers within a step, so a frame is the
// page after the answer. Here the photo's metadata and the maths renderer are held back and let go,
// and a photo is given a GPS tag the synthetic files can't carry:
// - the photo info modal's "Reading…" line, then the tags;
// - the maths modal's "Typesetting…" line, then the derivation; and a renderer that can't load;
// - a photo that knows where it was taken: the map is sent there when its metadata is in, and again
//   when the same photo is opened again; framed on its compass guess when it knows which way it faced;
// - a calibration's lens correction kept for the camera: the same photo opened again starts with it;
// - the FOV popover's sensor question, with a photo that has no camera info opened over it.
// Each case ends on something the page does after the change it is about: a page Solid had stopped
// would not.
import type { JSX } from '@solidjs/web';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cameraTiff, makeJpeg } from '../../../packages/browser/src/photos/photo-files.test-utils';
import { $, $$, type Case, click, play, type Run, type Step } from '../../../tooling/vitest/equiv.test-utils';
import Pinpoint from './Pinpoint';
import {
  byText,
  CAMERA,
  CLOCK,
  cases,
  DEG,
  destination,
  H,
  HEADING,
  HFOV,
  jsonInput,
  PHOTO,
  pageView,
  photoInput,
  pick,
  SESSION,
  step,
  text,
  until,
  W,
} from './pinpoint.cases.test-utils';

/** What a case sets up: the photo's GPS tag and heading, a gate on its metadata, the maths renderer, and where the map was sent. */
const world = vi.hoisted(() => ({
  gps: null as { lat: number; lng: number } | null,
  heading: null as number | null,
  framed: [] as string[],
  metadataHeld: null as Promise<void> | null,
  render: null as ((md: string) => Promise<string>) | null,
  flown: [] as string[],
}));

vi.mock('maplibre-gl', () => import('./maplibre.test-utils'));
vi.mock('@tpg-kit/map', async (importOriginal) => {
  const map = await importOriginal<typeof import('@tpg-kit/map')>();
  const { makeMapProbe } = await import('./map-probe.test-utils');
  const { createEffect } = await import('solid-js');
  const Probe = makeMapProbe(map.MapProvider);
  return {
    ...map,
    // The cases' probe, which also writes down every `flyTo` and `flyToBounds` the page hands it, in turn.
    Map: (props: { flyTo?: unknown; flyToBounds?: unknown; children?: JSX.Element }) => {
      createEffect(
        () => JSON.stringify(props.flyTo ?? null),
        (target) => {
          world.flown.push(target);
        },
      );
      createEffect(
        () => JSON.stringify(props.flyToBounds ?? null),
        (bounds) => {
          world.framed.push(bounds);
        },
      );
      return Probe(props);
    },
  };
});
vi.mock('@tpg-kit/shell/markdown', () => ({
  renderMathMarkdown: (md: string) => (world.render ? world.render(md) : Promise.resolve(`<pre data-probe="renderMathMarkdown">${md.length} characters</pre>`)),
}));
vi.mock('@tpg-kit/shell', async (importOriginal) => ({ ...(await importOriginal<object>()), installedSite: () => ({ name: "Cellery's TPG Tools" }) }));
vi.mock('@tpg-kit/shell/photos', () => ({ photoDecoder: () => undefined }));
vi.mock('@tpg-kit/browser/photos', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tpg-kit/browser/photos')>();
  return {
    ...real,
    // The real openPhoto, with the case's GPS tag on the metadata and its gate on the full read.
    openPhoto: async (...args: Parameters<typeof real.openPhoto>) => {
      const opened = await real.openPhoto(...args);
      return {
        ...opened,
        meta: opened.meta.then((meta) =>
          meta && world.gps ? { ...meta, gps: world.gps, ...(world.heading === null ? {} : { gpsImgDirectionDeg: world.heading }) } : meta,
        ),
        readMetadata: async () => {
          if (world.metadataHeld) await world.metadataHeld;
          return opened.readMetadata();
        },
      };
    },
  };
});

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
});

const all = cases({ Pinpoint });
const stepsOf = (id: string) => all.find((c) => c.id.startsWith(id))?.steps ?? [];
/** The cases' own first steps: a photo opened, and a saved session imported over it (a solve). */
const [opened, imported] = stepsOf('the maths modal');

const page = (id: string, steps: Step[]): Case => ({ id, view: pageView({ Pinpoint }), steps });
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
/** A promise and what lets it go. */
function gate(): { held: Promise<void>; open: () => void } {
  let open = () => {};
  const held = new Promise<void>((r) => {
    open = r;
  });
  return { held, open };
}
const reset = () => {
  world.gps = null;
  world.heading = null;
  world.framed = [];
  world.metadataHeld = null;
  world.render = null;
  world.flown = [];
};

describe('the photo info modal', () => {
  it('says it is reading until the metadata is in, then lists the tags', async () => {
    reset();
    const read = gate();
    world.metadataHeld = read.held;
    const run = await play(
      page('the metadata held', [
        opened,
        step('the chip is clicked', () => click($$('button').find((b) => (b.getAttribute('title') ?? '').endsWith('see all of the photo’s metadata')) ?? null)),
        step('the read finishes', async () => {
          read.open();
          await until(() => text().includes('Synthcam') && text().includes('tags'), 'the metadata');
        }),
      ]),
    );
    const waiting = words(run, 'the chip is clicked');
    expect(waiting).toContain('synthetic-harbour.jpg');
    expect(waiting).toContain('Reading the photo’s metadata…');
    expect(waiting).not.toContain('This file carries no EXIF');
    expect(waiting).not.toContain('Copy all');
    const done = words(run, 'the read finishes');
    expect(done).not.toContain('Reading the photo’s metadata…');
    expect(done).toContain('Copy all');
    expect(done).toContain('FocalLengthIn35mmFormat');
  });
});

describe('the maths modal', () => {
  it('says it is typesetting until the renderer answers, with the numbers already below it', async () => {
    reset();
    let answer = (_html: string) => {};
    world.render = () =>
      new Promise<string>((r) => {
        answer = r;
      });
    const run = await play(
      page('the renderer held', [
        opened,
        imported,
        step('Show me the maths', () => click(byText('Show me the maths'))),
        step('the renderer answers', async () => {
          answer('<pre data-probe="renderMathMarkdown">typeset</pre>');
          await until(() => !!$('[data-probe="renderMathMarkdown"]'), 'the derivation');
        }),
      ]),
    );
    const waiting = words(run, 'Show me the maths');
    expect(waiting).toContain('Typesetting the maths…');
    expect(waiting).toContain('This photo, number by number');
    expect(waiting).not.toContain('typeset|');
    const done = words(run, 'the renderer answers');
    expect(done).not.toContain('Typesetting the maths…');
    expect(done).toContain('typeset');
    expect(done).toContain('This photo, number by number');
  });

  it('a renderer that cannot load leaves the numbers, a warning, and a page that still answers', async () => {
    reset();
    world.render = () => Promise.reject(new Error('the renderer is unreachable'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const run = await play(
        page('the renderer fails', [
          opened,
          imported,
          step('Show me the maths', async () => {
            click(byText('Show me the maths'));
            await until(() => text().includes('This photo, number by number') && !text().includes('Typesetting the maths…'), 'the modal without its spinner');
          }),
          step('Copy as text', async () => {
            click(byText('Copy as text'));
            await until(() => text().includes('Copied ✓'), 'the copy mark');
          }),
        ]),
      );
      expect(words(run, 'Show me the maths')).toContain('Root-mean-square of all errors');
      expect(words(run, 'Copy as text')).toContain('Copied ✓');
      expect(warn.mock.calls.map((c) => c[0])).toContain('[pinpoint] the maths failed to typeset:');
      // nothing of Solid's own among the warnings
      expect(warn.mock.calls.map((c) => String(c[0])).filter((m) => /^\[[A-Z_]{8,}\]/.test(m))).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('a photo that knows where it was taken', () => {
  it('sends the map there when its metadata is in, and again when the same photo is opened again', async () => {
    reset();
    world.gps = { lat: 55.7, lng: 12.6 };
    const there = JSON.stringify({ center: world.gps, zoom: 14 });
    await play(
      page('a GPS tag', [
        step('the photo is opened', async (log) => {
          await opened.act(log);
          await until(() => world.flown.includes(there), 'the map is sent to the tag');
        }),
        step('the same photo again', async (log) => {
          const before = world.flown.length;
          await opened.act(log);
          await until(() => world.flown.length >= before + 2, 'the map is sent there again');
        }),
      ]),
    );
    // nowhere, the tag, nowhere (so the same place is a change), the tag
    expect(world.flown).toEqual(['null', there, 'null', there]);
  });

  it('frames its compass guess when it knows which way it faced, and again when the same photo is opened again', async () => {
    reset();
    world.gps = { lat: 55.7, lng: 12.6 };
    world.heading = 70;
    const framedYet = () => world.framed.filter((b) => b !== 'null');
    await play(
      page('a GPS tag and a heading', [
        step('the photo is opened', async (log) => {
          await opened.act(log);
          await until(() => framedYet().length === 1, 'the map frames the guess');
        }),
        step('the same photo again', async (log) => {
          const before = world.framed.length;
          await opened.act(log);
          await until(() => world.framed.length >= before + 2, 'the map frames it again');
        }),
      ]),
    );
    const [guess] = framedYet();
    expect(JSON.parse(guess)).toHaveLength(2);
    // nowhere, the guess, nowhere (so the same frame is a change), the guess; the GPS fly isn't used
    expect(world.framed).toEqual(['null', guess, 'null', guess]);
    expect(world.flown.every((t) => t === 'null')).toBe(true);
  });
});

describe('the lens profile', () => {
  it('keeps the lens correction a calibration found, so the same photo opened again starts with it', async () => {
    reset();
    // Eight landmarks seen through a lens with k₁ = 0.08 (the solver's model: a level pinhole whose
    // corrected x is x·(1 + k₁·r²)), spread over the frame: the calibration finds the correction.
    const K1 = 0.08;
    const f = W / 2 / Math.tan((HFOV / 2) * DEG);
    const seen = (name: string, turn: number, distance: number, y: number) => {
      const yn = (y - H / 2) / f;
      const g = Math.tan(turn * DEG);
      let xn = g;
      for (let i = 0; i < 30; i++) xn = g / (1 + K1 * (xn * xn + yn * yn));
      return { name, x: Math.round((W / 2 + f * xn) * 100) / 100, y, ...destination(CAMERA, HEADING + turn, distance) };
    };
    const marks = [
      [-29, 800, 150],
      [-21, 2400, 650],
      [-12, 1200, 300],
      [-4, 3500, 520],
      [5, 900, 210],
      [13, 2800, 700],
      [21, 1600, 340],
      [29, 4000, 610],
    ].map(([turn, distance, y], i) => seen(`Mark ${i + 1}`, turn, distance, y));
    const SAVED = 'Saved calibration for this camera is on';
    const FROM_PROFILE = 'From your saved calibration for this camera';
    const correction = () => /Lens correction k₁ = (-?\d\.\d{3})/.exec(text())?.[1] ?? null;
    let applied: string | null = null;
    let reopened: string | null = null;
    const run = await play(
      page('a lens calibrated', [
        opened,
        step('a session of eight landmarks', async () => {
          pick(jsonInput(), [SESSION(marks)]);
          await until(() => text().includes('Camera position'), 'the solve');
          await until(() => text().includes('and lens correction k₁'), 'the calibration');
        }),
        step('Apply, and the FOV chip opened', async () => {
          click(byText('Apply'));
          // The correction in use is listed in the FOV chip's popover.
          click($('[data-fov-popover] > button'));
          await until(() => correction() !== null, 'the correction');
          applied = correction();
          click($('[data-fov-popover] > button'));
        }),
        step('the same photo opened again', async () => {
          pick(photoInput(), [PHOTO()]);
          await until(
            () => $('img[src^="blob:"]')?.getAttribute('alt') === 'synthetic-harbour.jpg' && text().includes('Synthcam SC-1 Harbour'),
            'the photo and its camera',
          );
          if (!text().includes(SAVED)) click($('[data-fov-popover] > button'));
          // The last photo's row can still be up while this one loads: what this load writes with the
          // profile's correction is where its FOV came from.
          await until(() => text().includes(SAVED) && text().includes(FROM_PROFILE), 'the saved calibration, on');
          reopened = correction();
        }),
      ]),
    );
    expect(Math.abs(Number(applied) - K1)).toBeLessThan(0.01);
    expect(reopened).toBe(applied);
    const profiles = Object.values(JSON.parse(run.storage.tpg_pinpoint_lens_profiles ?? '{}')) as { k1?: number }[];
    expect(profiles.map((p) => p.k1)).toEqual([Number(applied)]);
  });
});

describe('the sensor question', () => {
  /** A focal length and nothing that says the sensor's size; and a photo with no camera info at all. */
  const focalOnly = () =>
    new File([makeJpeg(1200, 800, cameraTiff({ make: 'Synthcam', model: 'SC-0 Unknown', focalMm: 4.25 }))], 'synthetic-focal-only.jpg', { type: 'image/jpeg' });
  const bare = () => new File([makeJpeg(1200, 800)], 'synthetic-bare.jpg', { type: 'image/jpeg' });
  const shown = (name: string) => () => $('img[src^="blob:"]')?.getAttribute('alt') === name;

  it('is asked of a photo with a focal length and no sensor, and goes when a photo with no camera info replaces it', async () => {
    reset();
    const run = await play(
      page('the sensor question', [
        step('a photo with only a focal length', async () => {
          pick(photoInput(), [focalOnly()]);
          await until(shown('synthetic-focal-only.jpg'), 'the photo shows');
        }),
        step('the FOV chip', async () => {
          click($('[data-fov-popover] > button'));
          await until(() => text().includes('but not the sensor'), 'the question');
        }),
        step('a photo with no camera info over it', async () => {
          pick(photoInput(), [bare()]);
          await until(() => shown('synthetic-bare.jpg')() && text().includes('No camera info in this photo'), 'the bare photo, and the popover saying so');
        }),
        // the page still answers: another mode's field appears
        step('Manual', async () => {
          click(byText('Manual'));
          await until(() => text().includes('Horizontal field of view (degrees)'), 'the manual field');
        }),
      ]),
    );
    expect(words(run, 'the FOV chip')).toContain('The photo has a focal length (|4.25|mm) but not the sensor.');
    expect(words(run, 'a photo with no camera info over it')).not.toContain('but not the sensor');
    expect(words(run, 'Manual')).toContain('Horizontal field of view (degrees)');
  });
});
