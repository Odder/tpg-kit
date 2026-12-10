// The context menu's own timing, outside the frame's goldens: its place lookups never hold the menu
// (a menu that moves while open moves at once, and keeps the last place name until the new one
// answers).
import { render } from '@solidjs/web';
import { createSignal, flush } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** Every place lookup the menu asks for, held until the test answers it. */
const asked: { lat: number; answer: (v: unknown) => void }[] = [];
vi.mock('@tpg-kit/import', async (real) => ({
  ...(await real<typeof import('@tpg-kit/import')>()),
  identifyLocation: (lat: number) => new Promise((answer) => void asked.push({ lat, answer })),
}));

const { ContextMenu } = await import('./ContextMenu');
const { MapSettingsProvider } = await import('./settings');
const { createMockMapSettings } = await import('./mock');

const place = (name: string) => ({ countryCode: 'XX', claims: ['XX'], countryName: name, flag: '', formatted: `place-${name}` });
const tick = () => new Promise((r) => setTimeout(r, 0));
const menu = () => document.querySelector<HTMLElement>('div.fixed.z-\\[9999\\]');

type Pos = { x: number; y: number } | null;
type Coord = { lat: number; lng: number } | null;

function mount(onClose: () => void = () => {}) {
  const [position, setPosition] = createSignal<Pos>(null);
  const [coordinate, setCoordinate] = createSignal<Coord>(null);
  const { settings } = createMockMapSettings();
  const root = document.body.appendChild(document.createElement('div'));
  const dispose = render(
    () => (
      <MapSettingsProvider settings={settings}>
        <ContextMenu position={position()} coordinate={coordinate()} onClose={onClose} />
      </MapSettingsProvider>
    ),
    root,
  );
  return {
    /** Opens (or moves) the menu at `x`, over latitude `lat`; null closes it. */
    at: (x: number | null, lat = 0) => {
      setPosition(x === null ? null : { x, y: x });
      setCoordinate(x === null ? null : { lat, lng: lat });
      flush();
    },
    unmount: () => {
      dispose();
      flush();
    },
  };
}

afterEach(() => {
  asked.length = 0;
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('the context menu', () => {
  it('moves at once when it moves while open, keeping the last place name until the new one answers', async () => {
    const m = mount();
    m.at(11, 60);
    asked.find((a) => a.lat === 60)?.answer(place('A'));
    await tick();
    expect(menu()?.textContent).toContain('place-A');

    m.at(222, 70);
    await tick();
    // The lookup for the new place is still on its way: the menu is where it was opened all the same.
    expect(asked.map((a) => a.lat)).toEqual([60, 70]);
    expect(menu()?.style.left).toBe('222px');
    expect(menu()?.textContent).toContain('place-A');

    asked.find((a) => a.lat === 70)?.answer(place('B'));
    await tick();
    expect(menu()?.textContent).toContain('place-B');
    m.unmount();
  });

  it('closed within 100 ms of opening, three times: a press later closes nothing, and nothing listens', () => {
    vi.useFakeTimers();
    let closes = 0;
    const listening = new Set<string>();
    const add = document.addEventListener.bind(document);
    const remove = document.removeEventListener.bind(document);
    vi.spyOn(document, 'addEventListener').mockImplementation((type: string, fn: EventListenerOrEventListenerObject, o?: AddEventListenerOptions | boolean) => {
      listening.add(type);
      add(type, fn, o);
    });
    vi.spyOn(document, 'removeEventListener').mockImplementation((type: string, fn: EventListenerOrEventListenerObject, o?: EventListenerOptions | boolean) => {
      listening.delete(type);
      remove(type, fn, o);
    });
    const m = mount(() => void closes++);
    for (let n = 0; n < 3; n++) {
      m.at(1, 80);
      vi.advanceTimersByTime(50);
      m.at(null);
    }
    vi.advanceTimersByTime(100);
    expect([...listening]).toEqual([]);
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.body.dispatchEvent(new Event('touchstart', { bubbles: true }));
    expect(closes).toBe(0);

    // Left open past 100 ms, it still closes on a press outside, once.
    m.at(1, 80);
    vi.advanceTimersByTime(100);
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(closes).toBe(1);
    m.unmount();
    vi.restoreAllMocks();
  });
});
