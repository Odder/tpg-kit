// Reading the units off a board's pages (tabs.units.test.tsx, board.units.test.tsx).
import { setSettings } from '@tpg-kit/shell/settings';
import { flush } from 'solid-js';
import type { Run } from '../../../tooling/vitest/equiv.test-utils';

/** The reader's pick, as the Settings modal makes it (undefined: Automatic). */
export function pick(pickedUnit: 'km' | 'miles' | 'smoots' | undefined): void {
  setSettings({ pickedUnit });
  flush();
}

/** Each distance on a page in these units, with what's just before it: in its text and its attributes, but for the icons' paths. */
export const distances = (dom: string, units: 'km|m' | 'mi|ft'): string[] => [
  ...new Set([...dom.replace(/ d="[^"]*"/g, '').matchAll(new RegExp(`.{0,40}\\d ?(?:${units})(?![\\w/])(?! ago)`, 'g'))].map((m) => m[0])),
];

/** Every page of a run, one after the other. */
export const pages = (run: Run): string => run.frames.map((f) => f.dom).join('\n');
