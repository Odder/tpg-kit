// The Storage tab's rules (D47): the shell's own plus each tool's from its manifest, assembled by
// numeric order, must give back the recorded list (storage-rules.test-utils.ts) and classify every key as
// it does. The tools' rules are the recorded ones, in fixture manifests.
import { clearKeys, formatBytes, scanStorage } from '@tpg-kit/browser/storage';
import { describe, expect, it, vi } from 'vitest';
import { TOOL_STORAGE_RULES } from './tool-storage-rules.test-utils';
import { RULES as STORAGE_RULES } from './storage-rules.test-utils';
import { createSiteRegistry, RegistryError } from './registry';
import { assembleStorageRules, SHELL_STORAGE_RULES } from './storage-rules';
import { clearPlatform, digest, INVENTORY_SEEDS, type InventoryModule, installLocal, inventoryCase } from './storage-rules.golden.test-utils';
import type { SiteConfig, ToolManifest, ToolStorageRule } from './types';

// The site install's platform is platform.test.ts's; a light stand-in here.
vi.mock('./platform', () => ({ installPlatform: vi.fn() }));
// And the sign-in's start (auth/start's tests cover it).
vi.mock('./auth/start', () => ({ startSiteAuth: vi.fn() }));
// The stores' start (start-stores.ts) needs the site's API client, which the stand-in above doesn't build.
vi.mock('./start-stores', () => ({ startStores: vi.fn(), startPage: vi.fn() }));

const page: ToolManifest['routes'][number]['component'] = () => Promise.resolve({ default: () => null });

/** A site whose tools carry the recorded tools' rules (in the recorded list's tool order, shuffled where noted). */
function siteWith(tools: { id: string; rules: ToolStorageRule[] }[]): SiteConfig {
  return {
    name: 'Test site',
    description: 'A site for the tests.',
    home: `/${tools[0]?.id ?? 'home'}`,
    nav: [],
    tools: (tools.length ? tools : [{ id: 'home', rules: [] }]).map((t) => ({
      id: t.id,
      title: t.id,
      description: `What ${t.id} is for.`,
      status: 'stable',
      routes: [{ path: `/${t.id}`, component: page }],
      storage: t.rules,
    })),
  };
}

const assembled = (tools = TOOL_STORAGE_RULES) => assembleStorageRules(createSiteRegistry(siteWith(tools)).storageRules);
const summary = (rules: readonly { id: string; label: string; description: string; reclaimable: boolean }[]) =>
  rules.map(({ id, label, description, reclaimable }) => ({ id, label, description, reclaimable }));

// The keys the recorded rules name, their neighbours, and keys two rules could both take.
const KEYS = [
  'tpg_games_cache_x',
  'x_mock',
  'tpg_leaderboards_mock',
  'tpg_community_mock',
  'tpg_host_mock',
  'tpg_csv_a_mock',
  'tpg_labs_analysis',
  'tpg_labs_analysis_x_target_mode',
  'tpg_selection_labs_analysis_a',
  'tpg_csv_labs_analysis_b',
  'tpg_closest_targets',
  'tpg_midpoint_targets',
  'tpg_host_targets',
  'tpg_host_target_mode',
  'tpg_hash_target_mode',
  'tpg_closest_target_mode',
  'tpg_target_history',
  'tpg_target_recents',
  'tpg_cities_target',
  'tpg_target_coords',
  'tpg_targets',
  'tpg_closest_line_end',
  'tpg_editor_files',
  'tpg_editor_active',
  'tpg_csv_x',
  'tpg_datasets_index',
  'tpg_datasets_legacy',
  'tpg_dataset:abc',
  'tpg_host',
  'tpg_host_v2',
  'tpg_closest_players',
  'tpg_closest_groups',
  'tpg_closest_my_group',
  'tpg_closest_antipode',
  'tpg_compare_teams',
  'tpg_list_a_name',
  'tpg_list_b_name',
  'tpg_midpoint_x',
  'analysis_y',
  'contours_z',
  'egg_w',
  'tpg_mystery_a',
  'tpg_wc_player_overrides',
  'tpg_tt_season',
  'tpg_tracker_sheet_url',
  'tpg_official_excluded_games',
  'tpg_game_registry',
  'tpg_connections_radius',
  'tpg_community_session',
  'tpg_pkce_verifier',
  'tpg_pinpoint_lens_profiles',
  'tpg_map_projection',
  'tpg_import_view',
  'closest_show',
  'tpg_collapse_a',
  'tpg_sidebar_b',
  'tpg_lb_height_c',
  'tpg_selection_d',
  'tpg_settings',
  'tpg_flags',
  'tpg_force_wasm_off_delusional',
  'tpg_map_theme',
  'tpg_map_theme_x',
  'tpg_alias_map',
  'tpg_kml_overlay_url',
  'tpg_polygon_filter_mode',
  'tpg_target_mode',
  'target_mode',
  'tpg_mock',
  'mock',
  'tpg_closest',
  'tpg_hos',
  'TPG_SETTINGS',
  'unknown',
  '',
];

describe('the Storage tab rules', () => {
  it('assemble to the recorded list: the same rules, in the same order, with the same texts', () => {
    expect(summary(assembled())).toEqual(summary(STORAGE_RULES));
  });

  it('classify every key as the recorded list does', () => {
    const rules = assembled();
    const take = (list: readonly { id: string; test: (k: string) => boolean }[], key: string) => list.find((r) => r.test(key))?.id ?? 'other';
    expect(KEYS.map((k) => [k, take(rules, k)])).toEqual(KEYS.map((k) => [k, take(STORAGE_RULES, k)]));
  });

  it(`report and clear the inventory's ${INVENTORY_SEEDS.length} recorded corpora as recorded`, () => {
    // The digests @tpg-kit/browser's inventory.golden.test.ts holds: the recorded list's.
    const CORPORA = [
      'hldckcjkhogdocnljanhnkocebcpaiahkcpcfblhiheehgecgiolcipiopboomch',
      'baajobogpoooolmljnbhpndecjbjkjfgbglpialkedpnojikmhkciciedpbnehoc',
      'bpdidmfngoiflmefndnmcjoaopahhkdnilbkjggbnaljidpfkbikpgpodjepokae',
      'aigdcahgoddhocaikjmbgckeclodphikecgaaoncgeipgfleopbehllkblfehdfk',
      'hemmjfgmicimjpeaagdbcfbdampcibndadkagfclebhbefpnembhpndkadgneini',
      'mlnghekpmbcnokbhmnoicmddajklpaaddgpneelidhmodcidhfoclhjkhnkbglcl',
      'fmdikgkcapgnjcefbkhfpngjbkbphlegmokihddbpoiajalibgiiakmenphknlig',
      'hmligonjkegodpfmohmaahghonpahichegfojfchnbdfplemamfceblclganfiii',
      'dainjlmoofoibinnmicceddoihgbfbdfokliifodbcefcbacobddmhjcliepebnk',
      'ialbfaimmoggdnojjeidnmgplnfndcjkflgkjipbgccbncbdjaoknljampacgoki',
      'kjnfkojfdcfkpbmoamhnddjjacadgomeghlaafonbngjlibgcelfnjdigobobkop',
      'jfhndiaimgfjleglpgecnhlhaafblhagjmkeodmhpdhpmmobliplbopjhenbmaph',
      'bkgdoeekemckmnphgoojkkbgkbcnpjggkjhakkkbehmhmkpdamamfgadkpjjifbp',
      'cfleeangdahccdhadghhgjajcbcogbclhelkbikaccomlkabamkhajimokhmgiom',
      'dhpkmphfjpbpocahkjeoldmloinkgpcmomiofkibhehkafjknaannfipgmfgegjd',
      'efikeigiblammepfojmempfmhiaondjmjffobkjmbfdefhgddacnbhfilmkphnmd',
      'jcalmdamcogobppdbelabomhijkldhgnohcbhfldjjjgakodbadgfgkcpfddeccl',
      'kadhilfhmjflnlbgfkiefdalmamhnajooelenndlgdoeobglhancpbgkpgmejeel',
      'glnkepadjjadkiablbccbjnjplppmabmmcplcgcdidmacpajgffjdeighhoipcpj',
      'kmlcofnpkflhpddcgdoneblpfnkammmobioemdkfajgjdnfjkjjbmifnjmffdidc',
      'jkagcdldhfchjpknlkppbjdbeccjlckdojfkgmhljnpjhddndhlndeboecbfcjoo',
      'ekaimokjlkajdnlpgchnhfchfgelgfeamancojnekbmmllleehfppgpodengmiec',
      'aodepjkiofpgielhfbiodffmonipijmmgcploldokioegkcfcnemghnbeiibpnhg',
      'figjicefcdeikmoohdhfkchjoamdepnjkicmejhfkeglfbmcinjdbgbgaoeeehgb',
      'dcaicppefgccamjkalhlcbcplcklfbcofpjonlhnipcafhfbpnldllffhfencmok',
    ];
    const rules = assembled();
    const mod: InventoryModule = { scan: () => scanStorage(rules), clearKeys, formatBytes };
    expect(INVENTORY_SEEDS.map((seed) => digest(inventoryCase(mod, seed)))).toEqual(CORPORA);
  });

  it('keep the order however the site lists its tools, and put the shell first among equal orders', () => {
    expect(summary(assembled([...TOOL_STORAGE_RULES].reverse()))).toEqual(summary(STORAGE_RULES));
    const tie: ToolStorageRule = { id: 'tie', order: 10, label: 'Tie', description: 'Same order as games-cache.', reclaimable: true, test: () => true };
    const last: ToolStorageRule = { ...tie, id: 'tie-2' };
    const ids = assembled([
      { id: 'one', rules: [tie] },
      { id: 'two', rules: [last] },
    ]).map((r) => r.id);
    expect(ids.slice(0, 3)).toEqual(['games-cache', 'tie', 'tie-2']);
  });

  it('are the shell’s own nine without any tool', () => {
    expect(assembled([]).map((r) => r.id)).toEqual(SHELL_STORAGE_RULES.map((r) => r.id));
    expect(SHELL_STORAGE_RULES.map((r) => [r.id, r.order])).toEqual([
      ['games-cache', 10],
      ['dev-mock', 20],
      ['targets', 40],
      ['csv', 50],
      ['tracker', 120],
      ['community', 140],
      ['map-display', 160],
      ['layout', 170],
      ['settings', 180],
    ]);
  });

  it('scan a real storage the same way through the site install', async () => {
    const storage = installLocal();
    try {
      for (const k of KEYS) storage.setItem(k, 'v');
      const { installSite, siteStorageRules } = await import('./site');
      installSite(siteWith(TOOL_STORAGE_RULES));
      expect(scanStorage(siteStorageRules())).toEqual(scanStorage(STORAGE_RULES));
    } finally {
      clearPlatform();
    }
  });
});

describe('the registry refuses', () => {
  const problems = (tools: { id: string; rules: ToolStorageRule[] }[]) => {
    try {
      createSiteRegistry(siteWith(tools));
    } catch (e) {
      expect(e).toBeInstanceOf(RegistryError);
      return (e as RegistryError).problems;
    }
    throw new Error('expected a RegistryError');
  };
  const rule = (over: Partial<ToolStorageRule>): ToolStorageRule => ({
    id: 'x',
    order: 1,
    label: 'X',
    description: 'An x.',
    reclaimable: false,
    test: () => false,
    ...over,
  });

  it('a rule id the shell, the Storage tab or another tool already has', () => {
    expect(
      problems([
        { id: 'one', rules: [rule({ id: 'tracker' }), rule({ id: 'other' })] },
        { id: 'two', rules: [rule({ id: 'x' }), rule({ id: 'x' })] },
      ]),
    ).toEqual([
      'storage rule "other" is declared by the Storage tab and tool "one"; rule ids must be unique',
      'storage rule "tracker" is declared by the shell and tool "one"; rule ids must be unique',
      'storage rule "x" is declared by tool "two" and tool "two"; rule ids must be unique',
    ]);
  });

  it('a malformed rule, each part', () => {
    const bad = [
      rule({ id: '' }),
      rule({ id: 'a', label: 3 as unknown as string }),
      rule({ id: 'b', reclaimable: 'yes' as unknown as boolean }),
      rule({ id: 'c', test: 'k' as unknown as () => boolean }),
      rule({ id: 'd', order: Number.NaN }),
      rule({ id: 'e', order: '1' as unknown as number }),
    ];
    expect(problems([{ id: 'one', rules: bad }])).toEqual([
      'tool "one" has a malformed storage rule: a rule needs an id',
      'tool "one" has a malformed storage rule: rule "a" needs a label and a description',
      'tool "one" has a malformed storage rule: rule "b"\'s reclaimable must be true or false',
      'tool "one" has a malformed storage rule: rule "c"\'s test must be a function',
      'tool "one" has a malformed storage rule: rule "d"\'s order must be a finite number',
      'tool "one" has a malformed storage rule: rule "e"\'s order must be a finite number',
    ]);
  });
});

// Comparing the first match per key and the texts lets a rule's own test drift where an earlier rule
// takes the key first, or where no listed key falls. So every rule's test is compared with the
// recorded rule of its id, key by key, over a corpus built from the recorded rules' tests
// themselves: each string they name, one character longer and shorter, inside a longer key,
// upper-cased, and every prefix that ends a segment (at "_" or ":") with another segment after it;
// the keys their two regular expressions take and just miss; and KEYS.
describe("each rule's own test", () => {
  const literals = STORAGE_RULES.flatMap((r) => [...r.test.toString().matchAll(/(['"`])((?:(?!\1).)*)\1/g)].map((m) => m[2] as string));
  const REGEX_KEYS = [
    'tpg_closest_targets',
    'tpg_midpoint_targets',
    'tpg_host_targets',
    'tpg_hash_targets',
    'tpg_closest_targets_x',
    'x_tpg_host_targets',
    'tpg_closest_target',
    'a_target_mode',
    '_target_mode',
    'tpg_target_mode_x',
    'tpg_target_modes',
    'target_mode',
    'x_target_mod',
  ];
  const corpus = new Set<string>([...KEYS, ...REGEX_KEYS]);
  for (const l of literals) {
    for (const k of [l, `${l}x`, l.slice(0, -1), `x${l}`, `${l}_more`, l.toUpperCase()]) corpus.add(k);
    for (let i = 1; i < l.length; i++) if (/[_:]/.test(l[i - 1] as string)) corpus.add(`${l.slice(0, i)}zz`);
  }
  const keys = [...corpus].sort();
  const oldById = new Map(STORAGE_RULES.map((r) => [r.id, r]));
  const differences = (rules: readonly { id: string; test: (k: string) => boolean }[]) =>
    rules.flatMap((r) => keys.filter((k) => r.test(k) !== oldById.get(r.id)?.test(k)).map((k) => `${r.id}: ${JSON.stringify(k)} ${r.test(k)}`));

  it('the corpus holds what the recorded rules’ tests name', () => {
    expect(literals).toContain('tpg_lb_height_');
    expect(literals).toContain('_mock');
    expect(literals).toContain('tpg_dataset:');
    expect(keys.length).toBeGreaterThan(350);
  });

  it('every assembled rule answers every key as the recorded rule of its id does', () => {
    const rules = assembled();
    expect(rules.map((r) => r.id).filter((id) => !oldById.has(id))).toEqual([]);
    expect(differences(rules)).toEqual([]);
  });

  it('a broadened rule fails it (tpg_lb_height_ read as tpg_lb_), and so does a narrowed one', () => {
    const rules = assembled();
    const swap = (id: string, test: (k: string) => boolean) => rules.map((r) => (r.id === id ? { ...r, test } : r));
    const layout = rules.find((r) => r.id === 'layout') as (typeof rules)[number];
    expect(differences(swap('layout', (k) => layout.test(k) || k.startsWith('tpg_lb_')))).toEqual(['layout: "tpg_lb_height" true', 'layout: "tpg_lb_zz" true']);
    const csv = rules.find((r) => r.id === 'csv') as (typeof rules)[number];
    expect(differences(swap('csv', (k) => csv.test(k) && !k.startsWith('tpg_dataset:')))).toContain('csv: "tpg_dataset:x" false');
  });
});
