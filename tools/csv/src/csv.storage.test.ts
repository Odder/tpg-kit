// The CSV editor's stored keys and the Storage tab rules that cover them:
// - the editor's own: tpg_datasets_open, the dataset it last had open (csv-editor/editor.ts); and
//   tpg_community_link, which My CSV writes and the editor reads to say "Live on My CSV"
//   (live-link.ts);
// - @tpg-kit/browser/datasets': the old editor's files, tpg_editor_files (read, copied once, never
//   written or removed), the copies made of them (tpg_datasets_legacy), the migration's marker
//   (tpg_datasets_legacy_seen), the datasets' index (tpg_datasets_index), and each dataset's content
//   in IndexedDB (tpg-kv, under tpg_dataset:<id>).
// The recorded tool rules (ui/shell's tool-storage-rules.test-utils.ts) have none of the csv tool's own:
// its keys fall under the recorded list's "CSV files" and "Sign-in & community" rules
// (storage-rules.test-utils.ts), which are the shell's (ui/shell's storage-rules.ts, `csv` and
// `community`). So the manifest has no rule, and on the site's rules every key falls where it falls
// on the recorded list. editor.equivalence.test.tsx checks that the cases write no other key.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSite, siteStorageRules } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { TOOL_STORAGE_RULES } from '../../../ui/shell/src/tool-storage-rules.test-utils';
import { RULES as STORAGE_RULES } from '../../../ui/shell/src/storage-rules.test-utils';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldens from './__fixtures__/editor-goldens.json';
import tool from './tool';

const SRC = dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(join(SRC, f), 'utf8');

/** Every key the editor reads or writes, and the rule that covers it, on the recorded list and the site's. */
const KEYS: [key: string, rule: string][] = [
  ['tpg_datasets_open', 'csv'],
  ['tpg_community_link', 'community'],
  ['tpg_editor_files', 'csv'],
  ['tpg_datasets_legacy', 'csv'],
  ['tpg_datasets_legacy_seen', 'csv'],
  ['tpg_datasets_index', 'csv'],
  ['tpg_dataset:abc12345wxyz', 'csv'],
];

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the CSV storage tests.',
    home: '/csv/editor',
    nav: [{ id: 'csv', label: 'CSV', color: 'accent-green', icon: 'M0 0', defaultPath: '/csv/editor' }],
    tools: [tool],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});

describe('the keys', () => {
  it('the editor names its own two; the rest of its files none', () => {
    const literals = (f: string) => [...src(f).matchAll(/'(tpg_[a-z_:]+)'/g)].map((m) => m[1]);
    expect(literals('csv-editor/editor.ts')).toEqual(['tpg_datasets_open']);
    expect(literals('live-link.ts')).toEqual(['tpg_community_link']);
    for (const f of [
      'CsvEditor.tsx',
      'handoff.ts',
      'parse-client.ts',
      'parse.worker.ts',
      ...[
        'AddPointBar',
        'ColumnsPanel',
        'DatasetHeader',
        'LegacyPanel',
        'MyCsvBar',
        'PlayerLinkPanel',
        'PointEditor',
        'PointsBrowser',
        'SheetLinkPanel',
        'ui',
      ].map((n) => `csv-editor/${n}.tsx`),
    ])
      expect(literals(f), f).toEqual([]);
  });

  it('@tpg-kit/browser/datasets keeps its keys', () => {
    const at = (f: string) => readFileSync(join(SRC, '../../../packages/browser/src/datasets', f), 'utf8');
    expect(at('store.ts')).toContain("export const DATASET_INDEX_KEY = 'tpg_datasets_index';");
    expect(at('store.ts')).toContain("const CONTENT_PREFIX = 'tpg_dataset:';");
    expect(at('legacy.ts')).toContain("export const LEGACY_FILES_KEY = 'tpg_editor_files';");
    expect(at('legacy.ts')).toContain("const COPIES_KEY = 'tpg_datasets_legacy';");
    expect(at('legacy.ts')).toContain("const SEEN_KEY = 'tpg_datasets_legacy_seen';");
  });

  it.skipIf(recording())('the cases saved nothing else, in localStorage or IndexedDB', () => {
    const seen = new Set<string>();
    for (const c of Object.values((goldens as unknown as { cases: Record<string, { log: string[]; storage: Record<string, string> }> }).cases)) {
      for (const k of Object.keys(c.storage)) seen.add(k);
      for (const line of c.log) {
        const m = /^saved: (?:idb|localStorage) (\S+)/.exec(line);
        if (m) seen.add(m[1]);
      }
    }
    const known = (k: string) => KEYS.some(([key]) => key === k || (key.startsWith('tpg_dataset:') && k.startsWith('tpg_dataset:')));
    expect([...seen].filter((k) => !known(k))).toEqual([]);
    expect([...seen].some((k) => k.startsWith('tpg_dataset:'))).toBe(true);
    expect(seen.has('tpg_datasets_open')).toBe(true);
    expect(seen.has('tpg_editor_files')).toBe(true);
  });
});

describe('the Storage tab rules', () => {
  it('the manifest has none, as the recorded list has none of the csv tool’s own', () => {
    expect(tool.id).toBe('csv');
    expect(tool.storage).toBeUndefined();
    expect(TOOL_STORAGE_RULES.map((t) => t.id)).not.toContain('csv');
  });

  it('each key falls under the same rule on the recorded list and the site’s: “CSV files”, and “Sign-in & community” for the live link', () => {
    const first = (rules: readonly { id: string; test: (k: string) => boolean }[], key: string) => rules.find((r) => r.test(key))?.id;
    for (const [key, rule] of KEYS) {
      expect(first(STORAGE_RULES, key), key).toBe(rule);
      expect(first(siteStorageRules(), key), key).toBe(rule);
    }
    for (const t of TOOL_STORAGE_RULES) for (const r of t.rules) for (const [key] of KEYS) expect(r.test(key), `${t.id}/${r.id} ${key}`).toBe(false);
  });
});
