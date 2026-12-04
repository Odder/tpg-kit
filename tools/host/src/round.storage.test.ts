// The round's stored keys, and the Storage tab rule that covers each, as frame.storage.test.ts
// checks the frame's. The pages name no key of their own; what they keep is what the widgets keep
// under their storage keys: the cards' collapse states (tpg_collapse_host_*, "Panels & layout"), the Round
// Target card's among them, and the round bar's unfold of Setup's bot card (setCardCollapsed). Each falls
// under the same rule on the recorded list (ui/shell's storage-rules.test-utils.ts) as on the site's; so does
// every key the pages left in the round's recordings.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSite, siteStorageRules } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { RULES as STORAGE_RULES } from '../../../ui/shell/src/storage-rules.test-utils';
import { recording, withoutMeta } from '../../../tooling/vitest/goldens.test-utils';
import goldens from './__fixtures__/round-goldens.json';
import tool from './tool';

const SRC = dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(join(SRC, f), 'utf8');

const PIECES = [
  'RoundMode',
  'HostMap',
  'NextStepBar',
  'ConfirmDialog',
  'PlayerRoster',
  'CsvImportModal',
  'KmlTrackerModal',
  'TokenInput',
  'FormulaModal',
  'ScoreAsControl',
  'EliminationsCard',
  'PairingsCard',
];
const FILES = PIECES.map((p) => `host/${p}.tsx`);

/** Each file's cards, by their storage keys. */
const CARDS: Record<string, string[]> = {
  'host/RoundMode.tsx': ['host_round_generator', 'host_round_timing', 'host_gen_fairdraw', 'host_gen_results', 'host_sub_targets'],
  'host/PlayerRoster.tsx': ['host_setup_roster'],
  'host/EliminationsCard.tsx': ['host_lb_eliminations'],
  'host/PairingsCard.tsx': ['host_pairings'],
};

const KEYS: [key: string, rule: string | null][] = [...Object.values(CARDS).flat(), 'host_setup_bot'].map((k): [string, string] => [
  `tpg_collapse_${k}`,
  'layout',
]);

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the host round storage tests.',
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

  it('the round and its pieces name none of their own', () => {
    for (const f of FILES) expect(literals(f), f).toEqual([]);
    for (const f of FILES) expect(src(f), f).not.toMatch(/\b(localStorage|sessionStorage|indexedDB)\b/);
  });

  it('and hand the widgets these storage keys', () => {
    for (const f of FILES) expect(storageKeys(f), f).toEqual(CARDS[f] ?? []);
    expect([...src('host/NextStepBar.tsx').matchAll(/setCardCollapsed\('([^']+)'/g)].map((m) => m[1])).toEqual(['host_setup_bot']);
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
    for (const k of [
      'tpg_host_v2',
      'tpg_host_last_ctx',
      'tpg_collapse_host_round_timing',
      'tpg_collapse_host_gen_fairdraw',
      'tpg_collapse_host_lb_eliminations',
    ])
      expect(left.has(k), k).toBe(true);
    for (const key of left) expect(first(siteStorageRules(), key), key).toBe(first(STORAGE_RULES, key));
  });
});
