// The CSV editor's cases: editor.equivalence.test.tsx plays them on the page and compares them with
// __fixtures__/editor-goldens.json. They cover: an empty editor (desktop and
// phone); a CSV and a pasted list imported; columns and roles edited (and rows merged into another
// dataset); a point added, moved and deleted; the points browser filtered; the old editor's files;
// the player link and the sheet link; the My CSV bar and what My CSV hands over. After every step the
// log has what the map was asked and every IndexedDB record and localStorage key that changed.
//
// The data is made up (D24): spots "Spot A" …, players player-a and player-b, the mock's sheet.
import type { Case } from '../../../tooling/vitest/equiv.test-utils';
import {
  button,
  CLOCK,
  choose,
  chooseFiles,
  editorCase,
  field,
  find,
  type Kit,
  labelled,
  later,
  leave,
  comeBack,
  logLocation,
  logTitle,
  pasteText,
  press,
  step,
  typeAndLeave,
  typeThenKey,
  world,
} from './cases.test-utils';
import { SHEET_CSV_EDITED, SHEET_URL } from './editor.world.test-utils';
import { dragMarker, menuAction, pickPlayer, pickPoints, pointMenu } from './probes.test-utils';

const DAY = 86_400_000;
const csv = (name: string, lines: string[]) => new File([`${lines.join('\n')}\n`], name, { type: 'text/csv' });

const SPOTS = ['name,latitude,longitude,note', 'Spot A,48.8584,2.2945,by the river', 'Spot B,51.5007,-0.1246,', 'Spot C,40.6892,-74.0445,on an island'];
/** Coordinates, one per line, no header (a longitude past 90° says which column is which). */
const PASTED = '35.6586, 139.7454\n-33.8568, 151.2153\n40.6892, -74.0445';
/** A table copied from a spreadsheet: a name, one coordinates column, a note. */
const TABLE = 'Title,Where,Notes\nSpot A,"48.8584, 2.2945",first\nSpot B,"51.5007, -0.1246",second\n';
const MORE = ['lat,lng,label', '35.6586,139.7454,Spot F', '-33.8568,151.2153,Spot D'];
const MIXED = [
  'name,latitude,longitude',
  'Spot A,48.8584,2.2945',
  'Spot B,51.5007,-0.1246',
  ',40.6892,-74.0445',
  'Spot D,,',
  'Spot E,35.6586,139.7454',
  'Spot E again,35.6586,139.7454',
];

const LEGACY = [
  {
    id: 'old-1',
    name: 'Old spots',
    points: [
      { lat: 48.8584, lng: 2.2945, description: 'Spot A' },
      { lat: 51.5007, lng: -0.1246, description: 'Spot B' },
    ],
    createdAt: CLOCK - 30 * DAY,
    modifiedAt: CLOCK - 2 * DAY,
  },
  { id: 'old-2', name: 'Old list', points: [{ lat: -33.8568, lng: 151.2153 }], modifiedAt: CLOCK - 40 * DAY },
];
const ELSEWHERE = [LEGACY[1], { id: 'old-3', name: 'From another address', points: [{ lat: 35.6586, lng: 139.7454, description: 'Spot F' }] }];

const PLAYER_A = { discord_id: 'tracker:player-a', name: 'player-a', username: 'player-a', pointCount: 3 };
/** The two files of the leave-and-come-back case. */
const FIRST = ['name,latitude,longitude,note', 'Spot K,47.1,8.2,x', 'Spot L,-20.5,57.5,'];
const SECOND = ['title,lat,lon', 'Spot M,64.1,-21.9', 'Spot N,1.29,103.85'];
/** Open another dataset from the switcher, by the start of its name. */
const switchTo = (prefix: string) => {
  labelled('Switch dataset (double-click to rename)').click();
  find('button', prefix, { prefix: true, within: document.querySelector('.max-h-72') }).click();
};

/** The open dataset's id, as the editor remembers it. */
const openId = () => localStorage.getItem('tpg_datasets_open') ?? '';
/** A row of the points list, by the words in it. */
const row = (text: string) => {
  const all = [...document.querySelectorAll('[data-virtual-list] button')].filter((b) => (b.textContent ?? '').includes(text));
  if (all.length !== 1) throw new Error(`${all.length} rows with ${JSON.stringify(text)}`);
  return all[0] as HTMLElement;
};
const menu = (which: 'Add data' | 'More', item: string) => {
  labelled(which).click();
  button(item, { prefix: true }).click();
};

export function cases(k: Kit): Case[] {
  return [
    editorCase(k, 'an empty editor: the welcome, then a player’s points picked', { url: '/csv/editor', seed: 11 }, [
      logTitle(),
      step('from a player', () => button('From a player…').click()),
      step('they pick player-b', () =>
        pickPoints(
          [
            { lat: -22.9519, lng: -43.2105, description: 'Spot J' },
            { lat: 41.8902, lng: 12.4922, description: 'Spot G' },
          ],
          'player-b',
        ),
      ),
      step('they switch datasets', () => labelled('Switch dataset (double-click to rename)').click()),
      later(),
    ]),

    editorCase(k, 'an empty editor on a phone: started empty, named, a point from the map', { url: '/csv/editor', seed: 12, viewport: 'phone' }, [
      step('start empty', () => button('Start empty').click()),
      step('named', () => typeThenKey(labelled('Dataset name') as HTMLInputElement, 'My spots', 'Enter')),
      step('a point from the map', () => menuAction('Add a point to', { lat: 48.8584, lng: 2.2945 })),
      step('the sheet opens', () => labelled('Expand').click()),
      step('the point named', () => typeAndLeave(labelled('Point name') as HTMLInputElement, 'Spot A')),
      step('back to the list', () => labelled('Back to the list').click()),
      later(),
    ]),

    editorCase(k, 'a CSV file and a pasted list imported, then the paste undone', { url: '/csv/editor', seed: 13 }, [
      step('a file chosen', () => chooseFiles([csv('spots.csv', SPOTS)])),
      step('the columns look right', () => button('Looks right').click()),
      step('a list pasted', () => pasteText(PASTED)),
      step('the switcher', () => labelled('Switch dataset (double-click to rename)').click()),
      step('back to spots', () => find('button', 'spots', { prefix: true, within: document.querySelector('.max-h-72') }).click()),
      step('undo', () => press('z', { ctrl: true })),
      later(),
    ]),

    editorCase(k, 'columns and roles edited, then another file’s rows added to the first', { url: '/csv/editor', seed: 14 }, [
      step('paste text…', () => menu('Add data', 'Paste text…')),
      step('a table pasted and imported', () => {
        const box = field('textarea');
        box.value = TABLE;
        box.dispatchEvent(new InputEvent('input', { bubbles: true }));
        button('Import').click();
      }),
      step('columns…', () => menu('More', 'Columns…')),
      step('Notes as the name', () => choose(labelled('What Notes holds') as unknown as HTMLSelectElement, 'name')),
      step('Where renamed', () => button('Where').click()),
      step('to Position', () => typeThenKey(labelled('Column name') as HTMLInputElement, 'Position', 'Enter')),
      step('Title as the name again', () => choose(labelled('What Title holds') as unknown as HTMLSelectElement, 'name')),
      step('done', () => button('Done').click()),
      step('undo twice', () => {
        press('z', { ctrl: true });
        press('z', { ctrl: true });
      }),
      step('another file', () => chooseFiles([csv('more.csv', MORE)])),
      step('its columns', () => menu('More', 'Columns…')),
      step('swapped', () => button('Swap latitude and longitude').click()),
      step('swapped back', () => button('Swap latitude and longitude').click()),
      step('its rows added to the table', () => {
        const select = [...document.querySelectorAll('select')].find((s) => (s.textContent ?? '').includes('choose a dataset…')) as HTMLSelectElement;
        choose(select, (select.options[1] as HTMLOptionElement).value);
      }),
      later(),
    ]),

    editorCase(k, 'a point added, named, moved, dragged, deleted and back', { url: '/csv/editor', seed: 15 }, [
      step('start empty', () => button('Start empty').click()),
      step('the name left as it is', () => typeThenKey(labelled('Dataset name') as HTMLInputElement, 'Untitled dataset', 'Escape')),
      step('a coordinate typed', () => typeThenKey(labelled('Add a point from coordinates') as HTMLInputElement, '48.8584, 2.2945', 'Enter')),
      step('named', () => typeAndLeave(labelled('Point name') as HTMLInputElement, 'Spot A')),
      step('moved by its coordinates', () => typeAndLeave(labelled('Coordinates') as HTMLInputElement, '51.5007, -0.1246')),
      step('a bad coordinate', () => typeAndLeave(labelled('Coordinates') as HTMLInputElement, 'nowhere')),
      step('moved from the map', () => menuAction('Move selected point here', { lat: 40.6892, lng: -74.0445 })),
      step('dragged', () => dragMarker({ lat: 35.6586, lng: 139.7454 })),
      step('another from the map', () => menuAction('Add a point to', { lat: -33.8568, lng: 151.2153 })),
      step('up the list', () => press('ArrowUp')),
      step('moved down the file', () => press('ArrowDown', { alt: true })),
      step('deleted', () => press('Delete')),
      step('undone', () => button('Undo').click()),
      step('deleted from its map menu', () => pointMenu('delete', 0)),
      step('the field chip', () => press('Escape')),
      later(),
    ]),

    editorCase(k, 'the points browser: filters, a search by name and by place, the order', { url: '/csv/editor', seed: 16 }, [
      step('a file chosen: one row without a location, so the columns open', () => chooseFiles([csv('mixed.csv', MIXED)])),
      step('the columns are right', () => button('Done').click()),
      step('duplicates', () => button('Duplicates 2').click()),
      step('the extra copy removed', () => button('Remove 1 extra copy').click()),
      step('unnamed', () => button('Unnamed 1').click()),
      step('no location', () => button('No location 1').click()),
      step('its row', () => row('Spot D').click()),
      step('all', () => button('All', { prefix: true }).click()),
      step('a name searched', () => typeThenKey(labelled('Search points') as HTMLInputElement, 'spot b', 'Shift')),
      step('a place searched', () => typeThenKey(labelled('Search points') as HTMLInputElement, '48.85, 2.29', 'Shift')),
      step('cleared', () => labelled('Clear search').click()),
      step('by name', () => labelled('Change the order').click()),
      step('a row', () => row('Spot E').click()),
      step('the next, by key', () => press('ArrowDown')),
      later(),
    ]),

    editorCase(
      k,
      'the old editor’s files: listed, copied, a copy deleted and copied again, more pasted in',
      { url: '/csv/editor', seed: 17, storage: { tpg_editor_files: JSON.stringify(LEGACY) } },
      [
        step('from the old editor…', () => menu('Add data', 'From the old editor…')),
        step('both copied', () => button('Copy the 2 missing files').click()),
        step('open the first', () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Open')!.click()),
        step('deleted', () => menu('More', 'Delete dataset')),
        step('the panel again', () => menu('Add data', 'From the old editor…')),
        step('copied again', () => button('Copy again').click()),
        step('another address?', () => button('▸ Used the old editor on another address?').click()),
        step('closed', () => press('Escape')),
        step('files from another address pasted', () => pasteText(JSON.stringify(ELSEWHERE))),
        later(),
      ],
    ),

    editorCase(k, 'the player link: no tracker yet, then player-a’s points kept in sync', { url: '/csv/editor', seed: 18 }, [
      step('tracker player…', () => menu('Add data', 'Tracker player, kept in sync…')),
      step('the tracker imported', () => world().importTracker(CLOCK - 3_600_000)),
      step('player-a picked', () => pickPlayer(PLAYER_A)),
      step('a tracked spot', () => row('41.8902').click()),
      step('a spot used twice', () => row('48.8584').click()),
      step('its rounds', () => button('used in 2 rounds').click()),
      step('synced now', () => menu('More', 'Sync with the tracker now')),
      step('the tracker re-imported', () => world().importTracker(CLOCK + 60_000)),
      step('deleted', () => press('Delete')),
      step('stop syncing', () => menu('More', 'Stop syncing with the tracker')),
      step('keep in sync…', () => menu('More', 'Keep in sync with a tracker player…')),
      step('player-a again', () => pickPlayer(PLAYER_A)),
      later(),
    ]),

    editorCase(k, 'the sheet link: a dataset that follows the sheet, refreshed, unshared, unlinked', { url: '/csv/editor', seed: 19 }, [
      step('google sheet…', () => menu('Add data', 'Google Sheet, kept in sync…')),
      step('not a sheet', () => {
        const input = field('input[placeholder^="https://docs.google.com"]');
        input.value = 'https://example.invalid/sheet';
        input.dispatchEvent(new InputEvent('input', { bubbles: true }));
      }),
      step('the sheet', () => {
        const input = field('input[placeholder^="https://docs.google.com"]');
        input.value = SHEET_URL;
        input.dispatchEvent(new InputEvent('input', { bubbles: true }));
      }),
      step('linked', () => button('Create linked dataset').click()),
      step('refreshed, nothing new', () => button('Refresh').click()),
      step('the sheet edited, refreshed', () => {
        world().sheet = { csv: SHEET_CSV_EDITED, title: 'Mock spots' };
        button('Refresh').click();
      }),
      step('undone', () => button('Undo').click()),
      step('no longer shared', () => {
        world().sheet = null;
        menu('More', 'Refresh from the sheet');
      }),
      step('opened', () => menu('More', 'Open the sheet')),
      step('stop following', () => menu('More', 'Stop following the sheet')),
      later(),
    ]),

    editorCase(
      k,
      'My CSV hands a file over: the columns to check, then publish',
      { url: '/csv/editor?for=mycsv', seed: 20, handoff: () => ({ kind: 'file', file: csv('mine.csv', SPOTS) }) },
      [step('done', () => button('Done').click()), step('publish', () => button('Publish to My CSV').click()), logLocation(), later()],
    ),

    editorCase(
      k,
      'My CSV hands a sheet over: the sheet dialog, then the columns',
      { url: '/csv/editor?for=mycsv', seed: 21, handoff: () => ({ kind: 'sheet' }) },
      [
        step('the sheet', () => {
          const input = field('input[placeholder^="https://docs.google.com"]');
          input.value = SHEET_URL;
          input.dispatchEvent(new InputEvent('input', { bubbles: true }));
        }),
        step('linked', () => button('Create linked dataset').click()),
        later(),
      ],
    ),

    editorCase(
      k,
      'My CSV hands its published points over; the dataset goes live on My CSV',
      {
        url: '/csv/editor',
        seed: 22,
        handoff: () => ({
          kind: 'points',
          name: 'Published spots',
          points: [
            { lat: 48.8584, lng: 2.2945, description: 'Spot A' },
            { lat: 51.5007, lng: -0.1246 },
          ],
        }),
      },
      [
        step('live on My CSV', () => {
          localStorage.setItem('tpg_community_link', JSON.stringify({ datasetId: openId(), lastSyncedModTime: CLOCK }));
          window.dispatchEvent(new Event('focus'));
        }),
        step('the menu', () => labelled('More').click()),
        step('open My CSV', () => button('Open My CSV', { prefix: true }).click()),
        logLocation(),
        later(),
      ],
    ),

    // Leaving the editor and coming back. The dataset that was
    // open is opened again (tpg_datasets_open, editor.ts L283), and a handoff is taken once.
    editorCase(k, 'two datasets, switched, then left and opened again: the open one comes back', { url: '/csv/editor', seed: 23 }, [
      step('first file', () => chooseFiles([csv('first.csv', FIRST)])),
      step('looks right', () => button('Looks right').click()),
      step('second file', () => chooseFiles([csv('second.csv', SECOND)])),
      later('settled'),
      step('back to first', () => switchTo('first')),
      leave(),
      comeBack(),
      step('to second', () => switchTo('second')),
      leave('away again'),
      comeBack('back again'),
      later(),
    ]),

    editorCase(
      k,
      'My CSV’s points taken as the editor opens, then left and opened again: taken once',
      {
        url: '/csv/editor',
        seed: 24,
        handoff: () => ({
          kind: 'points',
          name: 'Handed spots',
          points: [
            { lat: 47.1, lng: 8.2, description: 'Spot K' },
            { lat: -20.5, lng: 57.5 },
          ],
        }),
      },
      [later('settled'), leave(), comeBack(), later()],
    ),
  ];
}
