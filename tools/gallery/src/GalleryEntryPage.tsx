// /gallery/:pkg/:entry: one component's page. Its notes, then each state with its golden case, an
// "Open alone" link and the state at each of its widths: the solo page in an iframe at 1280 px
// (scaled to fit) and at 390 px, side by side on a wide screen and stacked on a phone. The iframes
// load lazily; a block or inline frame's iframe takes the height of what it shows.
import { useParams } from '@solidjs/router';
import type { GalleryEntry, GalleryState, GalleryWidth } from '@tpg-kit/ui';
import { createEffect, createMemo, createSignal, For, Loading, onSettled, Show } from 'solid-js';
import { fillHeight, indexPath, isPackage, loadPackage, markError, markReady, statePath, VIEWPORT_HEIGHT_PX, WIDTH_PX, widthsOf } from './entries';

const WIDTH_LABEL: Record<GalleryWidth, string> = { desktop: 'Desktop', phone: 'Phone' };

async function findEntry(pkg: string, name: string): Promise<GalleryEntry> {
  if (!isPackage(pkg)) throw new Error(`There's no package “${pkg}” in the gallery.`);
  const entry = (await loadPackage(pkg)).find((e) => e.id === `${pkg}/${name}`);
  if (!entry) throw new Error(`${pkg} has no entry “${name}”.`);
  return entry;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The entry the address names, or why there's none. */
type Found = { entry: GalleryEntry; error: null } | { entry: null; error: unknown };

export default function GalleryEntryPage() {
  const params = useParams();
  // The entry: asked for again when the address names another. Its answer says how it went (an
  // unknown package or entry has its line), and is read under the <Loading> below.
  const found = createMemo(
    (): Promise<Found> =>
      findEntry(params.pkg ?? '', params.entry ?? '').then(
        (entry): Found => ({ entry, error: null }),
        (error): Found => ({ entry: null, error }),
      ),
  );

  // The page says it's ready (or failed) once the answer is in: the effect waits for it.
  createEffect(
    () => found(),
    (answer) => {
      if (answer.entry) markReady();
      else markError(answer.error);
    },
  );

  return (
    <div data-gallery-page class="h-full overflow-y-auto">
      <div class="max-w-6xl mx-auto px-4 py-6">
        <a href={indexPath()} class="text-sm text-accent-blue hover:underline">
          ← Gallery
        </a>
        <Loading on={[params.pkg, params.entry]} fallback={<p class="mt-4 text-sm text-text-muted">Loading…</p>}>
          <Show when={found().entry} fallback={<p class="mt-4 text-sm text-accent-red">{messageOf(found().error)}</p>}>
            {(e) => (
              <>
                <header class="mt-3 mb-6 space-y-1">
                  <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h1 class="text-2xl font-semibold text-text-primary">{e().title}</h1>
                    <span class="font-mono text-xs text-text-muted">{e().id}</span>
                  </div>
                  <Show when={e().notes}>
                    <p class="text-sm text-text-secondary">{e().notes}</p>
                  </Show>
                  <p class="text-xs text-text-muted">
                    <Show when={e().covers.length > 0} fallback="Not one of the package’s exports">
                      Covers {e().covers.join(', ')}
                    </Show>
                    {' · '}a {e().frame} frame
                  </p>
                </header>
                <For each={e().states}>{(state) => <StateCard entry={e()} state={state} />}</For>
              </>
            )}
          </Show>
        </Loading>
      </div>
    </div>
  );
}

function StateCard(props: { entry: GalleryEntry; state: GalleryState }) {
  const widths = () => widthsOf(props.state);
  return (
    <section class="mb-6 rounded-lg border border-white/10 bg-bg-secondary p-4">
      <div class="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 class="font-medium text-text-primary">{props.state.title}</h2>
        <span class="font-mono text-xs text-text-muted">{props.state.id}</span>
        <a href={statePath(props.entry.id, props.state.id)} class="ml-auto text-xs text-accent-blue hover:underline">
          Open alone
        </a>
      </div>
      <Show when={props.state.golden}>
        {(golden) => (
          <p class="mb-3 text-xs text-text-muted">
            Golden case: <span class="font-mono break-words">{golden()}</span>
          </p>
        )}
      </Show>
      <div class="flex flex-col gap-4 lg:flex-row lg:items-start">
        <For each={widths()}>
          {(width) => (
            <figure class={width === 'desktop' ? 'w-full min-w-0 lg:flex-1' : 'w-full min-w-0 lg:w-[390px] lg:flex-none'}>
              <figcaption class="mb-1 text-xs text-text-muted">
                {WIDTH_LABEL[width]} · {WIDTH_PX[width]} px
              </figcaption>
              <Preview entry={props.entry} state={props.state} width={width} />
            </figure>
          )}
        </For>
      </div>
    </section>
  );
}

/** The solo page in an iframe at the width's viewport, scaled down to fit its column. */
function Preview(props: { entry: GalleryEntry; state: GalleryState; width: GalleryWidth }) {
  const px = () => WIDTH_PX[props.width];
  const sizesItself = () => props.entry.frame === 'block' || props.entry.frame === 'inline';
  const startHeight = () =>
    props.entry.frame === 'fill' ? fillHeight(props.entry, props.width) : props.entry.frame === 'overlay' ? VIEWPORT_HEIGHT_PX[props.width] : 240;
  // Both start from what the entry and the width say, and are set from what's measured after.
  const [height, setHeight] = createSignal(() => startHeight());
  const [room, setRoom] = createSignal(() => px());
  const [problem, setProblem] = createSignal<string | null>(null);
  const scale = () => Math.min(1, room() / px());
  let box: HTMLDivElement | undefined;
  let frame: HTMLIFrameElement | undefined;
  let poll: ReturnType<typeof setInterval> | undefined;
  let inner: ResizeObserver | undefined;

  onSettled(() => {
    const outer = new ResizeObserver(() => box && setRoom(box.clientWidth));
    if (box) outer.observe(box);
    return () => {
      outer.disconnect();
      clearInterval(poll);
      inner?.disconnect();
    };
  });

  // Once the solo page says it's ready, a block or inline frame takes the height of what it shows
  // (and follows it); a failure shows under the frame.
  const watch = () => {
    clearInterval(poll);
    inner?.disconnect();
    const started = Date.now();
    poll = setInterval(() => {
      const doc = frame?.contentDocument;
      const root = doc?.documentElement;
      if (!doc || !root) return;
      const error = root.getAttribute('data-gallery-error');
      if (error !== null || root.hasAttribute('data-gallery-ready')) {
        clearInterval(poll);
        setProblem(error);
        const shown = doc.querySelector<HTMLElement>('[data-gallery-frame]');
        const view = doc.defaultView as (Window & typeof globalThis) | null;
        if (sizesItself() && shown && view) {
          const measure = () => setHeight(Math.max(48, Math.ceil(shown.getBoundingClientRect().bottom + view.scrollY)));
          measure();
          inner = new view.ResizeObserver(measure);
          inner.observe(shown);
        }
      } else if (Date.now() - started > 60_000) {
        clearInterval(poll);
        setProblem("It didn't get ready within 60 s.");
      }
    }, 100);
  };

  return (
    <div>
      <div
        ref={box}
        class="relative overflow-hidden rounded-md border border-white/10 bg-bg-primary"
        style={{ 'max-width': `${px() + 2}px`, height: `${Math.ceil(height() * scale())}px` }}
      >
        <iframe
          ref={frame}
          src={statePath(props.entry.id, props.state.id)}
          title={`${props.entry.title}: ${props.state.title}, ${WIDTH_LABEL[props.width].toLowerCase()}`}
          loading="lazy"
          onLoad={watch}
          class="absolute left-0 top-0 border-0"
          style={{ width: `${px()}px`, height: `${height()}px`, transform: `scale(${scale()})`, 'transform-origin': '0 0' }}
        />
      </div>
      <Show when={problem()}>{(message) => <p class="mt-1 text-xs text-accent-red break-words">{message()}</p>}</Show>
    </div>
  );
}
