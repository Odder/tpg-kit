// The leaderboard keeps its height in the services' storage (D45), never localStorage, under its keys
// and in its format. The equivalence goldens can't see the first (they pass localStorage as the
// storage, as the shell does), so these run on the mock's own in-memory storage and compare it with
// what the goldens recorded in localStorage (results-goldens.json: the same seeds and the same
// drags): `tpg_lb_height_<key>`, the height in whole pixels.
import { render } from '@solidjs/web';
import { flush } from 'solid-js';
import { afterEach, describe, expect, it } from 'vitest';
import { recording } from '../../../../../tooling/vitest/goldens.test-utils';
import goldenFile from '../../__fixtures__/results-goldens.json';
import type { Goldens } from '../../equiv.test-utils';
import { createMockServices } from '../../mock';
import { ServicesProvider } from '../../services';
import { Leaderboard } from './LeaderboardContext';

const goldens = goldenFile as unknown as Goldens;
const old = (id: string) => goldens.cases[id];

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
});

function mount(storage: Record<string, string>, props: { heightStorageKey?: string; initialHeight?: number } = {}) {
  const { services, control } = createMockServices({ storage });
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(
    () => (
      <ServicesProvider services={services}>
        <Leaderboard selectedIndex={() => null} setSelectedIndex={() => {}} {...props}>
          <span>rows</span>
        </Leaderboard>
      </ServicesProvider>
    ),
    root,
  );
  const list = () => root.querySelector('div.space-y-0\\.5') as HTMLElement;
  const handle = () => root.querySelector('.cursor-ns-resize') as HTMLElement;
  const pointer = (target: EventTarget, type: string, clientY: number) =>
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientY }));
  const drag = (from: number, to: number) => {
    pointer(handle(), 'pointerdown', from);
    pointer(document, 'pointermove', to);
    pointer(document, 'pointerup', to);
    flush(); // the height shows at the flush after the release
  };
  return { control, dispose, list, drag };
}

describe('the leaderboard’s height and the services’ storage', () => {
  it.skipIf(recording())('reads a stored height from the storage it is given, as recorded from localStorage', () => {
    for (const [stored, px, label] of [
      ['300', '300px', '300'],
      ['300.9', '300px', '300.9 (read as 300)'],
      ['42px', '42px', '42px (read as 42)'],
      ['0', '480px', '0 (ignored)'],
      ['-20', '480px', '-20 (ignored)'],
      ['', '480px', 'empty (ignored)'],
    ] as const) {
      const { list, dispose, control } = mount({ tpg_lb_height_test: stored, tpg_lb_height_other: '999' }, { heightStorageKey: 'test' });
      expect(list().style.height, stored).toBe(px);
      // reading changes nothing, as in the recording of the same seed
      expect(control.storage()).toEqual(old(`Leaderboard: a stored height of ${label}`).storage);
      dispose();
    }
    expect(localStorage.length).toBe(0);
  });

  it.skipIf(recording())('writes a resized height as recorded: whole pixels, under tpg_lb_height_<key>', () => {
    const want = old('Leaderboard: resized, and the height kept under its key');
    const { control, dispose, drag, list } = mount({}, { heightStorageKey: 'test' });
    drag(100, 250.6);
    expect(list().style.height).toBe('630.6px');
    // the recorded write, read back between the two drags in the golden
    expect(want.log).toContain(`stored ${JSON.stringify(control.storage().tpg_lb_height_test)}`);
    expect(control.storage()).toEqual({ tpg_lb_height_test: '631' });
    drag(300, -900);
    expect(control.storage()).toEqual(want.storage);
    expect(localStorage.length).toBe(0);
    dispose();
  });

  it('never touches localStorage, even when it holds a height under the same key', () => {
    localStorage.setItem('tpg_lb_height_test', '222');
    const { control, dispose, drag, list } = mount({}, { heightStorageKey: 'test', initialHeight: 260 });
    expect(list().style.height).toBe('260px');
    drag(0, 40);
    expect(control.storage()).toEqual({ tpg_lb_height_test: '300' });
    expect(localStorage.getItem('tpg_lb_height_test')).toBe('222');
    dispose();
  });

  it('without a key it reads and writes nothing', () => {
    const { control, dispose, drag } = mount({ tpg_lb_height_test: '300' });
    drag(0, 40);
    expect(control.storage()).toEqual({ tpg_lb_height_test: '300' });
    dispose();
  });
});
