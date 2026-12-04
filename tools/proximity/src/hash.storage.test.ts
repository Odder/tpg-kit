// biome-ignore-all lint/suspicious/noTemplateCurlyInString: it quotes the source's template literals as text
// The Hashed TPG's stored keys and the Storage tab rule that covers each. HashProximity.tsx names its
// keys, its four siblings in hash/ name none, and each key falls under the same rule on the recorded list
// (ui/shell's storage-rules.test-utils.ts) as on the site's (the shell's rules with the manifests': the hash
// tool has none of its own, nor does the recorded list). The keys:
// - the page's own: the ignored points (tpg_hash_ignored) and the display choices (tpg_hash_display);
// - the target store's, createTargetStore('tpg_hash'): tpg_hash_targets, _target_mode and _target_prov;
// - the picker's selection and upload (its storageKey is 'hash_dataset'): tpg_selection_hash_dataset (the
//   page reads it too) and tpg_csv_hash_dataset;
// - the roster's, createLabRoster('tpg_hash_roster'): a record in IndexedDB (tpg-kv, store kv), with
//   localStorage under the same name where there's no IndexedDB (the KV layer's fallback, which is where
//   the equivalence cases find it), checked both ways below.
// hash.equivalence.test.tsx checks that the page leaves the recorded storage in every case; here every
// key those recordings hold is checked against both lists.
// IndexedDB for the whole file, before the KV layer loads and looks for it.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSite, siteStorageRules } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { RULES as STORAGE_RULES } from '../../../ui/shell/src/storage-rules.test-utils';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldens from './__fixtures__/hash-goldens.json';
import tools from './tool';

const SRC = dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(join(SRC, f), 'utf8');

/** Every key, with the rule that covers it (null: none, the Storage tab's "Other"). */
const KEYS: [key: string, rule: string | null][] = [
  ['tpg_hash_ignored', null],
  ['tpg_hash_display', null],
  ['tpg_hash_targets', null],
  ['tpg_hash_target_mode', 'targets'],
  ['tpg_hash_target_prov', null],
  ['tpg_selection_hash_dataset', 'layout'],
  ['tpg_csv_hash_dataset', 'csv'],
  ['tpg_hash_roster', null],
];

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Hashed TPG storage tests.',
    home: '/analysis/proximity',
    nav: [{ id: 'analysis', label: 'Analysis', color: 'accent-blue', icon: 'M0 0', defaultPath: '/analysis/proximity' }],
    tools,
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});

const first = (rules: readonly { id: string; test: (k: string) => boolean }[], key: string) => rules.find((r) => r.test(key))?.id ?? null;

describe('the keys', () => {
  const literals = (f: string) => [...src(f).matchAll(/'((?:tpg|hash)_[a-z_0-9]+)'/g)].map((m) => m[1]);
  const templates = (f: string) => [...src(f).matchAll(/`([^`]*\$\{[^`]*)`/g)].map((m) => m[1]).filter((s) => /tpg_/.test(s));

  it('HashProximity.tsx names its own, in this order', () => {
    expect(literals('HashProximity.tsx')).toEqual(['hash_dataset', 'tpg_hash', 'tpg_hash_roster', 'tpg_hash_ignored', 'tpg_hash_display']);
    expect(templates('HashProximity.tsx')).toEqual(['tpg_selection_${PICK_A}', 'tpg_selection_${PICK_A}']);
    expect(src('HashProximity.tsx')).toContain("const store = createTargetStore('tpg_hash', localStorage);");
    expect(src('HashProximity.tsx')).toContain("const roster = createLabRoster('tpg_hash_roster');");
    expect(src('HashProximity.tsx')).toContain('storageKey={PICK_A}');
  });

  it('and its siblings name none', () => {
    for (const f of ['hash/HashFieldLayer.tsx', 'hash/HashSpeed.tsx', 'hash/hash-client.ts', 'hash/hash.worker.ts']) {
      expect(literals(f), f).toEqual([]);
      expect(src(f), f).not.toMatch(/localStorage|sessionStorage|indexedDB/);
    }
  });

  it("the roster's record is tpg_hash_roster in IndexedDB's tpg-kv, read back on the next load", async () => {
    localStorage.clear();
    const { createLabRoster } = await import('./analysis/roster');
    const roster = createLabRoster('tpg_hash_roster');
    await roster.load();
    roster.addSingle({ name: 'player-a', source: 'csv', points: [{ lat: 48.512345678, lng: 2.512345678 }] });
    const kv = await import('@tpg-kit/browser/storage');
    await vi.waitFor(async () => expect(await kv.kvGet('tpg_hash_roster')).not.toBeNull());
    expect(await kv.kvBackend()).toBe('idb');
    const stored = await new Promise<unknown>((resolve, reject) => {
      const open = indexedDB.open('tpg-kv', 1);
      open.onsuccess = () => {
        const get = open.result.transaction('kv').objectStore('kv').get('tpg_hash_roster');
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      };
      open.onerror = () => reject(open.error);
    });
    expect(stored).toMatchObject([{ name: 'player-a', members: [{ name: 'player-a', points: [{ lat: 48.512345678, lng: 2.512345678 }] }] }]);
    expect(localStorage.length).toBe(0);
    const again = createLabRoster('tpg_hash_roster');
    await again.load();
    expect(again.competitors.map((c) => c.name)).toEqual(['player-a']);
  });
});

describe('the Storage tab rules', () => {
  it('the hash tool adds none of its own', () => {
    expect(tools[1].id).toBe('hash');
    expect(tools[1].storage ?? []).toEqual([]);
  });

  it('each key falls under the same rule on the recorded list and the site’s', () => {
    expect(KEYS.map(([key]) => [key, first(STORAGE_RULES, key)])).toEqual(KEYS);
    expect(KEYS.map(([key]) => [key, first(siteStorageRules(), key)])).toEqual(KEYS);
  });

  it.skipIf(recording())('so does every key the page left in the recordings', () => {
    const left = new Set(Object.values(goldens.cases).flatMap((c) => Object.keys(c.storage)));
    // the page's own among them, and the roster's (the KV layer's fallback: the cases have no IndexedDB)
    for (const k of ['tpg_hash_ignored', 'tpg_hash_display', 'tpg_hash_targets', 'tpg_hash_target_mode', 'tpg_selection_hash_dataset', 'tpg_hash_roster'])
      expect(left.has(k), k).toBe(true);
    for (const key of left) expect(first(siteStorageRules(), key), key).toBe(first(STORAGE_RULES, key));
  });
});
