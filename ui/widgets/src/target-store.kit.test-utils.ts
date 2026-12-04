// createTargetStore as a Kit (target-store.cases.test-utils.tsx): over a storage that forwards to
// localStorage at each call, as the shell's does (ui/shell's siteStorage), so the recordings read
// localStorage.
import { createTargetStore } from './index';
import type { WidgetStorage } from './services';
import type { Kit } from './target-store.cases.test-utils';

/** localStorage, looked up at each call. */
export const LOCAL: WidgetStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: (key) => localStorage.removeItem(key),
};

export const kit: Kit = { createTargetStore: (prefix) => createTargetStore(prefix, LOCAL) };
