#!/usr/bin/env node
// The gallery's browser run: every state of every entry, alone in its own document (the solo
// page), at 1280 px and at 390 px, in the dark theme, with plain Playwright. Plus the index and each
// entry page at both widths. It's a phase gate, outside ci:local: it needs a running dev server and
// the GPU. Screenshots and report.json are artefacts, never goldens.
//
//   node tools/gallery/scripts/shoot.mjs --url http://localhost:<port> [--only map/ --only ui/button]
//        [--widths desktop,phone] [--out <dir>] [--jobs 4] [--no-pages] [--allow-swiftshader]
//
// A shot fails on:
// - its browser context not being made, or its page not opening (the failure is the shot's: the
//   run goes on);
// - a console error or an uncaught page error (no allowlist: a state that fails on purpose does it
//   without one), or the page saying data-gallery-error, or not getting ready in its ready window
//   (30 s; 60 s for a state with a map: a fill frame, or a page that shows a MapLibre map);
// - not finishing by its deadline, its ready window plus 30 s (an entry page's window includes its
//   iframes' 60 s): the shot is given up, its context closed, and the run moves on;
// - a missing dark theme: :root without the tokens' variables, or a body whose background isn't the
//   tokens' dark surface-page (read from @tpg-kit/tokens' THEMES);
// - on the phone, anything pushing the page sideways (the document, or the page's own scroller,
//   wider than the layout viewport, or a visible element running past its right edge, in a fixed
//   overlay too: see sideways()): tables and maps scroll inside their own boxes;
// - on map/map's `controls` state, MapLibre's controls not as D46 has them (checkControls below).
// The run fails at the start if the browser draws WebGL with SwiftShader (headless Chromium's
// default, which misleads on maps), unless --allow-swiftshader. Every context has the same locale
// (en-US) and time zone (UTC), whatever the machine's, so numbers and times read as the goldens'.
//
// Writes <out>/<entry id>/<state>.<width>.png (full page for inline and block frames, the viewport
// for fill and overlay), the pages as <out>/pages/…, crops of the map's controls, report.json and an
// index.html contact sheet. Default --out: <repo>/.gallery-shots/ (gitignored).
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const { values: args } = parseArgs({
  allowNegative: true,
  options: {
    url: { type: 'string' },
    only: { type: 'string', multiple: true },
    widths: { type: 'string', default: 'desktop,phone' },
    out: { type: 'string' },
    jobs: { type: 'string', default: '4' },
    pages: { type: 'boolean', default: true },
    'allow-swiftshader': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});

if (args.help) {
  console.log(
    'node tools/gallery/scripts/shoot.mjs --url <dev server> [--only <entry or state prefix>]… [--widths desktop,phone] [--out <dir>] [--jobs 4] [--no-pages] [--allow-swiftshader]',
  );
  process.exit(0);
}

const base = (args.url ?? process.env.GALLERY_URL ?? '').replace(/\/+$/, '');
if (!/^https?:\/\//.test(base)) {
  console.error('shoot: pass the gallery dev server as --url http://localhost:<port> (or set GALLERY_URL). Orchestrator runs it.');
  process.exit(2);
}
const WIDTHS = args.widths.split(',').map((w) => w.trim());
for (const w of WIDTHS) if (w !== 'desktop' && w !== 'phone') throw new Error(`shoot: --widths takes desktop and phone, not ${w}`);
const JOBS = Math.max(1, Number(args.jobs) || 4);
const OUT = resolve(args.out ?? join(REPO, '.gallery-shots'));
const ONLY = args.only ?? [];
const wanted = (path) => ONLY.length === 0 || ONLY.some((p) => path.startsWith(p.replace(/^\/?(gallery\/)?/, '')));

// The tokens' dark theme, read from the one source (packages/tokens/src/themes.ts; Node strips its types).
const { THEMES, channels } = await import(pathToFileURL(join(REPO, 'packages/tokens/src/themes.ts')).href);
const DARK_PAGE = channels(THEMES.dark['surface-page']); // '15 15 26'
const DARK_PAGE_RGB = `rgb(${DARK_PAGE.split(' ').join(', ')})`;
const DARK_PANEL_95 = `rgba(${channels(THEMES.dark['surface-panel']).split(' ').join(', ')}, 0.95)`;

const CONTEXTS = {
  desktop: { viewport: { width: 1280, height: 800 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};
/** One locale and time zone for every context, whatever the machine's (a locale with another thousands separator shows map/map/measuring's "1,146 km" as "1.146 km"). */
const PINNED = { locale: 'en-US', timezoneId: 'UTC' };
/** A shot's context: its width, the dark theme, no motion, the pinned locale and time zone. */
const contextOptions = (width) => ({ ...CONTEXTS[width], colorScheme: 'dark', reducedMotion: 'reduce', ...PINNED });
/** The states whose MapLibre controls the run checks (D46). */
const CONTROL_STATES = new Set(['map/map/controls']);
/** A page's ready window, from its navigation: 30 s, or 60 s for a state with a map (whatever its frame). */
const READY_MS = 30_000;
const MAP_READY_MS = 60_000;
/** A shot's deadline is its ready window plus this: then it's given up and its context closed. */
const GRACE_MS = 30_000;
/** How long a given-up shot's context gets to close before the run moves on without it. */
const CLOSE_MS = 10_000;

/** The GPU flags: without them headless Chromium draws WebGL with SwiftShader. */
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const failures = [];
let renderer = null;
try {
  renderer = await webglRenderer();
  console.log(`shoot: WebGL renderer: ${renderer ?? 'none'}`);
  if (!renderer) throw new Error('shoot: the browser has no WebGL, so no map can draw');
  if (/swiftshader/i.test(renderer) && !args['allow-swiftshader'])
    throw new Error('shoot: the browser draws WebGL with SwiftShader, which misleads on maps. Fix the GPU flags, or pass --allow-swiftshader to run anyway.');

  const list = await shotList();
  const jobs = [];
  for (const item of list) {
    if (!wanted(`${item.entry}/${item.state}`)) continue;
    for (const width of item.widths) if (WIDTHS.includes(width)) jobs.push({ kind: 'state', ...item, width });
  }
  if (jobs.length === 0) throw new Error(`shoot: nothing to shoot (${list.length} states in the gallery, --only ${ONLY.join(' ') || '(none)'})`);
  for (const id of CONTROL_STATES)
    if (wanted(id) && !list.some((s) => `${s.entry}/${s.state}` === id)) failures.push(`the MapLibre controls check found no ${id} state`);
  if (args.pages) {
    const entries = [...new Set(jobs.map((j) => j.entry))];
    for (const width of WIDTHS) {
      jobs.push({ kind: 'page', title: 'the index', path: '/gallery', file: `pages/index.${width}.png`, width });
      for (const entry of entries)
        jobs.push({ kind: 'page', title: `the ${entry} page`, path: `/gallery/${entry}`, entry, file: `pages/${entry}.${width}.png`, width });
    }
  }

  // A previous run's folder is replaced; any other folder that isn't empty is left alone.
  if (existsSync(OUT) && readdirSync(OUT).length > 0) {
    if (!existsSync(join(OUT, 'report.json'))) throw new Error(`shoot: ${OUT} isn't empty and holds no report.json: pick another --out`);
    rmSync(OUT, { recursive: true, force: true });
  }
  mkdirSync(OUT, { recursive: true });
  const started = Date.now();
  const results = await pool(jobs, JOBS, shoot);
  const failed = results.filter((r) => r.failures.length > 0);
  const report = {
    url: base,
    renderer,
    widths: WIDTHS,
    only: ONLY,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    shots: results.length,
    failed: failed.length,
    runFailures: failures,
    results,
  };
  writeFileSync(join(OUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(OUT, 'index.html'), contactSheet(report));
  for (const r of failed) console.log(`FAIL ${r.path} @ ${r.width}\n${r.failures.map((f) => `  - ${f}`).join('\n')}`);
  for (const f of failures) console.log(`FAIL ${f}`);
  console.log(
    `shoot: ${results.length} shots (${jobs.filter((j) => j.kind === 'state').length} states, ${jobs.filter((j) => j.kind === 'page').length} pages) in ${report.seconds} s, ${failed.length} failed${failures.length ? `, ${failures.length} run failures` : ''}. Report: ${join(OUT, 'report.json')}`,
  );
  process.exitCode = failed.length > 0 || failures.length > 0 ? 1 : 0;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await browser.close();
}

/** What the browser draws WebGL with (WEBGL_debug_renderer_info), or null without WebGL. */
async function webglRenderer() {
  const page = await browser.newPage(PINNED);
  try {
    return await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl');
      if (!gl) return null;
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      return String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    });
  } finally {
    await page.close();
  }
}

/** The gallery's states, as the index page lists them (window.__gallery): the script never imports Solid code. */
async function shotList() {
  const context = await browser.newContext(contextOptions('desktop'));
  try {
    const page = await context.newPage();
    await page.goto(`${base}/gallery`, { waitUntil: 'domcontentloaded', timeout: READY_MS });
    await page.waitForFunction(() => Array.isArray(window.__gallery), null, { timeout: READY_MS });
    return await page.evaluate(() => window.__gallery);
  } finally {
    await context.close();
  }
}

/** Runs `fn` over `items`, `n` at a time, keeping the items' order in the results. */
async function pool(items, n, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
      const r = results[i];
      console.log(`${r.failures.length ? 'FAIL' : 'ok  '} ${r.width.padEnd(7)} ${r.path} (${r.ms} ms)`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return results;
}

/**
 * One shot: a fresh context (its own storage), the page, its checks and its screenshot, by a deadline.
 * The clock holds the shot's ready window (`ready`: 30 s, 60 s once it's known to be a map's state)
 * and what an entry page waits for its iframes (`frames`); the deadline, read as they change, is
 * both plus GRACE_MS. A shot past it (a page stuck in a loop, an untimed evaluate that never comes
 * back) is recorded as a failure and its context closed; whatever the abandoned work does after
 * that reaches the result no more. take() makes the context, inside its try and by the deadline
 * too, so a context that can't be made is the shot's failure and the run goes on.
 */
async function shoot(job) {
  const started = Date.now();
  const file = job.kind === 'state' ? `${job.entry}/${job.state}.${job.width}.png` : job.file;
  const result = { kind: job.kind, entry: job.entry ?? null, state: job.state ?? null, title: job.title, path: job.path, width: job.width, file, failures: [] };
  const clock = {
    ready: job.kind === 'state' && job.frame === 'fill' ? MAP_READY_MS : READY_MS,
    frames: job.kind === 'page' && job.entry ? MAP_READY_MS : 0,
  };
  // the shot's context once take() has made it, and whether the shot is over (done or given up)
  const shot = { context: null, over: false };
  const fail = (message) => {
    if (!shot.over) result.failures.push(message);
  };
  let timer;
  const deadline = new Promise((resolve) => {
    const tick = () => {
      if (Date.now() - started >= clock.ready + clock.frames + GRACE_MS) resolve('late');
      else timer = setTimeout(tick, 250);
    };
    tick();
  });
  const outcome = await Promise.race([take(job, shot, result, fail, clock).then(() => 'done'), deadline]);
  clearTimeout(timer);
  shot.over = true;
  if (outcome === 'late') {
    const window = clock.ready + clock.frames;
    result.failures.push(`didn't finish in ${(window + GRACE_MS) / 1000} s (its ${window / 1000} s ready window and ${GRACE_MS / 1000} s more): given up`);
    result.timedOut = true;
  }
  if (shot.context) {
    const closed = await Promise.race([
      shot.context.close().then(
        () => true,
        () => true,
      ),
      new Promise((resolve) => setTimeout(() => resolve(false), CLOSE_MS)),
    ]);
    if (!closed) result.failures.push(`its browser context didn't close within ${CLOSE_MS / 1000} s: left to the browser's own close`);
  }
  result.readyWindowMs = clock.ready;
  result.ms = Date.now() - started;
  return result;
}

/**
 * The shot's work: its context (kept in `shot` for shoot() to close), the page, ready in its window,
 * its checks and its screenshot. Any failure, making the context or opening the page included, is
 * the shot's: it lands in the report and the run goes on.
 */
async function take(job, shot, result, fail, clock) {
  const phone = job.width === 'phone';
  try {
    const context = await browser.newContext(contextOptions(job.width));
    if (shot.over) {
      // made after the shot was given up, so after shoot() closed what it had: close it here
      await context.close().catch(() => {});
      return;
    }
    shot.context = context;
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const where = msg.location()?.url ? ` (${msg.location().url.replace(base, '')})` : '';
      fail(`console error: ${msg.text()}${where}`);
    });
    page.on('pageerror', (error) => fail(`page error: ${error.message}`));
    const from = Date.now();
    await page.goto(base + job.path, { waitUntil: 'domcontentloaded', timeout: clock.ready });
    await untilReady(page, job, clock, from);
    const error = await page.evaluate(() => document.documentElement.getAttribute('data-gallery-error'));
    if (error !== null) fail(`the page failed: ${error}`);
    if (job.kind === 'page' && job.entry) result.frames = await waitForFrames(page, fail);

    result.theme = await page.evaluate(() => ({
      surfacePage: getComputedStyle(document.documentElement).getPropertyValue('--tpg-surface-page').trim(),
      body: getComputedStyle(document.body).backgroundColor,
    }));
    if (result.theme.surfacePage !== DARK_PAGE) fail(`no dark theme: :root's --tpg-surface-page is "${result.theme.surfacePage}", not "${DARK_PAGE}"`);
    if (result.theme.body !== DARK_PAGE_RGB) fail(`no dark theme: the body's background is ${result.theme.body}, not ${DARK_PAGE_RGB}`);

    if (phone) {
      const w = await page.evaluate(sideways);
      result.width_px = w;
      const expected = CONTEXTS.phone.viewport.width;
      if (w.viewport !== expected) fail(`the phone's layout viewport is ${w.viewport} px, not ${expected}: is the page's viewport meta tag missing or wrong?`);
      if (w.document > w.viewport) fail(`sideways overflow: the page is ${w.document} px wide on a ${w.viewport} px phone`);
      if (w.scroller && w.scroller.scroll > w.scroller.client)
        fail(`sideways overflow: the page's content is ${w.scroller.scroll} px wide in ${w.scroller.client} px`);
      for (const o of w.past) fail(`sideways overflow: ${o.what} reaches ${o.right} px on a ${w.viewport} px phone`);
      if (w.more > 0) fail(`sideways overflow: and ${w.more} more past the edge`);
    }

    mkdirSync(dirname(join(OUT, result.file)), { recursive: true });
    await page.screenshot({ path: join(OUT, result.file), fullPage: job.kind === 'page' || job.frame === 'inline' || job.frame === 'block' });
    if (job.kind === 'state' && CONTROL_STATES.has(`${job.entry}/${job.state}`)) result.controls = await checkControls(page, job, fail);
  } catch (error) {
    fail(String(error instanceof Error ? error.message : error).split('\n')[0]);
  }
}

/**
 * Waits until the page says ready (or failed) within its ready window, counted from its navigation:
 * 30 s, and 60 s for a state with a map, whatever its frame. A fill frame's state has the long
 * window from the start; any other state gets it as soon as its page shows a MapLibre map (a block
 * frame's CommunityMap, an overlay's MapPreviewModal), which the first wait looks for.
 */
async function untilReady(page, job, clock, from) {
  const wait = (fn) =>
    page.waitForFunction(fn, null, { timeout: Math.max(1, from + clock.ready - Date.now()), polling: 250 }).then(
      (handle) => handle.jsonValue(),
      (error) => {
        if (error instanceof Error && error.name === 'TimeoutError') return 'late';
        throw error;
      },
    );
  let seen = await wait(() => {
    const root = document.documentElement;
    if (root.hasAttribute('data-gallery-ready') || root.hasAttribute('data-gallery-error')) return 'settled';
    return document.querySelector('.maplibregl-map') ? 'map' : false;
  });
  if (seen === 'map') {
    if (job.kind === 'state') clock.ready = Math.max(clock.ready, MAP_READY_MS);
    seen = await wait(() => document.documentElement.hasAttribute('data-gallery-ready') || document.documentElement.hasAttribute('data-gallery-error'));
  }
  if (seen === 'late') throw new Error(`didn't get ready in ${clock.ready / 1000} s${clock.ready === MAP_READY_MS ? ' (a map’s window)' : ''}`);
}

/**
 * What pushes a phone's page sideways, measured in the page (Playwright sends the function's source,
 * so it uses nothing from outside). The width is the layout viewport's, documentElement.clientWidth:
 * on a mobile context Chromium widens window.innerWidth to the content's width, so a check against
 * it never fires. Three measures:
 * - the document's scrollWidth (what's in the flow, a portal on <body> included);
 * - the solo page's own scroller (the state's frame);
 * - `past`: every visible element whose right edge is past the viewport's while its left edge is
 *   inside it, unless a box of its own clips it (an ancestor in its containing-block chain whose
 *   overflow-x isn't visible: a table's scroller, a map). That catches what the other two can't see:
 *   a box inside a fixed overlay (a modal, a full-screen search) runs past the screen without
 *   widening anything. The document, the body and the page's scroller don't count as boxes of its
 *   own: they are the page. An element wholly past the edge (a closed drawer) shows nothing, so it
 *   isn't counted; of nested ones only the outermost is, the first five by name.
 */
function sideways() {
  const root = document.documentElement;
  const vw = root.clientWidth;
  const scroller = document.querySelector('[data-gallery-page]');
  const page = new Set([root, document.body, scroller].filter(Boolean));
  const styles = new Map();
  const style = (el) => {
    if (!styles.has(el)) styles.set(el, getComputedStyle(el));
    return styles.get(el);
  };
  const mode = (s) => (s.position === 'fixed' ? 'fixed' : s.position === 'absolute' ? 'absolute' : 'flow');
  // A box that is the containing block of fixed (and absolute) descendants although it isn't positioned.
  const holdsFixed = (s) =>
    s.transform !== 'none' ||
    s.perspective !== 'none' ||
    s.filter !== 'none' ||
    (s.backdropFilter ?? 'none') !== 'none' ||
    /layout|paint|strict|content/.test(s.contain) ||
    (s.containerType ?? 'normal') !== 'normal' ||
    /transform|perspective|filter/.test(s.willChange);
  // Whether a box of its own clips `el`: CSS clips a descendant only through the ancestors on its
  // containing-block chain (a fixed box escapes every ancestor but one that holds fixed ones).
  const clipped = (el) => {
    let m = mode(style(el));
    for (let a = el.parentElement; a; a = a.parentElement) {
      const s = style(a);
      const onChain = m === 'flow' || (m === 'absolute' ? s.position !== 'static' || holdsFixed(s) : holdsFixed(s));
      if (!onChain) continue;
      if (page.has(a)) return false;
      if (s.overflowX !== 'visible') return true;
      m = mode(s);
    }
    return false;
  };
  const visible = (el, r) =>
    r.width > 0 &&
    r.height > 0 &&
    (typeof el.checkVisibility === 'function' ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : style(el).visibility !== 'hidden');
  const name = (el) => {
    const classes = [...el.classList]
      .slice(0, 3)
      .map((c) => `.${c}`)
      .join('');
    const position = style(el).position;
    return `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${classes}>${position === 'fixed' || position === 'absolute' ? ` (${position})` : ''}`;
  };
  const past = [];
  for (const el of document.body.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    if (r.right <= vw + 1 || r.left >= vw) continue;
    if (!visible(el, r) || clipped(el)) continue;
    if (past.some((p) => p.el.contains(el))) continue;
    past.push({ el, right: Math.round(r.right) });
  }
  return {
    viewport: vw,
    innerWidth: window.innerWidth,
    document: root.scrollWidth,
    scroller: scroller ? { scroll: scroller.scrollWidth, client: scroller.clientWidth } : null,
    past: past.slice(0, 5).map((p) => ({ what: name(p.el), right: p.right })),
    more: Math.max(0, past.length - 5),
  };
}

/** On an entry page: every iframe in view gets ready (lazy ones below the fold aren't loaded). */
async function waitForFrames(page, fail) {
  const read = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('iframe')].map((f) => {
        const box = f.getBoundingClientRect();
        const root = f.contentDocument?.documentElement;
        return {
          src: f.getAttribute('src'),
          inView: box.bottom > 0 && box.top < window.innerHeight,
          ready: !!root && root.hasAttribute('data-gallery-ready'),
          error: root?.getAttribute('data-gallery-error') ?? null,
        };
      }),
    );
  const until = Date.now() + MAP_READY_MS;
  let frames = await read();
  while (frames.some((f) => f.inView && !f.ready && f.error === null) && Date.now() < until) {
    await page.waitForTimeout(250);
    frames = await read();
  }
  for (const f of frames) {
    if (f.error !== null) fail(`the iframe ${f.src} failed: ${f.error}`);
    else if (f.inView && !f.ready) fail(`the iframe ${f.src} didn't get ready`);
  }
  return frames;
}

/**
 * MapLibre's controls as D46 has them: maplibre-gl.css loaded (.maplibregl-map relative and
 * clipping); on a desktop the navigation group in the map's top-right corner with zoom in, zoom out
 * and the compass, each with its icon; on a phone no such group showing (<Map> adds none under
 * 768 px, and map.css hides one at ≤ 767 px); the
 * attribution in the bottom-right corner with map.css's colours, compact on a phone and lifted
 * 4.5 rem, opening on a tap. Crops of the boxes go next to the screenshot, for a look by eye.
 */
async function checkControls(page, job, fail) {
  const phone = job.width === 'phone';
  const found = await page.evaluate(
    ({ phone, panel }) => {
      const problems = [];
      const rect = (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      };
      const map = document.querySelector('.maplibregl-map');
      if (!map) return { problems: ['no .maplibregl-map on the page'], boxes: {} };
      const style = getComputedStyle(map);
      if (style.position !== 'relative') problems.push(`.maplibregl-map is position ${style.position}, not relative: maplibre-gl.css isn't loaded`);
      if (style.overflow !== 'hidden') problems.push(`.maplibregl-map's overflow is ${style.overflow}, not hidden: maplibre-gl.css isn't loaded`);
      const m = rect(map);
      const inside = (b) => b.left >= m.left - 1 && b.right <= m.right + 1 && b.top >= m.top - 1 && b.bottom <= m.bottom + 1;
      const boxes = { map: m };

      // <Map> adds no navigation control under 768 px, and map.css hides one at ≤ 767 px.
      const group = map.querySelector('.maplibregl-ctrl-top-right .maplibregl-ctrl-group');
      if (phone) {
        if (group && getComputedStyle(group).display !== 'none') problems.push('the navigation control shows on a phone: map.css hides it at ≤ 767 px');
      } else if (!group) problems.push('no navigation control (.maplibregl-ctrl-top-right .maplibregl-ctrl-group)');
      else {
        const g = rect(group);
        boxes.navigation = g;
        if (!inside(g)) problems.push('the navigation control sits outside the map');
        if (m.right - g.right > 24 || g.top - m.top > 24)
          problems.push(
            `the navigation control isn't in the top-right corner (${Math.round(m.right - g.right)} px from the right, ${Math.round(g.top - m.top)} px from the top)`,
          );
        for (const button of ['zoom-in', 'zoom-out', 'compass']) {
          const icon = group.querySelector(`.maplibregl-ctrl-${button} .maplibregl-ctrl-icon`);
          if (!icon) problems.push(`no ${button} button in the navigation control`);
          else if (getComputedStyle(icon).backgroundImage === 'none') problems.push(`the ${button} button has no icon: maplibre-gl.css isn't loaded`);
        }
      }

      const attrib = map.querySelector('.maplibregl-ctrl-bottom-right .maplibregl-ctrl-attrib');
      if (!attrib) problems.push('no attribution control (.maplibregl-ctrl-bottom-right .maplibregl-ctrl-attrib)');
      else {
        // Compact, the attribution is its (i) button (the box itself is a sliver under it).
        const button = attrib.querySelector('.maplibregl-ctrl-attrib-button');
        const a = rect(phone && button ? button : attrib);
        boxes.attribution = rect(attrib.parentElement);
        if (!inside(a)) problems.push('the attribution sits outside the map');
        const background = getComputedStyle(attrib).backgroundColor;
        if (background !== panel) problems.push(`the attribution's background is ${background}, not map.css's ${panel}`);
        if (phone) {
          if (!attrib.classList.contains('maplibregl-compact')) problems.push("the attribution isn't compact on a phone");
          const bottom = getComputedStyle(attrib.parentElement).bottom;
          if (bottom !== '72px') problems.push(`the bottom-right controls sit ${bottom} up, not map.css's 4.5rem (72px)`);
        } else if (m.right - a.right > 24 || m.bottom - a.bottom > 24) {
          problems.push(
            `the attribution isn't in the bottom-right corner (${Math.round(m.right - a.right)} px from the right, ${Math.round(m.bottom - a.bottom)} px from the bottom)`,
          );
        }
      }
      return { problems, boxes, compact: attrib?.classList.contains('maplibregl-compact') ?? null };
    },
    { phone, panel: DARK_PANEL_95 },
  );
  for (const p of found.problems) fail(`MapLibre controls: ${p}`);

  const stem = join(OUT, job.entry, `${job.state}.${job.width}`);
  const crop = async (box, name) => {
    if (!box || box.width === 0 || box.height === 0) return null;
    const pad = 12;
    const vp = page.viewportSize();
    const x = Math.max(0, box.x - pad);
    const y = Math.max(0, box.y - pad);
    const clip = { x, y, width: Math.min(vp.width - x, box.width + 2 * pad), height: Math.min(vp.height - y, box.height + 2 * pad) };
    const path = `${stem}.${name}.png`;
    await page.screenshot({ path, clip });
    return relative(OUT, path).split('\\').join('/');
  };
  const crops = { navigation: await crop(found.boxes.navigation, 'navigation'), attribution: await crop(found.boxes.attribution, 'attribution') };

  // On a phone the compact attribution opens on a tap.
  let opens = null;
  if (phone && found.boxes.attribution) {
    const button = page.locator('.maplibregl-ctrl-bottom-right .maplibregl-ctrl-attrib-button');
    if ((await button.count()) === 0) fail('MapLibre controls: the compact attribution has no button to open it');
    else {
      await button.tap();
      opens = await page
        .waitForFunction(() => document.querySelector('.maplibregl-ctrl-attrib')?.classList.contains('maplibregl-compact-show'), null, { timeout: 3_000 })
        .then(
          () => true,
          () => false,
        );
      if (!opens) fail("MapLibre controls: a tap on the attribution's button doesn't open it");
      else {
        const box = await page.locator('.maplibregl-ctrl-bottom-right').boundingBox();
        crops.attributionOpen = await crop(box, 'attribution-open');
      }
    }
  }
  return { ...found, crops, opens };
}

function html(text) {
  return String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

/** One page of every shot, failures first, for a look by eye. */
function contactSheet(report) {
  const rows = [...report.results].sort((a, b) => (b.failures.length > 0) - (a.failures.length > 0));
  const cell = (r) => {
    const extra = r.controls?.crops ? Object.values(r.controls.crops).filter(Boolean) : [];
    return `<figure class="${r.failures.length ? 'bad' : 'ok'}">
  <figcaption><b>${html(r.path)}</b> · ${html(r.width)} · ${r.ms} ms${r.title ? `<br>${html(r.title)}` : ''}</figcaption>
  <a href="${html(r.file)}"><img loading="lazy" src="${html(r.file)}" alt=""></a>
  ${extra.map((f) => `<a href="${html(f)}"><img class="crop" loading="lazy" src="${html(f)}" alt=""></a>`).join('')}
  ${r.failures.length ? `<ul>${r.failures.map((f) => `<li>${html(f)}</li>`).join('')}</ul>` : ''}
</figure>`;
  };
  return `<!doctype html>
<meta charset="utf-8">
<title>Gallery shots</title>
<style>
  body { background: #111; color: #ddd; font: 13px system-ui, sans-serif; margin: 16px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
  figure { margin: 0; padding: 8px; border: 1px solid #333; border-radius: 6px; }
  figure.bad { border-color: #c33; }
  img { max-width: 100%; display: block; margin-top: 6px; }
  img.crop { max-width: 48%; display: inline-block; margin-right: 4px; }
  ul { color: #f88; padding-left: 18px; }
</style>
<h1>Gallery shots</h1>
<p>${html(report.url)} · WebGL: ${html(report.renderer ?? 'none')} · ${report.shots} shots, ${report.failed} failed · ${report.seconds} s</p>
${report.runFailures.length ? `<ul>${report.runFailures.map((f) => `<li>${html(f)}</li>`).join('')}</ul>` : ''}
<div class="grid">
${rows.map(cell).join('\n')}
</div>
`;
}
