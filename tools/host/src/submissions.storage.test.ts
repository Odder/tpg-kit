// The Submissions page's, Review's and the bot cards' stored keys, and the Storage tab rule that covers
// each, as frame.storage.test.ts has the frame's. Review keeps whether its Street View pane is shown in
// localStorage `tpg_host_review_sv` and its map's layers in `tpg_host_review_layers`, under the recorded list's `host` rule; the cards keep their fold
// under their storage keys (tpg_collapse_host_*), "Panels & layout". Each falls under the same rule on
// the recorded list (ui/shell's storage-rules.test-utils.ts) as on the site's (the shell's rules with this
// manifest's), and so does every key the pages left in the recordings (submissions.equivalence.test.tsx
// checks that the pages leave the recorded localStorage in every case).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSite, siteStorageRules } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { RULES as STORAGE_RULES } from '../../../ui/shell/src/storage-rules.test-utils';
import { recording, withoutMeta } from '../../../tooling/vitest/goldens.test-utils';
import goldens from './__fixtures__/submissions-goldens.json';
import tool from './tool';

const SRC = dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(join(SRC, f), 'utf8');

const FILES = [
  'host/SubmissionsMode.tsx',
  'host/SubmissionRoster.tsx',
  'host/ReviewModal.tsx',
  'host/ReviewStreetViewCone.tsx',
  'host/ReviewStreetViewPanorama.tsx',
  'host/review-request.ts',
  'host/BotGameCard.tsx',
  'host/BotRoundSource.tsx',
];

/** Every key, with the rule that covers it. */
const KEYS: [key: string, rule: string | null][] = [
  ['tpg_host_review_sv', 'host'],
  ['tpg_host_review_layers', 'host'],
  ...['host_sub_thread', 'host_sub_roster', 'host_sub_list', 'host_setup_bot'].map((k): [string, string] => [`tpg_collapse_${k}`, 'layout']),
];

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the host submissions storage tests.',
    home: '/host/round',
    nav: [{ id: 'host', label: 'Host', color: 'accent-orange', icon: 'M0 0', defaultPath: '/host/round' }],
    tools: [tool],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});

const first = (rules: readonly { id: string; test: (k: string) => boolean }[], key: string) => rules.find((r) => r.test(key))?.id ?? null;

describe('the keys', () => {
  const literals = (f: string) => [...src(f).matchAll(/['"`](tpg[_-][a-zA-Z_:0-9-]+)/g)].map((m) => m[1]);
  const storageKeys = (f: string) => [...src(f).matchAll(/\bstorageKey="([^"]+)"/g)].map((m) => m[1]);

  it("Review keeps its Street View pane's state and its map's layers under their keys, read and written in one place each; the rest name none", () => {
    expect(literals('host/ReviewModal.tsx')).toEqual(['tpg_host_review_sv', 'tpg_host_review_sv', 'tpg_host_review_layers', 'tpg_host_review_layers']);
    expect(src('host/ReviewModal.tsx')).toContain("localStorage.getItem('tpg_host_review_sv') !== 'false'");
    expect(src('host/ReviewModal.tsx')).toContain("localStorage.setItem('tpg_host_review_sv', String(next))");
    for (const f of FILES.filter((f) => f !== 'host/ReviewModal.tsx')) {
      expect(literals(f), f).toEqual([]);
      expect(src(f), f).not.toMatch(/\b(localStorage|sessionStorage|indexedDB)\b/);
    }
  });

  it('and hand the cards these storage keys', () => {
    expect(storageKeys('host/SubmissionsMode.tsx')).toEqual(['host_sub_thread', 'host_sub_roster', 'host_sub_list']);
    expect(storageKeys('host/BotGameCard.tsx')).toEqual(['host_setup_bot']);
    for (const f of FILES.filter((f) => f !== 'host/SubmissionsMode.tsx' && f !== 'host/BotGameCard.tsx')) expect(storageKeys(f), f).toEqual([]);
  });
});

describe('the Storage tab rules', () => {
  it('each key falls under the same rule on the recorded list and the site’s', () => {
    for (const [key, rule] of KEYS) {
      expect(first(STORAGE_RULES, key), key).toBe(rule);
      expect(first(siteStorageRules(), key), key).toBe(rule);
    }
  });

  it.skipIf(recording())('so does every key the pages left in the recordings', () => {
    const { bodies: _, ...cases } = withoutMeta(goldens as unknown as Record<string, string[]>);
    const lines = Object.values(cases).flat();
    const left = new Set(lines.filter((l) => l.startsWith('localStorage = ')).flatMap((l) => [...l.matchAll(/\["([^"]+)",/g)].map((m) => m[1])));
    // Review's two keys and a card's fold among them
    for (const k of ['tpg_host_review_sv', 'tpg_host_review_layers', 'tpg_collapse_host_setup_bot']) expect(left.has(k), k).toBe(true);
    for (const key of left) expect(first(siteStorageRules(), key), key).toBe(first(STORAGE_RULES, key));
  });
});
