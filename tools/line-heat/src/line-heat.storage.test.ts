// biome-ignore-all lint/suspicious/noTemplateCurlyInString: it quotes the sidebar's template literals as text
// Line Heat's stored keys and its Storage tab rules. The page keeps its settings under tpg_lineheat
// (LineHeat.tsx), and its sidebar's state under tpg_sidebar_line-heat (@tpg-kit/ui's
// CollapsibleSidebar, storageKey "line-heat"); HeatGridLayer stores nothing. It reads the host's
// contexts (IndexedDB tpg-host, then the v1 store) and never writes them
// (line-heat.equivalence.test.tsx checks every case). The recorded list (ui/shell's
// storage-rules.test-utils.ts) has no rule of Line Heat's: its settings show under "Other" and its sidebar
// under the shell's "Panels & layout". So the manifest has no rule, and on the site's rules the two
// keys fall where they fall on the recorded list.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSite, siteStorageRules } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { TOOL_STORAGE_RULES } from '../../../ui/shell/src/tool-storage-rules.test-utils';
import { RULES as STORAGE_RULES } from '../../../ui/shell/src/storage-rules.test-utils';
import tool from './tool';

const SRC = dirname(fileURLToPath(import.meta.url));
const SETTINGS = 'tpg_lineheat';
const SIDEBAR = 'tpg_sidebar_line-heat';

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Line Heat tests.',
    home: '/analysis/lines',
    nav: [],
    tools: [tool],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});

describe('the keys', () => {
  it('the page names its settings key and its sidebar; its other files nothing', () => {
    const src = (f: string) => readFileSync(join(SRC, f), 'utf8');
    expect([...src('LineHeat.tsx').matchAll(/'(tpg_[a-z_]+)'/g)].map((m) => m[1])).toEqual([SETTINGS]);
    expect(src('LineHeat.tsx')).toContain('<CollapsibleSidebar storageKey="line-heat">');
    for (const f of ['HeatGridLayer.tsx', 'client.ts', 'line-heat.worker.ts']) expect(src(f), f).not.toMatch(/tpg_|localStorage|sessionStorage|indexedDB/);
  });

  it('the sidebar keeps its state under tpg_sidebar_<storageKey>', () => {
    const sidebar = readFileSync(join(SRC, '../../../ui/ui/src/CollapsibleSidebar.tsx'), 'utf8');
    expect(sidebar).toContain('uiStorage.getItem(`tpg_sidebar_${props.storageKey}`)');
    expect(sidebar).toContain('uiStorage.setItem(`tpg_sidebar_${props.storageKey}`, String(collapsed()))');
  });
});

describe('the Storage tab rules', () => {
  it('the manifest has none, as the recorded list has none for Line Heat', () => {
    expect(tool.id).toBe('line-heat');
    expect(tool.storage).toBeUndefined();
    expect(TOOL_STORAGE_RULES.map((t) => t.id)).not.toContain('line-heat');
  });

  it('its settings fall under no rule (“Other”) and its sidebar under the shell’s layout rule, on the recorded list and the site’s', () => {
    const first = (rules: readonly { id: string; test: (k: string) => boolean }[], key: string) => rules.find((r) => r.test(key))?.id;
    expect(first(STORAGE_RULES, SETTINGS)).toBeUndefined();
    expect(first(siteStorageRules(), SETTINGS)).toBeUndefined();
    expect(first(STORAGE_RULES, SIDEBAR)).toBe('layout');
    expect(first(siteStorageRules(), SIDEBAR)).toBe('layout');
    for (const t of TOOL_STORAGE_RULES)
      for (const r of t.rules) for (const key of [SETTINGS, SIDEBAR]) expect(r.test(key), `${t.id}/${r.id} ${key}`).toBe(false);
  });
});
