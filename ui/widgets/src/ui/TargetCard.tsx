/**
 * TargetCard — targets as chips + one smart input.
 *
 * A set target collapses into a compact chip (geocoded place name + coords in
 * the tooltip) with re-pick and remove on hover; clicking a chip edits it
 * inline. Below the chips sits a single smart input that absorbs every way of
 * adding a target: type a coordinate, paste text containing one or many
 * coordinates, pick from the map via the crosshair button, restore a recent
 * target *state* (a full set — targets + mode + radius, one entry per
 * session), or import a round from the TPG API / a community board.
 *
 * Round import sets TARGETS ONLY — never players — and leaves a provenance
 * bar above the chips ("World TPG · S4 · R12 · live") with ◀ ▶ stepping to
 * adjacent rounds. Editing imported targets flags the bar "edited".
 *
 * The Point/Line/Circle toggle lives in the card header (`showModeSelector`);
 * pages without it (midpoint) are points-only: no line/circle import, line
 * ends are dropped from restored or imported sets.
 *
 * Two prop shapes, unchanged from the previous generation: multi-target pages
 * bind a target store; legacy pages (Cities/Heatmap/Contours) pass
 * value/onInput and get a single chip ↔ live input.
 */
import { Portal } from '@solidjs/web';
import { type Accessor, createEffect, createMemo, createSignal, flush, For, onSettled, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { MobileSearchOverlay } from '@tpg-kit/ui';
import { useIsMobile } from '@tpg-kit/solid';
import { CoordinateInput } from './CoordinateInput';
import { FlagText } from '@tpg-kit/ui';
import { useTargetRecents, sigOfEntries, type TargetRecentState } from '../hooks/useTargetRecents';
import { useLocationCache } from '../hooks/useLocationCache';
import { createRoundSource, ProvenanceBar, type RoundImportPayload } from './TargetRoundImport';
import { rankByRelevance, targetPasteActions, targetPasteHint, type TargetPasteAction } from '@tpg-kit/import';
import { listKey, SMART_INPUT_KEYS } from '@tpg-kit/base';
import { parseCoordinate, extractCoordinates, formatCoordinate } from '@tpg-kit/geo';
import { useServices } from '../services';
import type { Coordinate, TargetMode } from '@tpg-kit/geo';
import type { RoundProvenance, TargetEntry } from '../types';

/** Multi-target mode props */
interface MultiTargetProps {
  /** List of target entries */
  targets: TargetEntry[];
  /** Update a target's main input */
  onUpdateTarget: (id: string, input: string) => void;
  /** Update a target's line end input */
  onUpdateTargetLineEnd: (id: string, input: string) => void;
  /**
   * Add a new, empty target, and return it: the card fills it or picks it straight away, and the
   * list it reads shows the new entry only at Solid's next flush.
   */
  onAddTarget: () => TargetEntry;
  /** Remove a target */
  onRemoveTarget: (id: string) => void;
  /** Remove all targets at once (optional — enables the "Clear all" action) */
  onClearAll?: () => void;

  /** Which target is currently being picked on the map */
  activePickTargetId: string | null;
  /** Which field is being picked: coord or lineEnd */
  activePickField: 'coord' | 'lineEnd' | null;
  /** Start picking a target from the map */
  onPickTarget: (id: string, field: 'coord' | 'lineEnd') => void;
  /** Cancel pick mode */
  onCancelPick: () => void;

  // Legacy props should not be set
  value?: undefined;
  onInput?: undefined;
  isPickMode?: undefined;
  onPickModeToggle?: undefined;
}

/** Legacy single-target mode props (for tool pages) */
interface LegacyTargetProps {
  /** Input value (legacy single-target API) */
  value: Accessor<string>;
  /** Input change handler (legacy single-target API) */
  onInput: (value: string) => void;
  /** Whether pick mode is active (legacy) */
  isPickMode: boolean;
  /** Toggle pick mode (legacy) */
  onPickModeToggle: () => void;

  // Multi-target props should not be set
  targets?: undefined;
  onUpdateTarget?: undefined;
  onUpdateTargetLineEnd?: undefined;
  onAddTarget?: undefined;
  onRemoveTarget?: undefined;
  onClearAll?: undefined;
  activePickTargetId?: undefined;
  activePickField?: undefined;
  onPickTarget?: undefined;
  onCancelPick?: undefined;
}

interface CommonProps {
  /** Storage key for Card collapse state */
  storageKey?: string;
  /** Whether the card is collapsible */
  collapsible?: boolean;
  /** Card title (defaults to "Target") */
  title?: string;

  // ========== Mode selector (optional, only for Closest/Host pages) ==========
  /** Show the Point/Line/Circle toggle in the card header */
  showModeSelector?: boolean;
  /** Current target mode */
  targetMode?: Accessor<TargetMode>;
  /** Handler for mode changes */
  onTargetModeChange?: (mode: TargetMode) => void;

  // Circle mode props
  /** Circle radius in km */
  circleRadius?: Accessor<number>;
  /** Handler for circle radius changes */
  onCircleRadiusChange?: (radius: number) => void;

  // ========== Bulk import (optional) ==========
  /** Callback to replace all targets with imported entries (paste-many, round import, recents). */
  onBulkImport?: (entries: { input: string; lineEndInput: string }[]) => void;

  // ========== Round import (optional; needs onBulkImport + provenance) ==========
  /** Offer "Import a round…" in the smart input — sets targets only, never players. */
  enableRoundImport?: boolean;
  /** Round provenance of the current targets (usually the target store's). */
  provenance?: Accessor<RoundProvenance | null>;
  /** Persist a provenance change (usually the target store's setter). */
  onProvenanceChange?: (p: RoundProvenance | null) => void;

  /**
   * Render as a bare section (uppercase label + body) instead of a Card —
   * for floating panels that provide their own chrome.
   */
  frameless?: boolean;
}

export type TargetCardProps = CommonProps & (MultiTargetProps | LegacyTargetProps);

const MODE_LABELS: { mode: TargetMode; label: string; icon: string }[] = [
  { mode: 'point', label: 'Point', icon: 'M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z' },
  { mode: 'line', label: 'Line', icon: 'M4 20L20 4' },
  { mode: 'circle', label: 'Circle', icon: 'M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z' },
];

const fmt = (c: Coordinate) => formatCoordinate(c.lat, c.lng, 6);

function CrosshairIcon(props: { class?: string }) {
  return (
    <svg class={props.class ?? 'w-3.5 h-3.5'} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
      />
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}

function XIcon(props: { class?: string }) {
  return (
    <svg class={props.class ?? 'w-3 h-3'} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
    </svg>
  );
}

/** A selectable row in the smart-input dropdown. */
interface DropdownRow {
  section: string;
  label: string;
  /** Label carries a flag emoji (recents) — render through FlagText. */
  flagged?: boolean;
  sub?: string;
  run: () => void;
  onRemove?: () => void;
}

export function TargetCard(props: TargetCardProps) {
  const { convertDistance, kmFromDisplay, getDistanceUnitLabel } = useServices().settings;
  const { recents, refresh: refreshRecents, pushRecent, removeRecent } = useTargetRecents();
  const { getLocation, prefetchLocations } = useLocationCache();

  // On phones the anchored dropdown becomes a full-screen search overlay
  // (same treatment as the dataset omnibox — the keyboard beats any dropdown
  // anchored inside the bottom sheet). Chip hover-actions also stay visible.
  const isMobile = useIsMobile();

  // ================= mode plumbing =================

  const isLegacyMode = () => props.value !== undefined;
  const supportsModes = () => !isLegacyMode() && !!props.showModeSelector;
  const currentMode = (): TargetMode => (supportsModes() ? (props.targetMode?.() ?? 'point') : 'point');

  const LEGACY_ID = '__legacy__';
  const effectiveTargets = (): TargetEntry[] => {
    if (isLegacyMode()) {
      const val = (props as LegacyTargetProps).value();
      return [{ id: LEGACY_ID, input: val, coord: parseCoordinate(val), lineEndInput: '', lineEnd: null }];
    }
    return (props as MultiTargetProps).targets;
  };

  const validEntries = () => effectiveTargets().filter((t) => t.coord);
  const validCount = () => validEntries().length;
  const currentSig = createMemo(() => sigOfEntries(effectiveTargets()));

  function updateTarget(id: string, value: string) {
    if (isLegacyMode()) (props as LegacyTargetProps).onInput(value);
    else (props as MultiTargetProps).onUpdateTarget(id, value);
  }

  /** Remove an entry — blanking it when it's the only one (stores keep ≥1). */
  function removeEntry(id: string) {
    if (editingId() === id) setEditingId(null);
    if (isLegacyMode()) {
      (props as LegacyTargetProps).onInput('');
      return;
    }
    const mp = props as MultiTargetProps;
    if (mp.targets.length <= 1) {
      mp.onUpdateTarget(id, '');
      mp.onUpdateTargetLineEnd(id, '');
    } else {
      mp.onRemoveTarget(id);
    }
  }

  /**
   * Set coordinates as targets: each fills the next empty entry, otherwise
   * appends. In legacy mode each replaces the single target. Returns the
   * receiving entries' ids.
   *
   * The empty entries are listed once, before the first write: the list shows what this fills and
   * adds only at the next flush, so a second look would find the same empty entry again.
   */
  function commitCoords(inputs: string[]): string[] {
    if (isLegacyMode()) {
      for (const input of inputs) (props as LegacyTargetProps).onInput(input);
      setEditingId(null);
      return inputs.map(() => LEGACY_ID);
    }
    const mp = props as MultiTargetProps;
    const empty = mp.targets.filter((t) => !t.input.trim()).map((t) => t.id);
    return inputs.map((input) => {
      const id = empty.shift() ?? mp.onAddTarget().id;
      mp.onUpdateTarget(id, input);
      return id;
    });
  }

  /** Set one coordinate as a target (see commitCoords). Returns the receiving entry's id. */
  const commitCoord = (input: string): string => commitCoords([input])[0];

  // ================= chips / inline editing =================

  const [editingId, setEditingId] = createSignal<string | null>(null);
  let editRowRef: HTMLDivElement | undefined;

  // In legacy mode the smart input doubles as the editor, so the chip hides
  // while it's active — exactly one control at a time.
  const visibleEntries = () =>
    effectiveTargets().filter((t) => {
      if (isLegacyMode() && editingId() === LEGACY_ID) return false;
      return t.input.trim() || t.id === editingId();
    });

  function startEditing(entry: TargetEntry) {
    if (isLegacyMode()) {
      setEditingId(LEGACY_ID);
      setQuery(entry.input);
      setRawText(entry.input);
      if (isMobile()) {
        // iOS shows the keyboard only for a focus made inside the tap, and the overlay mounts when
        // Solid flushes: flush now, so its input is there to focus before the tap is over.
        openDropdown();
        flush();
        overlayInputRef?.focus();
        overlayInputRef?.select();
      } else {
        queueMicrotask(() => {
          inputRef?.focus();
          inputRef?.select();
        });
      }
    } else {
      setEditingId(entry.id);
      queueMicrotask(() => editRowRef?.querySelector('input')?.focus());
    }
  }

  // Multi-target edits close on Enter/Escape (row keydown) or any press
  // outside the row — no "done" button. While a map pick is in flight for
  // this entry the row stays open, so a line's start → end picks flow.
  createEffect(
    () => (isLegacyMode() ? null : editingId()),
    (editing) => {
      if (!editing) return;
      const handler = (e: MouseEvent) => {
        if ((props as MultiTargetProps).activePickTargetId === editing) return;
        if (editRowRef && !editRowRef.contains(e.target as Node)) setEditingId(null);
      };
      document.addEventListener('mousedown', handler);
      return () => document.removeEventListener('mousedown', handler);
    },
  );

  // Geocode chip labels — both endpoints in line mode. Plain copies: the entries may be a store's.
  createEffect(
    () =>
      effectiveTargets().flatMap((t) => [
        ...(t.coord ? [{ lat: t.coord.lat, lng: t.coord.lng }] : []),
        ...(t.lineEnd ? [{ lat: t.lineEnd.lat, lng: t.lineEnd.lng }] : []),
      ]),
    (coords) => {
      if (coords.length) prefetchLocations(coords);
    },
  );

  // Long lists collapse behind a one-line summary.
  const COLLAPSE_AT = 4;
  const [listExpanded, setListExpanded] = createSignal(false);
  const canCollapseList = () => !isLegacyMode() && visibleEntries().length >= COLLAPSE_AT;
  const chipsVisible = () => !canCollapseList() || listExpanded();

  // "Clear all" is destructive, so it requires a second click to confirm.
  const [confirmClear, setConfirmClear] = createSignal(false);
  let clearConfirmTimer: ReturnType<typeof setTimeout> | undefined;

  // ================= map picking =================

  function isPicking(entry: TargetEntry, field: 'coord' | 'lineEnd') {
    if (isLegacyMode()) return field === 'coord' && (props as LegacyTargetProps).isPickMode;
    const mp = props as MultiTargetProps;
    return mp.activePickTargetId === entry.id && mp.activePickField === field;
  }

  function togglePick(entry: TargetEntry, field: 'coord' | 'lineEnd') {
    if (isLegacyMode()) {
      (props as LegacyTargetProps).onPickModeToggle();
      return;
    }
    const mp = props as MultiTargetProps;
    if (isPicking(entry, field)) mp.onCancelPick();
    else mp.onPickTarget(entry.id, field);
  }

  /** Start picking a brand-new target from the map (crosshair in the smart input). */
  function startPickNew() {
    if (isLegacyMode()) {
      (props as LegacyTargetProps).onPickModeToggle();
      return;
    }
    const mp = props as MultiTargetProps;
    if (mp.activePickTargetId) {
      mp.onCancelPick();
      return;
    }
    const entry = mp.targets.find((t) => !t.input.trim()) ?? mp.onAddTarget();
    mp.onPickTarget(entry.id, 'coord');
  }

  const pickNewActive = () => {
    if (isLegacyMode()) return (props as LegacyTargetProps).isPickMode;
    const mp = props as MultiTargetProps;
    if (!mp.activePickTargetId) return false;
    const entry = mp.targets.find((t) => t.id === mp.activePickTargetId);
    return !!entry && !entry.input.trim();
  };

  // ================= round import + provenance =================

  const roundEnabled = () => !isLegacyMode() && !!props.enableRoundImport && !!props.onBulkImport && !!props.provenance && !!props.onProvenanceChange;

  /** The round the page holds for these targets. */
  const heldProvenance = () => (roundEnabled() ? (props.provenance!() ?? null) : null);
  // A cleared card is no longer "the imported round": with no valid target left the card shows no round,
  // in the same flush as the target goes (the page is told to forget its round below, a flush later).
  const provenance = () => (validCount() === 0 ? null : heldProvenance());
  const provEdited = () => {
    const p = provenance();
    return !!p && currentSig() !== p.sig;
  };

  function applyRoundImport(payload: RoundImportPayload) {
    // Points-only pages import a round's coordinates without its geometry.
    const entries = supportsModes() ? payload.entries : payload.entries.map((e) => ({ input: e.input, lineEndInput: '' }));
    if (supportsModes()) {
      props.onTargetModeChange?.(payload.mode);
      if (payload.circleRadius != null) props.onCircleRadiusChange?.(payload.circleRadius);
    }
    props.onBulkImport!(entries);
    const applied = entries.map((e) => ({
      coord: parseCoordinate(e.input),
      lineEnd: parseCoordinate(e.lineEndInput),
    }));
    props.onProvenanceChange!({ ...payload.provenance, sig: sigOfEntries(applied) } as RoundProvenance);
    setEditingId(null);
    clearInput();
    closeDropdown();
  }

  const roundSource = createRoundSource({
    provenance,
    onImport: applyRoundImport,
  });

  // Games live in the omni-search — the provenance bar's "switch" just
  // reopens the dropdown, where every game is a row.
  function openGameSearch() {
    roundSource.activate();
    roundSource.syncToProvenance();
    openDropdown();
  }

  // And the page forgets the round a cleared card was left with. The memo is that round: it keeps it
  // once the page has dropped it, so the effect runs once for a round, and not a second time for the
  // clearing it asked for itself; a card with a target again lets go of it.
  const leftover = createMemo<RoundProvenance | null>((last) => (roundEnabled() && validCount() === 0 ? (heldProvenance() ?? last ?? null) : null));
  createEffect(leftover, (round) => {
    if (round) props.onProvenanceChange!(null);
  });

  function clearProvenance() {
    if (heldProvenance()) props.onProvenanceChange!(null);
  }

  // ================= recents (full states) =================

  // Snapshot the whole state a few seconds after it settles.
  let snapTimer: ReturnType<typeof setTimeout> | undefined;
  createEffect(currentSig, (sig) => {
    if (!sig) return;
    clearTimeout(snapTimer);
    snapTimer = setTimeout(() => {
      pushRecent({
        sig,
        targets: effectiveTargets()
          .filter((t) => t.input.trim())
          .map((t) => ({ input: t.input, lineEndInput: t.lineEndInput })),
        mode: currentMode(),
        circleRadius: props.circleRadius?.() ?? 500,
        provenance: provenance(),
        ts: Date.now(),
      });
    }, 3000);
  });
  // The card's two timers end with it.
  onSettled(() => () => {
    clearTimeout(snapTimer);
    clearTimeout(clearConfirmTimer);
  });

  function restoreRecent(r: TargetRecentState) {
    if (isLegacyMode()) {
      (props as LegacyTargetProps).onInput(r.targets[0]?.input ?? '');
      setEditingId(null);
    } else if (props.onBulkImport) {
      const entries = supportsModes() ? r.targets : r.targets.map((e) => ({ input: e.input, lineEndInput: '' }));
      if (supportsModes()) {
        props.onTargetModeChange?.(r.mode);
        props.onCircleRadiusChange?.(r.circleRadius);
      }
      props.onBulkImport(entries);
      if (roundEnabled()) props.onProvenanceChange!(r.provenance);
      setEditingId(null);
    } else {
      commitCoords(r.targets.map((t) => t.input));
    }
    clearInput();
    closeDropdown();
  }

  // Geocode the first coordinate of each recent for its display label.
  createEffect(
    () =>
      recents().flatMap((r) => {
        const c = parseCoordinate(r.targets[0]?.input ?? '');
        return c ? [c] : [];
      }),
    (firsts) => {
      if (firsts.length) prefetchLocations(firsts);
    },
  );

  function recentLabel(r: TargetRecentState): { name: string; detail: string } {
    const first = parseCoordinate(r.targets[0]?.input ?? '');
    const name = first ? (getLocation(first) ?? `${first.lat.toFixed(4)}, ${first.lng.toFixed(4)}`) : 'targets';
    const parts: string[] = [];
    if (r.targets.length > 1) parts.push(`+ ${r.targets.length - 1} more`);
    if (r.mode !== 'point') parts.push(r.mode);
    if (r.provenance) {
      parts.push(
        r.provenance.kind === 'api'
          ? `${r.provenance.gameName} S${r.provenance.season}·R${r.provenance.round}`
          : `${r.provenance.title} R${r.provenance.index}`,
      );
    }
    return { name, detail: parts.join(' · ') };
  }

  // ================= smart input =================

  const [query, setQuery] = createSignal('');
  // Parse source: full clipboard text on paste (an <input> flattens newlines,
  // which can garble coordinate boundaries), otherwise the typed value.
  const [rawText, setRawText] = createSignal('');
  let justPasted = false;

  const [open, setOpen] = createSignal(false);
  const [view, setView] = createSignal<'main' | 'round'>('main');
  const [highlightIndex, setHighlightIndex] = createSignal(-1);
  const [dropdownPosition, setDropdownPosition] = createSignal({ top: 0, left: 0, width: 0 });
  let inputWrapRef: HTMLDivElement | undefined;
  let inputRef: HTMLInputElement | undefined;
  let overlayInputRef: HTMLInputElement | undefined;
  let dropdownRef: HTMLDivElement | undefined;

  const parsedCoords = createMemo(() => {
    const text = rawText().trim();
    return text ? extractCoordinates(text) : [];
  });

  function clearInput() {
    setQuery('');
    setRawText('');
  }

  function closeDropdown() {
    setOpen(false);
    setView('main');
    setHighlightIndex(-1);
  }

  function openDropdown() {
    refreshRecents();
    // Game rows need the games list — fetched lazily, on the first open.
    if (roundEnabled()) roundSource.activate();
    setOpen(true);
  }

  /** Mobile: open the full-screen overlay from the (input-less) tap target. */
  function openMobileTargetSearch() {
    openDropdown();
    // As in startEditing: the overlay's input is there to focus only once Solid has flushed.
    flush();
    overlayInputRef?.focus();
  }

  /** Close the overlay/dropdown, folding a legacy edit back into its chip. */
  function dismissSearch() {
    // Backing out abandons the search — the mobile tap target can't show a
    // stale query, so don't keep one.
    clearInput();
    closeDropdown();
    if (isLegacyMode()) endLegacyEdit();
  }

  /**
   * Legacy pages bind the input live so the map target follows the typing;
   * flagging the entry as "editing" keeps the input mounted even once the
   * value parses (otherwise the chip would replace it mid-keystroke).
   */
  function handleSmartInput(value: string) {
    setQuery(value);
    if (justPasted) justPasted = false;
    else setRawText(value);
    setHighlightIndex(-1);
    setView('main');
    // Typing reopens the dropdown — focus alone doesn't re-fire after an
    // Enter commit keeps the caret in the field.
    setOpen(true);
    if (isLegacyMode()) {
      setEditingId(LEGACY_ID);
      (props as LegacyTargetProps).onInput(value);
    }
  }

  function handlePaste(e: ClipboardEvent) {
    const text = e.clipboardData?.getData('text/plain');
    if (text) {
      justPasted = true;
      setRawText(text);
    }
  }

  // When a legacy edit ends (blur / commit), fold back into the chip.
  function endLegacyEdit() {
    if (!isLegacyMode()) return;
    setEditingId(null);
    clearInput();
  }

  // What the coordinate rows read of the page: getters, read inside the rows memo, so the memo keeps
  // its dependencies (@tpg-kit/import's targetPasteActions).
  const pasteContext = {
    legacy: isLegacyMode,
    validCount,
    bulkImport: () => !!props.onBulkImport,
    modes: supportsModes,
    modeChange: () => !!props.onTargetModeChange,
    format: fmt,
  };

  /** A coordinate action as its row: the run steps are the card's own. */
  function pasteRow(a: TargetPasteAction): DropdownRow {
    switch (a.kind) {
      case 'one':
        return {
          section: 'Coordinates found',
          label: a.label,
          sub: a.sub,
          run: () => {
            const id = commitCoord(a.input);
            clearInput();
            closeDropdown();
            if (isLegacyMode()) endLegacyEdit();
            // In line mode the new target still needs an end — open it for editing.
            else if (currentMode() === 'line') setEditingId(id);
          },
        };
      case 'first':
        return {
          section: 'Coordinates found',
          label: a.label,
          sub: a.sub,
          run: () => {
            commitCoord(a.input);
            clearInput();
            closeDropdown();
            endLegacyEdit();
          },
        };
      case 'add':
        return {
          section: 'Coordinates found',
          label: a.label,
          run: () => {
            commitCoords(a.inputs());
            clearInput();
            closeDropdown();
          },
        };
      case 'replace':
        return {
          section: 'Coordinates found',
          label: a.label,
          run: () => {
            if (supportsModes()) props.onTargetModeChange?.('point');
            props.onBulkImport!(a.entries());
            clearProvenance();
            clearInput();
            closeDropdown();
          },
        };
      case 'lines':
        return {
          section: 'Coordinates found',
          label: a.label,
          sub: a.sub,
          run: () => {
            const entries = a.entries();
            props.onTargetModeChange!('line');
            props.onBulkImport!(entries);
            clearProvenance();
            clearInput();
            closeDropdown();
          },
        };
    }
  }

  const rows = createMemo<DropdownRow[]>(() => {
    if (view() !== 'main') return [];
    const coords = parsedCoords();
    const out: DropdownRow[] = [];

    if (coords.length > 0) {
      for (const a of targetPasteActions(coords, query, pasteContext)) out.push(pasteRow(a));
    } else if (!rawText().trim()) {
      // Games are search citizens: the empty dropdown lists them directly
      // (selecting one imports its CURRENT round; step from the bar after).
      if (roundEnabled()) {
        for (const s of roundSource.searchSources().slice(0, 10)) {
          out.push({
            section: 'Games — current round',
            label: s.label,
            sub: s.sub,
            run: () => void roundSource.importCurrent(s.ref),
          });
        }
      }
      for (const entry of recents()) {
        const { name, detail } = recentLabel(entry);
        out.push({
          section: 'Recent',
          label: name,
          flagged: true,
          sub: detail || undefined,
          run: () => restoreRecent(entry),
          onRemove: () => removeRecent(entry.ts),
        });
      }
    } else if (roundEnabled() && !rawText().includes('\n')) {
      // Typed text that isn't a coordinate — search the games ("Japan" →
      // "Japan TPG"), ranked by relevance.
      const hits = rankByRelevance(rawText().trim(), roundSource.searchSources(), (s) => [s.label], 5);
      for (const { item: s } of hits) {
        out.push({
          section: 'Games — current round',
          label: s.label,
          sub: s.sub,
          run: () => void roundSource.importCurrent(s.ref),
        });
      }
    }

    return out;
  });

  // No coordinate in 8 characters or more, or an empty field with no recents (targetPasteHint).
  const dropdownHint = () =>
    targetPasteHint(
      rawText(),
      () => parsedCoords().length,
      () => recents().length,
    );

  function handleKeyDown(e: KeyboardEvent) {
    // Escape always closes; the list's other keys only while it's open on its main view. Enter
    // with nothing highlighted runs the primary parse action — but never a history row the user
    // hasn't explicitly navigated to (@tpg-kit/base's listKey, SMART_INPUT_KEYS).
    const isOpen = open() && view() === 'main';
    const list = isOpen ? rows() : [];
    const a = listKey(e.key, { open: isOpen, highlight: highlightIndex(), count: list.length, hasText: !!rawText().trim() }, SMART_INPUT_KEYS);
    if (a.kind === 'ignore') return;
    e.preventDefault();
    switch (a.kind) {
      case 'close':
        closeDropdown();
        if (isLegacyMode()) endLegacyEdit();
        else if (expandAdd() && !rawText().trim()) setExpandAdd(false);
        break;
      case 'move':
        setHighlightIndex(a.highlight);
        break;
      case 'run':
        list[a.index].run();
        break;
    }
  }

  // Portal dropdown positioning (sidebars scroll + cards clip).
  function updateDropdownPosition() {
    if (inputWrapRef) {
      const rect = inputWrapRef.getBoundingClientRect();
      setDropdownPosition({ top: rect.bottom + 4, left: rect.left, width: rect.width });
    }
  }

  // Outside detection uses mousedown, not click: clicking a row can swap the
  // dropdown's content (main → round flyout), which detaches the clicked node
  // before a document-level *click* listener runs — contains() would then
  // report "outside" and wrongly close the dropdown.
  function handleClickOutside(e: MouseEvent) {
    const target = e.target as Node;
    if (inputWrapRef && !inputWrapRef.contains(target) && dropdownRef && !dropdownRef.contains(target)) {
      closeDropdown();
    }
  }

  createEffect(
    () => open() && !isMobile(),
    (anchored) => {
      if (!anchored) return;
      updateDropdownPosition();
      document.addEventListener('mousedown', handleClickOutside);
      window.addEventListener('scroll', updateDropdownPosition, true);
      window.addEventListener('resize', updateDropdownPosition);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
        window.removeEventListener('scroll', updateDropdownPosition, true);
        window.removeEventListener('resize', updateDropdownPosition);
      };
    },
  );

  // The common shape is ONE target (typed once, or a round import) — with
  // exactly one set, the add input folds into a quiet "add more targets" link.
  // Multi-coordinate pastes land on the input shown at 0 targets, so bulk
  // journeys never need the link: it folds back whenever the count isn't one.
  const [expandAdd, setExpandAdd] = createSignal<boolean>((prev) => validCount() === 1 && !!prev);

  // Hide the smart input in legacy mode while the single target is set — the
  // chip takes its place (edit via chip click), exactly one control at a time.
  const smartInputVisible = () => {
    if (!isLegacyMode()) return validCount() !== 1 || expandAdd();
    const t = effectiveTargets()[0];
    return !t.coord || editingId() === LEGACY_ID;
  };

  /**
   * The dropdown's row list — shared between the desktop Portal dropdown and
   * the mobile overlay. `large` bumps rows to touch-target heights and keeps
   * the remove buttons visible (there's no hover on touch).
   */
  function RowsList(p: { large?: boolean }) {
    const rowPad = () => (p.large ? 'px-3 py-2.5 min-h-[44px]' : 'px-3 py-1.5');
    return (
      <Show when={view() === 'main'}>
        <For each={rows()}>
          {(row, i) => (
            <>
              <Show when={i() === 0 || rows()[i() - 1].section !== row.section}>
                <div class="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted">{row.section}</div>
              </Show>
              <div
                class={`group flex items-center gap-2 ${rowPad()} cursor-pointer transition-colors ${
                  highlightIndex() === i() ? 'bg-accent-red/15' : 'hover:bg-white/5'
                }`}
                onClick={row.run}
                onMouseEnter={() => setHighlightIndex(i())}
              >
                <div class="flex-1 min-w-0">
                  <div class="text-sm text-text-primary truncate">
                    <Show when={row.flagged} fallback={row.label}>
                      <FlagText text={row.label} />
                    </Show>
                  </div>
                  <Show when={row.sub}>
                    <div class="text-[11px] text-text-muted truncate">{row.sub}</div>
                  </Show>
                </div>
                <Show when={row.onRemove}>
                  <button
                    type="button"
                    class={`text-text-muted hover:text-accent-red flex-shrink-0 transition-opacity ${
                      p.large ? 'p-2 opacity-100' : 'p-1 opacity-0 group-hover:opacity-100'
                    }`}
                    title="Remove from recent"
                    onClick={(e) => {
                      e.stopPropagation();
                      row.onRemove!();
                    }}
                  >
                    <XIcon class="w-3.5 h-3.5" />
                  </button>
                </Show>
              </div>
            </>
          )}
        </For>
        <Show when={dropdownHint()}>
          <div class="px-3 py-2.5 text-xs text-text-muted">{dropdownHint()}</div>
        </Show>
      </Show>
    );
  }

  // ================= render =================

  const modeSelector = (
    <Show when={supportsModes()}>
      <div class="flex rounded-md bg-bg-tertiary p-0.5 gap-0.5" onClick={(e) => e.stopPropagation()}>
        <For each={MODE_LABELS}>
          {(item) => (
            <button
              type="button"
              class={`px-1.5 py-1 rounded transition-all ${
                currentMode() === item.mode ? 'bg-accent-red/20 text-accent-red' : 'text-text-muted hover:text-text-secondary'
              }`}
              title={item.label}
              onClick={() => props.onTargetModeChange?.(item.mode)}
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d={item.icon} />
              </svg>
            </button>
          )}
        </For>
      </div>
    </Show>
  );

  const body = () => (
    <div class="space-y-1.5">
      {/* Round provenance bar */}
      <Show when={provenance()}>
        <ProvenanceBar provenance={provenance()!} edited={provEdited()} rs={roundSource} onOpenSwitch={openGameSearch} />
      </Show>

      {/* Circle mode: shared radius, one compact row */}
      <Show when={supportsModes() && currentMode() === 'circle'}>
        <div class="flex items-center gap-2">
          <label class="text-xs text-text-muted whitespace-nowrap">Radius ({getDistanceUnitLabel()})</label>
          <input
            type="number"
            min="1"
            max={Math.round(convertDistance(20000))}
            step="10"
            value={Math.round(convertDistance(props.circleRadius?.() ?? 500) * 100) / 100}
            onInput={(e) => {
              const val = parseFloat(e.currentTarget.value);
              if (!isNaN(val) && val > 0) props.onCircleRadiusChange?.(kmFromDisplay(val));
            }}
            class="flex-1 min-w-0 px-3 py-1.5 bg-bg-secondary border border-white/10 rounded-lg text-sm text-text-primary focus:outline-none focus:border-accent-red/50"
          />
        </div>
      </Show>

      {/* Collapsed-list summary with built-in clear-all */}
      <Show when={canCollapseList()}>
        <div class="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setListExpanded((v) => !v)}
            class="flex-1 flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-bg-tertiary/50 text-text-secondary hover:text-text-primary hover:bg-bg-tertiary transition-colors"
          >
            <svg class={`w-3 h-3 shrink-0 transition-transform ${listExpanded() ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
            </svg>
            <span class="text-xs font-medium">{visibleEntries().length} targets</span>
            <span class="ml-auto text-[10px] text-text-muted">{listExpanded() ? 'Hide' : 'Show all'}</span>
          </button>
          <Show when={!isLegacyMode() && (props as MultiTargetProps).onClearAll}>
            <button
              type="button"
              class={`px-2 py-1.5 rounded-lg transition-colors flex items-center gap-1 ${
                confirmClear() ? 'bg-accent-red/15 text-accent-red' : 'text-text-muted hover:text-accent-red hover:bg-accent-red/5'
              }`}
              title="Remove all targets"
              onClick={() => {
                if (confirmClear()) {
                  clearConfirmTimer && clearTimeout(clearConfirmTimer);
                  setConfirmClear(false);
                  (props as MultiTargetProps).onClearAll?.();
                  clearProvenance();
                } else {
                  setConfirmClear(true);
                  clearConfirmTimer = setTimeout(() => setConfirmClear(false), 3000);
                }
              }}
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                />
              </svg>
              <Show when={confirmClear()}>
                <span class="text-[10px] font-medium">sure?</span>
              </Show>
            </button>
          </Show>
        </div>
      </Show>

      {/* Target chips / inline edit rows */}
      <Show when={chipsVisible()}>
        <For each={visibleEntries()}>
          {(entry) => {
            const isEditing = () => editingId() === entry.id && !isLegacyMode();
            const showIndex = () => visibleEntries().length > 1;
            const indexOf = () => visibleEntries().findIndex((t) => t.id === entry.id) + 1;
            const isLine = () => currentMode() === 'line';
            const location = () => (entry.coord ? getLocation(entry.coord) : undefined);
            const startName = () => location() ?? (entry.coord ? `${entry.coord.lat.toFixed(3)}, ${entry.coord.lng.toFixed(3)}` : '');
            const endName = () => {
              if (!entry.lineEnd) return null;
              return getLocation(entry.lineEnd) ?? `${entry.lineEnd.lat.toFixed(3)}, ${entry.lineEnd.lng.toFixed(3)}`;
            };
            // Exact coordinates live in the tooltip — the chip stays readable.
            const chipTitle = () => {
              if (!entry.coord) return 'Click to edit';
              const start = fmt(entry.coord);
              const full = isLine() && entry.lineEnd ? `${start} → ${fmt(entry.lineEnd)}` : start;
              return `${full} — click to edit`;
            };

            return (
              <Show
                when={!isEditing()}
                fallback={
                  <div
                    ref={editRowRef}
                    class="space-y-1.5 rounded-lg border border-accent-red/30 bg-accent-red/[0.04] p-1.5"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === 'Escape') setEditingId(null);
                    }}
                  >
                    <CoordinateInput
                      value={entry.input}
                      onInput={(v) => updateTarget(entry.id, v)}
                      isPickMode={isPicking(entry, 'coord')}
                      onPickModeToggle={() => togglePick(entry, 'coord')}
                      pickModeActiveText="Click map to set target..."
                      pickModeColor="red"
                      showPickButton={true}
                      placeholder={isLine() ? 'line start: lat, lng' : 'lat, lng'}
                    />
                    <Show when={isLine()}>
                      <CoordinateInput
                        value={entry.lineEndInput}
                        onInput={(v) => !isLegacyMode() && (props as MultiTargetProps).onUpdateTargetLineEnd(entry.id, v)}
                        isPickMode={isPicking(entry, 'lineEnd')}
                        onPickModeToggle={() => togglePick(entry, 'lineEnd')}
                        pickModeActiveText="Click map to set end..."
                        pickModeColor="red"
                        showPickButton={true}
                        placeholder="line end: lat, lng"
                      />
                    </Show>
                  </div>
                }
              >
                <div
                  class={`group flex items-center gap-2 px-2.5 rounded-lg bg-bg-tertiary border border-white/10 hover:border-accent-red/40 cursor-pointer transition-colors ${
                    isMobile() ? 'py-2 min-h-[44px]' : 'py-1.5'
                  }`}
                  onClick={() => startEditing(entry)}
                  title={chipTitle()}
                >
                  <Show
                    when={entry.coord}
                    fallback={
                      <svg class="w-3.5 h-3.5 text-accent-orange flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          stroke-width="2"
                          d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                        />
                      </svg>
                    }
                  >
                    <span class="w-2 h-2 rounded-full bg-accent-red flex-shrink-0" />
                  </Show>
                  <Show when={showIndex()}>
                    <span class="text-[10px] text-text-muted font-mono flex-shrink-0">#{indexOf()}</span>
                  </Show>
                  <span class="flex-1 min-w-0 text-sm text-text-primary truncate flex items-center gap-1.5">
                    <Show when={entry.coord} fallback={<span class="text-text-secondary truncate">{entry.input}</span>}>
                      <span class="truncate">
                        <FlagText text={isLine() ? startName() : (location() ?? `${entry.coord!.lat.toFixed(4)}, ${entry.coord!.lng.toFixed(4)}`)} />
                      </span>
                      <Show when={isLine()}>
                        <span class="text-text-muted flex-shrink-0">→</span>
                        <Show when={endName()} fallback={<span class="text-xs text-accent-orange flex-shrink-0">pick an end</span>}>
                          <span class="truncate">
                            <FlagText text={endName()!} />
                          </span>
                        </Show>
                      </Show>
                    </Show>
                  </span>
                  <Show when={!isLine() && entry.coord && location()}>
                    <span class="text-[10px] text-text-muted font-mono flex-shrink-0 hidden sm:block">
                      {entry.coord!.lat.toFixed(3)}, {entry.coord!.lng.toFixed(3)}
                    </span>
                  </Show>
                  {/* Hover actions */}
                  <button
                    type="button"
                    class={`rounded transition-all flex-shrink-0 ${isMobile() ? 'p-2' : 'p-1'} ${
                      isPicking(entry, 'coord')
                        ? 'bg-accent-red text-white opacity-100'
                        : `text-text-muted hover:text-text-primary ${isMobile() ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`
                    }`}
                    title="Re-pick on map"
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePick(entry, 'coord');
                    }}
                  >
                    <CrosshairIcon class="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    class={`rounded text-text-muted hover:text-accent-red transition-all flex-shrink-0 ${
                      isMobile() ? 'p-2 opacity-100' : 'p-1 opacity-0 group-hover:opacity-100'
                    }`}
                    title="Remove target"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeEntry(entry.id);
                    }}
                  >
                    <XIcon class="w-3.5 h-3.5" />
                  </button>
                </div>
              </Show>
            );
          }}
        </For>
      </Show>

      {/* Smart input — type, paste, pick; dropdown holds sources + recents */}
      <Show when={smartInputVisible()}>
        <Show
          when={!isMobile()}
          fallback={
            /* Mobile: an input-less tap target — the real input lives in the
                 full-screen overlay, so the keyboard never opens down here in
                 the bottom sheet. The crosshair skips the overlay and goes
                 straight to map picking. */
            <div
              role="button"
              tabindex="0"
              class="relative flex items-center gap-2 w-full bg-bg-tertiary border border-white/10 rounded-lg pl-3 pr-11 py-2.5 min-h-[44px] text-sm text-text-muted cursor-pointer active:bg-bg-tertiary/70 transition-colors"
              onClick={openMobileTargetSearch}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openMobileTargetSearch();
                }
              }}
            >
              <svg class="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
              <span class="truncate">
                {pickNewActive()
                  ? 'Tap the map to set the target…'
                  : isLegacyMode() || validCount() === 0
                    ? 'Set target — type, paste or pick'
                    : 'Add target — type, paste or pick'}
              </span>
              <button
                type="button"
                class={`absolute right-1 top-1/2 -translate-y-1/2 p-2.5 rounded transition-colors ${
                  pickNewActive() ? 'bg-accent-red text-white' : 'text-text-muted active:text-text-primary active:bg-white/10'
                }`}
                title={pickNewActive() ? 'Tap the map to set the target' : 'Pick on map'}
                onClick={(e) => {
                  e.stopPropagation();
                  closeDropdown();
                  startPickNew();
                }}
              >
                <CrosshairIcon />
              </button>
            </div>
          }
        >
          <div class="relative" ref={inputWrapRef}>
            <span class="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </span>
            <input
              ref={inputRef}
              type="text"
              class="w-full bg-bg-tertiary border border-white/10 rounded-lg pl-8 pr-9 py-2 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent-red/40"
              placeholder={isLegacyMode() || validCount() === 0 ? 'Set target — type, paste or pick' : 'Add target — type, paste or pick'}
              value={query()}
              onInput={(e) => handleSmartInput((e.target as HTMLInputElement).value)}
              onPaste={handlePaste}
              onFocus={openDropdown}
              onClick={openDropdown}
              onKeyDown={handleKeyDown}
              onBlur={() => {
                if (isLegacyMode() && editingId() === LEGACY_ID) endLegacyEdit();
              }}
            />
            <button
              type="button"
              class={`absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded transition-colors ${
                pickNewActive() ? 'bg-accent-red text-white' : 'text-text-muted hover:text-text-primary hover:bg-white/10'
              }`}
              title={pickNewActive() ? 'Click the map to set the target' : 'Pick on map'}
              onClick={() => {
                closeDropdown();
                startPickNew();
              }}
            >
              <CrosshairIcon />
            </button>
          </div>
        </Show>
      </Show>

      {/* One target set → the add input folds into a quiet link */}
      <Show when={!isLegacyMode() && !smartInputVisible()}>
        <button
          type="button"
          class="text-[11px] text-text-muted hover:text-text-primary transition-colors px-1 py-0.5 text-left"
          onClick={() => {
            setExpandAdd(true);
            if (isMobile()) openMobileTargetSearch();
            else queueMicrotask(() => inputRef?.focus());
          }}
        >
          + add more targets
        </button>
      </Show>

      {/* Desktop dropdown via Portal — pickers live inside clipping,
            scrolling panels */}
      <Show when={open() && smartInputVisible() && !isMobile()}>
        <Portal>
          <div
            ref={dropdownRef}
            class="fixed z-[9999] bg-bg-secondary border border-white/10 rounded-lg shadow-2xl max-h-80 overflow-y-auto overscroll-contain"
            style={{
              top: `${dropdownPosition().top}px`,
              left: `${dropdownPosition().left}px`,
              width: `${dropdownPosition().width}px`,
            }}
          >
            <RowsList />
          </div>
        </Portal>
      </Show>

      {/* Mobile full-screen search overlay — the input is pinned to the top
            so the keyboard can only ever cover results, never the field. */}
      <MobileSearchOverlay
        open={open() && smartInputVisible() && isMobile()}
        onClose={dismissSearch}
        placeholder={isLegacyMode() || validCount() === 0 ? 'Set target — type, paste or pick' : 'Add target — type, paste or pick'}
        query={query()}
        onInput={handleSmartInput}
        onPaste={handlePaste}
        onKeyDown={handleKeyDown}
        ringClass="focus:ring-accent-red/40"
        inputRef={(el) => (overlayInputRef = el)}
        action={
          <button
            type="button"
            class={`p-2.5 rounded-lg transition-colors flex-shrink-0 ${
              pickNewActive() ? 'bg-accent-red text-white' : 'text-text-secondary active:text-text-primary active:bg-white/10'
            }`}
            title="Pick on map"
            onClick={() => {
              dismissSearch();
              startPickNew();
            }}
          >
            <CrosshairIcon class="w-5 h-5" />
          </button>
        }
      >
        <RowsList large />
      </MobileSearchOverlay>
    </div>
  );

  return (
    <Show
      when={!props.frameless}
      fallback={
        <div>
          <div class="flex items-center justify-between mb-2">
            <span class="text-[10px] font-semibold uppercase tracking-wider text-text-muted">{props.title ?? 'Target'}</span>
            {modeSelector}
          </div>
          {body()}
        </div>
      }
    >
      <Card title={props.title ?? 'Target'} collapsible={props.collapsible ?? true} storageKey={props.storageKey} headerRight={modeSelector}>
        {body()}
      </Card>
    </Show>
  );
}
