// The floating panels' choreography, as Analysis and the Hashed TPG share it: the setup panel, the
// results panel, and on a phone the bottom sheet. Each is opened and folded by hand, and moves by itself
// at a few moments:
//
// - the setup panel folds once, the first time the setup is complete (a target and data), and on a
//   phone whenever a target is to be picked on the map (the map is needed);
// - the results panel opens the moment the standings become computable;
// - the sheet opens at that same moment, and closes when the setup panel is opened on a phone (the two
//   want the same space) and when a target is to be picked there.
//
// Each is a derived signal that keeps what it was last worked out for beside its value (docs/solid.md,
// "State that should move for only some of what it reads"): it moves in the flush its reason does, and
// is what a press made it in between. An effect that set them would show the page a flush behind.
import { type Accessor, createSignal } from 'solid-js';

export interface PanelsOptions {
  /** A target and data to score: the first time this is true, the setup panel folds by itself. */
  setupComplete: Accessor<boolean>;
  /** The standings can be worked out. */
  hasResults: Accessor<boolean>;
  isMobile: Accessor<boolean>;
  /** The target being picked on the map, if one is. */
  picking: Accessor<string | null>;
  /** How the page was entered: the setup panel folded from the start, and its one fold by itself already spent. */
  start?: { setupCollapsed?: boolean; autoFolded?: boolean };
}

export function createPanels(opts: PanelsOptions) {
  /** The target being picked on a phone's map. */
  const phonePick = () => (opts.isMobile() ? opts.picking() : null);

  const [setup, setSetup] = createSignal<{ collapsed: boolean; autoFolded: boolean; pick: string | null }>((held) => {
    const was = held ?? { collapsed: opts.start?.setupCollapsed ?? false, autoFolded: opts.start?.autoFolded ?? false, pick: null };
    const pick = phonePick();
    const completed = !was.autoFolded && opts.setupComplete();
    const picking = pick !== null && pick !== was.pick;
    if (!completed && !picking && pick === was.pick) return was;
    return { collapsed: completed || picking ? true : was.collapsed, autoFolded: was.autoFolded || completed, pick };
  });
  const setupCollapsed = () => setup().collapsed;

  const [results, setResults] = createSignal<{ collapsed: boolean; had: boolean }>((held) => {
    const was = held ?? { collapsed: false, had: false };
    const has = opts.hasResults();
    return has === was.had ? was : { collapsed: has ? false : was.collapsed, had: has };
  });

  const [sheet, setSheet] = createSignal<{ open: boolean; had: boolean; editing: boolean; pick: string | null }>((held) => {
    const was = held ?? { open: false, had: false, editing: false, pick: null };
    const has = opts.hasResults();
    // the setup panel open on a phone: it and the sheet fight for the same vertical space
    const editing = opts.isMobile() && !setupCollapsed();
    const pick = phonePick();
    let open = was.open;
    if (has && !was.had) open = true;
    if (editing && !was.editing) open = false;
    if (pick !== null && pick !== was.pick) open = false;
    return open === was.open && has === was.had && editing === was.editing && pick === was.pick ? was : { open, had: has, editing, pick };
  });

  return {
    setupCollapsed,
    setSetupCollapsed: (collapsed: boolean) => setSetup((s) => (s.collapsed === collapsed ? s : { ...s, collapsed })),
    /** Spends the setup panel's one fold by itself: building a roster by hand must not have the panel shut under the cursor. */
    keepSetupOpen: () => setSetup((s) => (s.autoFolded ? s : { ...s, autoFolded: true })),
    resultsCollapsed: () => results().collapsed,
    setResultsCollapsed: (collapsed: boolean) => setResults((r) => (r.collapsed === collapsed ? r : { ...r, collapsed })),
    sheetOpen: () => sheet().open,
    setSheetOpen: (next: boolean | ((was: boolean) => boolean)) =>
      setSheet((s) => {
        const open = typeof next === 'function' ? next(s.open) : next;
        return open === s.open ? s : { ...s, open };
      }),
  };
}
