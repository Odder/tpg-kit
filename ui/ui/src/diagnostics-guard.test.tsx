// The shared setup's check (tooling/vitest/jsdom.test-utils.ts): a test during which Solid reports a
// warning or an error fails. These pin that the check hears both of Solid's tiers, on Solid's own
// channel and not the console, and that a test can name a diagnostic it draws on purpose. Each test
// takes what was reported itself, so nothing is left for the check that runs after it.
import { render } from '@solidjs/web';
import { createEffect, createMemo, createRoot, createSignal, createStore, flush, For } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { allowSolidDiagnostics, takeSolidDiagnostics } from '../../../tooling/vitest/jsdom.test-utils';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

/** A store read in an effect's second half: the dev build's own diagnostic. */
function readWhereNothingTracks(): void {
  const [store] = createStore({ list: [{ lat: 1 }] });
  const dispose = createRoot((d) => {
    createEffect(
      () => store.list,
      (list) => void list[0].lat,
    );
    return d;
  });
  flush();
  dispose();
}

describe('the check after every test', () => {
  it('hears the dev build: a reactive read where nothing tracks it', () => {
    readWhereNothingTracks();
    const heard = takeSolidDiagnostics();
    expect(heard.some((line) => line.startsWith('[STRICT_READ_UNTRACKED]'))).toBe(true);
  });

  it('hears it with the console taken: the channel is Solid’s, not console.warn', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    readWhereNothingTracks();
    expect(warn).toHaveBeenCalled();
    expect(takeSolidDiagnostics().some((line) => line.startsWith('[STRICT_READ_UNTRACKED]'))).toBe(true);
  });

  it('hears the attribution engine: a list handed new objects for the same records', () => {
    const [bump, setBump] = createSignal(0);
    // fresh objects for the same two records at every change
    const rows = createMemo(() => {
      bump();
      return [
        { id: 'a', name: 'one' },
        { id: 'b', name: 'two' },
      ];
    });
    const root = document.body.appendChild(document.createElement('div'));
    const dispose = render(
      () => (
        <ul>
          <For each={rows()}>{(row) => <li>{row.name}</li>}</For>
        </ul>
      ),
      root,
    );
    for (let i = 1; i <= 4; i++) {
      setBump(i);
      flush();
    }
    dispose();
    const heard = takeSolidDiagnostics();
    expect(heard.some((line) => line.startsWith('[UNSTABLE_LIST_IDENTITY]'))).toBe(true);
  });

  it('leaves out what a test said it would draw, and nothing else', () => {
    allowSolidDiagnostics('STRICT_READ_UNTRACKED');
    readWhereNothingTracks();
    expect(takeSolidDiagnostics()).toEqual([]);
    // the allowance was that look's: the next one hears it again
    readWhereNothingTracks();
    expect(takeSolidDiagnostics().length).toBeGreaterThan(0);
  });

  it('has nothing to say about a page written for Solid 2', () => {
    const [n, setN] = createSignal(1);
    const seen: number[] = [];
    const dispose = createRoot((d) => {
      const doubled = createMemo(() => n() * 2);
      createEffect(doubled, (v) => void seen.push(v));
      return d;
    });
    flush();
    setN(2);
    flush();
    dispose();
    expect(seen).toEqual([2, 4]);
    expect(takeSolidDiagnostics()).toEqual([]);
  });
});
