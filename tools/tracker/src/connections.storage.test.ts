// biome-ignore-all lint/suspicious/noTemplateCurlyInString: it quotes the ui's template literals as text
// Connections' stored keys and its Storage tab rule. The page keeps five keys in localStorage:
// tpg_connections_workspace (TrackerConnections.tsx), tpg_connections_roster and
// tpg_connections_scope (connections/roster.ts), tpg_connections_within and
// tpg_connections_min_points (connections/state.ts). Its sidebar's and cards' states
// (tpg_sidebar_tracker-connections, tpg_collapse_connections-*) are @tpg-kit/ui's. The manifest's
// rule `connections` (order 130) is the recorded list's entry (ui/shell's tool-storage-rules.test-utils.ts)
// and claims exactly the five. connections.equivalence.test.tsx checks what the page wrote in every
// recorded case.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSite, siteStorageRules } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { TOOL_STORAGE_RULES } from '../../../ui/shell/src/tool-storage-rules.test-utils';
import { RULES as STORAGE_RULES } from '../../../ui/shell/src/storage-rules.test-utils';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldens from './__fixtures__/connections-goldens.json';
import tool from './tool';

const SRC = dirname(fileURLToPath(import.meta.url));
/** Each key, the file that names it and the line it's on. */
const KEYS: [key: string, file: string, line: number][] = [
  ['tpg_connections_workspace', 'TrackerConnections.tsx', 32],
  ['tpg_connections_roster', 'connections/roster.ts', 28],
  ['tpg_connections_scope', 'connections/roster.ts', 29],
  ['tpg_connections_within', 'connections/state.ts', 21],
  ['tpg_connections_min_points', 'connections/state.ts', 27],
];
const FIVE = KEYS.map(([k]) => k);
/** The ui's keys the page's sidebar and cards keep (under the shell's layout rule). */
const UI_KEYS = ['tpg_sidebar_tracker-connections', 'tpg_collapse_connections-players', 'tpg_collapse_connections-loners', 'tpg_collapse_connections-centre'];

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Connections storage tests.',
    home: '/tracker/settings',
    nav: [{ id: 'tracker', label: 'Tracker', color: 'accent-purple', icon: 'M0 0', defaultPath: '/tracker/settings' }],
    tools: [tool],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});

describe('the keys', () => {
  const files = ['TrackerConnections.tsx', ...readdirSync(join(SRC, 'connections')).map((f) => `connections/${f}`)];
  const src = (f: string) => readFileSync(join(SRC, f), 'utf8');

  it('the page names exactly the five, each on its line; its other files none', () => {
    expect(files).toHaveLength(21); // the page and its 18 files, the client and the Worker entry
    const named = files.flatMap((f) => [...src(f).matchAll(/'(tpg_[a-z_]+)'/g)].map((m) => [m[1], f]));
    expect(named).toEqual(KEYS.map(([k, f]) => [k, f]));
    for (const [key, file, line] of KEYS) expect(src(file).split('\n')[line - 1], key).toContain(`'${key}'`);
    const storing = files.filter((f) => /localStorage|sessionStorage|indexedDB/.test(src(f)));
    expect(storing).toEqual(['TrackerConnections.tsx', 'connections/roster.ts', 'connections/state.ts']);
  });

  it('the sidebar and the cards keep theirs through @tpg-kit/ui, under their old storage keys', () => {
    expect(src('TrackerConnections.tsx')).toContain('<CollapsibleSidebar storageKey="tracker-connections">');
    expect(src('connections/PlayersCard.tsx')).toContain('storageKey="connections-players"');
    expect(src('connections/IslandsPanel.tsx')).toContain('storageKey="connections-loners"');
    expect(src('connections/LongestPanel.tsx')).toContain('storageKey="connections-centre"');
    const ui = (f: string) => readFileSync(join(SRC, '../../../ui/ui/src', f), 'utf8');
    expect(ui('CollapsibleSidebar.tsx')).toContain('uiStorage.setItem(`tpg_sidebar_${props.storageKey}`, String(collapsed()))');
    expect(ui('Card.tsx')).toContain("const COLLAPSE_STORAGE_PREFIX = 'tpg_collapse_';");
  });

  it.skipIf(recording())('every key the recorded cases stored is one of the five or the ui’s', () => {
    const stored = new Set(
      Object.values((goldens as { cases: Record<string, { storage: Record<string, string> }> }).cases).flatMap((c) => Object.keys(c.storage)),
    );
    expect([...stored].filter((k) => k.startsWith('tpg_connections_')).sort()).toEqual([...FIVE].sort());
    for (const k of stored) expect([...FIVE, ...UI_KEYS], k).toContain(k);
  });
});

describe('the Storage tab rule', () => {
  const old = TOOL_STORAGE_RULES.find((t) => t.id === 'tracker')!.rules;

  it('the manifest carries the recorded list’s one entry for the tracker, rule 130, word for word', () => {
    expect(tool.id).toBe('tracker');
    const strip = (r: object) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'test'));
    expect(tool.storage?.map(strip)).toEqual(old.map(strip));
    expect(tool.storage?.map((r) => [r.id, r.order])).toEqual([['connections', 130]]);
  });

  it('claims exactly the five: not the ui’s, not a lookalike', () => {
    const rule = tool.storage![0];
    const probes = [
      ...FIVE,
      ...UI_KEYS,
      'tpg_connections',
      'tpg_connection_within',
      'tpg_connectionsx',
      'tpg_sidebar_connections',
      'tpg_connections_anything_new',
    ];
    for (const k of probes) expect(rule.test(k), k).toBe(old[0].test(k));
    expect(probes.filter((k) => rule.test(k))).toEqual([...FIVE, 'tpg_connections_anything_new']);
  });

  it('the five fall under it on the site’s rules, as under the recorded list’s; the ui’s under the shell’s layout rule', () => {
    const first = (rules: readonly { id: string; test: (k: string) => boolean }[], key: string) => rules.find((r) => r.test(key))?.id;
    for (const k of FIVE) {
      expect(first(STORAGE_RULES, k), k).toBe('connections');
      expect(first(siteStorageRules(), k), k).toBe('connections');
    }
    for (const k of UI_KEYS) {
      expect(first(STORAGE_RULES, k), k).toBe('layout');
      expect(first(siteStorageRules(), k), k).toBe('layout');
    }
  });
});
