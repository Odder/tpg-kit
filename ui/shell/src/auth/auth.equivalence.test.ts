// The sign-in against its goldens: every case in auth.cases.test-utils.ts, played on fresh tabs
// (each started as installSite starts it, on a Worker site), must log exactly what the goldens hold
// (__fixtures__/auth-goldens.json):
// what each call returns, every fetch, lock, timer, redirect and console line, each tab's signals
// and their memos' re-runs, and both storages byte for byte, after loading and after every step.
import { describe, expect, it, vi } from 'vitest';
import goldens from '../__fixtures__/auth-goldens.json';
import { goldenRecorder, recording, withoutMeta } from '../../../../tooling/vitest/goldens.test-utils';
import { AUTH_CLIENT_ID, AUTH_SERVERS, AUTH_WORKER, type AuthApi, authCases, playAuth } from './auth.cases.test-utils';

const cases = authCases();
const recorded = goldens as unknown as Record<string, string[]>;
const recorder = goldenRecorder(import.meta.url, '../__fixtures__/auth-goldens.json', { ids: cases.map((c) => c.name) });

async function loadPort() {
  const solid = await import('solid-js');
  const auth = await import('./community-auth');
  const { startSiteAuth } = await import('./start');
  startSiteAuth({ backend: { kind: 'worker', url: AUTH_WORKER, discordClientId: AUTH_CLIENT_ID }, servers: AUTH_SERVERS });
  return { auth: auth as unknown as AuthApi, solid };
}

describe('the sign-in matches the recording', () => {
  it.skipIf(recording())('has a golden for every case and a case for every golden', () => {
    expect(Object.keys(withoutMeta(recorded)).sort()).toEqual(cases.map((c) => c.name).sort());
    expect(cases.length).toBe(223);
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const got = await playAuth(c, loadPort);
    if (!recorder.record(c.name, got)) expect(got).toEqual(recorded[c.name]);
    vi.resetModules();
  });
});
