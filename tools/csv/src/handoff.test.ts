// What My CSV hands the editor (src/handoff.ts): parked in memory, taken once. The editor takes it as
// it opens (CsvEditor.tsx's onSettled), so a second take, a later visit, finds nothing: a file handed
// over is imported once (the cases in editor.equivalence.test.tsx show each kind taken on opening).
import { describe, expect, it } from 'vitest';
import { type EditorHandoff, handToEditor, takeEditorHandoff } from './handoff';

describe('the handoff', () => {
  it('is taken once, the last one handed over', () => {
    expect(takeEditorHandoff()).toBeNull();
    const sheet: EditorHandoff = { kind: 'sheet' };
    const points: EditorHandoff = { kind: 'points', name: 'Published spots', points: [{ lat: 48.8584, lng: 2.2945 }] };
    handToEditor(sheet);
    handToEditor(points);
    expect(takeEditorHandoff()).toBe(points);
    expect(takeEditorHandoff()).toBeNull();
  });
});
