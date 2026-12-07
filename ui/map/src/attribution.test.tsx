// The frame with Solid's attribution engine on: no Solid diagnostic.
//
// The engine reports what only a running graph shows (a list whose rows are built again for the same
// records, a request asked again before its answer). The dev server switches it on in a browser and
// vitest doesn't, so this file switches it on itself, before the components load, and plays the frame's
// desktop cases (frame.cases.test-utils.tsx, set up as frame.equivalence.test.tsx sets them up). The
// harness keeps what the console is told in the recording, so a diagnostic is a line of it. What the
// engine found here, and what a revert brings back:
//
// - the context menu's extra lines (ContextStats): the page works them out anew for every place, and
//   the list kept a line by its object (UNSTABLE_LIST_IDENTITY). A line is its place among them;
// - the context menu's place lookups: they lived as long as the map, so a lookup still on its way when
//   the menu closed was there when the next opening asked, and three of those in a second read as one
//   source asking again and again (ABANDONED_FLIGHTS). They are made with the open menu and go with it.
//
// And what it could not see, in MapDisplayOptions: a page that writes its layers as a new list at every
// change had every row of the menu built again, the one just switched among them. The engine speaks
// only when most of a list's new rows equal the old ones field for field, and a layer's handlers are
// new functions each time; the rows staying is the thing itself, so the last tests look at the rows.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { flush } from 'solid-js';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { $, $$, click } from './equiv.test-utils';
import { frameCases } from './frame.cases.test-utils';
import { type FrameCase, playFrame } from './frame.harness.test-utils';
import { installGeocoder } from './geodata.test-utils';
import { setTouch } from './layers.harness.test-utils';

vi.mock('maplibre-gl', async () => await import('./fake-maplibre.test-utils'));

// jsdom has an ontouchstart on window: take it away before the components are loaded (they read it then).
setTouch(false);
// The engine, as the dev server's plugin has it in a browser: no log of every re-run and no cost
// checks. What it finds arrives as diagnostics on console.warn. Then the components.
(await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
const { kit } = await import('./frame.kit.test-utils');

beforeAll(() => installGeocoder(join(dirname(fileURLToPath(import.meta.url)), '../node_modules/@tpg-kit/geodata/data')), 120_000);

const desktop = frameCases.filter((c) => !c.touch);
const the = (id: string) => {
  const c = desktop.find((x) => x.id === id);
  if (!c) throw new Error(`no case "${id}"`);
  return c;
};

/** Solid's diagnostics in a recording: what the console was told that starts with a code in capitals, in brackets. */
const diagnosticsIn = (recording: string) =>
  recording
    .split('\n')
    .filter((line) => /^console\.(warn|error) \[[A-Z][A-Z_]{7,}\]/.test(line))
    .map((line) => `${line.slice(0, 150)}…`);

const MENU = 'ContextMenu: a place on the map, identified; the targets, a stat; every option; copying, in km then miles';
const MAP = 'Map: a right-click opens the menu where it was; a drag closes it; tools from the menu; a lasso from drawRequest';
const OPTIONS = 'MapDisplayOptions: layers, settings, sub-settings of every kind, the members';

describe('the frame, with Solid’s attribution on', () => {
  it('the context menu at another place draws no Solid diagnostic: its extra lines are kept by their place', async () => {
    expect(diagnosticsIn((await playFrame(kit, the(MENU))).text)).toEqual([]);
  });

  it('the map’s menu opened and closed four times in a second draws none: a lookup goes with the menu it was for', async () => {
    expect(diagnosticsIn((await playFrame(kit, the(MAP))).text)).toEqual([]);
  });

  it('no other desktop case draws one', async () => {
    const found: string[] = [];
    for (const c of desktop) {
      if (c.id === MENU || c.id === MAP) continue;
      found.push(...diagnosticsIn((await playFrame(kit, c)).text).map((line) => `${c.id}: ${line}`));
    }
    expect(found).toEqual([]);
  });
});

// A person's click is a task of its own, and Solid has flushed before the next one.
const press = (e: Element | null) => {
  click(e);
  flush();
};
const button = (text: string) => ($$('button') as HTMLElement[]).find((b) => (b.textContent ?? '').replace(/\s+/g, ' ').includes(text)) ?? null;
/** The rows of the menu's two sections: the layers', then the settings'. */
const sectionRows = (heading: string) => {
  const title = ($$('div.uppercase') as HTMLElement[]).find((d) => d.textContent === heading);
  return [...(title?.nextElementSibling?.children ?? [])];
};
/** The rows of the open sub-settings panel. */
const subRows = () => [...($('div.space-y-2')?.children ?? [])];
const options = () => [...(($('select') as HTMLSelectElement | null)?.options ?? [])];
const members = () => $$('label[class*="group/child"]');
/** A row's checkbox. */
const boxOf = (row: Element | undefined) => (row?.querySelector('input') ?? null) as HTMLInputElement | null;
/** A layer's members chip: how many of them are shown. */
const chip = () => $('button[title="Show or hide each one"]')?.textContent ?? '';

describe('MapDisplayOptions, handed its layers as a new list at every change', () => {
  it('keeps a layer’s row, its sub-settings and a select’s options: the same elements, the focus where it was and the number being typed still there', async () => {
    const seen: Record<string, unknown> = {};
    const got = await playFrame(kit, {
      ...the(OPTIONS),
      steps: [
        [
          'open, the points settings',
          () => {
            press(button('Layers'));
            press($('button[title="Layer settings"]'));
          },
        ],
        [
          'a size being typed while the page unticks a member',
          (c) => {
            const box = $('input[type=number]') as HTMLInputElement;
            box.focus();
            box.value = '9';
            seen.before = { layers: sectionRows('Layers'), subs: subRows(), select: $('select'), options: options(), box, chip: chip() };
            // The case writes its layers in its view, from these props: a change here is a new list of new objects.
            c.set({ members: ['a'] });
            flush();
            seen.after = { layers: sectionRows('Layers'), subs: subRows(), select: $('select'), options: options(), box: $('input[type=number]') };
            seen.chip = chip();
            seen.focused = document.activeElement;
            seen.typed = ($('input[type=number]') as HTMLInputElement).value;
            seen.picked = ($('select') as HTMLSelectElement).value;
          },
        ],
      ],
    } satisfies FrameCase);
    const before = seen.before as { layers: Element[]; subs: Element[]; select: Element; options: Element[]; box: Element; chip: string };
    const after = seen.after as { layers: Element[]; subs: Element[]; select: Element; options: Element[]; box: Element };
    // The change did land: two of the three members were shown, now one.
    expect(before.chip).toContain('2/3');
    expect(seen.chip).toContain('1/3');
    expect(before.layers).toHaveLength(3);
    expect(before.subs).toHaveLength(5);
    expect(before.options).toHaveLength(3);
    for (const [i, row] of before.layers.entries()) expect(after.layers[i], `layer ${i + 1}`).toBe(row);
    for (const [i, row] of before.subs.entries()) expect(after.subs[i], `sub-setting ${i + 1}`).toBe(row);
    expect(after.select).toBe(before.select);
    for (const [i, option] of before.options.entries()) expect(after.options[i], `option ${i + 1}`).toBe(option);
    expect(seen.picked).toBe('2');
    expect(after.box).toBe(before.box);
    expect(seen.focused).toBe(before.box);
    expect(seen.typed).toBe('9');
    expect(diagnosticsIn(got.text)).toEqual([]);
  });

  it('keeps a layer’s members: one unticked leaves the three rows the elements they were, the one clicked saying so', async () => {
    const seen: Record<string, unknown> = {};
    const got = await playFrame(kit, {
      ...the(OPTIONS),
      steps: [
        [
          'open, the members',
          () => {
            press(button('Layers'));
            press($('button[title="Show or hide each one"]'));
          },
        ],
        [
          'player-a unticked',
          () => {
            seen.before = members();
            const box = boxOf(members()[0]);
            seen.was = box?.checked;
            press(box);
            seen.after = members();
            seen.is = boxOf(members()[0])?.checked;
          },
        ],
      ],
    } satisfies FrameCase);
    const before = seen.before as Element[];
    const after = seen.after as Element[];
    expect(before).toHaveLength(3);
    for (const [i, row] of before.entries()) expect(after[i], `member ${i + 1}`).toBe(row);
    expect([seen.was, seen.is]).toEqual([true, false]);
    expect(diagnosticsIn(got.text)).toEqual([]);
  });

  // No case of the frame's writes its settings anew (the cases' settings are the same list throughout),
  // so this one has a view of its own: a setting whose sub-setting is a select, the page keeping what's picked.
  it('keeps a setting’s row, its sub-setting and the select just changed, with the focus on it', async () => {
    const seen: Record<string, unknown> = {};
    const got = await playFrame(kit, {
      id: 'MapDisplayOptions: settings written anew when a sub-setting is picked',
      props: { size: 1 },
      view: (k, c) => (
        <k.MapDisplayOptions
          settings={[
            {
              id: 'labels',
              label: 'Labels',
              checked: true,
              onChange: () => undefined,
              subSettings: [
                {
                  type: 'select',
                  label: 'Size',
                  value: c.p().size,
                  options: [
                    { label: 'Small', value: 1 },
                    { label: 'Large', value: 2 },
                  ],
                  onChange: (v: unknown) => c.set({ size: v }),
                },
              ],
            },
            { id: 'grid', label: 'Grid', checked: c.p().size === 2, onChange: () => undefined },
          ]}
        />
      ),
      steps: [
        [
          'open, the label settings',
          () => {
            press(button('Layers'));
            press($('button[title="Setting options"]'));
          },
        ],
        [
          'Large picked',
          () => {
            const select = $('select') as HTMLSelectElement;
            select.focus();
            seen.before = { settings: sectionRows('Settings'), subs: subRows(), select, options: options() };
            select.value = '2';
            select.dispatchEvent(new Event('change', { bubbles: true }));
            flush();
            seen.after = { settings: sectionRows('Settings'), subs: subRows(), select: $('select'), options: options() };
            seen.focused = document.activeElement;
            seen.picked = ($('select') as HTMLSelectElement).value;
            seen.grid = boxOf(sectionRows('Settings')[1])?.checked;
          },
        ],
      ],
    } satisfies FrameCase);
    const before = seen.before as { settings: Element[]; subs: Element[]; select: Element; options: Element[] };
    const after = seen.after as { settings: Element[]; subs: Element[]; select: Element; options: Element[] };
    // The change did land: the page switched the other setting on with it.
    expect(seen.grid).toBe(true);
    expect(before.settings).toHaveLength(2);
    expect(before.subs).toHaveLength(1);
    expect(before.options).toHaveLength(2);
    for (const [i, row] of before.settings.entries()) expect(after.settings[i], `setting ${i + 1}`).toBe(row);
    for (const [i, row] of before.subs.entries()) expect(after.subs[i], `sub-setting ${i + 1}`).toBe(row);
    expect(after.select).toBe(before.select);
    for (const [i, option] of before.options.entries()) expect(after.options[i], `option ${i + 1}`).toBe(option);
    expect(seen.focused).toBe(before.select);
    expect(seen.picked).toBe('2');
    expect(diagnosticsIn(got.text)).toEqual([]);
  });
});
