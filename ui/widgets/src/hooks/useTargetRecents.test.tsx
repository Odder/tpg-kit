// The recents go through the services' storage (D45), never localStorage, and what they store is
// what the goldens recorded. The equivalence goldens can't see the first (they pass localStorage as
// the storage, as the shell does), so these run on the mock's own in-memory storage and compare it
// with the goldens' localStorage (targets-goldens.json, the same seeds and calls): both keys,
// `tpg_target_history` read and `tpg_target_recents` written, byte for byte.
import { render } from '@solidjs/web';
import { flush } from 'solid-js';
import { afterEach, describe, expect, it } from 'vitest';
import { recording } from '../../../../tooling/vitest/goldens.test-utils';
import goldenFile from '../__fixtures__/targets-goldens.json';
import type { Goldens } from '../equiv.test-utils';
import { createMockServices } from '../mock';
import { ServicesProvider } from '../services';
import { CLOCK } from '../targets.cases.test-utils';
import { mounting } from '../throws.test-utils';
import { type TargetRecentState, useTargetRecents } from './useTargetRecents';

const goldens = goldenFile as unknown as Goldens;
const oldStorage = (id: string) => goldens.cases[id].storage;

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
});

function mount(storage: Record<string, string>) {
  const { services, control } = createMockServices({ storage });
  let hook: ReturnType<typeof useTargetRecents> | undefined;
  function Probe() {
    hook = useTargetRecents();
    return null;
  }
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(
    () => (
      <ServicesProvider services={services}>
        <Probe />
      </ServicesProvider>
    ),
    root,
  );
  return { hook: hook!, control, dispose };
}

describe('useTargetRecents and the services’ storage', () => {
  it.skipIf(recording())('migrates the old history into the storage it is given, as recorded into localStorage', () => {
    const want = oldStorage('useTargetRecents: the history migrates, at most eight');
    const { hook, control, dispose } = mount({ tpg_target_history: want.tpg_target_history });
    expect(control.storage()).toEqual(want);
    expect(hook.recents()).toEqual(JSON.parse(want.tpg_target_recents));
    expect(localStorage.length).toBe(0);
    dispose();
  });

  it.skipIf(recording())('writes a pushed state as recorded', () => {
    const want = oldStorage('useTargetRecents: nothing stored');
    const { hook, control, dispose } = mount({});
    const state: TargetRecentState = {
      sig: '48.8584,2.2945',
      targets: [{ input: '48.8584, 2.2945', lineEndInput: '' }],
      mode: 'point',
      circleRadius: 500,
      provenance: null,
      ts: CLOCK,
    };
    hook.pushRecent(state);
    expect(control.storage()).toEqual(want);
    expect(Object.keys(control.storage())).toEqual(['tpg_target_recents']);
    expect(localStorage.length).toBe(0);
    dispose();
  });

  it('removes and refreshes through the same storage', () => {
    const { hook, control, dispose } = mount({});
    const state = (ts: number): TargetRecentState => ({ sig: `s${ts}`, targets: [], mode: 'point', circleRadius: 500, provenance: null, ts });
    hook.pushRecent(state(1));
    hook.pushRecent(state(2));
    hook.removeRecent(1);
    expect(JSON.parse(control.storage().tpg_target_recents)).toEqual([state(2)]);
    // another tab writing localStorage doesn't reach a hook whose storage is something else
    localStorage.setItem('tpg_target_recents', JSON.stringify([state(3)]));
    hook.refresh();
    flush();
    expect(hook.recents()).toEqual([state(2)]);
    expect(localStorage.getItem('tpg_target_recents')).toBe(JSON.stringify([state(3)]));
    dispose();
  });

  it('needs the services (it throws without a provider)', () => {
    expect(
      mounting(() => {
        useTargetRecents();
        return null;
      }),
    ).toThrow(/<ServicesProvider> provides them; .* has no provider above this read/);
  });
});
