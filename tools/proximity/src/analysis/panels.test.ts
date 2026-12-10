// The floating panels' choreography (createPanels): what moves each panel by itself, what a press does in
// between, and that each move lands in the flush its reason does (no flush later: a signal set from an
// effect would show the page one behind).
import { createRoot, createSignal, flush } from 'solid-js';
import { describe, expect, it } from 'vitest';
import { createPanels, type PanelsOptions } from './panels';

function panels(start?: PanelsOptions['start'], phone = false) {
  const [setupComplete, setSetupComplete] = createSignal(false);
  const [hasResults, setHasResults] = createSignal(false);
  const [isMobile, setIsMobile] = createSignal(phone);
  const [picking, setPicking] = createSignal<string | null>(null);
  let dispose = () => {};
  const p = createRoot((d) => {
    dispose = d;
    return createPanels({ setupComplete, hasResults, isMobile, picking, start });
  });
  flush();
  /** The three panels, as they'd show: "setup folded/open, results folded/open, sheet open/closed". */
  const now = () => `${p.setupCollapsed() ? 'folded' : 'open'} ${p.resultsCollapsed() ? 'folded' : 'open'} ${p.sheetOpen() ? 'open' : 'closed'}`;
  /** One event: the writes, then the one flush that shows them. */
  const after = (act: () => void) => {
    act();
    flush();
    return now();
  };
  return { p, now, after, setSetupComplete, setHasResults, setIsMobile, setPicking, dispose };
}

describe('the panels', () => {
  it('start with the setup open, the results open and the sheet closed', () => {
    const t = panels();
    expect(t.now()).toBe('open open closed');
    t.dispose();
  });

  it('fold the setup once, the first time it is complete, and surface the standings when they can be worked out: in that one flush', () => {
    const t = panels();
    t.p.setResultsCollapsed(true);
    flush();
    // a target and data arrive together, as they do when a dataset is loaded
    expect(
      t.after(() => {
        t.setSetupComplete(true);
        t.setHasResults(true);
      }),
    ).toBe('folded open open');
    // opened again by hand, the setup stays open: its fold by itself is spent, however the setup changes
    expect(t.after(() => t.p.setSetupCollapsed(false))).toBe('open open open');
    expect(t.after(() => t.setSetupComplete(false))).toBe('open open open');
    expect(t.after(() => t.setSetupComplete(true))).toBe('open open open');
    t.dispose();
  });

  it('leave the setup open while a roster is built by hand: the one fold is spent before the setup completes', () => {
    const t = panels();
    // the same click adds a player (which completes the setup) and says to keep the panel open
    expect(
      t.after(() => {
        t.p.keepSetupOpen();
        t.setSetupComplete(true);
      }),
    ).toBe('open open closed');
    t.dispose();
  });

  it('enter as the page was entered: a switch lands folded, a duplicate open, and neither folds by itself', () => {
    const switched = panels({ setupCollapsed: true, autoFolded: true });
    expect(switched.now()).toBe('folded open closed');
    expect(switched.after(() => switched.p.setSetupCollapsed(false))).toBe('open open closed');
    expect(switched.after(() => switched.setSetupComplete(true))).toBe('open open closed');
    switched.dispose();
    const duplicate = panels({ setupCollapsed: false, autoFolded: true });
    expect(duplicate.after(() => duplicate.setSetupComplete(true))).toBe('open open closed');
    duplicate.dispose();
  });

  it('open the results and the sheet each time the standings come back, and leave a press alone in between', () => {
    const t = panels();
    expect(t.after(() => t.setHasResults(true))).toBe('open open open');
    expect(
      t.after(() => {
        t.p.setResultsCollapsed(true);
        t.p.setSheetOpen((open) => !open);
      }),
    ).toBe('open folded closed');
    // the standings go (the target is cleared) and come back
    expect(t.after(() => t.setHasResults(false))).toBe('open folded closed');
    expect(t.after(() => t.setHasResults(true))).toBe('open open open');
    t.dispose();
  });

  it('on a phone, close the sheet when the setup panel is opened, and not otherwise', () => {
    const t = panels(undefined, true);
    // the first dataset: the setup folds itself and the sheet opens, in one flush
    expect(
      t.after(() => {
        t.setSetupComplete(true);
        t.setHasResults(true);
      }),
    ).toBe('folded open open');
    expect(t.after(() => t.p.setSetupCollapsed(false))).toBe('open open closed');
    // the sheet's own header still opens it over the setup panel
    expect(t.after(() => t.p.setSheetOpen(true))).toBe('open open open');
    expect(t.after(() => t.p.setSetupCollapsed(true))).toBe('folded open open');
    t.dispose();
    // on a wide screen there is no sheet to make room for: opening the setup leaves it
    const wide = panels();
    wide.after(() => {
      wide.setSetupComplete(true);
      wide.setHasResults(true);
    });
    expect(wide.after(() => wide.p.setSetupCollapsed(false))).toBe('open open open');
    wide.dispose();
  });

  it('on a phone, fold the setup and close the sheet for every target picked on the map; on a wide screen, neither', () => {
    const t = panels(undefined, true);
    t.after(() => t.setHasResults(true));
    t.after(() => t.p.setSheetOpen(true));
    expect(t.now()).toBe('open open open');
    expect(t.after(() => t.setPicking('target-1'))).toBe('folded open closed');
    // opened again while that pick is armed, the sheet stays; another target picked closes it again
    expect(t.after(() => t.p.setSheetOpen(true))).toBe('folded open open');
    expect(t.after(() => t.setPicking('target-2'))).toBe('folded open closed');
    // and so with the setup panel
    expect(t.after(() => t.p.setSetupCollapsed(false))).toBe('open open closed');
    expect(t.after(() => t.setPicking('target-3'))).toBe('folded open closed');
    expect(t.after(() => t.setPicking(null))).toBe('folded open closed');
    t.dispose();
    const wide = panels();
    wide.after(() => wide.setHasResults(true));
    expect(wide.after(() => wide.setPicking('target-1'))).toBe('open open open');
    wide.dispose();
  });
});
