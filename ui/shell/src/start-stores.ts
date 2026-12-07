// The stores' start-up (D47), in two places:
//
// 1. Before the first render. The site install runs it after the sign-in's start (so the session is
//    restored before any store reads it), in this order (aliases, settings, tracker): the alias map
//    warmed from its cache, the stored settings and their migrations, then the tracker's stored
//    sheet and selections. ShellApp runs installSite with no owner: each start writes its store's
//    first values (a component's body may not write a signal), and startStores flushes them once all
//    three have, so the tools' start() and the first render read them. One flush is enough: no start
//    reads another store's signals (what a store asks of itself, it asks plainly).
// 2. Once the layout is on screen (its onSettled): the tracker dataset's load and then the daily
//    background import, and the idle copy of the old editor's files, on every page but a standalone
//    one. ShellApp's frame runs startPage() in its own onSettled.

import { migrateLegacyFiles } from '@tpg-kit/browser/datasets';
import { flush } from 'solid-js';
import { startAliases } from './aliases/aliases';
import { siteApi } from './api/site-api';
import { startSettings } from './settings/settings';
import { initTracker, maybeAutoUpdateTracker, startTracker } from './tracker/tracker';
import type { SiteConfig } from './types';

/** The stores' start-up before the first render (installSite, after startSiteAuth). */
export function startStores(site: Pick<SiteConfig, 'tracker'>): void {
  startAliases();
  startSettings();
  startTracker({ defaultSheetUrl: site.tracker?.defaultSheetUrl ?? '', apiBaseUrl: siteApi().baseUrl });
  // What was stored is the stores' first values, not a change: flushed here, so the tools' start()
  // and the first render read it, where a signal otherwise shows a write a microtask later.
  flush();
}

/** The start-up once the layout is on screen, on a page that isn't standalone. */
export function startPage(): void {
  void initTracker().then(maybeAutoUpdateTracker);
  // The CSV editor keeps datasets in IndexedDB now; copy files from the old
  // editor over once, wherever someone lands, so every dataset picker sees them.
  const idle = (window as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 1500));
  idle(() => void migrateLegacyFiles());
}
