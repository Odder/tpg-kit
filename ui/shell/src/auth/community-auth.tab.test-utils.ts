// A tab for community-auth.test.ts: the store as a freshly opened tab loads it. The store does its
// start-up at the site install, so importing this module starts it the way installSite does, on a
// Worker site with the default Worker. After vi.resetModules, each import is a new tab.
import { startSiteAuth } from './start';

startSiteAuth({ backend: { kind: 'worker', url: 'https://tpg-csv.odder.dev', discordClientId: 'test-client-id' } });

export * from './community-auth';
