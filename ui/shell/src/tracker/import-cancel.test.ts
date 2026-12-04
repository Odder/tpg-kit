// @vitest-environment node
// The tracker importer is made on first use and its module
// loads then (importer.ts), so the store's first import waits on it (tracker-lib.ts's runImport) after
// reading the sheet, the official games and the token. A cancel in that wait must still cancel: the
// import ends "Import cancelled." and no tracker map is fetched once the importer is in. (The stores'
// equivalence run makes the importer before every case and never reaches it.)
//
// The wait is the importer's promise held by a gate: the real importer.ts with trackerImporter() resolving
// only when the test opens it, to the real importer over no parse Worker. The page (fake clock, scripted
// fetches, fake IndexedDB) is the stores' cases' page.
import { describe, expect, it, vi } from 'vitest';
import { type Answer, Page } from '../stores-equiv/page.test-utils';

const WORKER = 'https://api.example.invalid';
const SHEET = 'https://docs.google.com/spreadsheets/d/sheet-a1/edit#gid=0';
const SHEET_CSV = 'https://docs.google.com/spreadsheets/d/sheet-a1/export?format=csv&gid=0';
const kmlUrl = (mid: string) => `https://www.google.com/maps/d/kml?mid=${mid}&forcekml=1`;
const SHEET_TEXT = ['Game,Season,Discord server,Host,Link,Range start', `Alpha TPG,1,SERVER-A,host-a,https://www.google.com/maps/d/viewer?mid=mid-a1,`].join(
  '\n',
);
const KML =
  '<kml><Document><Folder><name>Round 1</name><Placemark><name>player-a</name><Point><coordinates>2.2945,48.8584,0</coordinates></Point></Placemark></Folder></Document></kml>';
const ANSWERS: Answer[] = [
  { url: SHEET_CSV, text: SHEET_TEXT },
  { url: '/tpg-official/games', json: [] },
  { url: kmlUrl('mid-a1'), text: KML },
];

async function loadStore() {
  vi.resetModules();
  vi.doMock('../auth/community-auth', () => import('../stores-equiv/fake-auth.test-utils'));
  vi.doMock('@tpg-kit/geocoder', async (orig) => ({ ...(await orig<object>()), ...(await import('../stores-equiv/fake-geo.test-utils')) }));
  let open: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let asked = 0;
  vi.doMock('./importer', async (orig) => {
    const real = await orig<typeof import('./importer')>();
    return {
      ...real,
      trackerImporter: () => {
        asked++;
        return gate.then(() => real.trackerImporter());
      },
    };
  });
  const { startSiteAuth } = await import('../auth/start');
  startSiteAuth({ backend: { kind: 'worker', url: WORKER, discordClientId: 'test-client-id', officialBase: '/tpg-official' } });
  const { installTrackerImporter } = await import('./importer');
  installTrackerImporter(undefined);
  const { startStores } = await import('../start-stores');
  startStores({ tracker: { defaultSheetUrl: SHEET } });
  const tracker = await import('./tracker');
  const auth = (await import('../stores-equiv/fake-auth.test-utils')).control;
  auth.signIn({ discord_id: '42', username: 'player-a', global_name: null, avatar: null }, ['SERVER-A']);
  return { tracker, open: () => open(), asked: () => asked };
}

/** Starts an import, waits until it is waiting on the importer, then runs `during` and opens the gate. */
async function importWith(during: (tracker: typeof import('./tracker')) => void) {
  const page = new Page({ answers: ANSWERS });
  page.install();
  try {
    const s = await loadStore();
    const done = s.tracker.startImport();
    for (let i = 0; i < 20 && s.asked() === 0; i++) await page.advance(5);
    const waiting = {
      asked: s.asked(),
      importing: s.tracker.trackerImporting(),
      fetched: page.lines.filter((l) => l.startsWith('fetch ')).map((l) => l.split(' ')[2]),
    };
    during(s.tracker);
    s.open();
    await page.advance(500);
    await done;
    return {
      waiting,
      progress: s.tracker.trackerProgress(),
      importing: s.tracker.trackerImporting(),
      index: s.tracker.trackerIndex(),
      fetched: page.lines.filter((l) => l.startsWith('fetch ')).map((l) => l.split(' ')[2]),
    };
  } finally {
    page.uninstall();
  }
}

describe('a cancel while the importer is still loading', () => {
  it('cancels the import: nothing is fetched once the importer is in, and nothing is saved', async () => {
    const r = await importWith((tracker) => tracker.cancelImport());
    expect(r.waiting).toEqual({ asked: 1, importing: true, fetched: [SHEET_CSV, '/tpg-official/games'] });
    expect(r.fetched).toEqual([SHEET_CSV, '/tpg-official/games']);
    expect(r.progress).toEqual({ phase: 'idle', total: 0, completed: 0, failed: 0, rows: 0, message: 'Import cancelled.' });
    expect(r.importing).toBe(false);
    expect(r.index).toBeNull();
  });

  it('the control: without the cancel, the same wait ends in a finished import', async () => {
    const r = await importWith(() => {});
    expect(r.waiting.asked).toBe(1);
    expect(r.fetched).toEqual([SHEET_CSV, '/tpg-official/games', kmlUrl('mid-a1'), `${WORKER}/aliases`]);
    expect(r.progress?.phase).toBe('done');
    expect(r.importing).toBe(false);
    expect(r.index?.games).toEqual(['Alpha TPG']);
  });
});
