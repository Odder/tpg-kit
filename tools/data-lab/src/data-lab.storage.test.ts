// The Data Lab's stored keys and its Storage tab rules. The page keeps its three choices under
// tpg_labs_data_continent_model, tpg_labs_data_null_model and tpg_labs_data_game (DataLab.tsx), and
// nothing else (audit, continents, rules, simulate and stats/tests store nothing). No rule on the
// recorded list (ui/shell's storage-rules.test-utils.ts) claims them, so they show under "Other"; the
// manifest has none, and on the site's rules none claims them either.
// data-lab.equivalence.test.tsx checks the keys the page wrote in every recorded case.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSite, siteStorageRules } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { TOOL_STORAGE_RULES } from '../../../ui/shell/src/tool-storage-rules.test-utils';
import { RULES as STORAGE_RULES } from '../../../ui/shell/src/storage-rules.test-utils';
import tool from './tool';

const SRC = dirname(fileURLToPath(import.meta.url));
const KEYS = ['tpg_labs_data_continent_model', 'tpg_labs_data_null_model', 'tpg_labs_data_game'];

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Data Lab tests.',
    home: '/labs/data',
    nav: [],
    tools: [tool],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});

describe('the keys', () => {
  it('the page names exactly the three; its other files none', () => {
    const keys = (f: string) => [...readFileSync(join(SRC, f), 'utf8').matchAll(/'(tpg_[a-z_]+)'/g)].map((m) => m[1]);
    expect(keys('DataLab.tsx')).toEqual(KEYS);
    for (const f of ['audit.ts', 'continents.ts', 'rules.ts', 'simulate.ts', 'stats/tests.ts']) expect(keys(f), f).toEqual([]);
    for (const f of ['audit.ts', 'continents.ts', 'rules.ts', 'simulate.ts', 'stats/tests.ts'])
      expect(readFileSync(join(SRC, f), 'utf8'), f).not.toMatch(/localStorage|sessionStorage|indexedDB/);
  });
});

describe('the Storage tab rules', () => {
  it('the manifest has none, as the recorded list has none for the Data Lab', () => {
    expect(tool.id).toBe('data-lab');
    expect(tool.storage).toBeUndefined();
    expect(TOOL_STORAGE_RULES.map((t) => t.id)).not.toContain('data-lab');
  });

  it('no rule claims its keys: not the recorded list’s, not the site’s (they show under “Other”)', () => {
    for (const key of KEYS) {
      expect(STORAGE_RULES.find((r) => r.test(key))?.id, key).toBeUndefined();
      expect(siteStorageRules().find((r) => r.test(key))?.id, key).toBeUndefined();
      for (const t of TOOL_STORAGE_RULES) for (const r of t.rules) expect(r.test(key), `${t.id}/${r.id} ${key}`).toBe(false);
    }
  });
});
