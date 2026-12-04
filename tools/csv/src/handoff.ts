/**
 * My CSV → CSV editor handoff. With the CSV workshop on, every way of getting
 * data into My CSV goes through the editor (so the column check always runs).
 * My CSV parks what it was handed here and navigates; the editor takes it on
 * mount. In-memory on purpose: a File can't be serialized, and SPA navigation
 * keeps module state — a reload simply lands in the editor without it.
 */
import type { Point } from '@tpg-kit/geo';

export type EditorHandoff =
  /** A file picked on My CSV — import it with the column check open. */
  | { kind: 'file'; file: File }
  /** "Link a Google Sheet" — open the sheet dialog. */
  | { kind: 'sheet' }
  /** "Edit in the editor" for a CSV published without a dataset — start one from it. */
  | { kind: 'points'; name: string; points: Point[] };

let queued: EditorHandoff | null = null;

export function handToEditor(h: EditorHandoff): void {
  queued = h;
}

export function takeEditorHandoff(): EditorHandoff | null {
  const h = queued;
  queued = null;
  return h;
}
