// /gallery/:pkg/:entry/:state: one state alone in its own document (a standalone route: no nav, no
// tracker start-up). What the entry pages' iframes show and the browser run shoots. In order: the
// document scrolls as a whole (so a screenshot and the phone's overflow check see everything), a
// fresh in-memory UI storage goes in (the site's Twemoji folder kept), the state's setup runs, it
// renders in its frame, its play runs, and once the fonts are in and two frames have passed,
// <html> gets data-gallery-ready, or data-gallery-error with the message. The query string is the
// page's own, so a state that reads it (AuthCallback's) gets it.
import { useParams } from '@solidjs/router';
import { installedSite } from '@tpg-kit/shell';
import type { GalleryEntry, GalleryState, UiStorage } from '@tpg-kit/ui';
import { setUiPlatform } from '@tpg-kit/ui';
import type { JSX } from '@solidjs/web';
import { createSignal, ErrorBoundary, onMount, Show } from 'solid-js';
import { fillHeight, isPackage, loadPackage, markError, markReady, PHONE_MAX_PX } from './entries';

interface Shown {
  entry: GalleryEntry;
  state: GalleryState;
}

function memoryStorage(): UiStorage {
  const data = new Map<string, string>();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) };
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** The standalone frame (ShellApp's root and <main>) gives up its fixed height and its clipping. */
function letTheDocumentScroll(page: HTMLElement): void {
  document.documentElement.setAttribute('data-gallery-solo', '');
  for (const el of [document.documentElement, document.body, document.getElementById('root')]) if (el) el.style.height = 'auto';
  for (let el = page.parentElement; el && el !== document.body; el = el.parentElement) {
    el.style.height = 'auto';
    el.style.overflow = 'visible';
  }
}

async function findState(pkg: string | undefined, name: string | undefined, id: string | undefined): Promise<Shown> {
  if (!isPackage(pkg)) throw new Error(`There's no package “${pkg}” in the gallery.`);
  const entry = (await loadPackage(pkg)).find((e) => e.id === `${pkg}/${name}`);
  if (!entry) throw new Error(`${pkg} has no entry “${name}”.`);
  const state = entry.states.find((s) => s.id === id);
  if (!state) throw new Error(`${entry.id} has no state “${id}”.`);
  return { entry, state };
}

export default function GallerySolo() {
  const params = useParams();
  const [shown, setShown] = createSignal<Shown | null>(null);
  const [failure, setFailure] = createSignal<string | null>(null);
  let page: HTMLDivElement | undefined;
  let frame: HTMLDivElement | undefined;

  const fail = (error: unknown) => {
    if (failure() === null) setFailure(markError(error));
  };

  onMount(async () => {
    if (page) letTheDocumentScroll(page);
    try {
      const found = await findState(params.pkg, params.entry, params.state);
      setUiPlatform({ storage: memoryStorage(), twemojiBaseUrl: installedSite().platform?.twemojiBaseUrl });
      await found.state.setup?.();
      setShown(found);
      await nextFrame();
      if (failure() !== null || !frame) return;
      await found.state.play?.(frame);
      await document.fonts?.ready;
      await nextFrame();
      await nextFrame();
      if (failure() === null) markReady();
    } catch (error) {
      fail(error);
    }
  });

  return (
    <div ref={page} data-gallery-page>
      <Show when={failure()}>
        {(message) => (
          <p role="alert" class="m-4 rounded-md border border-accent-red/30 bg-accent-red/10 px-3 py-2 text-sm text-accent-red break-words">
            {message()}
          </p>
        )}
      </Show>
      <Show when={shown()}>
        {(s) => (
          <Frame entry={s().entry} ref={(el) => (frame = el)}>
            <ErrorBoundary
              fallback={(error) => {
                queueMicrotask(() => fail(error));
                return null;
              }}
            >
              {s().state.render()}
            </ErrorBoundary>
          </Frame>
        )}
      </Show>
    </div>
  );
}

/** The state's frame: what the entry's `frame` says. data-gallery-frame marks it for the entry page's measure. */
function Frame(props: { entry: GalleryEntry; ref: (el: HTMLDivElement) => void; children: JSX.Element }) {
  const phone = window.innerWidth <= PHONE_MAX_PX;
  switch (props.entry.frame) {
    case 'inline':
      return (
        <div ref={props.ref} data-gallery-frame class="p-4 md:p-6">
          <div class="inline-block max-w-full align-top">{props.children}</div>
        </div>
      );
    case 'block':
      return (
        <div ref={props.ref} data-gallery-frame class="p-4 md:p-6">
          {props.children}
        </div>
      );
    case 'fill':
      return (
        <div ref={props.ref} data-gallery-frame class="relative w-full" style={{ height: `${fillHeight(props.entry, phone ? 'phone' : 'desktop')}px` }}>
          {props.children}
        </div>
      );
    case 'overlay':
      return (
        <div ref={props.ref} data-gallery-frame class="relative min-h-screen w-full">
          {props.children}
        </div>
      );
  }
}
