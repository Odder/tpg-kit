// The frame's and these pages' stored keys, and the Storage tab rule that covers each. The files hand
// the widgets their storage keys, and each key falls under the same rule on the recorded list
// (ui/shell's storage-rules.test-utils.ts) as on the site's (the shell's rules with this manifest's). The
// keys are what the widgets keep under the pages' storage keys: the sidebar (tpg_sidebar_host) and the
// cards' collapse states (tpg_collapse_host_*), "Panels & layout". The store's own (tpg_host_tab,
// tpg_host_last_ctx, the host database) are stores/host-contract.test.ts's; the frame and these
// pages name no key of their own. frame.equivalence.test.tsx checks that the pages leave the recorded
// localStorage in every case; here every key those recordings hold is checked against both lists.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSite, siteStorageRules } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { RULES as STORAGE_RULES } from '../../../ui/shell/src/storage-rules.test-utils';
import { recording, withoutMeta } from '../../../tooling/vitest/goldens.test-utils';
import goldens from './__fixtures__/frame-goldens.json';
import tool from './tool';

const SRC = dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(join(SRC, f), 'utf8');

const FILES = [
  'Host.tsx',
  'HostContextMenu.tsx',
  'host/SetupMode.tsx',
  'host/GeneratorsMode.tsx',
  'host/GeneratorPicker.tsx',
  'host/NewContextWizard.tsx',
  'host/HostOnboarding.tsx',
  'host/ContextInfoCard.tsx',
  'host/CompetitionCard.tsx',
];

const GENERATOR_CARDS = [
  'host_gen_generate',
  'host_gen_dataset',
  'host_gen_weighting',
  'host_gen_constraints',
  'host_gen_line_rules',
  'host_gen_areas',
  'host_gen_carryover',
];

/** Every key, with the rule that covers it. */
const KEYS: [key: string, rule: string | null][] = [
  ['tpg_sidebar_host', 'layout'],
  ...['host_setup_schedule', 'host_setup_context', 'host_gen_competition', 'host_generators_library', ...GENERATOR_CARDS].map((k): [string, string] => [
    `tpg_collapse_${k}`,
    'layout',
  ]),
];

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the host frame storage tests.',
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

  it('the frame and these pages name none of their own', () => {
    for (const f of FILES) expect(literals(f), f).toEqual([]);
    for (const f of FILES) expect(src(f), f).not.toMatch(/\b(localStorage|sessionStorage|indexedDB)\b/);
  });

  it('and hand the widgets these storage keys', () => {
    expect(storageKeys('Host.tsx')).toEqual(['host']);
    expect(storageKeys('host/SetupMode.tsx')).toEqual(['host_setup_schedule']);
    expect(storageKeys('host/ContextInfoCard.tsx')).toEqual(['host_setup_context']);
    expect(storageKeys('host/CompetitionCard.tsx')).toEqual(['host_gen_competition']);
    expect(storageKeys('host/GeneratorsMode.tsx')).toEqual(['host_generators_library', ...GENERATOR_CARDS]);
    for (const f of ['HostContextMenu.tsx', 'host/GeneratorPicker.tsx', 'host/NewContextWizard.tsx', 'host/HostOnboarding.tsx'])
      expect(storageKeys(f), f).toEqual([]);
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
    // the store's markers and the cards' collapse states among them
    for (const k of ['tpg_host_v2', 'tpg_host_last_ctx', 'tpg_collapse_host_setup_schedule']) expect(left.has(k), k).toBe(true);
    for (const key of left) expect(first(siteStorageRules(), key), key).toBe(first(STORAGE_RULES, key));
  });
});
