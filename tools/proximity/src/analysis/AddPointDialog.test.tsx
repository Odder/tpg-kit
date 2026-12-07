// AddPointDialog's destinations: where a typed point goes. The choice starts on where the last point
// went, a click moves it, and a double click on a destination adds the point there at once: to the one
// double-clicked, whichever was chosen before (the handler has the destination in hand; the signal it
// has just set shows it only at Solid's next flush).
import { render } from '@solidjs/web';
import { flush } from 'solid-js';
import { afterEach, describe, expect, it } from 'vitest';
import { AddPointDialog } from './AddPointDialog';

const DESTINATIONS = [
  { id: 'a', label: 'player-a', color: '#3b82f6' },
  { id: 'b', label: 'player-b', color: '#a855f7' },
  { id: 'c', label: 'player-c', color: '#22c55e' },
];

function dialog() {
  const added: [string, { lat: number; lng: number; description?: string }][] = [];
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(
    () => (
      <AddPointDialog
        initial={{ lat: 46.2044, lng: 6.1432 }}
        destinations={DESTINATIONS}
        lastDestination="a"
        locate={() => undefined}
        prefetch={() => {}}
        onAdd={(to, point) => added.push([to, point])}
        onClose={() => {}}
      />
    ),
    root,
  );
  flush();
  const chip = (label: string) => {
    const b = [...document.body.querySelectorAll('button')].find((e) => e.textContent?.trim() === label);
    if (!b) throw new Error(`no destination "${label}"`);
    return b;
  };
  return {
    added,
    chip,
    /** The destinations shown as the chosen one. */
    chosen: () => DESTINATIONS.filter((d) => chip(d.label).classList.contains('bg-white/10')).map((d) => d.id),
    addButton: () => chip('Add point'),
    dispose,
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('AddPointDialog’s destinations', () => {
  it('start on where the last point went, and "Add point" adds there', () => {
    const d = dialog();
    expect(d.chosen()).toEqual(['a']);
    d.addButton().click();
    expect(d.added).toEqual([['a', { lat: 46.2044, lng: 6.1432 }]]);
    d.dispose();
  });

  it('a click chooses, and "Add point" then adds to the one clicked', () => {
    const d = dialog();
    d.chip('player-c').click();
    flush();
    expect(d.chosen()).toEqual(['c']);
    d.addButton().click();
    expect(d.added.map(([to]) => to)).toEqual(['c']);
    d.dispose();
  });

  it('a double click adds to the destination double-clicked, not to the one chosen before it', () => {
    const d = dialog();
    // The double click alone, in one tick: the handler sets the choice and adds, and the choice it
    // reads back would still be player-a.
    d.chip('player-b').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(d.added.map(([to]) => to)).toEqual(['b']);
    flush();
    expect(d.chosen()).toEqual(['b']);
    d.dispose();
  });

  it('a double click as a browser sends it (click, click, double click) adds once, to the one clicked', () => {
    const d = dialog();
    for (const type of ['click', 'click', 'dblclick']) {
      d.chip('player-c').dispatchEvent(new MouseEvent(type, { bubbles: true }));
      flush();
    }
    expect(d.added.map(([to]) => to)).toEqual(['c']);
    d.dispose();
  });
});
