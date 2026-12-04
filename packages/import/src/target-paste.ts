// What TargetCard offers for the coordinates found in its field: set or add the one
// coordinate, set the first of several (one-target pages), add them all, replace the list, or
// import them as lines. The component runs the action it picks; this says which ones there are.
//
// The context is getters, read in the same branches as TargetCard's rows memo read its props and
// signals, so the memo keeps the same dependencies. The entries of a bulk action are built when
// it runs, as TargetCard built them in its row's run.

import { type Coordinate, coordinateInputText } from '@tpg-kit/geo';

/** One target for a bulk import: its coordinate, and its line end ('' for a point). */
export interface TargetPasteEntry {
  input: string;
  lineEndInput: string;
}

/** What the page lets the field do. */
export interface TargetPasteContext {
  /** A one-target page (TargetCard's legacy mode: `props.value !== undefined`). */
  legacy: () => boolean;
  /** How many targets the list holds that parse. */
  validCount: () => number;
  /** The page takes a bulk import (`props.onBulkImport`). */
  bulkImport: () => boolean;
  /** The page has point, line and circle modes (TargetCard's `supportsModes()`). */
  modes: () => boolean;
  /** The page can change the mode (`props.onTargetModeChange`). */
  modeChange: () => boolean;
  /** A coordinate as the text to commit (TargetCard's `fmt`: 6 decimals). */
  format: (c: Coordinate) => string;
}

/** An action for the coordinates found, as its row shows it. */
export type TargetPasteAction =
  /** One coordinate: set it (one-target page, or an empty list) or add it. Commit `input`. */
  | { kind: 'one'; label: string; sub: string; input: string }
  /** Several on a one-target page: set the first. Commit `input`. */
  | { kind: 'first'; label: string; sub: string; input: string }
  /** Several: add each one. Commit every one of `inputs()`. */
  | { kind: 'add'; label: string; inputs: () => string[] }
  /** Several: replace the list with them, as points. Bulk-import `entries()`. */
  | { kind: 'replace'; label: string; entries: () => TargetPasteEntry[] }
  /** Several, in pairs: replace the list with lines. Bulk-import `entries()` in line mode. */
  | { kind: 'lines'; label: string; sub: string | undefined; entries: () => TargetPasteEntry[] };

/**
 * The actions for `coords`, the coordinates found in the field, in the order of their rows: none
 * for no coordinate. `typed` is the field's own text, read for one coordinate only: when it means
 * that point, it's what gets committed (`coordinateInputText`).
 */
export function targetPasteActions(coords: readonly Coordinate[], typed: () => string, ctx: TargetPasteContext): TargetPasteAction[] {
  const out: TargetPasteAction[] = [];

  if (coords.length === 1) {
    const c = coords[0];
    // Commit the coordinate the row just promised. The field's own value is
    // only kept when it means the same point — re-parsing it on its own would
    // read a pasted message as one loose coordinate and import somewhere else
    // entirely (see coordinateInputText).
    const input = coordinateInputText(c, typed());
    out.push({
      kind: 'one',
      label: ctx.legacy() || ctx.validCount() === 0 ? 'Set target' : 'Add target',
      sub: ctx.format(c),
      input,
    });
  } else if (coords.length > 1) {
    if (ctx.legacy()) {
      const first = ctx.format(coords[0]);
      out.push({
        kind: 'first',
        label: `Set target to the first of ${coords.length}`,
        sub: first,
        input: first,
      });
    } else {
      out.push({
        kind: 'add',
        label: `Add ${coords.length} targets`,
        inputs: () => coords.map((c) => ctx.format(c)),
      });
      if (ctx.bulkImport() && ctx.validCount() > 0) {
        out.push({
          kind: 'replace',
          label: `Replace all with ${coords.length} targets`,
          entries: () => coords.map((c) => ({ input: ctx.format(c), lineEndInput: '' })),
        });
      }
      if (ctx.modes() && ctx.bulkImport() && ctx.modeChange()) {
        const n = Math.floor(coords.length / 2);
        if (n >= 1) {
          out.push({
            kind: 'lines',
            label: `Import as ${n} line${n !== 1 ? 's' : ''} (replaces list)`,
            sub: coords.length % 2 !== 0 ? 'odd count — last coordinate ignored' : undefined,
            entries: () => {
              const entries: TargetPasteEntry[] = [];
              for (let i = 0; i + 1 < coords.length; i += 2) {
                entries.push({ input: ctx.format(coords[i]), lineEndInput: ctx.format(coords[i + 1]) });
              }
              return entries;
            },
          });
        }
      }
    }
  }

  return out;
}

/**
 * The hint under the field, or null: no coordinate in 8 or more characters (fewer would flash it
 * at every keystroke of a half-typed coordinate), or an empty field with no recent target sets.
 * `coordCount` is read for 8 characters or more, `recentCount` for an empty field.
 */
export function targetPasteHint(text: string, coordCount: () => number, recentCount: () => number): string | null {
  // Only complain about unparseable text once there's enough of it — a
  // half-typed coordinate shouldn't flash the hint at every keystroke.
  if (text.trim().length >= 8 && coordCount() === 0) {
    return "No coordinates recognized — decimal (51.5, -0.1), DMS (51°30'N 0°07'W), or a maps URL.";
  }
  if (!text.trim() && recentCount() === 0) {
    return 'Type or paste coordinates — even a whole message with many — or use the crosshair to pick from the map. Recent target sets appear here.';
  }
  return null;
}
