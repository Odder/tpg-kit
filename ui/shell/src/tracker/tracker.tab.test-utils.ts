// A fresh copy of the tracker store, started as the site install starts it (start-stores.ts), for
// tracker-scope.test.ts, here with a synthetic sheet and Worker (example.invalid).
export * from './tracker';
import { startTracker } from './tracker';

startTracker({ defaultSheetUrl: 'https://sheets.example.invalid/trackers', apiBaseUrl: 'https://api.example.invalid' });
