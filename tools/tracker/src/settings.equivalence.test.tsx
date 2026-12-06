// The Settings page (`tracker:settings`, D45) against its golden (D44, D60): every case in
// settings.cases.test-utils.tsx, played on the page, must record exactly what the golden holds
// (__fixtures__/settings-goldens.json): the same <body> after every step, the same calls into the
// tracker, the settings and the sign-in, the same downloads, the same localStorage at the end.
//
// Set up as when recorded: Date frozen at CLOCK, the default locale pinned, the site's modules the
// world's stand-ins (tracker.mocks.test-utils.ts). The sign-in gate in front of the community
// trackers is the shell's RequireAuth (with goldens of its own in ui/shell), here over the world's
// sign-in: signed out, signed in without the servers scope, and with them, and its login click.
import { describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { fromGoldens, type Goldens, goldenRecorder, RECORDED_WITH_ROUTER, RUNS, recording } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/settings-goldens.json';
import { equivalence, onTheTestSite, portKit } from './equivalence.test-utils';
import { cases } from './settings.cases.test-utils';

vi.mock('@tpg-kit/shell/tracker', async () => (await import('./tracker.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/settings', async () => (await import('./tracker.mocks.test-utils')).settingsMock());
vi.mock('../../../ui/shell/src/auth/community-auth', async (o) => (await import('./tracker.mocks.test-utils')).authMock(await o()));

const goldens = goldenFile as unknown as Goldens;
const unpin = pinDefaultLocale();
const { default: TrackerSettings } = await import('./TrackerSettings');
const all = cases(portKit({ TrackerSettings }));
onTheTestSite({ unpin });

const SIGNED_OUT = 'before an import, signed out: the servers and games load; the community trackers wait behind the sign-in';
const NO_SCOPE = 'signed in without the servers scope: the gate asks you to reconnect';
const frame = (id: string, step: string) => fromGoldens(goldens, id)!.frames.find((f) => f.step === step)!.dom;
const logOf = (id: string) => fromGoldens(goldens, id)!.log;

describe.skipIf(recording())('what the goldens hold', () => {
  it('shows the gate in its three states, and its sign-in calls login()', () => {
    expect(frame(SIGNED_OUT, 'they arrive')).toContain('"Sign in to import community trackers"');
    expect(frame(SIGNED_OUT, 'they arrive')).toContain('"Continue with Discord"');
    expect(frame(SIGNED_OUT, 'they arrive')).not.toContain('"Discord servers"');
    expect(frame(NO_SCOPE, 'open')).toContain('"Reconnect Discord"');
    expect(frame(NO_SCOPE, 'signed in with your servers')).not.toContain('"Reconnect Discord"');
    expect(frame(NO_SCOPE, 'signed in with your servers')).toContain('"Discord servers"');
    expect(frame(NO_SCOPE, 'signed out')).toContain('"Continue with Discord"');
    expect(logOf(SIGNED_OUT)).toContain('login');
    expect(logOf(NO_SCOPE)).toContain('login');
  });

  it('calls the tracker to import, cancel and clear, and titles the tab', () => {
    expect(logOf('an import, cancelled')).toEqual(['initTracker', 'loadFacets false', 'startImport', 'cancelImport']);
    expect(logOf('cleared: no, then yes').at(-1)).toBe('clearTrackerData');
    expect(logOf(SIGNED_OUT)).toContain("document.title Tracker · Settings · Cellery's TPG Tools");
  });
});

const recorder = goldenRecorder(import.meta.url, './__fixtures__/settings-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});
equivalence(goldens, all, recorder);
