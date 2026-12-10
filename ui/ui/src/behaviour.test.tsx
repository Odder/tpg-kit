// What a recording of the DOM can't show (equivalence.test.tsx shows the rest): the listeners and
// media queries each component releases when it unmounts, the body's scroll lock given back, a live
// switch between the desktop and phone layouts, focus inside the opening tap (iOS shows the keyboard
// only then), the keyboard inset, ExportButtons' 2-second tick, and what follows a prop that changes
// after the mount (a default read once, a new storage key, an image's new url).
import { useIsMobile } from '@tpg-kit/solid';
import { type JSX, render } from '@solidjs/web';
import { createSignal, flush } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { $, click, key } from './equiv.test-utils';
import { Card, CollapsibleSidebar, ExportButtons, ImagePreview, MobileSearchOverlay, Modal, SmartInput, setUiPlatform, VirtualList } from './index';
import { mediaListenerCount, setViewport } from './viewport.test-utils';

let dispose: (() => void) | undefined;
function mount(view: () => JSX.Element): HTMLElement {
  document.body.innerHTML = '';
  document.body.removeAttribute('style');
  const root = document.body.appendChild(document.createElement('div'));
  dispose = render(view, root);
  return root;
}
function unmount() {
  dispose?.();
  dispose = undefined;
}
afterEach(() => {
  unmount();
  setViewport('desktop');
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** The listeners added to `target` (by type) and not yet removed, from the moment it's called. */
function liveListeners(target: EventTarget) {
  const live = new Map<string, Set<unknown>>();
  const add = target.addEventListener.bind(target);
  const remove = target.removeEventListener.bind(target);
  vi.spyOn(target, 'addEventListener').mockImplementation((type: string, fn: unknown, opts?: unknown) => {
    if (!live.has(type)) live.set(type, new Set());
    live.get(type)!.add(fn);
    add(type, fn as EventListener, opts as AddEventListenerOptions);
  });
  vi.spyOn(target, 'removeEventListener').mockImplementation((type: string, fn: unknown, opts?: unknown) => {
    live.get(type)?.delete(fn);
    remove(type, fn as EventListener, opts as EventListenerOptions);
  });
  return () => Object.fromEntries([...live].filter(([, s]) => s.size > 0).map(([t, s]) => [t, s.size]));
}

describe('Modal', () => {
  it('locks the body while open and gives it back on close, Escape included', async () => {
    const docs = liveListeners(document);
    const closes: string[] = [];
    const [open, setOpen] = createSignal(true);
    mount(() => (
      <Modal
        isOpen={open()}
        onClose={() => {
          closes.push('close');
          setOpen(false);
        }}
        title="Share"
      >
        <p>body</p>
      </Modal>
    ));
    expect(document.body.style.overflow).toBe('hidden');
    expect(docs()).toEqual({ keydown: 1 });
    key(document.body, 'Escape');
    await tick();
    expect(closes).toEqual(['close']);
    expect(document.body.style.overflow).toBe('');
    expect(docs()).toEqual({});
    expect($('[role=dialog]')).toBeNull();
  });

  it('gives the body back and stops listening when it unmounts open', () => {
    const docs = liveListeners(document);
    const closes: string[] = [];
    mount(() => (
      <Modal isOpen onClose={() => closes.push('close')}>
        <p>body</p>
      </Modal>
    ));
    expect(docs()).toEqual({ keydown: 1 });
    unmount();
    expect(document.body.style.overflow).toBe('');
    expect(docs()).toEqual({});
    key(document.body, 'Escape');
    expect(closes).toEqual([]);
    expect($('[role=dialog]')).toBeNull();
  });

  it('switches between dialog and bottom sheet when the viewport does', async () => {
    mount(() => (
      <Modal isOpen onClose={() => {}}>
        <p>body</p>
      </Modal>
    ));
    const dialog = () => $('[role=dialog]')!.getAttribute('class')!;
    expect(dialog()).toContain('rounded-xl');
    expect($('.w-10.h-1')).toBeNull();
    setViewport('phone');
    await tick();
    expect(dialog()).toContain('rounded-t-2xl');
    expect($('.w-10.h-1')).not.toBeNull(); // the drag handle, untitled on a phone
    setViewport('desktop');
    await tick();
    expect(dialog()).toContain('rounded-xl');
  });

  // A handler on a native element is bound once, where the element is made. Bound straight to a
  // prop (onClick={props.onClose}) it keeps the function it was first given, whatever the parent
  // passes later, and Solid's development build says so where the prop is reactive
  // ([STRICT_READ_UNTRACKED], "read in an event handler expression"). The modal's backdrop and its ×
  // read the prop when the click comes.
  it('closes from its backdrop and its × with the handler it has at the click, and draws no Solid diagnostic', () => {
    const warn = vi.spyOn(console, 'warn');
    const closes: string[] = [];
    const [which, setWhich] = createSignal('first');
    mount(() => (
      <Modal isOpen title="Share" onClose={which() === 'first' ? () => closes.push('first') : () => closes.push('second')}>
        <p>body</p>
      </Modal>
    ));
    flush();
    const backdrop = $('.absolute.inset-0')!;
    const cross = $('h2 + button')!;
    click(backdrop);
    click(cross);
    setWhich('second');
    flush();
    // the same two elements: nothing was made again for the new handler
    expect($('.absolute.inset-0')).toBe(backdrop);
    expect($('h2 + button')).toBe(cross);
    click(backdrop);
    click(cross);
    expect(closes).toEqual(['first', 'first', 'second', 'second']);
    expect(warn.mock.calls.map((call) => String(call[0])).filter((message) => /^\[[A-Z_]{8,}\]/.test(message))).toEqual([]);
  });
});

describe('SmartInput', () => {
  const rows = () => [{ section: 'Recent', label: 'player-a', run: () => {} }];

  it('listens to the document and window only while its desktop dropdown is open', async () => {
    const docs = liveListeners(document);
    const win = liveListeners(window);
    mount(() => <SmartInput placeholder="Add" rows={rows} />);
    expect(docs()).toEqual({});
    expect(win()).toEqual({});
    ($('input') as HTMLInputElement).focus();
    await tick();
    expect(docs()).toEqual({ mousedown: 1 });
    expect(win()).toEqual({ scroll: 1, resize: 1 });
    key($('input'), 'Escape');
    await tick();
    expect(docs()).toEqual({});
    expect(win()).toEqual({});
    click($('input'));
    await tick();
    expect(docs()).toEqual({ mousedown: 1 });
    unmount();
    expect(docs()).toEqual({});
    expect(win()).toEqual({});
  });

  it('on a phone, focuses the overlay input inside the tap (iOS) and listens to nothing', () => {
    setViewport('phone');
    const docs = liveListeners(document);
    mount(() => <SmartInput placeholder="Add" rows={rows} />);
    click($('[role=button]'));
    // Synchronously, still inside the tap: the overlay is mounted and its input has the focus.
    expect(document.activeElement?.tagName).toBe('INPUT');
    expect(document.activeElement?.getAttribute('placeholder')).toBe('Add');
    expect(docs()).toEqual({});
  });

  it('swaps the input for the tap target when the viewport turns into a phone', async () => {
    mount(() => <SmartInput placeholder="Add" rows={rows} />);
    expect($('input')).not.toBeNull();
    setViewport('phone');
    await tick();
    expect($('input')).toBeNull();
    expect($('[role=button]')?.textContent).toContain('Add');
  });
});

describe('MobileSearchOverlay', () => {
  it('hands its input over, and Clear puts the focus back in it', () => {
    let input: HTMLInputElement | undefined;
    const typed: string[] = [];
    mount(() => (
      <MobileSearchOverlay open onClose={() => {}} placeholder="Search" query="abc" onInput={(v) => typed.push(v)} inputRef={(el) => (input = el)}>
        <p>rows</p>
      </MobileSearchOverlay>
    ));
    expect(input).toBe($('input'));
    (document.activeElement as HTMLElement | null)?.blur();
    click($('[aria-label="Clear search"]'));
    expect(typed).toEqual(['']);
    expect(document.activeElement).toBe(input);
  });

  it('pads the results past the on-screen keyboard (visualViewport), and stops listening when closed', async () => {
    // jsdom drops a style value with env() from the DOM, so the value Solid sets is read here.
    const set = vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty');
    const vv = Object.assign(new EventTarget(), { height: 468, offsetTop: 0 });
    const vvListeners = liveListeners(vv);
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 });
    try {
      const [open, setOpen] = createSignal(true);
      mount(() => (
        <MobileSearchOverlay open={open()} onClose={() => {}} placeholder="Search" query="" onInput={() => {}}>
          <p>rows</p>
        </MobileSearchOverlay>
      ));
      await tick();
      const padding = () =>
        set.mock.calls
          .filter(([p]) => p === 'padding-bottom')
          .map(([, v]) => v)
          .at(-1);
      expect(padding()).toBe('calc(300px + env(safe-area-inset-bottom, 0px))');
      expect(vvListeners()).toEqual({ resize: 1, scroll: 1 });
      vv.height = 568;
      vv.dispatchEvent(new Event('resize'));
      await tick();
      expect(padding()).toBe('calc(200px + env(safe-area-inset-bottom, 0px))');
      setOpen(false);
      await tick();
      expect(vvListeners()).toEqual({});
    } finally {
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: undefined });
    }
  });
});

describe('CollapsibleSidebar', () => {
  it('releases its document touch listeners and media query when it unmounts', () => {
    const before = mediaListenerCount();
    const docs = liveListeners(document);
    mount(() => (
      <CollapsibleSidebar>
        <p>controls</p>
      </CollapsibleSidebar>
    ));
    expect(docs()).toEqual({ touchmove: 1, touchend: 1 });
    expect(mediaListenerCount()).toBe(before + 1);
    unmount();
    expect(docs()).toEqual({});
    expect(mediaListenerCount()).toBe(before);
  });

  it('turns from rail into bottom sheet when the viewport does', async () => {
    mount(() => (
      <CollapsibleSidebar>
        <p>controls</p>
      </CollapsibleSidebar>
    ));
    expect($('button[title="Collapse sidebar"]')).not.toBeNull();
    setViewport('phone');
    await tick();
    expect($('button[title]')).toBeNull();
    expect($('[data-sheet-handle]')?.textContent).toContain('Swipe up for controls');
  });
});

describe('Card and CollapsibleSidebar: `defaultCollapsed` is read once, a new `storageKey` is followed', () => {
  afterEach(() => {
    setUiPlatform(null);
    localStorage.clear();
  });
  const cardOpen = (root: HTMLElement) => root.textContent?.includes('body') ?? false;
  const foldCard = () => click($('h3')?.parentElement?.parentElement ?? null);
  const sidebarOpen = () => $('button[title="Collapse sidebar"]') !== null;
  const foldSidebar = () => click($('button[title]'));

  it('Card: a default that changes later folds and opens nothing, before a toggle or after it', () => {
    const [def, setDef] = createSignal(false);
    const root = mount(() => (
      <Card title="T" collapsible defaultCollapsed={def()}>
        <p>body</p>
      </Card>
    ));
    flush();
    expect(cardOpen(root)).toBe(true);
    setDef(true);
    flush();
    expect(cardOpen(root)).toBe(true);
    foldCard();
    flush();
    expect(cardOpen(root)).toBe(false);
    setDef(false);
    flush();
    expect(cardOpen(root)).toBe(false);
  });

  it('Card: the fold stays when the default changes, also on a storage that refuses writes', () => {
    setUiPlatform({
      storage: {
        getItem: () => null,
        setItem: () => {
          throw new Error('storage denied');
        },
      },
      onStorageError: () => {},
    });
    const [def, setDef] = createSignal(false);
    const root = mount(() => (
      <Card title="T" collapsible defaultCollapsed={def()} storageKey="refused">
        <p>body</p>
      </Card>
    ));
    flush();
    foldCard();
    flush();
    setDef(true);
    flush();
    setDef(false);
    flush();
    expect(cardOpen(root)).toBe(false);
  });

  it('Card: a new storageKey takes what that key remembers, or the default the card was made with', () => {
    setUiPlatform({ storage: localStorage });
    localStorage.setItem('tpg_collapse_b', 'true');
    const [key, setKey] = createSignal('a');
    const [def, setDef] = createSignal(false);
    const root = mount(() => (
      <Card title="T" collapsible defaultCollapsed={def()} storageKey={key()}>
        <p>body</p>
      </Card>
    ));
    flush();
    expect(cardOpen(root)).toBe(true);
    setKey('b');
    flush();
    expect(cardOpen(root)).toBe(false);
    // Nothing remembered under c: the default read when the card was made, not the one now.
    setDef(true);
    setKey('c');
    flush();
    expect(cardOpen(root)).toBe(true);
    foldCard();
    flush();
    expect(localStorage.getItem('tpg_collapse_c')).toBe('true');
    setKey('a');
    flush();
    expect(cardOpen(root)).toBe(true);
    setKey('c');
    flush();
    expect(cardOpen(root)).toBe(false);
  });

  it('CollapsibleSidebar: a default that changes later folds and opens nothing, before a toggle or after it', () => {
    const [def, setDef] = createSignal(false);
    mount(() => (
      <CollapsibleSidebar defaultCollapsed={def()}>
        <p>controls</p>
      </CollapsibleSidebar>
    ));
    flush();
    expect(sidebarOpen()).toBe(true);
    setDef(true);
    flush();
    expect(sidebarOpen()).toBe(true);
    foldSidebar();
    flush();
    expect(sidebarOpen()).toBe(false);
    setDef(false);
    flush();
    expect(sidebarOpen()).toBe(false);
  });

  it('CollapsibleSidebar: a new storageKey takes what that key remembers, or the default it was made with', () => {
    setUiPlatform({ storage: localStorage });
    localStorage.setItem('tpg_sidebar_b', 'true');
    const [key, setKey] = createSignal('a');
    const [def, setDef] = createSignal(false);
    mount(() => (
      <CollapsibleSidebar defaultCollapsed={def()} storageKey={key()}>
        <p>controls</p>
      </CollapsibleSidebar>
    ));
    flush();
    expect(sidebarOpen()).toBe(true);
    setKey('b');
    flush();
    expect(sidebarOpen()).toBe(false);
    setDef(true);
    setKey('c');
    flush();
    expect(sidebarOpen()).toBe(true);
    foldSidebar();
    flush();
    expect(localStorage.getItem('tpg_sidebar_c')).toBe('true');
    setKey('a');
    flush();
    expect(sidebarOpen()).toBe(true);
    setKey('c');
    flush();
    expect(sidebarOpen()).toBe(false);
  });
});

describe('ImagePreview', () => {
  it('starts over for a new url: the new image is held back until it loads', () => {
    const [url, setUrl] = createSignal('https://example.invalid/a.png');
    mount(() => <ImagePreview url={url()} />);
    flush();
    const img = () => $('img') as HTMLImageElement;
    expect(img().className).toContain('opacity-0');
    img().dispatchEvent(new Event('load'));
    flush();
    expect(img().className).not.toContain('opacity-0');
    setUrl('https://example.invalid/b.png');
    flush();
    expect(img().getAttribute('src')).toBe('https://example.invalid/b.png');
    expect(img().className).toContain('opacity-0');
  });
});

describe('useIsMobile, through the components', () => {
  it('every media query a component opened is released when it unmounts', () => {
    const before = mediaListenerCount();
    mount(() => (
      <>
        <Modal isOpen onClose={() => {}}>
          <p>a</p>
        </Modal>
        <SmartInput placeholder="Add" rows={() => []} />
        <CollapsibleSidebar>
          <p>b</p>
        </CollapsibleSidebar>
      </>
    ));
    expect(mediaListenerCount()).toBe(before + 3);
    unmount();
    expect(mediaListenerCount()).toBe(before);
  });

  it('turns at 768 px, live: 768 is a desktop, 767 a phone, and back', async () => {
    // The equivalence cases pin the breakpoint when a component mounts (`innerWidth < 768`); this is
    // the media query's side (`(max-width: 767px)`), crossing it one pixel at a time.
    setViewport(768);
    mount(() => (
      <>
        <Modal isOpen onClose={() => {}}>
          <p>a</p>
        </Modal>
        <CollapsibleSidebar>
          <p>b</p>
        </CollapsibleSidebar>
      </>
    ));
    const dialog = () => $('[role=dialog]')!.getAttribute('class')!;
    const rail = () => $('button[title="Collapse sidebar"]');
    const sheet = () => $('[data-sheet-handle]');
    expect([dialog().includes('rounded-xl'), rail() !== null, sheet() === null]).toEqual([true, true, true]);
    setViewport(767);
    await tick();
    expect([dialog().includes('rounded-t-2xl'), rail() === null, sheet() !== null]).toEqual([true, true, true]);
    setViewport(768);
    await tick();
    expect([dialog().includes('rounded-xl'), rail() !== null, sheet() === null]).toEqual([true, true, true]);
  });

  it('reads the width when it is created, before the query: 767 is a phone, 768 is not', () => {
    // The query corrects this first value on mount, before anything is drawn, so no recording sees
    // it; a component reading isMobile() at its setup does.
    const seen: [number, boolean][] = [];
    for (const width of [767, 768]) {
      setViewport(width);
      mount(() => {
        seen.push([width, useIsMobile()()]);
        return null;
      });
      unmount();
    }
    expect(seen).toEqual([
      [767, true],
      [768, false],
    ]);
  });
});

describe('ExportButtons', () => {
  it('shows the tick for 2 seconds after a copy that worked', async () => {
    vi.useFakeTimers();
    mount(() => <ExportButtons onCopy={async () => true} onDownload={() => {}} />);
    const tick = () => $('button[title="Copy to clipboard"] svg')?.getAttribute('class') ?? '';
    click($('button[title="Copy to clipboard"]'));
    await vi.advanceTimersByTimeAsync(0);
    expect(tick()).toContain('text-accent-green');
    await vi.advanceTimersByTimeAsync(1999);
    expect(tick()).toContain('text-accent-green');
    await vi.advanceTimersByTimeAsync(1);
    expect(tick()).not.toContain('text-accent-green');
  });
});

describe('VirtualList', () => {
  it('observes its size and lets go of the observer when it unmounts', () => {
    const observed: string[] = [];
    const Original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      observe() {
        observed.push('observe');
      }
      unobserve() {}
      disconnect() {
        observed.push('disconnect');
      }
    } as unknown as typeof ResizeObserver;
    try {
      mount(() => (
        <VirtualList count={10} rowHeight={20}>
          {(i) => <span>row {i}</span>}
        </VirtualList>
      ));
      expect(observed).toEqual(['observe']);
      unmount();
      expect(observed).toEqual(['observe', 'disconnect']);
    } finally {
      globalThis.ResizeObserver = Original;
    }
  });
});
