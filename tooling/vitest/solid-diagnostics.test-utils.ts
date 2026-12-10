// Solid's diagnostics: a test during which Solid reports a warning or an error fails.
//
// Solid 2 says when code is written the old way (docs/solid.md, "What Solid tells you while the page
// runs"): its dev build by itself, and its attribution engine when that is switched on, which the dev
// server does in a browser and vitest doesn't. So this switches the engine on, as the dev server's
// plugin has it (no log of every re-run, no cost checks), listens to Solid's own diagnostics channel,
// and fails any test during which a warning or an error was reported. The channel is Solid's
// (OBSERVE.diagnostics), not the console, so a test that takes console.warn for itself hides nothing.
//
// jsdom.test-utils.ts imports this, so it is set up before every test file of a `dom: true` package. A
// file with no DOM (a `@vitest-environment node` file in such a package) imports it itself.
//
// - A test that draws one on purpose says which: allowSolidDiagnostics('ASYNC_WATERFALL') at its top.
// - TPG_SOLID_ATTRIBUTION=0 leaves the engine off (to see whether a failure is the engine's finding).
// - What is drawn after a file's last test (a timer, a late microtask) fails the file: the check after
//   all of them waits two turns of the task queue for it, and allows nothing.
// - A REACTIVITY_HALTED fails the test that drew it, and the halt is then lifted (resetErrorHalt), so
//   the file's later tests run on a Solid that updates, and say what they find themselves.
// - A file that makes a fresh module registry (vi.resetModules) loads a Solid of its own each time:
//   it calls hearFreshSolid() after each reset, before what it loads uses Solid, and this hears that
//   copy too. (tools/host/src/diagnostics.test.tsx and ui/shell's renderShell read console.warn for it
//   instead.)
import * as solid from 'solid-js';
import { afterAll, afterEach, expect } from 'vitest';

type Solid = typeof solid;

const drawn: { code: string; text: string }[] = [];
let allowed: ReadonlySet<string> = new Set();
/** The copies of Solid that halted since the last check: each is revived after it. */
const halted = new Set<Solid>();
/** The channels listened to: one per copy of Solid, however often a file asks. */
const heard = new WeakSet<object>();

function hear(copy: Solid): boolean {
  const channel = copy.OBSERVE?.diagnostics;
  if (!channel || heard.has(channel)) return false;
  heard.add(channel);
  channel.subscribe((event) => {
    if (event.severity === 'info') return; // advice, by Solid's own word not something to fail on
    if (event.code === 'REACTIVITY_HALTED') halted.add(copy);
    drawn.push({
      code: event.code,
      text: `[${event.code}] ${event.message}${
        event.ownerPath
          ? `
    in ${event.ownerPath.join(' › ')}`
          : ''
      }`,
    });
  });
  return true;
}

async function switchAttributionOn(): Promise<void> {
  if (process.env.TPG_SOLID_ATTRIBUTION === '0') return;
  (await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
}

await switchAttributionOn();
hear(solid);

/**
 * After vi.resetModules(): listens to the copy of Solid the fresh registry loads (and switches its
 * attribution engine on), into the same check. Call it before importing what uses Solid.
 */
export async function hearFreshSolid(): Promise<void> {
  const copy: Solid = await import('solid-js');
  if (hear(copy)) await switchAttributionOn();
}

/** For the test that calls it: these diagnostics are expected (say why beside the call). Any other still fails it. */
export function allowSolidDiagnostics(...codes: string[]): void {
  allowed = new Set(codes);
}

/**
 * What Solid has reported since the last look, the allowed codes left out, and forgets it. The check
 * after each test is this; a test of the check itself (ui/ui's diagnostics-guard.test.tsx) takes it first.
 */
export function takeSolidDiagnostics(): string[] {
  const unexpected = drawn.splice(0).filter((d) => !allowed.has(d.code));
  allowed = new Set();
  return unexpected.map((d) => d.text);
}

/** Lifts every halt reported since the last look: what drew it has been told, and Solid runs again. */
function revive(): void {
  for (const copy of halted) copy.resetErrorHalt();
  halted.clear();
}

/** The real setTimeout, taken before any test can fake the timers. */
const later = globalThis.setTimeout;

/**
 * What Solid reports in the next two turns of the task queue (a timer due now, the flush its write
 * queues), with nothing allowed: the check after a file's last test.
 */
export async function lateSolidDiagnostics(): Promise<string[]> {
  for (let turn = 0; turn < 2; turn++) await new Promise((done) => later(done, 0));
  allowed = new Set();
  return takeSolidDiagnostics();
}

const SAID = 'Solid reported this while the test ran (docs/solid.md, "What Solid tells you while the page runs")';

afterEach(() => {
  const unexpected = takeSolidDiagnostics();
  revive();
  expect(unexpected, SAID).toEqual([]);
});

afterAll(async () => {
  const unexpected = await lateSolidDiagnostics();
  revive();
  expect(unexpected, 'Solid reported this after the last test of the file (a timer, or a late microtask)').toEqual([]);
});
