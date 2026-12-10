// /gallery/:pkg/:entry/:state: one state alone in its own document (a standalone route: no nav, no
// tracker start-up). What the entry pages' iframes show and the browser run shoots. In order: the
// document scrolls as a whole (so a screenshot and the phone's overflow check see everything), a
// fresh in-memory UI storage goes in (the site's Twemoji folder kept), the state's setup runs, its
// frame goes on the page and the state is mounted in it, its play runs, and once the fonts are in
// and two frames have passed, <html> gets data-gallery-ready, or data-gallery-error with the
// message. The query string is the page's own, so a state that reads it (AuthCallback's) gets it.
//
// The state is mounted in a Solid root of its own (render() into its frame), not as a child of this
// page: it's another app in a box. It gets nothing from the contexts above this page (the entries
// bring their own providers, and the shell's read the installed site), and above all not the page's
// router: a state that shows the frame's parts at an address has a router of its own
// (@tpg-kit/shell/gallery), and @solidjs/router doesn't take one router inside another. The root is
// unmounted when the page goes.
import { useParams } from '@solidjs/router';
import { installedSite } from '@tpg-kit/shell';
import type { GalleryEntry, GalleryState, UiStorage } from '@tpg-kit/ui';
import { setUiPlatform } from '@tpg-kit/ui';
import { render } from '@solidjs/web';
import { createSignal, Errored, flush, Match, onSettled, Show, Switch } from 'solid-js';
import { fillHeight, isPackage, loadPackage, markError, markReady, PHONE_MAX_PX } from './entries';

interface Found {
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

async function findState(pkg: string | undefined, name: string | undefined, id: string | undefined): Promise<Found> {
  if (!isPackage(pkg)) throw new Error(`There's no package “${pkg}” in the gallery.`);
  const entry = (await loadPackage(pkg)).find((e) => e.id === `${pkg}/${name}`);
  if (!entry) throw new Error(`${pkg} has no entry “${name}”.`);
  const state = entry.states.find((s) => s.id === id);
  if (!state) throw new Error(`${entry.id} has no state “${id}”.`);
  return { entry, state };
}

export default function GallerySolo() {
  const params = useParams();
  /** The entry whose frame is on the page. */
  const [framed, setFramed] = createSignal<GalleryEntry | null>(null);
  const [failure, setFailure] = createSignal<string | null>(null);
  // Whether it failed, as it is now: the sequence below asks between its steps, and the message's
  // signal shows a failure only at the next flush.
  let failed = false;
  let page: HTMLDivElement | undefined;
  let frame: HTMLDivElement | undefined;
  let mount: HTMLDivElement | undefined;

  const fail = (error: unknown) => {
    if (failed) return;
    failed = true;
    setFailure(markError(error));
  };

  onSettled(() => {
    // The page went: what's still on its way stops, and the state's root is unmounted.
    let gone = false;
    let unmount: (() => void) | undefined;
    if (page) letTheDocumentScroll(page);
    void (async () => {
      try {
        // The address as the page opens: a state is a document of its own, and never becomes another.
        const found = await findState(params.pkg, params.entry, params.state);
        if (gone) return;
        setUiPlatform({ storage: memoryStorage(), twemojiBaseUrl: installedSite().platform?.twemojiBaseUrl });
        await found.state.setup?.();
        if (gone) return;
        setFramed(found.entry);
        // The frame has to be on the page before the state's root goes into it, and that root is
        // another app's, outside this one's flush.
        flush();
        if (!frame || !mount) throw new Error(`${found.entry.id} has no frame “${found.entry.frame}”.`);
        // A state that throws as it renders, or later, is caught in its own root (an uncaught error
        // would stop Solid for the whole page). The message is set after the render it came from.
        unmount = render(
          () => (
            <Errored
              fallback={(error) => {
                queueMicrotask(() => fail(error()));
                return null;
              }}
            >
              {found.state.render()}
            </Errored>
          ),
          mount,
        );
        await nextFrame();
        if (gone || failed) return;
        await found.state.play?.(frame);
        await document.fonts?.ready;
        await nextFrame();
        await nextFrame();
        if (!gone && !failed) markReady();
      } catch (error) {
        if (!gone) fail(error);
      }
    })();
    return () => {
      gone = true;
      unmount?.();
    };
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
      <Show when={framed()}>{(entry) => <Frame entry={entry()} frame={(el) => (frame = el)} mount={(el) => (mount = el)} />}</Show>
    </div>
  );
}

/**
 * The state's frame: what the entry's `frame` says. data-gallery-frame marks it for the entry page's
 * measure and is what a state's play gets; `mount` is the element the state's own root goes into
 * (the frame itself, or the box inside a frame of natural size).
 */
function Frame(props: { entry: GalleryEntry; frame: (el: HTMLDivElement) => void; mount: (el: HTMLDivElement) => void }) {
  const phone = window.innerWidth <= PHONE_MAX_PX;
  const both = (el: HTMLDivElement) => {
    props.frame(el);
    props.mount(el);
  };
  return (
    <Switch>
      <Match when={props.entry.frame === 'inline'}>
        <div ref={(el) => props.frame(el)} data-gallery-frame class="p-4 md:p-6">
          <div ref={(el) => props.mount(el)} class="inline-block max-w-full align-top" />
        </div>
      </Match>
      <Match when={props.entry.frame === 'block'}>
        <div ref={both} data-gallery-frame class="p-4 md:p-6" />
      </Match>
      <Match when={props.entry.frame === 'fill'}>
        <div ref={both} data-gallery-frame class="relative w-full" style={{ height: `${fillHeight(props.entry, phone ? 'phone' : 'desktop')}px` }} />
      </Match>
      <Match when={props.entry.frame === 'overlay'}>
        <div ref={both} data-gallery-frame class="relative min-h-screen w-full" />
      </Match>
    </Switch>
  );
}
